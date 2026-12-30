// Hooks: commands a linked folder runs on fixed events of the crew's tool calls, so formatting,
// lint and policy happen every time instead of depending on the model remembering to.
//
// They're declared on the camp's side, with the folder's checks and setup ("hooks" in
// camp/links.json, or the folder's card), so they're trusted the same way: they run without
// asking, inside the sandbox when it's on and plainly otherwise, in the folder the work is in
// (this expedition's worktree of it, if it has one).
//
// A repository can declare its own, in .outpost/hooks.json (the same list, or { "hooks": [...] }),
// or in Claude Code's .claude/settings.json, translated (claudehooks.service.ts).
// Those are anyone's who can push to it, so:
// - The file is ignored until you trust it in the folder's settings, and that trust is pinned to
//   its sha256. Once it changes (another branch, an edit) its hooks are off, and the feed says so,
//   until you look at it and trust it again.
// - It's read from the folder that was linked, never from an expedition's worktree of it, and the
//   crew's file tools can't write .outpost/ (links.service.ts).
// - Its hooks always run in the sandbox, whether or not it's on; where there's none,
//   they don't run at all.
//
// The events, a folder's:
// - PreToolUse: before a tool runs. It can let the call through, block it, or rewrite its input.
// - PostToolUse: after a tool ran, any tool (bash, an MCP tool, the file tools), with what it gave
//   back (result) or, if it failed, why (error). What it prints goes on the end of the result (or
//   the error); a block can't undo the call, so its reason goes there too, for the model to read.
// - PostEdit: after write_file or edit_file changed a file. What it prints goes on the end of the
//   tool's result; a hook that changes the file (a formatter) says so, so the model reads it again.
//   Where the folder has it on (lspOn), its language servers come first: new errors in the file
//   and the files that import it (code/lsp.service.ts), then the folder's own hooks. (It runs
//   before the PostToolUse hooks of the same call.)
// - Stop: when a crew member is done, if it changed files in the folder: what its file tools wrote,
//   and, where the folder is in git, whatever else changed in it since the run first worked there
//   (a command's sed -i, codegen, a formatter: see "What a run changed" below). It runs with the folder's
//   checks (verify.service.ts), as one of them: a block is a ✗, and the crew member is sent back to
//   fix it, as many times as fixAttempts allows. On the API runtime it also runs when the model
//   stops calling tools, so a ✗ is fixed before the crew member reports (twice at most).
// - PreCompact: before a long run's transcript is made smaller (compaction.service.ts), for the
//   folders the run has worked in. What it gives as additionalContext (or prints) goes to the model
//   that writes the summary, as something to keep. Only on the API runtime: Claude Code compacts on
//   its own, and runs none of these. A block can't stop it: the transcript has to fit.
//
// And the camp's own, in settings ("hooks" in camp/settings.json, Settings → Approvals), for every
// conversation, since no folder is known yet when they fire. Trusted like a folder's own; a
// repository's .outpost/hooks.json can't declare them.
// - SessionStart: when a new conversation starts (a message, a scheduled job, a trigger). What it
//   gives goes into the system prompt of that first run.
// - UserPromptSubmit: when you send a message, before it's queued (send.service.ts). It can add
//   context for the run, or block the message: it isn't sent, and the feed says why.
//
// A link's hooks fire for the tool calls that work in it: a path or folder inside links/<name>/,
// or a shell command that names links/<name>. A matcher picks tools by name (a regular expression,
// whole name; none, or "*", is every tool). A call that names no folder at all (an MCP tool,
// web_fetch) is taken to be in the folders the run has worked in so far, but only for their
// PreToolUse and PostToolUse hooks whose matcher names tools ("mcp__github__.*"), never for one
// that's for every tool.
//
// What a hook gets and gives back follows Claude Code's hooks, so a script written for those works:
// - JSON on stdin: { event, tool, input, files[], cwd, result?, error?, run }, plus Claude Code's
//   own names for the same things (hook_event_name, tool_name, tool_input, tool_response, session_id).
//   PostEdit's hook_event_name is PostToolUse, as Claude Code calls it.
// - Exit 0 is fine. Its stdout may be JSON: { decision?: "block", reason?, updatedInput?,
//   additionalContext? } (or Claude Code's hookSpecificOutput with permissionDecision "deny").
// - Exit 2 blocks, and what it wrote to stderr is the reason the model reads.
// - Anything else is the hook's own failure: the feed shows it, and nothing is blocked.

import type { CheckRan } from "../../stores/threads.store.js";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { campPath, runShell, sandboxOn, sandboxPlanFor, type Tool, type ToolOutput } from "../../tools/tools.tool.js";
import { linkRoot, linkedDisplayPath, loadLinks, type Link } from "../projects/links.service.js";
import { afterWrite, filesWrittenBy, treeChanges, workingTree } from "./checkpoints.service.js";
import { currentExpeditionId, currentQuestId, currentRunKey, currentSignal, currentThread, maybeUnattended } from "./context.service.js";
import { campHooksSaved } from "../outposts/settings.service.js";
import { outpostDir } from "../../config/paths.js";
import { w } from "../crew/words.service.js";
import { emit } from "./events.service.js";
import { CLAUDE_SETTINGS_FILES, CLAUDE_SETTINGS_PATH, NOT_EDITS, claudeHooksOf } from "./claudehooks.service.js";
import { sandboxAvailable, SANDBOX_NEEDS, type SandboxPlan } from "./sandbox.service.js";
import { lspFilesMoved, lspOn, lspWarm, withLspEdits } from "../code/lsp.service.js";
import { getProc } from "./procs.service.js";
import type { WebAccess } from "./webaccess.service.js";
import { isGitCut } from "../../utils/gitrun.js";
import { visible as procVisible } from "../../tools/procs.tool.js";

