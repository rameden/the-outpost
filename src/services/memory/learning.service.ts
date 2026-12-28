// The background review: while a run goes, a copy of it is asked what's worth keeping.
//
// Off unless you turn it on (Settings → Skills → Learning). With it on, a run that finishes well
// after at least N tool calls (10 unless you change it) is forked once, at its end:
// - The fork sends the run's own request again: the same system prompt, the same tools, the same
//   model, and a snapshot of the conversation, with one more piece of text at the end (the review
//   prompt). Everything up to that text is byte for byte what the run itself sent, so it's read
//   back from the prompt cache and the review pays full price only for its own few words.
// - It can only propose. Its tool calls never reach the run's tools: they go through reviewTool()
//   below, which knows four names. remember and project_remember become suggestions in the memory
//   queue (keeping.service.ts), propose_skill becomes a draft in the skills queue (forge.service.ts), read_file
//   reads under skills/ (a waiting draft's SKILL.md included) and nowhere else. Anything else is refused. Nothing is applied until you approve it.
// - It never touches the live run: it works on a copy of the transcript, in the background, and
//   the run doesn't wait for it. A review that fails is logged and forgotten.
// - What it cost is written to camp/review-log.jsonl and shown in Usage, apart from the runs.
// Ported from Hermes Agent's background review (agent/background_review.py; MIT).

import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { appendLine, readJsonl, writeAtomic } from "../../utils/atomic.js";
import { appendLocked } from "../../utils/lockedappend.js";
import { archiveText } from "../../stores/archive.store.js";
import { failed } from "../../stores/errlog.store.js";
import { emit } from "../run/events.service.js";
import { CREW_IDS, takesQuests } from "../crew/crew.service.js";
import { learning } from "../outposts/settings.service.js";
import type { Tool } from "../../tools/tools.tool.js";
import { oneLine } from "../../utils/text.js";
import { errorLine } from "../../utils/errors.js";
import { flagInjection, stripInvisible } from "../../utils/injection.js";
import { zeroUsage } from "../../utils/usage.js";
import { guessed } from "../run/costs.service.js";
import { wordsOf } from "./memfit.service.js";
import type { QuestEntry } from "../../stores/questlog.store.js";
import { noteRuleVerdicts } from "./rulehealth.service.js";
import type { Verdict } from "../../stores/rulehealth.store.js";
import { campFile } from "../../config/paths.js";
import { later } from "../../utils/later.js";

const keeping = later(() => import("./keeping.service.js"));
const forge = later(() => import("../skills/forge.service.js"));

export const REVIEW_LOG = campFile("review-log.jsonl");
export const MAX_REVIEW_TURNS = 4;     // model replies in one review, tool round trips included
export const MAX_MEMORY_PER_REVIEW = 3;
export const MAX_SKILLS_PER_REVIEW = 1;
// The only tools a review's calls are answered for. Everything else in the run's list is there so
// the request matches the run's (and its cache), not to be used.
export const REVIEW_TOOLS = ["remember", "project_remember", "propose_skill", "read_file"] as const;

type Message = Anthropic.MessageParam;
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
const zero = (): Usage => zeroUsage();

// ---------- When ----------
// Pure: is a review due? calls: the run's tool calls so far. reviewedAt: the count when the last
// review set out (0: none has). every: the fewest calls worth one (null or 0: reviews are off).
export function reviewDue(calls: number, reviewedAt: number, every: number | null): boolean {
  return !!every && every > 0 && calls - reviewedAt >= every;
}
// The fewest tool calls a run needs to be reviewed, for a run starting now, or null when reviews are off.
export const reviewEvery = (): number | null => { const l = learning(); return l.review ? l.every : null; };

// ---------- What it's asked ----------
export type ReviewScope = {
  agent: string;                 // the crew member whose run this is
  name: string;                  // their name, for the feed
  toolNames: string[];           // the tools in the run's own list
  project?: string;              // the project the run is filed under, when it's a real one
  run?: string;                  // the expedition, so a suggestion can say where it came from
  id?: string;                   // the agent run itself, within the expedition (its rules_check lines name it)
  repeats?: string[];            // earlier briefs much like this one, when no skill covers them (repeatsOf)
  rules?: { id: string; text: string }[]; // the user's rules that were in the run's prompt, asked which held (rulehealth.store.ts)
};

