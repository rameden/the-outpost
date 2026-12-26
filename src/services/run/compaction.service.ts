import { currentPlan } from "../chatgpt/scope.service.js";
// Keeping a long run inside its model's context, and what it costs in hand. When the request nears a
// set share of the context (settings: "compactAt"), or on a Claude model the point it's compacted at
// however much more it could hold (compactsAt, windows.provider.ts), the transcript is made smaller in two steps:
//   1. Old tool results are cleared in place: no model call. The newest few stay, and so does
//      everything submit_plan and remember said. Often that's enough.
//   2. If it isn't, the middle of the transcript is replaced by a summary. The task (the first
//      message) and the latest turns stay word for word; the cut never falls between a tool call
//      and its result; submit_plan and remember calls in the middle are kept as they were. The
//      summary is written on the cheapest route (small.provider.ts) in fixed sections, and a later
//      compaction updates it instead of starting again. If the summariser fails or stalls, a
//      summary is put together from the transcript itself, so the run never waits on it.
//
// Beside the API's own clearing (agent.service.ts, contextManagement): that drops old tool results on the
// server from 120k tokens on (100k on Haiku 5.5), and step 1 does the same to the copy kept here, so the two agree.
// What neither clears (the model's own words, the inputs of its calls) is what step 2 is for.
// The system prompt isn't touched, so its two cache breakpoints hold; the conversation's cache is
// rewritten once per compaction, and builds turn by turn again after it.

import type Anthropic from "@anthropic-ai/sdk";
import { measurePart } from "../routing/routing.service.js";
import { bareToolName as bare, textOf } from "../../utils/messages.js";
import { existingSpill, saveSpill } from "../../stores/spill.store.js";

type Msg = Anthropic.MessageParam;
type Block = { type: string; [k: string]: any };

export const KEPT_TOOLS = new Set(["submit_plan", "remember"]); // never cleared, never summarised away
export const CLEARED = "[Old tool output cleared to save context";
export const SPILLED = "[Tool output spilled to save context";
export const SUMMARY_MARK = "[Summary of the earlier part of this task.";
const SUMMARY_HEAD = `${SUMMARY_MARK} The messages it stands for were removed to keep the conversation within the model's context. ` +
  `It is your own record: carry on from it, don't redo what it lists as done, and open a file again if you need its exact contents.]`;
export const SECTIONS = ["Goal", "Constraints", "Progress", "Key decisions", "Relevant files", "Next steps", "Critical context"] as const;

const blocksOf = (m: Msg): Block[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as Block[]));
export const tokensOf = (list: unknown[]): number => { let chars = 0, images = 0; for (const m of list) { const p = measurePart(m); chars += p.chars; images += p.images; } return Math.ceil(chars / 4) + images * 1_600; };
// Which tool each call id belongs to.
function toolNames(messages: Msg[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const m of messages) if (m.role === "assistant") for (const b of blocksOf(m)) if (b.type === "tool_use") names.set(String(b.id), bare(b.name));
  return names;
}

// ---------- Step 1: clear old tool results ----------
// The newest `keep` results stay whole; older ones over `minChars` become a one-line note.
// Messages that don't change are returned as they are (the same objects).
export function pruneToolResults(messages: Msg[], o: { keep?: number; minChars?: number } = {}): { messages: Msg[]; cleared: number } {
  const keep = o.keep ?? 8, minChars = o.minChars ?? 600;
  const names = toolNames(messages);
  let seen = 0, cleared = 0;
  const out = messages.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "user" || typeof m.content === "string") continue;
    let changed = false;
    const next = (m.content as Block[]).slice();
    for (let j = next.length - 1; j >= 0; j--) {
      const b = next[j];
      if (b?.type !== "tool_result") continue;
      if (seen++ < keep) continue;
      const name = names.get(String(b.tool_use_id)) ?? "";
      if (KEPT_TOOLS.has(name)) continue;
      const size = measurePart(b.content);
      const text = textOf(b.content);
      if (text.startsWith(CLEARED) || (size.chars < minChars && !size.images)) continue;
      next[j] = { ...b, content: `${CLEARED}: ${name || "a tool"} returned ${size.chars.toLocaleString()} characters${size.images ? " and a picture" : ""}. Make the call again if you need it.]` };
      changed = true;
      cleared++;
    }
    if (changed) out[i] = { ...m, content: next as any };
  }
  return { messages: cleared ? out : messages, cleared };
}