export const HOOK_EVENTS = ["PreToolUse", "PostToolUse", "PostEdit", "Stop", "PreCompact"] as const; // a folder's
export const CAMP_HOOK_EVENTS = ["SessionStart", "UserPromptSubmit"] as const; // the camp's, for every conversation
export type HookEvent = (typeof HOOK_EVENTS)[number] | (typeof CAMP_HOOK_EVENTS)[number];
// The events a hook picks tools for; the others are for no tool.
const TOOL_EVENTS = new Set<HookEvent>(["PreToolUse", "PostToolUse", "PostEdit"]);
// timeout: seconds, for a hook that needs longer (or less) than its event's default.
export type LinkHook = { event: HookEvent; command: string; matcher?: string; timeout?: number };
// A hook as it runs: repo, it came from the repository's .outpost/hooks.json.
// file: the repository's file it came from, when that isn't .outpost/hooks.json (.claude/settings.json).
export type RunningHook = LinkHook & { repo?: true; file?: string };

// Stop is one of the folder's checks, so it gets a check's time (CHECK_TIMEOUT_MS in verify.service.ts).
const TIMEOUT_MS: Record<HookEvent, number> = { PreToolUse: 30_000, PostToolUse: 60_000, PostEdit: 60_000, Stop: 10 * 60_000, PreCompact: 30_000, SessionStart: 30_000, UserPromptSubmit: 30_000 };
const MAX_TIMEOUT_S = 600;
const MAX_HOOKS = 16;
const SAID_MAX = 4_000; // what one hook's output may add to a tool's result
// The tools that edit a file, by the input that names it.
const EDIT_TOOLS = new Set(["write_file", "edit_file"]);
// Tools that only look: after any other but an edit, a folder's files may have come or gone.
const LOOK_TOOLS = new Set(["read_file", "list_dir", "glob", "grep", "outline", "symbols", "find_references", "diagnostics", "pull_request", "watch_checks", "process_list"]);

// What is kept of a list of hooks sent in: known events, one-line commands, a matcher that is a
// regular expression, a timeout within reason. At most sixteen. events: the ones allowed here (a
// folder's, unless it's the camp's own list).
export function cleanHooks(raw: unknown, events: readonly HookEvent[] = HOOK_EVENTS): LinkHook[] {
  if (!Array.isArray(raw)) return [];
  const out: LinkHook[] = [];
  for (const h of raw) {
    if (!h || typeof h !== "object") continue;
    const event = String((h as any).event ?? "") as HookEvent;
    const command = String((h as any).command ?? "").trim();
    if (!events.includes(event) || !command || command.includes("\n")) continue;
    const matcher = TOOL_EVENTS.has(event) ? String((h as any).matcher ?? "").trim() : ""; // (Stop and the rest are for no tool)
    if (matcher && matcher !== "*") { try { new RegExp(matcher); } catch { continue; } }
    const t = Number((h as any).timeout);
    out.push({ event, command, ...(matcher && matcher !== "*" ? { matcher } : {}), ...(Number.isFinite(t) && t > 0 ? { timeout: Math.min(Math.round(t), MAX_TIMEOUT_S) } : {}) });
    if (out.length >= MAX_HOOKS) break;
  }
  return out;
}

// Whether a hook is for this tool: no matcher (or "*") is every tool; otherwise the whole name has
// to match it as a regular expression ("write_file|edit_file", "mcp__github__.*").
export function matches(hook: LinkHook, tool: string): boolean {
  const m = hook.matcher?.trim();
  if (!m || m === "*") return true;
  try { return new RegExp(`^(?:${m})$`).test(tool); } catch { return m === tool; }
}

// What one hook said.
// - ok: let it through (with an input to use instead, and words for the model, if it gave them)
// - block: stop the call (PreToolUse), or tell the model about the call or the edit (PostToolUse, PostEdit)
// - error: the hook itself failed (a crash, a timeout): shown in the feed, never blocks (but for your
//   own PreToolUse hook in an unattended run, where the sandbox may be what it failed on)
export type HookOutcome =
  | { kind: "ok"; updatedInput?: Record<string, unknown>; context?: string; said: string }
  | { kind: "block"; reason: string }
  | { kind: "error"; why: string; notRun?: true }; // notRun: it needs the sandbox, and there's none

export type HookPayload = {
  event: HookEvent; tool: string; input: unknown; files: string[]; cwd: string; result?: string;
  error?: string; // PostToolUse: the call failed, and this is why (there's no result)
  run: { expedition?: string; quest?: string; crew?: string };
  again?: boolean; // Stop: the crew member was sent back by a Stop hook already (Claude Code's stop_hook_active)
  prompt?: string; // UserPromptSubmit: the message, as you wrote it
  trigger?: "auto"; // PreCompact: why (always "auto": the camp compacts when a run nears its limit)
  source?: "startup"; // SessionStart: a new conversation (Claude Code's other sources don't happen here)
  session?: string; // the conversation, where there's no run to say it (UserPromptSubmit)
};

// Reads what a hook's run left: its exit code, stdout and stderr, and whether it was cut off.
export function readOutcome(exit: { code: number | null; stdout: string; stderr: string; ended: string | null }): HookOutcome {
  if (exit.ended) return { kind: "error", why: exit.ended };
  if (exit.code === 2) return { kind: "block", reason: exit.stderr.trim() || exit.stdout.trim() || "Blocked by a hook (it gave no reason)." };
  if (exit.code !== 0) return { kind: "error", why: `exit code ${exit.code ?? "?"}${exit.stderr.trim() ? `: ${tail(exit.stderr.trim(), 400)}` : ""}` };
  const out = exit.stdout.trim();
  let said: any = null;
  if (out.startsWith("{")) { try { said = JSON.parse(out); } catch { /* not JSON: plain words */ } }
  if (!said || typeof said !== "object" || Array.isArray(said)) return { kind: "ok", said: out };
  const specific = said.hookSpecificOutput && typeof said.hookSpecificOutput === "object" ? said.hookSpecificOutput : {};
  const reason = String(said.reason ?? specific.permissionDecisionReason ?? said.stopReason ?? "").trim();
  if (said.decision === "block" || specific.permissionDecision === "deny" || said.continue === false) return { kind: "block", reason: reason || "Blocked by a hook (it gave no reason)." };
  const updated = said.updatedInput ?? specific.updatedInput;
  const context = said.additionalContext ?? specific.additionalContext;
  return {
    kind: "ok", said: "",
    ...(updated && typeof updated === "object" && !Array.isArray(updated) ? { updatedInput: updated } : {}),
    ...(typeof context === "string" && context.trim() ? { context: context.trim() } : {}),
  };
}