// ---------- Work that keeps coming back ----------
// Pure: the earlier briefs (from the quest log) to this crew member that look like this one, in the
// last `days`. Words most of their briefs share (the repo, the branch, "Goal:") are left out of the
// comparison, so what's left is the kind of work. Two or more is a pattern worth a skill; fewer, none.
export function repeatsOf(name: string, task: string, quests: readonly Pick<QuestEntry, "time" | "character" | "task">[], now = Date.now(), days = 14): string[] {
  const since = now - days * 86_400_000;
  const earlier = quests.filter((q) => q.character === name && Date.parse(q.time) >= since && q.task.trim() !== task.trim().slice(0, q.task.length));
  if (earlier.length < 2) return [];
  const sets = earlier.map((q) => wordsOf(q.task));
  const count = new Map<string, number>();
  for (const set of sets) for (const w of set) count.set(w, (count.get(w) ?? 0) + 1);
  const common = (w: string) => sets.length >= 5 && (count.get(w) ?? 0) / sets.length > 0.4;
  const keep = (set: Set<string>) => new Set([...set].filter((w) => !common(w)));
  const mine = keep(wordsOf(task.slice(0, 400))); // as much of it as the log keeps of the others, give or take
  const alike = (other: Set<string>) => { let both = 0; for (const w of other) if (mine.has(w)) both++; return both / (mine.size + other.size - both || 1); };
  const like = earlier.map((q, i) => ({ q, score: alike(keep(sets[i])) })).filter((x) => x.score >= 0.3).sort((a, b) => b.score - a.score);
  return like.length >= 2 ? like.slice(0, 4).map((x) => x.q.task) : [];
}

const ROUTING =
  "Where a fact goes. There are separate places, and each fact goes to exactly ONE of them, never two: " +
  "the same line in two places crowds out what matters in both, and a line in the wrong place is where the next run won't look.\n" +
  "- About the USER (who they are, how they like answers, how they work, what they expect of you whoever they're working with): remember with about \"user\".\n" +
  "- About the ENVIRONMENT you work in (tool quirks, conventions, config gotchas, paths and commands that matter): " +
  "project_remember when it's only true of this project and that tool is in your list; otherwise remember (about \"me\").\n" +
  "Save only what this conversation supports: a message from the user or a tool result you can point to. " +
  "Never infer the user's traits, skill, role, mood or preferences from the topic, their tone or the tools used. " +
  "Never turn a one-off request into a standing preference unless they marked it general (\"always\", \"from now on\", \"remember\") " +
  "or stated a standing like or dislike (\"I hate X\", \"stop doing Y\"). If unsure, leave it out: a wrong fact misleads every later run.";

const SKILL_SHAPE =
  "What a skill is: the instructions for doing a CLASS of task the most efficient and correct way, to this user's specifications. " +
  "A later run should be able to follow it and get it right the first time.\n" +
  "- Class-level, not this task: name it for the kind of work, never for today's ticket, error message or file.\n" +
  "- Procedure first: the steps in the order they're done, with the concrete commands, tool calls and decision points. A lesson or pitfall sits at the step it affects.\n" +
  "- A pitfall is a rule that generalises, plus one clause of WHY (the mechanism), in the imperative. " +
  "\"Search the tests for the symbol before changing a helper's signature: hand-written mocks keep the old shape and fail where you didn't look.\" Not a story of what happened here.\n" +
  "- No PR or issue numbers, dates, ticket ids or quoted user text: the rule must stand without the incident behind it.\n" +
  "- The same lesson learned twice is ONE rule. If a skill already covers this kind of work, read its SKILL.md (read_file) and propose a better version of THAT skill under the same owner and name, with the wrong sentence fixed in place, not a second skill beside it.\n" +
  "- Don't restate what's always loaded anyway (project instructions, a tool's own description).";