// ---------- Pictures and PDFs, by their weight ----------
// A picture or a PDF is in the transcript as base64 text, and goes out again whole with every
// request. The steps here count each as about 1,600 tokens whatever it weighs, so none of them
// clears one for being heavy, and a provider refuses a request by its bytes as well as its tokens.
// Anthropic's own Messages API takes a request of up to 128 MB (its published limit, raised from
// 32 MB in October 2026; nothing here has tried it): 96 MB of base64, which is 72 MB of files,
// leaves the rest of that for the words, the tools and the system prompt. Another provider's
// model gets 20 MB of it: what each of them takes isn't known here, and the smaller limits
// published for Claude on other platforms start at 20 MB.
export const MAX_INLINE_CHARS = 96 * 1024 * 1024;
export const MAX_INLINE_CHARS_ELSEWHERE = 20 * 1024 * 1024;
const inlineData = (b: Block): string | null => ((b?.type === "image" || b?.type === "document") && b.source?.type === "base64" && typeof b.source.data === "string" ? b.source.data : null);
// Over that, the oldest go first: each becomes a line where it stood (in a message, or in a tool's
// result, which stays the answer to its call), and the newest stay shown. The newest one of all
// stays whatever it weighs: a file within the per-file limits (attachments.service.ts) fits a
// request on its own, and left out it could never be looked at. Looked at before each request, so a
// conversation that already holds too much is sent without it from its next reply on.
// Messages that don't change are returned as they are, and under the cap so is the list.
export function capInline(messages: Msg[], cap = MAX_INLINE_CHARS): { messages: Msg[]; dropped: number } {
  let kept = 0, held = 0, dropped = 0, full = false;
  const fit = (blocks: Block[]): Block[] | null => {
    let next: Block[] | null = null;
    for (let j = blocks.length - 1; j >= 0; j--) {
      const b = blocks[j];
      if (b?.type === "tool_result" && Array.isArray(b.content)) {
        const inner = fit(b.content);
        if (inner) (next ??= blocks.slice())[j] = { ...b, content: inner };
        continue;
      }
      const data = inlineData(b);
      if (data == null) continue;
      if (!full && (!kept || held + data.length <= cap)) { kept++; held += data.length; continue; }
      full = true;
      dropped++;
      (next ??= blocks.slice())[j] = { type: "text", text: `[${b.type === "image" ? "An image" : "A PDF"} that was here is left out: with the newer ones it's too large to show inline. Open it with view_file, or make the call again, if you need it.]` };
    }
    return next;
  };
  const out = messages.slice();
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "user" || typeof m.content === "string") continue;
    const next = fit(m.content as Block[]);
    if (next) out[i] = { ...m, content: next as any };
  }
  return { messages: dropped ? out : messages, dropped };
}

// ---------- Step 2: where to cut ----------
// The head is the first message (the task, with any earlier summary in it). The tail is the latest
// turns, about `tailTokens` of them, and always starts at an assistant message: so the tool
// results that answer it come with it, and the results before it go with the calls they answer.
// Returns the index the tail starts at, or null when there's no middle worth summarising.
export function tailStart(messages: Msg[], tailTokens: number, minTail = 4): number | null {
  if (messages.length < minTail + 3 || messages[0].role !== "user") return null;
  let at = messages.length, used = 0;
  while (at > 1) {
    const size = tokensOf([messages[at - 1]]);
    if (messages.length - at >= minTail && used + size > tailTokens) break;
    used += size;
    at--;
  }
  while (at < messages.length && messages[at].role !== "assistant") at++; // never begin on tool results whose calls were cut
  if (at >= messages.length || at < 3) return null; // nothing kept, or a middle of under two messages
  return at;
}