const tail = (s: string, n: number) => (s.length > n ? "…" + s.slice(-n) : s);

// Runs one hook: its command in the folder, the payload on stdin.
export async function runHook(hook: RunningHook, payload: HookPayload, cwd: string, web?: WebAccess): Promise<HookOutcome> {
  const box = hookSandbox(hook, cwd);
  if ("refused" in box) return { kind: "error", why: box.refused, notRun: true };
  let exit: { code: number | null; stdout: string; stderr: string; ended: string | null } = { code: null, stdout: "", stderr: "", ended: "It didn't run." };
  const files = payload.files;
  const input = JSON.stringify({
    ...payload,
    // Claude Code's names for the same things, so its hook scripts read what they expect.
    hook_event_name: payload.event === "PostEdit" ? "PostToolUse" : payload.event,
    tool_name: payload.tool,
    tool_input: files.length === 1 && payload.input && typeof payload.input === "object" ? { ...(payload.input as object), file_path: files[0] } : payload.input,
    ...(payload.result !== undefined ? { tool_response: payload.result } : {}),
    session_id: payload.session ?? currentThread() ?? payload.run.expedition ?? "",
    ...(payload.event === "Stop" ? { stop_hook_active: !!payload.again } : {}),
  });
  await runShell(hook.command, {
    signal: currentSignal(), cwd, input,
    timeoutMs: hook.timeout ? hook.timeout * 1000 : TIMEOUT_MS[hook.event],
    sandbox: box.plan, ...(web ? { web } : {}),
    env: { OUTPOST_HOOK_EVENT: payload.event, OUTPOST_PROJECT_DIR: cwd, CLAUDE_PROJECT_DIR: cwd, OUTPOST_FILES: files.join("\n") },
    onExit: (e) => { exit = { code: e.code, stdout: e.stdout, stderr: e.stderr ?? "", ended: e.ended }; },
  });
  return readOutcome(exit);
}

// Where a hook runs: a folder's own (camp-side) hooks in the sandbox when it's on, as the crew's
// commands do; a repository's always in it, and not at all where there's none. In an unattended run
// a folder's own are held to that too: the command is yours, but what it runs is code in the folder,
// which the run may just have changed. (The camp's hooks run in the outpost's folder, not in a project.)
export function hookSandbox(hook: RunningHook, cwd: string, available = sandboxAvailable(), unattended = maybeUnattended()): { plan?: SandboxPlan } | { refused: string } {
  if (!hook.repo && unattended && !(CAMP_HOOK_EVENTS as readonly HookEvent[]).includes(hook.event)) {
    return available ? { plan: sandboxPlanFor(cwd) } : { refused: `nobody is watching this run, so hooks run only inside the sandbox, and this machine has none, so it wasn't run. ${SANDBOX_NEEDS}` };
  }
  if (!hook.repo) return { plan: sandboxOn() ? sandboxPlanFor(cwd) : undefined };
  if (!available) return { refused: `it's from the repository's ${hook.file ?? REPO_HOOKS_PATH}, and those run only inside the sandbox, which this machine doesn't have, so it wasn't run` };
  return { plan: sandboxPlanFor(cwd) };
}

// ---------- Hooks the repository declares (.outpost/hooks.json) ----------

const REPO_HOOKS_MAX_BYTES = 64 * 1024;
// What a linked folder's .outpost/hooks.json says, and whether its hooks are on:
// - untrusted: you haven't trusted it yet; trusted: you have, and it's the same file; changed: you
//   trusted another version of it. Only trusted hooks run.
// - unreadable: it's there but isn't a list of hooks (or is too big, or a symlink); nothing runs.
// dropped: entries that aren't hooks the camp knows (cleanHooks), left out.
export type RepoHooks =
  | { state: "untrusted" | "trusted" | "changed"; sha256: string; hooks: LinkHook[]; dropped: number }
  | { state: "unreadable"; why: string; sha256?: string; hooks: LinkHook[]; dropped: number };
export const REPO_HOOKS_PATH = ".outpost/hooks.json";

// Read from the folder that was linked (link.path), never from an expedition's worktree of it:
// a branch the crew is working on doesn't get to say what runs. Null when there's no such file.
export function repoHooksOf(link: Link): RepoHooks | null {
  const dir = join(link.path, ".outpost");
  const file = join(dir, "hooks.json");
  const off = (why: string, sha256?: string): RepoHooks => ({ state: "unreadable", why, ...(sha256 ? { sha256 } : {}), hooks: [], dropped: 0 });
  let raw: Buffer;
  try {
    if (lstatSync(dir).isSymbolicLink()) return off(".outpost is a symlink");
    const st = lstatSync(file);
    if (st.isSymbolicLink()) return off("it's a symlink");
    if (!st.isFile()) return off("it isn't a file");
    if (st.size > REPO_HOOKS_MAX_BYTES) return off(`it's bigger than ${REPO_HOOKS_MAX_BYTES / 1024} KB`);
    raw = readFileSync(file);
  } catch { return null; }
  const sha256 = createHash("sha256").update(raw).digest("hex");
  let said: unknown;
  try { said = JSON.parse(raw.toString("utf8")); } catch { return off("it isn't JSON", sha256); }
  const list = Array.isArray(said) ? said : (said as any)?.hooks;
  if (!Array.isArray(list)) return off(`it isn't a list of hooks (or { "hooks": [...] })`, sha256);
  const hooks = cleanHooks(list);
  const state = !link.trustedHooks ? "untrusted" : link.trustedHooks === sha256 ? "trusted" : "changed";
  return { state, sha256, hooks, dropped: list.length - hooks.length };
}