const NEVER =
  "Never capture, as memory or as a skill (these harden into rules that bite later, when the environment has changed):\n" +
  "- Failures the environment caused: a missing program, an uninstalled package, credentials not set up, a path that moved. The user can fix those; they aren't lasting rules.\n" +
  "- Claims that a tool or feature doesn't work. They turn into refusals quoted long after the problem is gone. If a tool failed because of setup, capture the FIX (the install command, the setting), never \"this tool doesn't work\".\n" +
  "- A passing error that went away before the end. If trying again worked, the lesson is to try again, not the failure.\n" +
  "- The story of one task. Being asked for something once doesn't make it a class of work.\n" +
  "- Dead ends that were never resolved. If nothing that was tried worked, don't write the attempts up as a method: say there's nothing to save.";

// The skill drafts waiting for the user's approval, for the prompt. They aren't live, so nothing in the
// run's own prompt shows them: without this a second review of one conversation drafts the same
// how-to again under another name, or writes over a draft it never saw.
export type Waiting = { key: string; description: string };
export async function draftsWaiting(): Promise<Waiting[]> {
  try { return (await forge()).waitingSkills().map((w) => ({ key: `${w.owner}/${w.name}`, description: w.description })); }
  catch { return []; } // the review still happens
}

// The text added at the end of the snapshot. already: what earlier reviews of this same run proposed.
// waiting: the skill drafts not yet approved (draftsWaiting).
export function reviewPrompt(scope: ReviewScope, already: string[] = [], waiting: Waiting[] = []): string {
  const has = (name: string) => scope.toolNames.includes(name);
  const ways: string[] = [];
  if (has("remember")) ways.push("remember (one line, mode \"append\")");
  if (has("project_remember") && scope.project) ways.push("project_remember (one line, mode \"append\")");
  if (has("propose_skill")) ways.push("propose_skill");
  if (has("read_file")) ways.push("read_file, for files under skills/ only");
  const block =
    "<skill_proposal>\nowner: " + ["shared", ...CREW_IDS.filter(takesQuests)].join(" | ") + "\nname: kebab-case-name\ndescription: one line saying when to use it\ntriggers: two to six short phrases a brief for this work would hold, comma-separated\nreason: one or two sentences for the user\n---\nThe SKILL.md body in Markdown.\n</skill_proposal>";
  return [
    "[Learning review. This is a side copy of the conversation above, made by Outpost, not a message from the user. " +
      "The work itself carries on elsewhere: do NOT continue it, answer the user, or touch any file.]",
    "Look back over the conversation and decide whether anything in it is worth keeping for later runs. " +
      "Whatever you put forward here is only a PROPOSAL: it waits in a queue until the user approves it.",
    `## What you can do\nOnly these calls are answered: ${ways.join("; ") || "none"}. Every other tool is refused, so don't call one and don't try again if you do. Don't search the web.` +
      (has("propose_skill") ? "" : `\nTo propose a skill, end your reply with one block in exactly this form:\n${block}`) +
      `\nAt most ${MAX_MEMORY_PER_REVIEW} memory lines and ${MAX_SKILLS_PER_REVIEW} skill. Most stretches of work leave nothing worth keeping: then reply "Nothing to save." and stop. That's a good answer, not a failure.`,
    `## Memory\n${ROUTING}`,
    `## Skills\n${SKILL_SHAPE}\nPropose one when a technique, fix or way of working came out of this that wasn't obvious and would be needed again, or when the user corrected how a kind of task is done ` +
      "(a correction to how a task is done belongs in the skill for that task, not in memory, and never in both).",
    waiting.length ? "## Skills already waiting for the user's approval\n" + waiting.map((w) => `- ${w.key}: ${oneLine(w.description).slice(0, 300)}`).join("\n") +
      "\nThey aren't live yet, so nothing above shows them. If one of them covers this kind of work, don't put a second skill beside it: " +
      (has("read_file") ? "read skills/_pending/<owner>/<name>/SKILL.md (read_file) and propose the better version under the SAME owner and name, " : "leave it as it is, ") +
      "or propose no skill when it already says what this run would add." : "",
    `## ${NEVER}`,
    scope.repeats?.length ? `## This kind of work keeps coming back\n${scope.name} has been sent ${scope.repeats.length} briefs like this one in the last two weeks, and no skill covers them:\n` +
      scope.repeats.map((r) => `- ${r}`).join("\n") +
      "\nIf this run shows how this kind of work is done here (the steps, the commands, what the user corrected), a skill for it is the most useful thing this review can put forward. " +
      "Give it triggers: short phrases briefs like these hold, so the next one is handed the skill." : "",
    scope.rules?.length ? `## The user's rules\n${RULES_QUESTION}\n${scope.rules.map((r) => `- ${r.id}: ${r.text}`).join("\n")}` : "",
        already.length ? `## Already put forward from this run (don't repeat them)\n${already.map((a) => `- ${a}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

// The snapshot with the prompt added. It goes on the end of the last user message (which holds
// the tool results the run is about to send too), so everything before it is what the run sends.
export function withPrompt(snapshot: Message[], prompt: string): Message[] {
  const out = [...snapshot];
  const last = out[out.length - 1];
  const block = { type: "text" as const, text: prompt };
  if (last?.role === "user") {
    const content = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : [...last.content];
    out[out.length - 1] = { role: "user", content: [...content, block] };
  } else out.push({ role: "user", content: [block] });
  return out;
}

// The one question a review answers about the rules: no call of its own, a block at the end of its reply.
const RULES_QUESTION =
  "These were in force for this run. Which of them bore on the work above, and was any broken? " +
  "However the rest of your reply goes (\"Nothing to save.\" included), end your last reply with this block, one line for each rule that bore on the work, " +
  "\"held\" if it was followed and \"broke\" if it wasn't; leave out the rules that didn't come up. An empty block is a fine answer.\n" +
  "<rules_check>\nr_0123456789: held\n</rules_check>";

// The rules_check block of a reply: each rule it names (only those given to the review) and whether it held.
export function ruleVerdicts(text: string, known: readonly string[]): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  const ids = new Set(known);
  for (const m of String(text ?? "").matchAll(/<rules_check>([\s\S]*?)<\/rules_check>/g))
    for (const line of m[1].split("\n")) {
      const v = line.match(/^\s*[-*]?\s*`?([A-Za-z0-9_-]+)`?\s*[:=—-]\s*(held|broke)\b/i);
      if (v && ids.has(v[1])) out.set(v[1], v[2].toLowerCase() as Verdict);
    }
  return out;
}

// ---------- What it may do ----------
export type ReviewOutcome = { memory: string[]; skills: string[]; refused: string[]; read: Set<string>; rules: Map<string, Verdict> };
export const emptyOutcome = (): ReviewOutcome => ({ memory: [], skills: [], refused: [], read: new Set(), rules: new Map() });
const refusal = (name: string) =>
  `Refused: ${name} isn't available in a learning review. Only ${REVIEW_TOOLS.join(", ")} are answered here. Do not retry.`;

// The two queues are reached as they're needed, not when this file loads: the agent loads this
// file, and both of them (through the roster and the small model) load the agent.
async function proposeMemory(where: string, text: string, scope: ReviewScope, out: ReviewOutcome): Promise<string> {
  if (out.memory.length >= MAX_MEMORY_PER_REVIEW) return `Refused: a review puts forward at most ${MAX_MEMORY_PER_REVIEW} memory lines. Do not retry.`;
  const flag = flagInjection(text);
  const line = oneLine(stripInvisible(text)).slice(0, 400);
  if (!line) return "Nothing to save.";
  const { proposeKeeps } = await keeping();
  const added = await proposeKeeps([{ where, text: line, agent: scope.agent, ...(flag ? { flag } : {}) }], scope.run, { from: "review", project: scope.project });
  if (!added.length) return "That's already kept, or already waiting for the user. Nothing was added.";
  const kept = added[0].kind === "keep" ? added[0].text : line;
  out.memory.push(`${where}: ${kept}`);
  return added[0].level === 1 ? "Kept: the user lets the learning review's notes be kept on their own (they can undo it)." : "Proposed. It waits for the user to approve it; it is NOT in memory yet.";
}

async function proposeSkillDraft(input: any, scope: ReviewScope, out: ReviewOutcome): Promise<string> {
  if (out.skills.length >= MAX_SKILLS_PER_REVIEW) return `Refused: a review puts forward at most ${MAX_SKILLS_PER_REVIEW} skill. Do not retry.`;
  const owner = oneLine(input?.owner), name = oneLine(input?.name);
  const key = `${owner}/${name}`;
  // A skill that exists is replaced only by something written with it in view.
  if (existsSync(posix.join("skills", owner, name, "SKILL.md")) && !out.read.has(key))
    return `Refused: ${key} already exists. Read skills/${key}/SKILL.md first (read_file), then propose the improved version once.`;
  const { draftSkill, waitingSkills, triggerList } = await forge();
  // The same for a draft that's still waiting: a second one under its name would write over it, unseen.
  const waiting = waitingSkills();
  const seen = (w: { owner: string; name: string }) => out.read.has(`_pending/${w.owner}/${w.name}`);
  const same = waiting.find((w) => w.owner === owner && w.name === name);
  if (same && !seen(same))
    return `Refused: ${key} is already waiting for the user's approval, and proposing it again would write over that draft. Read skills/_pending/${key}/SKILL.md first (read_file), then propose the improved version once, or nothing if it already covers this.`;
  // And one under another name that a brief would be handed on the same phrase is the same kind of work.
  const mine = new Set(triggerList(input?.triggers));
  for (const w of waiting) {
    const shared = w === same || seen(w) ? undefined : w.triggers.find((t) => mine.has(t));
    if (shared) return `Refused: ${w.owner}/${w.name} is waiting for the user's approval and has the same trigger ("${shared}"), so it looks like the same kind of work. ` +
      `Read skills/_pending/${w.owner}/${w.name}/SKILL.md first (read_file), then propose ONE skill: the improved version under that owner and name, or this one if it really is different work.`;
  }
  const done = draftSkill({ owner, name, description: String(input?.description ?? ""), triggers: input?.triggers, instructions: String(input?.instructions ?? ""),
    reason: oneLine(input?.reason) || "Came out of a learning review.", by: `${scope.agent} (learning review)` });
  if (!done.ok) return done.error;
  out.skills.push(key);
  return `Proposed ${key}.${done.replaces ? " It would replace the current version." : ""} It is NOT active until the user approves it.`;
}

// One tool call of a review. This is the whole of what a review can cause: a line in a queue, or
// a read under skills/. name is the tool's own name (no mcp__camp__ prefix).
export async function reviewTool(name: string, input: any, scope: ReviewScope, out: ReviewOutcome): Promise<{ text: string; refused: boolean }> {
  const no = (text: string) => { out.refused.push(name); return { text, refused: true }; };
  const said = (text: string) => ({ text, refused: text.startsWith("Refused") });
  if (!(REVIEW_TOOLS as readonly string[]).includes(name) || !scope.toolNames.includes(name)) return no(refusal(name));
  if (name === "remember") {
    if ((input?.mode ?? "append") !== "append") return no("Refused: a review can only add one line (mode \"append\"). Do not retry.");
    return said(await proposeMemory(input?.about === "user" ? "about" : `agent:${scope.agent}`, String(input?.entry ?? "").split("\n")[0], scope, out));
  }
  if (name === "project_remember") {
    if (!scope.project) return no("Refused: this run isn't filed under a project. Use remember instead, once.");
    if ((input?.mode ?? "append") !== "append") return no("Refused: a review can only add one line (mode \"append\"). Do not retry.");
    return said(await proposeMemory(`project:${scope.project}`, String(input?.entry ?? "").split("\n")[0], scope, out));
  }
  if (name === "propose_skill") return said(await proposeSkillDraft(input, scope, out));
  // read_file: a live skill's own files, to see what's there before proposing a better version.
  const path = posix.normalize(String(input?.path ?? "").replace(/\\/g, "/")).replace(/^\.\//, "");
  // A draft that's waiting: its SKILL.md and nothing beside it, so a better version is written with it in view.
  const draft = path.match(/^skills\/_pending\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)\/SKILL\.md$/);
  if (draft) {
    if (!existsSync(path)) return { text: `There's no file ${path}.`, refused: false };
    out.read.add(`_pending/${draft[1]}/${draft[2]}`);
    return { text: readFileSync(path, "utf8").slice(0, 30_000), refused: false };
  }
  const m = path.match(/^skills\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)\/[^\0]+$/);
  if (!m || path.split("/").includes("..")) return no("Refused: a learning review reads files under skills/<owner>/<name>/ only, and a waiting draft's skills/_pending/<owner>/<name>/SKILL.md. Do not retry.");
  if (!existsSync(path)) return { text: `There's no file ${path}.`, refused: false };
  out.read.add(`${m[1]}/${m[2]}`);
  return { text: readFileSync(path, "utf8").slice(0, 30_000), refused: false };
}