// The submit_plan and remember calls in a stretch of messages, each with its result, as pairs of
// messages that can stand where the stretch was.
export function keptPairs(middle: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (let i = 0; i < middle.length; i++) {
    const m = middle[i];
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    const uses = (m.content as Block[]).filter((b) => b.type === "tool_use" && KEPT_TOOLS.has(bare(b.name)));
    if (!uses.length) continue;
    const ids = new Set(uses.map((b) => String(b.id)));
    const next = middle[i + 1];
    const results = next?.role === "user" && Array.isArray(next.content) ? (next.content as Block[]).filter((b) => b.type === "tool_result" && ids.has(String(b.tool_use_id))) : [];
    const answered = new Set(results.map((b) => String(b.tool_use_id)));
    const calls = uses.filter((b) => answered.has(String(b.id)));
    if (calls.length) out.push({ role: "assistant", content: calls as any }, { role: "user", content: results as any });
  }
  return out;
}

// ---------- The summary ----------
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… [+${(s.length - n).toLocaleString()} characters]` : s);
// A stretch of the transcript as words, for the summariser. When it's too long, its start and its end are kept.
export function renderForSummary(messages: Msg[], max = 80_000): string {
  const lines: string[] = [];
  for (const m of messages) {
    for (const b of blocksOf(m)) {
      if (b.type === "text" && b.text?.trim() && !b.text.startsWith(SUMMARY_MARK)) lines.push(`${m.role === "assistant" ? "ASSISTANT" : "USER"}: ${clip(b.text.trim(), 3_000)}`);
      else if (b.type === "tool_use") lines.push(`CALL ${bare(b.name)}: ${clip(JSON.stringify(b.input ?? {}), 800)}`);
      else if (b.type === "tool_result") lines.push(`RESULT${b.is_error ? " (failed)" : ""}: ${clip(textOf(b.content).trim(), 1_000)}`);
    }
  }
  const text = lines.join("\n");
  return text.length > max ? `${text.slice(0, max * 0.35)}\n[…part of the transcript is left out here…]\n${text.slice(-max * 0.65)}` : text;
}

export const SUMMARY_SYSTEM = `You keep the working notes of an AI agent part-way through a long task. You're given the task, the notes so far (if any), and the next stretch of its transcript, which is about to be removed from its context. Write the notes it will carry on from.

Use exactly these sections, in this order, each as a "## " heading:
## Goal
## Constraints
## Progress
### Done
### In progress
### Blocked
## Key decisions
## Relevant files
## Next steps
## Critical context

Rules:
- If there are notes so far, update them: keep what still holds, move finished items to Done, add what's new. Don't start again.
- Be specific: exact file paths, commands, names, numbers, error messages, and what each finished step produced. The agent can't see the transcript again.
- Constraints: what the user asked for or ruled out, and limits the agent found. Critical context: anything that would be costly to rediscover.
- Write "None." under a section with nothing to say. No preamble, nothing after the last section. Under 900 words.`;

export const validSummary = (s: string) => SECTIONS.every((h) => new RegExp(`^##\\s+${h}\\b`, "mi").test(s));

// Put after a summary the model didn't get to finish. (One that didn't reach its last section isn't
// valid, and the notes put together from the transcript are used in its place.)
export const SUMMARY_CUT = "\n\n[These notes were cut off here, before they were finished. Look a thing up again rather than take it that nothing more was known.]";

// With no summariser: the same sections, filled from the transcript itself.
export function fallbackSummary(task: string, previous: string | null, middle: Msg[]): string {
  const calls: string[] = [], files = new Set<string>(), failed: string[] = [];
  const names = toolNames(middle);
  let lastSaid = "";
  for (const m of middle) {
    for (const b of blocksOf(m)) {
      if (b.type === "tool_use") {
        calls.push(`${bare(b.name)} ${clip(JSON.stringify(b.input ?? {}), 160)}`);
        for (const k of ["path", "file_path", "file"]) if (typeof b.input?.[k] === "string") files.add(b.input[k]);
      } else if (b.type === "tool_result" && b.is_error) failed.push(`${names.get(String(b.tool_use_id)) ?? "a call"}: ${clip(textOf(b.content).trim(), 200)}`);
      else if (b.type === "text" && m.role === "assistant" && b.text?.trim()) lastSaid = b.text.trim();
    }
  }
  const list = (items: string[], none = "None.") => (items.length ? items.map((i) => `- ${i}`).join("\n") : none);
  return [
    `## Goal\n${clip(task.trim(), 1_500) || "See the first message."}`,
    `## Constraints\nNot summarised (the summariser wasn't available): go by the task above.`,
    `## Progress\n### Done\n${previous ? `Earlier notes:\n${clip(previous, 6_000)}\n\nSince then, these calls were made (latest last):\n` : "These calls were made (latest last):\n"}${list(calls.slice(-30))}\n### In progress\n${lastSaid ? clip(lastSaid, 800) : "Unknown."}\n### Blocked\n${list(failed.slice(-5))}`,
    `## Key decisions\nNot summarised.`,
    `## Relevant files\n${list([...files].slice(-40))}`,
    `## Next steps\nCarry on from the latest messages below. Check the state of a file before changing it again.`,
    `## Critical context\nThis summary was put together without a model, from the list of calls: it has no detail of what they returned.`,
  ].join("\n\n");
}