// Whether a folder may have hooks of its own or its repository's, without reading the file.
const mayHaveHooks = (link: Link) => !!link.hooks?.length || existsSync(join(link.path, ".outpost", "hooks.json")) || CLAUDE_SETTINGS_FILES.some((f) => existsSync(join(link.path, f)));

// A folder's hooks, as they run: its own, then its repository's if you trusted the file as it is.
// tell: where to say (once per expedition) that the repository's hooks are off, and why.
const told = new Set<string>();
export function hooksOf(link: Link, tell?: (text: string) => void): RunningHook[] {
  const out: RunningHook[] = [...(link.hooks ?? [])];
  // The repository's own: .outpost/hooks.json, then Claude Code's hooks in .claude/settings.json
  // (claudehooks.service.ts), each on only while it's the file you trusted.
  const sources = [
    { path: REPO_HOOKS_PATH, read: repoHooksOf(link), what: "the file" },
    { path: CLAUDE_SETTINGS_PATH, read: claudeHooksOf(link), what: "its Claude Code hooks" },
  ];
  for (const { path, read, what } of sources) {
    if (!read) continue;
    if (read.state === "trusted") { out.push(...read.hooks.map((h) => ({ ...h, repo: true as const, ...(path !== REPO_HOOKS_PATH ? { file: path } : {}) }))); continue; }
    const file = `links/${link.name}/${path}`;
    const text =
      read.state === "changed" ? `⚠ ${file} has changed since you trusted ${path === REPO_HOOKS_PATH ? "it" : what}, so its hooks are off. Look at it in the folder's settings and trust it again to turn them back on.`
      : read.state === "unreadable" ? `⚠ ${file} couldn't be used (${read.why}), so its hooks are off.`
      // (Claude Code's hooks are opt-in: a repository that has them isn't told about each run.)
      : read.hooks.length && path === REPO_HOOKS_PATH ? `${file} declares hooks. They're off until you trust the file in the folder's settings.` : "";
    const key = `${currentExpeditionId() ?? ""}|${link.name}|${path}|${read.state}|${read.sha256 ?? ""}`;
    if (tell && text && !told.has(key)) {
      told.add(key);
      if (told.size > 500) told.delete(told.values().next().value!);
      tell(text);
    }
  }
  return out;
}

type Me = { who: string; emoji: string; depth: number; questId?: string };

// Where a tool call works, by tool: the inputs that name a place, and how each one is read.
// - path: a file or folder (an edit tool's is the file it edits);
// - pattern: a glob pattern, which searches links/<name> when it starts there (as glob does);
// - command: a shell command, which works in links/<name> when it names it;
// - process: a background process's id, which works where it was started, and in what its command names.
// A tool not listed here (an MCP server's, say) is read by the usual names.
type Place = "path" | "pattern" | "command" | "process";
const USUAL: Record<string, Place> = { path: "path", file_path: "path", cwd: "path", command: "command" };
const PROCESS: Record<string, Place> = { id: "process" };
const PR: Record<string, Place> = { in: "path" }; // (its path and comments' paths are in the repository, not the camp)
const PLACES: Record<string, Record<string, Place>> = {
  read_file: { path: "path" }, write_file: { path: "path" }, edit_file: { path: "path" }, view_file: { path: "path" },
  list_dir: { path: "path" }, grep: { path: "path" }, glob: { pattern: "pattern" }, generate_image: { path: "path" },
  outline: { path: "path" }, symbols: { path: "path" }, find_references: { path: "path" }, diagnostics: { path: "path" },
  bash: { cwd: "path", command: "command" },
  git: { in: "path" }, pull_request: PR, post_review: PR, describe_pull_request: PR, watch_checks: PR,
  process_output: PROCESS, process_input: PROCESS, process_wait: PROCESS, process_stop: PROCESS,
};

// The links a tool call works in, with the files it edits there (for an edit tool): worked out from
// the input as it stands, so again after a hook rewrites it.
export function linksOf(tool: string, input: any, links: Link[], self?: string): Map<Link, string[]> {
  const found = new Map<Link, string[]>();
  const add = (link: Link | undefined, abs?: string) => {
    if (!link) return;
    const files = found.get(link) ?? [];
    if (abs && !files.includes(abs)) files.push(abs);
    found.set(link, files);
  };
  const at = (abs: string) => links.find((l) => l.name === linkedDisplayPath(abs)?.match(/^links\/([^/]+)/)?.[1]);
  const path = (p: string, file: boolean) => {
    let abs: string;
    try { abs = campPath(p, "read", self); } catch { return; } // the tool itself says why
    add(at(abs), file ? abs : undefined);
  };
  const command = (c: string) => {
    for (const l of links) if (new RegExp(`(^|[^\\w./-])(\\./)?links/${l.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`).test(c)) add(l);
  };
  for (const [key, place] of Object.entries(PLACES[tool] ?? USUAL)) {
    const v = input?.[key];
    if (typeof v !== "string" || !v.trim()) continue;
    if (place === "path") path(v, key !== "cwd" && EDIT_TOOLS.has(tool));
    else if (place === "command") command(v);
    else if (place === "pattern") {
      const name = v.trim().replace(/^\.\//, "").match(/^links\/([^/*?{[]+)/)?.[1];
      if (name) path(`links/${name}`, false);
    } else {
      const p = getProc(v.trim());
      if (!p || !procVisible(p, self ?? "")) continue; // the tool says there's no such process
      add(at(p.cwd));
      command(p.command);
    }
  }
  return found;
}

// The file a call names (read_file's path), for warming the folder's language server with it.
function namedFile(input: any, self?: string): string[] {
  const p = input?.path ?? input?.file_path;
  if (typeof p !== "string" || !p.trim()) return [];
  try { return [campPath(p, "read", self)]; } catch { return []; }
}

// Where a hook was declared, for the feed.
const where = (link: Link, hook: RunningHook) => `links/${link.name}${hook.repo ? `/${hook.file ?? REPO_HOOKS_PATH}` : ""}`;
const show = (me: Me, input: string) => emit({ type: "tool", ...me, depth: me.depth + 1, tool: "hook", input });
const say = (me: Me, text: string) => emit({ type: "notice", ...me, depth: me.depth + 1, text });

function append(out: ToolOutput, note: string): ToolOutput {
  if (!note) return out;
  if (typeof out === "string") return `${out}\n\n${note}`;
  return [...out, { type: "text", text: note }];
}
const resultText = (out: ToolOutput) => typeof out === "string" ? out : out.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n");
const fingerprint = (abs: string) => { try { return existsSync(abs) ? createHash("sha1").update(readFileSync(abs)).digest("hex") : null; } catch { return null; } };

// Two edits of one file at once: its PostEdit hooks run one after the other, so a formatter
// isn't run over a file another one is writing.
const postEditQueue = new Map<string, Promise<unknown>>();
function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const ahead = postEditQueue.get(key) ?? Promise.resolve();
  const mine = ahead.then(fn, fn);
  const settled = mine.catch(() => undefined);
  postEditQueue.set(key, settled);
  void settled.then(() => { if (postEditQueue.get(key) === settled) postEditQueue.delete(key); });
  return mine;
}