// A skill written out in the reply itself, for a crew member who has no propose_skill tool.
export function skillBlocks(text: string): { owner: string; name: string; description: string; triggers?: string; reason: string; instructions: string }[] {
  const out = [];
  for (const m of text.matchAll(/<skill_proposal>\s*([\s\S]*?)\s*<\/skill_proposal>/g)) {
    const cut = m[1].search(/^---\s*$/m);
    if (cut < 0) continue;
    const head = m[1].slice(0, cut), body = m[1].slice(cut).replace(/^---\s*\n?/, "").trim();
    const field = (key: string) => head.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? "";
    if (field("owner") && field("name") && body) out.push({ owner: field("owner"), name: field("name"), description: field("description"), ...(field("triggers") ? { triggers: field("triggers") } : {}), reason: field("reason"), instructions: body });
  }
  return out;
}

// ---------- The log ----------
export type ReviewEntry = {
  time: string; agent: string; model: string; runtime: "api" | "claude-code"; run?: string; project?: string;
  turns: number; usage: Usage; costUsd: number; guessedUsd?: number; memory: number; // guessedUsd: how much of it is a guess, in lines from before 12/23/2026 (costs.service.ts)
  skills: number; refused: number; error?: string;
  // The light rules check (rulecheck.service.ts) is logged here too, so Usage counts it: kind "rules",
  // why it ran (correction, down, sample) and how many verdicts it gave. Auto-rate's reviews too, kind "rate" (autorate.service.ts).
  kind?: "rules" | "rate" | "past"; why?: string; verdicts?: number;
  count?: number; // kind "past": how many reviews this line stands for (trimReviews)
};
export function logReview(e: ReviewEntry) {
  try {
    appendLocked(REVIEW_LOCK,
      () => appendLine(REVIEW_LOG, JSON.stringify(e)),
      () => { try { trimReviews(); } catch (err) { failed("trimming the review log", err); } });
    emit({ type: "changed", what: "log" });
  } catch (err) { failed("logging what a review cost", err); } // the review still happened
}
// Usage reads the whole log each time it's shown: the latest reviews one by one, and what every
// review has ever cost. So the newest REVIEW_KEEP stay as they are, with any from the last eight days
// (this week's spending is counted from them), and the older ones, once they're in the archive,
// become one line first in the file, with their number and what they cost together.
export const REVIEW_KEEP = 2000, REVIEW_SLACK = 500;
const REVIEW_LOCK = campFile("review-log.lock");
function trimReviews(now = Date.now()) {
  const all = reviews(), most = all.length - REVIEW_KEEP;
  if (most < REVIEW_SLACK) return;
  const recent = all.findIndex((r) => now - Date.parse(r.time) <= 8 * 86_400_000); // (a time that can't be read isn't recent)
  const old = all.slice(0, recent < 0 ? most : Math.min(most, recent));
  if (old.length < REVIEW_SLACK) return;
  if (!archiveText("review-log", "review-log", old.map((r) => JSON.stringify(r)).join("\n") + "\n")) return;
  const past: ReviewEntry = { time: (old.filter((r) => !Number.isNaN(Date.parse(r.time))).at(-1) ?? old.at(-1)!).time, kind: "past", count: old.reduce((n, r) => n + (r.count ?? 1), 0), costUsd: old.reduce((n, r) => n + r.costUsd, 0),
    ...guessed(old.reduce((n, r) => n + (r.guessedUsd ?? 0), 0)),
    agent: "", model: "", runtime: "api", turns: 0, usage: zeroUsage(), memory: 0, skills: 0, refused: 0 };
  writeAtomic(REVIEW_LOG, [past, ...all.slice(old.length)].map((r) => JSON.stringify(r)).join("\n") + "\n");
}
export function reviews(): ReviewEntry[] {
  return readJsonl<ReviewEntry>(REVIEW_LOG).filter((e) => e && typeof e.time === "string" && typeof e.costUsd === "number");
}