// signal: fires when the summary is no longer waited for (it stalled, or Stop was pressed), so the
// request for it can be ended.
export type Summariser = (system: string, prompt: string, signal?: AbortSignal) => Promise<string>;
export type SpillSaver = (text: string, info: { tool: string; toolUseId: string }) => string | null;
export const SUMMARY_TIMEOUT_MS = 60_000;

export type Compacted = { messages: Msg[]; pruned: number; spilled: number; summarised: number; fallback: boolean; before: number; after: number };

const SPILL_PREVIEW_CHARS = 400;
const SPILL_PREVIEW_MARK = "\nPreview:\n";

const previewHead = (text: string): string => {
  const head = text.trimStart().slice(0, SPILL_PREVIEW_CHARS).trimEnd();
  return head ? `${SPILL_PREVIEW_MARK}${head}${text.length > SPILL_PREVIEW_CHARS ? "…" : ""}` : "";
};

const spillStub = (tool: string, chars: number, lines: number, path: string | null, preview = "") =>
  (path
    ? `${SPILLED}: ${tool || "a tool"} returned ${chars.toLocaleString()} characters (${lines.toLocaleString()} lines). ` +
      `All of it is saved at ${path}: page through it with read_file (offset and limit), or grep it for what you need.]`
    : `${SPILLED}: ${tool || "a tool"} returned ${chars.toLocaleString()} characters (${lines.toLocaleString()} lines), ` +
      `which couldn't be saved to a file. Make the call again with narrower scope if you need it.]`) + preview;

const stripPreview = (text: string): string => {
  const idx = text.indexOf(SPILL_PREVIEW_MARK);
  return idx >= 0 && text.startsWith(SPILLED) ? text.slice(0, idx) : text;
};