// A tool, with its links' hooks around it. It sits inside journaled (oplog.service.ts), so a
// resumed task that reuses a recorded result doesn't run its hooks again, and the operation id is
// taken from the model's own input before a hook rewrites it.
export function hooked(t: Tool, me: Me, self?: string): Tool {
  const run = t.run;
  if (!run || !("name" in t.def)) return t;
  const name = t.def.name;
  return {
    ...t,
    run: async (input: any, ctx) => {
      const links = loadLinks().filter((l) => mayHaveHooks(l) || lspOn(l));
      if (!links.length) return run(input, ctx);
      const runKey = currentRunKey();
      // Where a call works: the folders its input names. One that names none (an MCP tool,
      // web_fetch) is byName: the folders this run has worked in, for their hooks that name tools by matcher.
      let byName = false;
      const place = (inp: any) => {
        const f = linksOf(name, inp, links, self);
        byName = !f.size;
        if (byName) { const names = worked.get(runKey); if (names?.size) for (const l of links) if (names.has(l.name)) f.set(l, []); }
        else workedIn(runKey, f.keys());
        return f;
      };
      let found = place(input);
      if (!found.size) return run(input, ctx);
      // The folder's language servers, started on its first tool call so they're warm by the first edit.
      // (An edit starts them itself, below.)
      if (!byName && !EDIT_TOOLS.has(name)) for (const [link] of found) if (lspOn(link)) lspWarm(link, namedFile(input, self), (text) => say(me, text));
      // Each folder's hooks, read once for this call (a repository's only if trusted as it is now);
      // for a call that names no folder, only those that name tools.
      const hooksFor = new Map<Link, RunningHook[]>();
      const of = (link: Link) => {
        if (!hooksFor.has(link)) hooksFor.set(link, hooksOf(link, (text) => say(me, text)));
        return byName ? hooksFor.get(link)!.filter(namesTools) : hooksFor.get(link)!;
      };
      const using = (f: Map<Link, string[]>) => new Map([...f].filter(([link]) => of(link).length || (!byName && lspOn(link))));
      let touched = using(found);
      if (!touched.size) return run(input, ctx);
      const runInfo = { expedition: currentExpeditionId(), quest: currentQuestId(), crew: self };
      let use = input;
      const notes: string[] = [];

      // PreToolUse, folder by folder. A hook's updatedInput can move the call (another file, another
      // folder): then where it works is found again from the new input, and a folder it has moved
      // into runs its own PreToolUse hooks on it too. Each folder's run once.
      const asked = new Set<Link>();
      for (let next = [...touched].find(([l]) => !asked.has(l)); next; next = [...touched].find(([l]) => !asked.has(l))) {
        const [link, files] = next;
        asked.add(link);
        const was = use;
        const cwd = linkRoot(link);
        for (const hook of of(link).filter((h) => h.event === "PreToolUse" && matches(h, name))) {
          show(me, `PreToolUse: ${hook.command}  (${where(link, hook)}, before ${name})`);
          const o = await runHook(hook, { event: "PreToolUse", tool: name, input: use, files, cwd, run: runInfo }, cwd);
          if (o.kind === "block") {
            say(me, `⛔ hook blocked ${name}: ${hook.command}`);
            throw new Error(`Blocked by a hook in links/${link.name} (${hook.command}), so ${name} wasn't run:\n${tail(o.reason, SAID_MAX)}`);
          }
          // Your own hook may be what keeps a call from being made, and unattended runs put it in the
          // sandbox: one that couldn't do its work there doesn't let the call through.
          if (o.kind === "error" && !hook.repo && maybeUnattended()) {
            say(me, `⛔ hook: ${hook.command} (${o.why}); ${name} wasn't run`);
            throw new Error(`A hook in links/${link.name} (${hook.command}) that checks ${name} couldn't do its work, and nobody is watching this run, so ${name} wasn't run: ${o.why}`);
          }
          if (o.kind === "error") { say(me, `✗ hook: ${hook.command} (${o.why}); the call goes ahead`); continue; }
          say(me, `✓ hook: ${hook.command}${o.updatedInput ? " (changed the input)" : ""}`);
          if (o.updatedInput) use = { ...(use ?? {}), ...o.updatedInput };
          if (o.context) notes.push(`[From a hook in links/${link.name} (${hook.command}):]\n${tail(o.context, SAID_MAX)}`);
        }
        if (use !== was) {
          found = place(use);
          touched = using(found);
        }
      }
      // Where a folder has Stop hooks, how it was before this run first worked in it: what they're
      // shown when it stops is what changed since, a command's changes too (stopFiles, below).
      if (!byName) for (const [link] of touched) if (of(link).some((h) => h.event === "Stop")) await recordBefore(runKey, link, (text) => say(me, text));

      const edits = EDIT_TOOLS.has(name) ? [...touched].filter(([link, files]) => files.length && (lspOn(link) || of(link).some((h) => h.event === "PostEdit" && matches(h, name)))) : [];
      const before = new Map<string, string | null>();
      for (const [, files] of edits) for (const abs of files) before.set(abs, fingerprint(abs));
      const ran = await withLspEdits(edits, (text) => say(me, text), async (lsp) => {
        let out: ToolOutput = "";
        let failed: { error: unknown } | null = null;
        try { out = await run(use, ctx); } catch (error) { failed = { error }; }
        if (!EDIT_TOOLS.has(name) && !LOOK_TOOLS.has(name)) for (const [link] of touched) if (lspOn(link)) lspFilesMoved(link);
        if (failed && currentSignal()?.aborted) throw failed.error;

        for (const [link, files] of failed ? [] : edits) {
          const changed = files.filter((abs) => existsSync(abs) && fingerprint(abs) !== before.get(abs));
          if (!changed.length) continue; // refused, or nothing changed: nothing to follow up
          const cwd = linkRoot(link);
          await oneAtATime(changed.join("\n"), async () => {
            const prints = new Map(changed.map((abs) => [abs, fingerprint(abs)]));
            // First, the language servers: errors the edit brought in (at most ~1.5s).
            const report = await lsp.get(link)?.after(changed).catch(() => null);
            if (report) {
              say(me, `⚠ ${report.server}: ${report.count === 1 ? "a new error" : `${report.count} new errors`} after the edit`);
              notes.push(report.text);
            }
            for (const hook of of(link).filter((h) => h.event === "PostEdit" && matches(h, name))) {
              show(me, `PostEdit: ${hook.command}  (${where(link, hook)}, after ${name})`);
              const o = await runHook(hook, { event: "PostEdit", tool: name, input: use, files: changed, cwd, result: resultText(out), run: runInfo }, cwd);
              if (lspOn(link)) lspFilesMoved(link); // (its command may have made files)
              if (o.kind === "error") { say(me, `✗ hook: ${hook.command} (${o.why})`); continue; }
              if (o.kind === "block") {
                say(me, `⚠ hook flagged the edit: ${hook.command}`);
                notes.push(`[A hook in links/${link.name} (${hook.command}) flagged this edit:]\n${tail(o.reason, SAID_MAX)}`);
                continue;
              }
              say(me, `✓ hook: ${hook.command}`);
              const words = o.context ?? o.said;
              if (words) notes.push(`[From a hook in links/${link.name} (${hook.command}):]\n${tail(words, SAID_MAX)}`);
            }
            const redone = changed.filter((abs) => fingerprint(abs) !== prints.get(abs));
            for (const abs of redone) afterWrite(abs); // (the edit itself saved the file's first version)
            if (redone.length) notes.push(`[Reformatted by a hook after the edit: ${redone.map((abs) => linkedDisplayPath(abs) ?? abs).join(", ")}. Read it again before editing it, so old_string matches what's there now.]`);
          });
        }
        return { out, failed };
      });
      const { failed } = ran;
      let { out } = ran;

      // PostToolUse: after any tool, with what it gave back, or why it failed.
      const error = failed ? (failed.error instanceof Error ? failed.error.message : String(failed.error)) : undefined;
      for (const [link, files] of touched) {
        const cwd = linkRoot(link);
        for (const hook of of(link).filter((h) => h.event === "PostToolUse" && matches(h, name))) {
          if (currentSignal()?.aborted) break;
          show(me, `PostToolUse: ${hook.command}  (${where(link, hook)}, after ${name})`);
          const o = await runHook(hook, { event: "PostToolUse", tool: name, input: use, files, cwd, ...(failed ? { error } : { result: resultText(out) }), run: runInfo }, cwd);
          if (lspOn(link)) lspFilesMoved(link); // (its command may have made files)
          if (o.kind === "error") { say(me, `✗ hook: ${hook.command} (${o.why})`); continue; }
          if (o.kind === "block") {
            say(me, `⚠ hook flagged ${name}: ${hook.command}`);
            notes.push(`[A hook in links/${link.name} (${hook.command}) flagged this ${name} call:]\n${tail(o.reason, SAID_MAX)}`);
            continue;
          }
          say(me, `✓ hook: ${hook.command}`);
          const words = o.context ?? o.said;
          if (words) notes.push(`[From a hook in links/${link.name} (${hook.command}):]\n${tail(words, SAID_MAX)}`);
        }
      }

      if (failed) {
        // The call failed: what the hooks said goes on the end of why, for the model to read.
        if (notes.length && failed.error instanceof Error) failed.error.message = [failed.error.message, ...notes].join("\n\n");
        throw failed.error;
      }
      for (const note of notes) out = append(out, note);
      return out;
    },
  };
}