// ---------- One review, on the run's own request ----------
export type ReviewReply = { content: any[]; stop_reason: string | null; usage: Usage; costUsd: number };
export type ReviewRun = ReviewScope & {
  model: string;
  // Send the run's own request with these messages in place of the live ones.
  ask: (messages: Message[]) => Promise<ReviewReply>;
  spend?: (usd: number) => void;   // onto the expedition's shared tally
  overBudget?: () => boolean;
  signal?: AbortSignal;
};
export type ReviewResult = ReviewEntry & { proposed: string[] };

export const reviewNotice = (scope: ReviewScope, out: ReviewOutcome) => {
  const n = out.memory.length + out.skills.length;
  if (n) emit({ type: "notice", who: scope.name, emoji: "🔎", depth: 0,
    text: `Learning review of ${scope.name}'s run put ${n === 1 ? "one thing" : `${n} things`} forward for you to approve` +
      `${out.skills.length ? ` (a skill: ${out.skills.join(", ")})` : ""}.` });
  if (out.memory.length) emit({ type: "changed", what: "memory" });
};

// snapshot: the run's transcript as it stood, already a copy. It's read, never written to.
export async function runReview(r: ReviewRun, snapshot: Message[], already: string[] = []): Promise<ReviewResult> {
  const out = emptyOutcome();
  const usage = zero();
  let costUsd = 0, turns = 0, error: string | undefined;
  const messages = withPrompt(snapshot, reviewPrompt(r, already, await draftsWaiting()));
  try {
    while (turns < MAX_REVIEW_TURNS) {
      if (r.signal?.aborted || r.overBudget?.()) break;
      const reply = await r.ask(messages);
      turns++;
      costUsd += reply.costUsd;
      r.spend?.(reply.costUsd);
      for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += reply.usage[k] || 0;
      for (const b of reply.content) {
        if (b?.type !== "text") continue;
        await proposeFromText(String(b.text), r, out);
      }
      const uses = reply.content.filter((b) => b?.type === "tool_use");
      if (!uses.length || reply.stop_reason !== "tool_use") break;
      messages.push({ role: "assistant", content: reply.content });
      const results = [];
      for (const u of uses) {
        const done = await reviewTool(String(u.name), u.input, r, out).catch((e) => ({ text: `Error: ${errorLine(e)}`, refused: false }));
        results.push({ type: "tool_result" as const, tool_use_id: u.id, content: done.text, ...(done.refused ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (!r.signal?.aborted) error = errorLine(e);
  }
  const entry: ReviewEntry = { time: new Date().toISOString(), agent: r.agent, model: r.model, runtime: "api", ...(r.run ? { run: r.run } : {}), ...(r.project ? { project: r.project } : {}),
    turns, usage, costUsd, memory: out.memory.length, skills: out.skills.length, refused: out.refused.length, ...(error ? { error } : {}) };
  if (turns) logReview(entry);
  reviewNotice(r, out);
  return { ...entry, proposed: [...out.memory, ...out.skills.map((s) => `skill ${s}`)] };
}
// (A block is a draft like any other: the same limit, and the same look at what it would replace.)
export async function proposeFromText(text: string, scope: ReviewScope, out: ReviewOutcome) {
  // One that would replace a skill the review never read is dropped, like a call would be.
  for (const s of skillBlocks(text)) await proposeSkillDraft(s, scope, out);
  // Which rules held: each recorded once, the first answer for it standing.
  if (scope.rules?.length && scope.run) {
    const fresh = new Map([...ruleVerdicts(text, scope.rules.map((r) => r.id))].filter(([id]) => !out.rules.has(id)));
    for (const [id, v] of fresh) out.rules.set(id, v);
    try { noteRuleVerdicts(fresh, { run: scope.run, ...(scope.id ? { id: scope.id } : {}), agent: scope.agent, ...(scope.project ? { project: scope.project } : {}) }); } catch { /* the review still happened */ }
  }
}

// ---------- The same, on a Claude subscription (through Claude Code) ----------
// Claude Code keeps no session we can fork, so its review is a short run of its own: the same
// system prompt, model and tool list (so that much of the prompt is shared), with the transcript
// so far told to it in the task. Every tool it's handed answers through reviewTool() and nothing else.
export function reviewTools(tools: Tool[], scope: ReviewScope, out: ReviewOutcome): Tool[] {
  return tools.map((t) => {
    if (!t.run || !("name" in t.def)) return t; // a tool the runtime runs itself (web search): refused where it's asked for (mayUse)
    const name = t.def.name;
    return { def: t.def, run: async (input: any) => (await reviewTool(name, input, scope, out)).text };
  });
}
// What a transcript says, short enough to hand over: the request, then each step and what came back.
export function digest(task: string, messages: Message[], limit = 60_000): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") { lines.push(`${m.role === "user" ? "User" : "You"}: ${m.content.slice(0, 4000)}`); continue; }
    for (const b of m.content as any[]) {
      if (b?.type === "text") lines.push(`${m.role === "user" ? "User" : "You"}: ${String(b.text).slice(0, 4000)}`);
      else if (b?.type === "tool_use") lines.push(`You called ${String(b.name).replace(/^mcp__camp__/, "")}: ${JSON.stringify(b.input ?? {}).slice(0, 600)}`);
      else if (b?.type === "tool_result") {
        const text = typeof b.content === "string" ? b.content : (Array.isArray(b.content) ? b.content.map((c: any) => c?.text ?? "").join("\n") : "");
        lines.push(`It returned${b.is_error ? " (an error)" : ""}: ${text.slice(0, 1500)}`);
      }
    }
  }
  let body = lines.join("\n");
  if (body.length > limit) body = `(earlier steps left out)\n${body.slice(-limit)}`; // the latest steps are the ones not yet reviewed
  return `## The request\n${task.slice(0, 6000)}\n\n## The work so far\n${body || "(nothing yet)"}`;
}

// ---------- One run's reviews ----------
// Counts the run's tool calls while it goes, and reviews it once, when it has finished well and
// made at least `every` of them. At the end the review sees how the work turned out (what was
// tried, what the user corrected, what finally worked), which a copy taken half-way can't: reviews
// taken every N calls proposed almost nothing for what they cost. A run that failed or was stopped
// isn't reviewed, and nor is one too short to have taught anything.
const inFlight = new Set<Promise<unknown>>();
export class Reviewer {
  private calls = 0;
  private done = false;
  pending: Promise<unknown> | null = null; // the review under way (or done), once one has set out
  reviews = 0;
  // every: the fewest tool calls worth a review, or null when reviews are off. launch: do one review of this snapshot.
  constructor(private every: number | null, private launch: (snapshot: Message[], already: string[]) => Promise<{ proposed: string[] } | null>) {}
  // n more tool calls were made.
  note(n: number) { this.calls += n; }
  // The run finished well: review it, once. snapshot is only called when a review sets out.
  finish(snapshot: () => Message[]) {
    if (this.done || !reviewDue(this.calls, 0, this.every)) return;
    this.done = true;
    let shot: Message[];
    try { shot = snapshot(); } catch { return; }
    this.reviews++;
    const going: Promise<unknown> = this.launch(shot, [])
      .then(() => {}, () => { /* a review never fails the run */ })
      .finally(() => { inFlight.delete(going); });
    inFlight.add(going);
    this.pending = going;
  }
}
// For tests, and for anything that must not leave a review behind: wait for the ones under way.
export async function reviewsSettled(): Promise<void> {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}