// ---------- Step 3: spill oversized recent tool results ----------
// When old-result pruning and summarising aren't enough (for instance, a short transcript or a
// parallel batch of huge recent results), spill oversized tool_result payloads into retrievable
// references (camp/spill/<who>__<id>.txt) while preserving every tool_use / tool_result pairing.
// Largest results go first (oldest first on ties), non-KEPT_TOOLS before KEPT_TOOLS, stopping as
// soon as the transcript fits `limit`.
export function spillToolResults(
  messages: Msg[],
  limit: number,
  o: { spill?: SpillSaver; spillAs?: string } = {},
): { messages: Msg[]; spilled: number } {
  let totalChars = 0, totalImages = 0;
  for (const m of messages) {
    const p = measurePart(m);
    totalChars += p.chars;
    totalImages += p.images;
  }
  const est = () => Math.ceil(totalChars / 4) + totalImages * 1_600;
  if (est() <= limit) return { messages, spilled: 0 };

  const names = toolNames(messages);
  const save: SpillSaver = o.spill ?? ((text) => saveSpill(text, o.spillAs ?? "tool"));

  type Cand = { msgIdx: number; blockIdx: number; tool: string; toolUseId: string; kept: boolean; textChars: number; images: number };
  const cands: Cand[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== "user" || typeof m.content === "string") continue;
    const arr = m.content as Block[];
    for (let j = 0; j < arr.length; j++) {
      const b = arr[j];
      if (b?.type !== "tool_result") continue;
      const toolUseId = String(b.tool_use_id);
      const tool = names.get(toolUseId) ?? "";
      const kept = KEPT_TOOLS.has(tool);
      const p = measurePart(b.content);
      cands.push({ msgIdx: i, blockIdx: j, tool, toolUseId, kept, textChars: p.chars, images: p.images });
    }
  }

  const out = messages.slice();
  const cloned = new Set<number>();
  const touch = (msgIdx: number): Block[] => {
    if (!cloned.has(msgIdx)) {
      out[msgIdx] = { ...out[msgIdx], content: (out[msgIdx].content as Block[]).slice() as any };
      cloned.add(msgIdx);
    }
    return out[msgIdx].content as Block[];
  };

  let spilled = 0;
  const spilledBlocks = new Set<string>();
  const keyOf = (c: Cand) => `${c.msgIdx}:${c.blockIdx}`;

  const spillTextFor = (c: Cand) => {
    const arr = (cloned.has(c.msgIdx) ? out[c.msgIdx].content : messages[c.msgIdx].content) as Block[];
    const b = arr[c.blockIdx];
    const oldPart = measurePart(b.content);
    let nextContent: unknown;
    const pickStub = (tool: string, chars: number, lines: number, path: string | null, raw: string, maxLen: number) => {
      const withHead = spillStub(tool, chars, lines, path, previewHead(raw));
      if (withHead.length < maxLen) return withHead;
      return spillStub(tool, chars, lines, path);
    };
    if (typeof b.content === "string") {
      if (b.content.startsWith(CLEARED) || b.content.startsWith(SPILLED)) return;
      const prev = existingSpill(b.content);
      const stub = prev
        ? pickStub(c.tool, prev.chars, prev.lines, prev.path, b.content, b.content.length)
        : pickStub(c.tool, b.content.length, b.content.split("\n").length, save(b.content, { tool: c.tool, toolUseId: c.toolUseId }), b.content, b.content.length);
      if (stub.length >= b.content.length) return;
      nextContent = stub;
    } else if (Array.isArray(b.content)) {
      const blocks = b.content as Block[];
      const textBlocks = blocks.filter((x) => x?.type === "text" && typeof x.text === "string");
      if (!textBlocks.length) return;
      if (textBlocks.length === 1 && (textBlocks[0].text.startsWith(CLEARED) || textBlocks[0].text.startsWith(SPILLED))) return;
      const otherBlocks = blocks.filter((x) => !(x?.type === "text" && typeof x.text === "string"));
      const joined = textBlocks.map((x) => x.text as string).join("\n\n");
      const prev = textBlocks.length === 1 ? existingSpill(joined) : null;
      const stub = prev
        ? pickStub(c.tool, prev.chars, prev.lines, prev.path, joined, oldPart.chars)
        : pickStub(c.tool, joined.length, joined.split("\n").length, save(joined, { tool: c.tool, toolUseId: c.toolUseId }), joined, oldPart.chars);
      nextContent = otherBlocks.length ? [{ type: "text", text: stub }, ...otherBlocks] : stub;
      if (measurePart(nextContent).chars >= oldPart.chars) return;
    } else {
      return;
    }
    const newPart = measurePart(nextContent);
    touch(c.msgIdx)[c.blockIdx] = { ...b, content: nextContent };
    totalChars += newPart.chars - oldPart.chars;
    totalImages += newPart.images - oldPart.images;
    if (!spilledBlocks.has(keyOf(c))) { spilledBlocks.add(keyOf(c)); spilled++; }
  };

  const stripPreviewFor = (c: Cand) => {
    const arr = (cloned.has(c.msgIdx) ? out[c.msgIdx].content : messages[c.msgIdx].content) as Block[];
    const b = arr[c.blockIdx];
    const oldPart = measurePart(b.content);
    let nextContent: unknown;
    if (typeof b.content === "string") {
      const bareStub = stripPreview(b.content);
      if (bareStub === b.content) return;
      nextContent = bareStub;
    } else if (Array.isArray(b.content)) {
      let changed = false;
      const mapped = (b.content as Block[]).map((x) => {
        if (x?.type === "text" && typeof x.text === "string") {
          const bareStub = stripPreview(x.text);
          if (bareStub !== x.text) { changed = true; return { ...x, text: bareStub }; }
        }
        return x;
      });
      if (!changed) return;
      nextContent = mapped;
    } else {
      return;
    }
    const newPart = measurePart(nextContent);
    touch(c.msgIdx)[c.blockIdx] = { ...b, content: nextContent };
    totalChars += newPart.chars - oldPart.chars;
    totalImages += newPart.images - oldPart.images;
    if (!spilledBlocks.has(keyOf(c))) { spilledBlocks.add(keyOf(c)); spilled++; }
  };

  const spillMediaFor = (c: Cand) => {
    const arr = (cloned.has(c.msgIdx) ? out[c.msgIdx].content : messages[c.msgIdx].content) as Block[];
    const b = arr[c.blockIdx];
    if (!Array.isArray(b.content)) return;
    const blocks = b.content as Block[];
    if (!blocks.some((x) => x?.type === "image" || x?.type === "document")) return;
    const oldPart = measurePart(b.content);
    const replaced = blocks.map((x) =>
      x?.type === "image" || x?.type === "document"
        ? { type: "text", text: `${SPILLED}: an ${x.type} from ${c.tool || "a tool"} was omitted to save context. Make the call again if you need it.]` }
        : x
    );
    const newPart = measurePart(replaced);
    if (Math.ceil(newPart.chars / 4) + newPart.images * 1_600 >= Math.ceil(oldPart.chars / 4) + oldPart.images * 1_600) return;
    touch(c.msgIdx)[c.blockIdx] = { ...b, content: replaced };
    totalChars += newPart.chars - oldPart.chars;
    totalImages += newPart.images - oldPart.images;
    if (!spilledBlocks.has(keyOf(c))) { spilledBlocks.add(keyOf(c)); spilled++; }
  };

  for (const allowKept of [false, true]) {
    if (est() <= limit) break;
    const group = cands.filter((c) => c.kept === allowKept);
    const bySize = group.slice().sort((a, b) => (b.textChars - a.textChars) || (a.msgIdx - b.msgIdx) || (a.blockIdx - b.blockIdx));
    for (const c of bySize) {
      if (est() <= limit) break;
      if (c.textChars > 0) spillTextFor(c);
    }
    // If many spilled previews together still exceed a very tight budget, strip their head previews
    // (keeping the path) before dropping media or touching KEPT_TOOLS.
    if (est() > limit) {
      for (const c of bySize) {
        if (est() <= limit) break;
        stripPreviewFor(c);
      }
    }
    if (est() <= limit) break;
    for (const c of group) {
      if (est() <= limit) break;
      if (c.images > 0) spillMediaFor(c);
    }
  }

  return { messages: spilled ? out : messages, spilled };
}