// A hook that names the tools it's for, by matcher: the only kind a call that names no folder
// runs (an MCP tool's call is the run's, in the folders it has worked in). A matcher for every tool
// doesn't name any: "*", ".*", and NOT_EDITS (what a Claude Code catch-all PostToolUse becomes).
const EVERY_TOOL = new Set(["*", ".*", NOT_EDITS]);
const namesTools = (h: RunningHook) => (h.event === "PreToolUse" || h.event === "PostToolUse") && !!h.matcher?.trim() && !EVERY_TOOL.has(h.matcher.trim());

// ---------- What a run changed, for its Stop hooks ----------

// The file tools say what they wrote (filesWrittenBy), but a command changes files too: sed -i,
// codegen, a formatter. So the first time a run works in a folder with Stop hooks, the folder's
// working tree is recorded as a git tree (checkpoints.service.ts: untracked files included, ignored
// ones and secrets left out, the repository's own index and HEAD untouched); when it stops, the
// files that differ from it are what it changed too. A folder that isn't in git has only the file
// tools' word. (Another run working in the same folder at once may add its changes to the list:
// the hooks then run when they needn't have, never the other way round.)
const baselines = new Map<string, Promise<{ root: string; tree: string } | null>>(); // `${runKey}|${link}`
// said: told when git gave no answer (it hung, and was ended). That isn't "not in git", so nothing
// is kept and the next call there asks again.
async function recordBefore(runKey: string, link: Link, said: (text: string) => void): Promise<void> {
  const key = `${runKey}|${link.name}`;
  if (!baselines.has(key)) {
    const root = linkRoot(link);
    baselines.set(key, workingTree(root).then((tree) => ({ root, tree }), (e) => {
      if (!isGitCut(e)) return null; // (not in git)
      baselines.delete(key);
      said(`links/${link.name}'s Stop hooks may not hear of what commands change there: ${(e as Error).message}`);
      return null;
    }));
    if (baselines.size > 300) baselines.delete(baselines.keys().next().value!);
  }
  await baselines.get(key);
}
// Whether the run has a record of how the folder was (so its Stop hooks may have changes to see,
// though its file tools wrote nothing there).
export const workedBefore = (runKey: string, link: Link) => baselines.has(`${runKey}|${link.name}`);
// What a run changed in a folder: what its file tools wrote there, and what else differs from how
// the folder was when the run first worked in it.
async function stopFiles(runKey: string, link: Link, written: string[], said: (text: string) => void): Promise<string[]> {
  const was = await baselines.get(`${runKey}|${link.name}`);
  if (!was) return written;
  let since: string[] = [];
  try { since = await treeChanges(was.root, was.tree, await workingTree(was.root)); } catch (e) { said(`links/${link.name}'s Stop hooks are given only the files the file tools changed; what commands changed there couldn't be read: ${(e as Error).message}`); }
  const seen = new Set(written.map((f) => resolve(f)));
  return [...written, ...since.filter((f) => !seen.has(resolve(f)))];
}

// ---------- Stop ----------

// A folder's Stop hooks, on the files a run changed there, as lines of its checks: ✓ it passed,
// ✗ it blocked (the crew member is sent back with the reason), ⚠ the hook itself failed (shown, and
// not held against the work). Hooks that all passed are remembered with the files as they were, so
// the quest's checks right after an in-loop pass don't run them again on the very same files.
const passedOn = new Map<string, string>(); // `${runKey}|${link}` → the files' fingerprints when they passed
type Who = { who: string; emoji: string; questId?: string };
// What a hook said is set in from the margin, as a command's output is: only the camp writes a mark there.
type HookLine = CheckRan & { text: string };
const inset = (said: string) => tail(said, SAID_MAX).split("\n").map((l) => `  ${l}`).join("\n");
// written: the files the run's file tools wrote there; what else changed in the folder is added.
export async function stopHooks(runKey: string, link: Link, written: string[], at: { who: Who; depth: number; crew?: string; again?: boolean }): Promise<HookLine[]> {
  if (!written.length && !workedBefore(runKey, link)) return [];
  const hooks = hooksOf(link, (text) => emit({ type: "notice", ...at.who, depth: at.depth, text })).filter((h) => h.event === "Stop");
  if (!hooks.length) return [];
  const files = await stopFiles(runKey, link, written, (text) => emit({ type: "notice", ...at.who, depth: at.depth, text }));
  if (!files.length) return [];
  const key = `${runKey}|${link.name}`;
  const prints = files.map((abs) => `${abs} ${fingerprint(abs)}`).sort().join("\n");
  if (passedOn.get(key) === prints) {
    emit({ type: "notice", ...at.who, depth: at.depth, text: `✓ Stop hooks in links/${link.name}: they passed on these same files already` });
    return hooks.map((h) => ({ mark: "✓", command: `hook: ${h.command}`, text: `✓ hook: ${h.command} (it passed when ${at.who.who} stopped, and nothing has changed since)` }));
  }
  passedOn.delete(key);
  const cwd = linkRoot(link);
  const run = { expedition: currentExpeditionId(), quest: currentQuestId(), crew: at.crew };
  const lines: HookLine[] = [];
  const add = (mark: CheckRan["mark"], hook: RunningHook, after = "") => lines.push({ mark, command: `hook: ${hook.command}`, text: `${mark} hook: ${hook.command}${after}` });
  let allPassed = true;
  for (const hook of hooks) {
    if (currentSignal()?.aborted) { allPassed = false; break; }
    emit({ type: "tool", ...at.who, depth: at.depth, tool: "hook", input: `Stop: ${hook.command}  (${where(link, hook)})` });
    const o = await runHook(hook, { event: "Stop", tool: "", input: null, files, cwd, run, again: !!at.again }, cwd);
    const said = (text: string) => emit({ type: "notice", ...at.who, depth: at.depth, text });
    if (o.kind === "block") {
      allPassed = false;
      add("✗", hook, `\n${maybeUnattended() ? "(This run is unattended, so it ran in the sandbox: no network, and nothing written outside the folder and the temp folders. If that's why it failed, say so and leave the code alone.)\n" : ""}${inset(o.reason)}`);
      said(`✗ hook: ${hook.command}`);
    } else if (o.kind === "error") {
      allPassed = false;
      if (o.notRun) add("⊘", hook, ` (not run: ${o.why})`);
      else add("⚠", hook, ` (the hook itself failed: ${o.why.replace(/\n/g, "\n  ")}. It isn't held against this work.)`);
      said(`${o.notRun ? "⊘" : "⚠"} hook: ${hook.command} (${o.why})`);
    } else {
      add("✓", hook, o.context ? `\n${inset(o.context)}` : "");
      said(`✓ hook: ${hook.command}`);
    }
  }
  if (allPassed) {
    passedOn.set(key, prints);
    if (passedOn.size > 200) passedOn.delete(passedOn.keys().next().value!);
  }
  return lines;
}