const stopped = () => Object.assign(new Error("Stopped while the conversation was being made smaller."), { name: "AbortError" });

// The transcript, made to fit. `limit`: the size (in estimated tokens, messages only) to get under.
// Returns null when nothing could be made smaller. keep: what the folders' PreCompact hooks
// (hooks.service.ts) asked to be kept, given to the summariser with the transcript.
// signal: the run's Stop. Once it fires nothing more is waited for and compact fails, whatever it
// had made by then: a stopped run keeps its transcript as it was (the list given is never changed).
export async function compact(
  messages: Msg[],
  o: { limit: number; summarise: Summariser; timeoutMs?: number; keepResults?: number; keep?: string | null; spill?: SpillSaver; spillAs?: string; signal?: AbortSignal },
): Promise<Compacted | null> {
  if (o.signal?.aborted) throw stopped();
  const before = tokensOf(messages);
  const step1 = pruneToolResults(messages, { keep: o.keepResults });
  let next = step1.messages;
  let after = step1.cleared ? tokensOf(next) : before;
  let summarised = 0, fallback = false, spilled = 0;

  // Enough room made without a model: leave it there.
  if (after <= o.limit * 0.8) {
    return step1.cleared ? { messages: next, pruned: step1.cleared, spilled: 0, summarised: 0, fallback: false, before, after } : null;
  }

  const summariseCut = async (list: Msg[], cut: number) => {
    const head = list[0], middle = list.slice(1, cut), tail = list.slice(cut);
    const headBlocks = blocksOf(head);
    const previous = headBlocks.find((b) => b.type === "text" && String(b.text).startsWith(SUMMARY_MARK))?.text.slice(SUMMARY_HEAD.length).trim() ?? null;
    const taskBlocks = headBlocks.filter((b) => !(b.type === "text" && String(b.text).startsWith(SUMMARY_MARK)));
    const task = taskBlocks.map((b) => (b.type === "text" ? b.text : "")).join("\n").trim();
    const prompt = `# The task\n${clip(task, 6_000)}\n\n# Notes so far\n${previous ?? "None yet."}\n\n# The stretch of transcript being removed\n${renderForSummary(middle)}` +
      (o.keep ? `\n\n# Also keep (from the project's PreCompact hooks)\nPut what matters of this into the notes, under Critical context:\n${clip(o.keep, 8_000)}` : "");

    let summary = "", usedFallback = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The request is ended as soon as its answer isn't waited for: it stalled, or Stop was pressed.
    const asking = new AbortController();
    const onStop = () => asking.abort();
    try {
      if (currentPlan()) throw new Error("Local compaction only");
      o.signal?.addEventListener("abort", onStop, { once: true });
      summary = (await Promise.race([
        o.summarise(SUMMARY_SYSTEM, prompt, asking.signal),
        new Promise<string>((_, no) => {
          timer = setTimeout(() => no(new Error("the summariser stalled")), o.timeoutMs ?? SUMMARY_TIMEOUT_MS);
          asking.signal.addEventListener("abort", () => no(stopped()), { once: true });
        }),
      ])).trim();
    } catch { summary = ""; }
    finally { clearTimeout(timer); o.signal?.removeEventListener("abort", onStop); asking.abort(); }
    // Stopped: not the notes put together without a model in the summary's place.
    if (o.signal?.aborted) throw stopped();
    if (!validSummary(summary)) {
      summary = fallbackSummary(task, previous, middle) + (o.keep ? `\n\nFrom the project's PreCompact hooks:\n${clip(o.keep, 4_000)}` : "");
      usedFallback = true;
    }

    const built: Msg[] = [
      { role: "user", content: [...taskBlocks, { type: "text", text: `${SUMMARY_HEAD}\n\n${summary}` }] as any },
      ...keptPairs(middle),
      ...tail,
    ];
    return { built, count: middle.length, usedFallback };
  };

  const cut = tailStart(next, Math.max(2_000, Math.floor(o.limit * 0.3)));
  if (cut != null) {
    const res = await summariseCut(next, cut);
    next = res.built;
    summarised = res.count;
    fallback = res.usedFallback;
    after = tokensOf(next);
  }

  // Step 3: if still over the limit (e.g. short transcript or oversized recent tool results in the
  // kept tail), spill oversized tool results into retrievable references so the request fits.
  if (after > o.limit) {
    const step3 = spillToolResults(next, o.limit, { spill: o.spill, spillAs: o.spillAs });
    if (step3.spilled) {
      next = step3.messages;
      spilled += step3.spilled;
      after = tokensOf(next);
    }
  }

  // If a short 5–6 message transcript is still over budget after spilling tool results, allow a
  // tighter tail (one latest turn) so the middle can still be summarised.
  if (after > o.limit && summarised === 0) {
    const tightCut = tailStart(next, Math.max(500, Math.floor(o.limit * 0.2)), 2);
    if (tightCut != null) {
      const res = await summariseCut(next, tightCut);
      next = res.built;
      summarised = res.count;
      fallback = res.usedFallback;
      after = tokensOf(next);
      if (after > o.limit) {
        const step3b = spillToolResults(next, o.limit, { spill: o.spill, spillAs: o.spillAs });
        if (step3b.spilled) {
          next = step3b.messages;
          spilled += step3b.spilled;
          after = tokensOf(next);
        }
      }
    }
  }

  if (!step1.cleared && !summarised && !spilled) return null;
  return { messages: next, pruned: step1.cleared, spilled, summarised, fallback, before, after };
}