// The Stop hooks of every folder a run changed files in, all together: what the API runtime runs
// when the model stops calling tools (agent.service.ts). Null when none ran; failed when one blocked.
export async function stopHooksFor(runKey: string, at: { who: Who; depth: number; crew?: string; again?: boolean }): Promise<{ text: string; failed: boolean } | null> {
  const links = loadLinks().filter(mayHaveHooks);
  if (!links.length) return null;
  const written = filesWrittenBy(runKey);
  const blocks: string[] = [];
  let failed = false;
  for (const link of links) {
    const files = written.filter((abs) => linkedDisplayPath(abs)?.startsWith(`links/${link.name}/`));
    const lines = await stopHooks(runKey, link, files, at);
    if (lines.length) blocks.push(`Stop hooks in links/${link.name}:\n${lines.map((l) => l.text).join("\n")}`);
    failed ||= lines.some((l) => l.mark === "✗");
  }
  if (!blocks.length) return null;
  return { text: blocks.join("\n\n"), failed };
}

// What the model reads when a Stop hook blocked it from finishing.
export const stopBrief = (text: string) =>
  "You stopped, and the hooks this folder runs when you're done found something. Fix what they say your changes broke, and nothing else; " +
  "if it has nothing to do with your changes, say so plainly instead. Don't weaken or skip a check to make it pass. They run again when you finish.\n\n" + text;

// ---------- PreCompact ----------

// The folders each run has worked in (by its tool calls), for its PreCompact hooks.
const worked = new Map<string, Set<string>>();
function workedIn(runKey: string, links: Iterable<Link>) {
  const names = worked.get(runKey) ?? new Set<string>();
  for (const l of links) names.add(l.name);
  worked.delete(runKey); worked.set(runKey, names); // (the latest last, so the oldest go first)
  if (worked.size > 300) worked.delete(worked.keys().next().value!);
}

// Before a run's transcript is compacted (API runtime only): the PreCompact hooks of the folders it
// has worked in. What they give (additionalContext, or what they print) is for the summariser to
// keep; null when none said anything. They can't stop it: a block or a failure is shown, and that's all.
export async function preCompactHooks(runKey: string, at: { who: Who; depth: number; crew?: string }): Promise<string | null> {
  const names = worked.get(runKey);
  if (!names?.size) return null;
  const said: string[] = [];
  const run = { expedition: currentExpeditionId(), quest: currentQuestId(), crew: at.crew };
  for (const link of loadLinks().filter((l) => names.has(l.name))) {
    const hooks = hooksOf(link, (text) => emit({ type: "notice", ...at.who, depth: at.depth, text })).filter((h) => h.event === "PreCompact");
    const cwd = linkRoot(link);
    for (const hook of hooks) {
      if (currentSignal()?.aborted) break;
      emit({ type: "tool", ...at.who, depth: at.depth, tool: "hook", input: `PreCompact: ${hook.command}  (${where(link, hook)})` });
      const o = await runHook(hook, { event: "PreCompact", tool: "", input: null, files: [], cwd, run, trigger: "auto" }, cwd);
      const note = (text: string) => emit({ type: "notice", ...at.who, depth: at.depth, text });
      if (o.kind === "error") { note(`✗ hook: ${hook.command} (${o.why}); the conversation is made smaller anyway`); continue; }
      if (o.kind === "block") { note(`⚠ hook: ${hook.command} can't stop the conversation being made smaller (it has to fit): ${tail(o.reason, 300)}`); continue; }
      note(`✓ hook: ${hook.command}`);
      const words = o.context ?? o.said;
      if (words) said.push(`From a hook in links/${link.name} (${hook.command}):\n${tail(words, SAID_MAX)}`);
    }
  }
  return said.length ? said.join("\n\n") : null;
}

// ---------- The camp's own: SessionStart and UserPromptSubmit ----------

// The camp's hooks, as saved in settings (only the events that are the camp's).
export const campHooks = (): LinkHook[] => cleanHooks(campHooksSaved(), CAMP_HOOK_EVENTS);

// Runs the camp's hooks for one of its events, in the camp's own folder, one after the other.
// - context: what they gave (additionalContext, or what they printed), for the run.
// - blocked: the first that blocked (UserPromptSubmit stops there; SessionStart can't block, so it's shown and that's all).
// at: who the feed lines are from, and where (a run's id, when there's one).
// web: the Web access of the project the message is for, on one that no run is going for yet (webaccess.service.ts).
export type CampHooksSaid = { context: string | null; blocked?: { command: string; reason: string } };
export async function campHooksFor(event: (typeof CAMP_HOOK_EVENTS)[number], extra: Partial<HookPayload>,
  at: { who: string; emoji: string; depth: number; expeditionId?: string; questId?: string }, hooks = campHooks(), web?: WebAccess): Promise<CampHooksSaid> {
  const mine = hooks.filter((h) => h.event === event);
  if (!mine.length) return { context: null };
  const cwd = outpostDir();
  const said: string[] = [];
  const line = (e: { type: "tool"; tool: string; input: string } | { type: "notice"; text: string }) => emit({ ...e, ...at } as any);
  for (const hook of mine) {
    if (currentSignal()?.aborted) break;
    line({ type: "tool", tool: "hook", input: `${event}: ${hook.command}  (the ${w("camp")}'s hooks)` });
    const o = await runHook(hook, { event, tool: "", input: null, files: [], cwd, run: { expedition: currentExpeditionId(), quest: currentQuestId() }, ...extra }, cwd, web);
    if (o.kind === "error") { line({ type: "notice", text: `✗ hook: ${hook.command} (${o.why})` }); continue; }
    if (o.kind === "block") {
      if (event === "UserPromptSubmit") {
        line({ type: "notice", text: `⛔ A hook stopped your message, so it wasn't sent: ${hook.command}\n${tail(o.reason, SAID_MAX)}` });
        return { context: null, blocked: { command: hook.command, reason: tail(o.reason, SAID_MAX) } };
      }
      line({ type: "notice", text: `⚠ hook: ${hook.command} can't stop a conversation starting: ${tail(o.reason, 300)}` });
      continue;
    }
    line({ type: "notice", text: `✓ hook: ${hook.command}` });
    const words = o.context ?? o.said;
    if (words) said.push(`[From one of the ${w("camp")}'s ${event} hooks (${hook.command}):]\n${tail(words, SAID_MAX)}`);
  }
  return { context: said.length ? said.join("\n\n") : null };
}
