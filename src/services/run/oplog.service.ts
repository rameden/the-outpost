// Operations that change something, written down before and after they run, so a task that's
// picked up again (after a dropped connection, a crash, a switch to another model) never does the
// same thing twice: no second pull request, review, notification or command.
//
// Each side-effecting tool call gets a stable operation id: the task (its conversation and crew
// member), the tool, its input, and how many times this run has made that same call before. It's
// recorded as started before the tool runs, and done (with its result) once it has. When a run
// that didn't finish is continued, the new run's calls map onto the old run's in the same order:
//   - one that finished: its recorded result is given back, and it isn't run again;
//   - one that started but has no outcome: the tool's own reconcile check settles it if it has one
//     (an idempotency key, or something it can look at); otherwise it's not run, and the crew is
//     told to check before trying again. It is never run under that id, by this run or any run
//     that picks this one up: what runs is the next identical call, which has an id of its own.
//     Only a crew that was told can make that one. The count that gives a call its id moves past
//     the held-back call in the run that was told, and is saved with the transcript in the same
//     line as the answer that told it; a run picked up from a transcript without that answer
//     counts from before it, asks under the same id, and is told again.
// A run that is cut off keeps its journal open for the run that carries it on: one that failed, one
// the outpost closed under, and one you stopped (kept.service.ts has the rule, and says who may take
// it up). A call under way when the run was cut off, by the closing or by Stop, is left as started
// with no outcome, whatever it said as it came back.
// The journal lives in camp/ops/<task>.jsonl. One that nothing can be picked up from any more is
// removed once it has sat untouched for a week, and one that can be is kept by a clock that doesn't
// jump (pruneJournals, below).

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { appendLine, readJsonFile, readJsonl, writeAtomic, writeJsonAtomic } from "../../utils/atomic.js";
import { sha256 } from "../../utils/hash.js";
import { archiveFile } from "../../stores/archive.store.js";
import { autoApproval } from "./shell.service.js";
import type { Tool, ToolOutput } from "../../tools/tools.tool.js";
import { DAY_MS as DAY } from "../../utils/time.js";
import { oncePerCamp } from "../../utils/throttle.js";
import { campDir } from "../../config/paths.js";
import { failed } from "../../stores/errlog.store.js";
import { currentSignal, runsBeside, type Work } from "./context.service.js";

export const OPS_DIR = campDir("ops");
// The tools whose calls change something outside the conversation. tickets, calendar and wiki_write
// only change something for some actions; journals() below says which, but they must be here to be wrapped at all.
// (An MCP connector's tools aren't named here: each one that isn't known to be read-only says what
// its calls are known by, Tool.journalAs, and every call of it is journaled. mcp.service.ts.)
export const JOURNALED = new Set(["tickets", "calendar", "bash", "write_file", "edit_file", "post_review", "describe_pull_request", "generate_image", "browser_click", "browser_type", "browser_key", "figma_comment", "bug_report_replay", "wiki_write"]);
// A command that only reads, or checks (tests, linters, builds, type checks), is run afresh every
// time: its answer is the point, and an old one would be stale.
const VERIFYING = [
  "(npm|pnpm|yarn|bun)\\s+(run\\s+)?(test|lint|typecheck|check|build)\\b",
  "npx\\s+(tsc|eslint|jest|vitest|mocha|tsx\\s+--test)\\b",
  "(tsc|eslint|pytest|jest|vitest|mocha)\\b", "go\\s+(test|vet|build)\\b", "cargo\\s+(test|check|build|clippy)\\b",
  "make\\s+(test|check|lint)\\b", "node\\s+\\S*(test|check|spec)\\S*",
];
const anyOf = (list: string[]) => new RegExp("(^|[;&|]\\s*)(" + list.join("|") + ")");
// One part of a command that is a check: it starts with one.
const CHECK = new RegExp("^(" + [...VERIFYING, "git\\s+(status|diff|log|show)\\b"].join("|") + ")");
// Parts that change nothing and may sit round a check: moving about, printing, waiting, and the
// filters a check's output is piped through (npm test 2>&1 | tail -40). Alone they aren't a check.
const NEUTRAL = new Set(["cd", "pushd", "popd", "pwd", "true", "false", ":", "echo", "printf", "set", "export", "sleep", "ls", "which",
  "wc", "cat", "head", "tail", "grep", "egrep", "fgrep", "cut", "tr", "sort", "uniq"]); // and tee and git's reads, below
type Kind = "check" | "neutral" | "other";
type Part = { words: string[]; appends: boolean };
const SUB = "\0"; // in a word that has a $( ) or ` ` in it: what it says isn't known until that runs

// The simple commands a line of shell runs, as their words with the quotes taken off. It's split on
// ; && || | |& & and newlines, and what's inside ( ), { }, $( ), ` ` and <( ) are parts of their
// own. Redirects are taken off. One that writes a file over (> log, 2>&1) leaves the same file
// however often it runs, so it's no reason to journal; appends: one adds to a file (>> anything but
// /dev/null), so running it again adds again.
// null when the line can't be read with confidence: a here-doc, an unclosed quote or bracket, a ${ }
// with a command in it, ( in the middle of a word.
function shellParts(src: string): Part[] | null {
  const parts: Part[] = [];
  let i = 0;
  const fail = (): never => { throw new SyntaxError("unreadable"); };
  // Reads from i up to `closer` (")" or "`"; the end of the line when there's none), leaving i on it.
  const read = (closer?: string): void => {
    let words: string[] = [], word: string | null = null, appends = false;
    let target: "over" | "append" | null = null; // the file a redirect just read is waiting for
    const endWord = () => {
      if (word === null) return;
      if (target === "append") appends ||= word !== "/dev/null";
      else if (target === null) words.push(word);
      target = null; word = null;
    };
    const endPart = () => {
      endWord();
      if (target === "append") appends = true; // >> with nothing after it
      if (words.length || appends) parts.push({ words, appends });
      words = []; appends = false; target = null;
    };
    const inner = (skip: number, close: string) => { i += skip; read(close); word = (word ?? "") + SUB; };
    const dollar = () => { // at a $: a command, a ${ }, or a variable
      if (src[i + 1] === "(") return inner(2, ")");
      if (src[i + 1] === "{") {
        const end = src.indexOf("}", i);
        if (end < 0 || /\$\(|`/.test(src.slice(i, end))) fail();
        word = (word ?? "") + src.slice(i, end + 1); i = end; return;
      }
      word = (word ?? "") + "$";
    };
    for (; i < src.length; i++) {
      const c = src[i], next = src[i + 1];
      if (closer && c === closer) { endPart(); return; }
      if (c === "'") {
        const end = src.indexOf("'", i + 1);
        if (end < 0) fail();
        word = (word ?? "") + src.slice(i + 1, end); i = end;
      } else if (c === '"') {
        word ??= "";
        for (i++; src[i] !== '"'; i++) {
          if (i >= src.length) fail();
          const d = src[i];
          if (d === "\\") { i++; if (src[i] !== "\n") word += "$`\"\\".includes(src[i]) ? src[i] : "\\" + src[i]; }
          else if (d === "$") dollar();
          else if (d === "`") inner(1, "`");
          else word += d;
        }
      } else if (c === "\\") { i++; if (i < src.length && src[i] !== "\n") word = (word ?? "") + src[i]; }
      else if (c === "$") dollar();
      else if (c === "`") inner(1, "`");
      else if (c === "#" && word === null) { while (i + 1 < src.length && src[i + 1] !== "\n") i++; }
      else if (c === " " || c === "\t") endWord();
      else if (c === ";" || c === "\n") endPart();
      else if (c === "&" && next === ">") { endWord(); i += src[i + 2] === ">" ? 2 : 1; target = src[i] === ">" && src[i - 1] === ">" ? "append" : "over"; } // &> and &>>
      else if (c === "&" || c === "|") { endPart(); if (next === c || (c === "|" && next === "&")) i++; }
      else if ((c === "<" || c === ">") && next === "(") inner(2, ")"); // <( ) and >( ) run what's inside
      else if (c === "<" || c === ">") {
        if (word !== null && /^\d+$/.test(word)) word = null; else endWord(); // 2>…: the descriptor
        if (c === "<" && next === "<") fail(); // a here-doc or here-string: text this reader doesn't follow
        if (c === "<" && next === ">") { i++; target = "append"; } // <> writes into it without emptying it first
        else if (c === ">" && next === ">") { i++; target = "append"; }
        else { if (next === "&" || next === "|") i++; target = "over"; } // < file, <&0, > file, >| file, 2>&1, >&file
      } else if (c === "(") { if (word !== null) fail(); endPart(); i++; read(")"); }
      else if (c === ")") fail(); // one that closes nothing
      else if ((c === "{" || c === "}") && word === null && !words.length && (c === "}" || /\s/.test(next ?? " "))) { /* { …; } groups */ }
      else word = (word ?? "") + c;
    }
    if (closer) fail();
    endPart();
  };
  try { read(); return parts; } catch { return null; }
}

// What a command is to the journal, taken part by part: "other" if any part may change something
// (or can't be told apart from one that does), "check" if at least one part is a check and the
// rest are neutral, "neutral" if all of it is.
function commandKind(command: string, depth = 0): Kind {
  const parts = depth > 3 ? null : shellParts(command);
  if (!parts) return "other";
  let kind: Kind = "neutral";
  for (const part of parts) {
    const k = partKind(part, depth);
    if (k === "other") return "other";
    if (k === "check") kind = "check";
  }
  return kind;
}
function partKind({ words, appends }: Part, depth: number): Kind {
  if (appends) return "other";
  let w = words;
  // What may stand in front of a command without changing which one runs: VAR=value, env, time, command, exec, !.
  while (w.length && (/^[A-Za-z_]\w*=/.test(w[0]) || ["env", "time", "command", "exec", "!"].includes(w[0]))) {
    w = w.slice(1);
    if (w[0]?.startsWith("-")) return "other"; // env -S …, time -p …: not read any further
  }
  if (!w.length) return "neutral";
  const cmd = w[0];
  let args = w.slice(1);
  if (/[$\0]/.test(cmd)) return "other"; // the command is in a variable, or comes out of another one
  // sh -c '…': what it runs is that text. Any other script, sudo, xargs, eval: not followed.
  if (/^(ba|z|da)?sh$/.test(cmd)) return /^-[a-z]*c[a-z]*$/.test(args[0] ?? "") && args[1] !== undefined ? commandKind(args[1], depth + 1) : "other";
  // Which folder it works in isn't what it does: git -C dir status, npm --prefix dir test.
  if (/^(git|npm|pnpm|yarn)$/.test(cmd)) {
    for (;;) {
      if (/^(-C|--prefix|--dir|--cwd)$/.test(args[0] ?? "") && args.length > 2) args = args.slice(2);
      else if (/^--(prefix|dir|cwd)=/.test(args[0] ?? "")) args = args.slice(1);
      else break;
    }
  }
  if (CHECK.test([cmd, ...args].join(" "))) return "check";
  if (cmd === "git") return GIT_READS.test(args.join(" ")) && !(args[0] === "branch" && !branchLists(args.slice(1))) ? "neutral" : "other";
  if (cmd === "tee") return args.some((a) => /^(-[a-zA-Z]*a|--append)/.test(a)) ? "other" : "neutral";
  return NEUTRAL.has(cmd) ? "neutral" : "other";
}
// What git can be asked that only reads (status, diff, log and show are checks, above).
const GIT_READS = /^(rev-parse|rev-list|ls-files|ls-tree|blame|merge-base|cat-file|describe|shortlog|grep|branch|stash (list|show)|worktree list|reflog( show)?|remote( -v)?)(\s+-|$|\s+(?!(add|remove|rm|rename|set-url|delete|expire|drop|prune)\b))/;
// git branch that lists branches rather than making, moving or removing one.
function branchLists(args: string[]): boolean {
  if (args.some((a) => /^(-[dDmMcCfu]|--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description|track|no-track|create-reflog))/.test(a))) return false;
  return args.every((a) => a.startsWith("-")) || args.some((a) => /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)/.test(a));
}
// A command that puts the work to the test (tests, a linter, a build, a type check): what it says
// is whether the work holds up. Looking at git isn't one.
const VERIFIES = anyOf(VERIFYING);
export const verifies = (command: string) => VERIFIES.test(command);
export function journals(tool: string, input: any): boolean {
  // Filing or changing an Outpost ticket (tickets.service.ts) is a change; listing or reading them isn't.
  if (tool === "tickets") return input?.action === "create" || input?.action === "update";
  // Adding a Google Calendar event (gcal.service.ts) is a change; reading the calendar isn't.
  if (tool === "calendar") return input?.action === "add";
  // Appending to a camp wiki page (wiki.service.ts) adds an entry each time; replacing it leaves the same page.
  if (tool === "wiki_write") return input?.mode !== "replace";
  if (!JOURNALED.has(tool)) return false;
  if (tool !== "bash") return true;
  // A background process (procs.service.ts) can't be handed back to a run that's picked up again:
  // it ended with the run (or the outpost) that started it, so starting it again is the right
  // thing. The process_* tools that work with one aren't journaled either.
  if (input?.background === true) return false;
  const command = String(input?.command ?? "");
  let readOnly = false;
  try { readOnly = autoApproval(command) === "builtin"; } catch { /* treat as one that changes something */ }
  // A check is left out only when nothing else rides along: npm test && npm publish is a publish.
  return !readOnly && commandKind(command) !== "check";
}

type Rec =
  // exp: the expedition the run belongs to, so two quests of one crew member in one expedition (they
  // share this file) are known to be side by side, not one after the other.
  // work, brief: what the run is for (context.service.ts, Work), so the quest that carries the same
  // work on after a restart picks it up, and no other quest of that crew member does.
  // beside: it wasn't a message of yours that started the run (a job, a trigger, a goal's round,
  // someone stepping in for a turn): it runs beside what earlier runs left open, and overtakes none.
  | { kind: "run_start"; run: string; at: number; exp?: string; work?: string; brief?: string; beside?: true }
  | { kind: "run_end"; run: string; at: number }
  // You stopped the run. It stays open, for Resume to carry on; but a journal whose open runs were
  // all stopped by you is not kept for ever waiting for that (pruneJournals).
  | { kind: "run_stopped"; run: string; at: number }
  | { kind: "started"; run: string; op: string; tool: string; at: number }
  // failed: the tool threw, and nothing it did is known to have taken effect (failedCleanly), or it said
  // in words that it took none (tools.tool.ts, notDone): a run that picks it up runs it again. in: where its result holds (Tool.journalIn: a browser action's tab).
  | { kind: "done"; run: string; op: string; tool: string; at: number; result: string; failed?: boolean; in?: string }
  // Started, then refused before it did anything (you said no, or nobody was there to ask): as if
  // it had never started. A run that asks for it again under this id is asked again.
  | { kind: "not_run"; run: string; op: string; tool: string; at: number }
  // In journals written before 12/2026: a call was held back. No longer written, and not read: a
  // later run took it to mean the crew had been told, which the journal can't know (see the top).
  | { kind: "surfaced"; run: string; op: string; at: number };

// why: what the tool found out about a call it couldn't settle (bash: the command was still running
// when the outpost was killed, and the next start stopped it part-way), said to the crew with the warning.
export type Reconciled = { state: "done"; result: string } | { state: "not_done" } | { state: "unknown"; why?: string };

const live = new Set<string>(); // runs going right now in this process: never someone else's to take over
export const isLiveRun = (run: string) => live.has(run);

// A journal as it's on record. A line torn by a crash, or that isn't a record at all, is skipped.
const readJournal = (path: string): Rec[] => readJsonl<Rec>(path).filter((r) => r && typeof r === "object");
// The runs in a journal that something can still be picked up from: each one that never ended and
// that no run of another expedition has started after (the task has moved on since, so what it did
// is no longer the latest word). Runs are told apart by their id, not by where they sit in the
// file: a crew member with two quests in one conversation writes both to this journal, and the one
// that broke off is picked up whether or not the other started after it, or ended.
// me: the run that's reading (it, and the runs of its own expedition beside it, overtake nothing).
// carried: the expeditions the reader carries on (the one it replies to, and the ones that one was
// carrying: runchain.store.ts). Their runs are one line of work with the reader's, so none of them
// overtakes another.
// Two things are never a task moving on (kept.service.ts has the rule they keep):
//   - A run that wasn't a message of yours (run_start's beside) overtakes nothing. A job, a trigger
//     or a goal's round in the conversation, or someone stepping in for a turn, works beside what
//     was left to be carried on: the reply, or Resume, that comes after still has it.
//   - A run you stopped (run_stopped) is overtaken by nothing. It is Resume's to carry on for as
//     long as its conversation says so, and is ended when it is let go of (endRunsOf) or when the
//     run that carried it on ends.
function openRuns(recs: Rec[], me?: { run: string; exp: string }, carried: string[] = []): string[] {
  const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
  const stopped = new Set(recs.filter((r) => r.kind === "run_stopped").map((r) => r.run));
  const starts = recs.flatMap((r, at) => (r.kind === "run_start" ? [{ run: r.run, exp: r.exp ?? r.run, at, beside: r.beside === true }] : []));
  const mine = (s: { run: string; exp: string }) => !!me && (s.run === me.run || s.exp === me.exp);
  const line = new Set(carried);
  const overtakes = (later: { exp: string; at: number; beside: boolean }, s: { run: string; exp: string; at: number }) =>
    later.at > s.at && later.exp !== s.exp && !later.beside && !stopped.has(s.run) && !(line.has(later.exp) && line.has(s.exp));
  return starts.filter((s) => !ended.has(s.run) && !mine(s) && !starts.some((later) => overtakes(later, s) && !mine(later))).map((s) => s.run);
}

// Which saved records a run picks up, of those it could (its conversation's and crew member's, left
// by the run it replies to): the ones saved for the same work, and of those the ones with its
// brief word for word when there are any. So a quest gets back what was saved for that quest, and
// what was saved for another is left for it. A record written before records said what they were
// for goes to whichever run comes first, as it always did, when nothing was saved for this work
// itself. (A run that doesn't say what it is for takes them all, as before.)
export function savedFor<T extends { work?: string; brief?: string }>(saved: T[], mine?: Work): T[] {
  if (!mine) return saved;
  const same = saved.filter((s) => s.work === mine.key);
  const exact = mine.brief ? same.filter((s) => s.brief === mine.brief) : [];
  return exact.length ? exact : same.length ? same : saved.filter((s) => s.work === undefined);
}

// The outpost is closing (queue.service.ts says so as it stops everything). A run stopped by that
// is not one the user stopped: it's left as a crash would leave it, so it can be picked up after
// the restart with what it did still on record.
let closing = false;
export const campClosing = () => closing;
export function markCampClosing(on = true) { closing = on; if (on) countNow(); }

// Same input, same text: keys sorted, so {a,b} and {b,a} are one operation.
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
const hash = (s: string) => sha256(s, 16);
const textOf = (out: ToolOutput) => (typeof out === "string" ? out : out.map((b: any) => (b?.type === "text" ? b.text : `[${b?.type ?? "content"}]`)).join("\n"));

type Outcome = { result: string; failed?: boolean; in?: string };

// Whether a tool that threw can be taken to have done nothing, so that a run that picks the call up
// runs it again rather than handing back the old error. Most throw before they act (a bad input, a
// path refused, a server that says no or can't be reached). Not trusted:
//   - an error from waiting on the other end (a timeout, a connection dropped part-way): the request
//     may have reached it and been acted on;
//   - a tool that can throw after part of its effect: bug_report_replay (the steps it replayed before
//     the one that failed), generate_image (the paid call made, the picture not saved; its reconcile
//     looks for the file).
// One that isn't is left as started with no outcome, as a crash leaves it: held back, and checked.
// (bash doesn't throw for a command that fails: its exit code is its result, reused like any other,
// since a command can do part of its work before it fails.)
// A tool that answers a failure in words says the same in its own terms (tools.tool.ts, notDone and
// outcomeUnknown), using mayHaveActed for an error from the other end.
const PARTIAL = new Set(["bug_report_replay", "generate_image"]);
const UNSURE_CODES = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNABORTED", "EPIPE", "ESOCKETTIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const UNSURE_WORDS = /\b(timed? ?out|timeout|ETIMEDOUT|ECONNRESET|ECONNABORTED|EPIPE|socket hang up|connection (was )?(reset|closed|lost))\b/i;
export function failedCleanly(tool: string, err: any): boolean {
  if (PARTIAL.has(tool)) return false;
  for (let e = err, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (UNSURE_CODES.has(e.code) || e.name === "AbortError" || e.name === "TimeoutError") return false;
    if (e.killed === true) return false; // a program stopped when its time ran out (execFile's timeout): it may have sent it
    if (UNSURE_WORDS.test(String(e.message ?? e.stderr ?? ""))) return false;
  }
  return !UNSURE_WORDS.test(String(err?.stderr ?? ""));
}
// Whether a request that failed with this error may still have reached the other end and been acted
// on (failedCleanly's rule, for any tool): a timeout, a dropped connection, a program killed on its timer.
export const mayHaveActed = (err: unknown): boolean => !failedCleanly("", err);

export class OpJournal {
  readonly path: string;
  private counts = new Map<string, number>();
  private prior = new Map<string, { tool: string; started?: boolean; done?: Outcome }>();
  private taken: string[] = []; // the runs this one picked up from: they end when it does
  // continues: the expedition this one replies to, then the ones that one carried on when it broke
  // off (runchain.store.ts). Only their unfinished work is picked up: their runs of this task that
  // never finished, aren't going now, and that nothing outside them has run after.
  // expedition: the one this run is part of (left out, it's taken to be on its own).
  // work: what this run is for. Of those runs it picks up the ones that were for the same work
  // (savedFor): a crew member's quests in one conversation share this file, and each gets its own back.
  // beside: it wasn't a message of yours that started this run, so it overtakes nothing (openRuns).
  // Left out, the run's own context says (context.service.ts, runsBeside).
  constructor(readonly task: string, readonly run: string, continues?: string | string[], private readonly expedition?: string, private readonly work?: Work, private readonly beside = runsBeside()) {
    this.path = `${OPS_DIR}/${task.replace(/[^\w.-]+/g, "_").slice(0, 120)}.jsonl`;
    const carried = [continues ?? []].flat();
    if (!carried.length) return;
    const recs = readJournal(this.path);
    const starts = new Map(recs.flatMap((r) => (r.kind === "run_start" ? [[r.run, r] as const] : [])));
    const open = openRuns(recs, { run, exp: expedition ?? run }, carried).filter((r) => !live.has(r) && carried.some((e) => r.startsWith(`${e}:`)));
    this.taken = savedFor(open.map((r) => ({ run: r, work: starts.get(r)?.work, brief: starts.get(r)?.brief })), work).map((s) => s.run);
    if (!this.taken.length) return;
    const from = new Set(this.taken);
    for (const r of recs) {
      if (!from.has(r.run) || !("op" in r)) continue;
      const slot = this.prior.get(r.op) ?? { tool: "tool" in r ? r.tool : "?" };
      // (Started again after an outcome: a failure run again. What it said before no longer stands.)
      if (r.kind === "started") { slot.started = true; delete slot.done; }
      if (r.kind === "not_run") slot.started = false;
      if (r.kind === "done") slot.done = { result: r.result, ...(r.failed ? { failed: true } : {}), ...(r.in !== undefined ? { in: r.in } : {}) };
      this.prior.set(r.op, slot);
    }
  }
  private write(r: Rec) {
    mkdirSync(OPS_DIR, { recursive: true });
    appendLine(this.path, JSON.stringify(r));
  }
  // What it picked up is written down again as its own, so a run that picks this one up in turn
  // (if it too breaks off) still has it: the runs this one took from are overtaken by it, and only
  // this one's records are read from then on.
  // One that can't be written (a full disk) throws, and leaves this run not going: nothing holds it.
  begin() {
    live.add(this.run);
    try {
      this.write({ kind: "run_start", run: this.run, at: Date.now(), ...(this.expedition ? { exp: this.expedition } : {}),
        ...(this.work ? { work: this.work.key, ...(this.work.brief ? { brief: this.work.brief } : {}) } : {}), ...(this.beside ? { beside: true } : {}) });
      for (const [op, p] of this.prior) {
        if (p.done) this.done(op, p.tool, p.done.result, p.done.failed, p.done.in);
        else if (p.started) this.started(op, p.tool);
      }
    } catch (err) {
      live.delete(this.run);
      throw err;
    }
    keepCounting();
    sweep();
  }
  // A run that ended on its own terms (done, out of turns, over budget…): nothing of it is continued,
  // nor of the runs it picked up from (what they did is now part of what it did).
  end() {
    live.delete(this.run);
    for (const run of this.taken) this.write({ kind: "run_end", run, at: Date.now() });
    this.write({ kind: "run_end", run: this.run, at: Date.now() });
    compactJournal(this.path);
  }
  // A run that failed part-way, or was cut off (the outpost closed under it, or you stopped it):
  // left open, so a run that continues it can reuse what it did. stopped: it was you who stopped it.
  abandon(stopped = false) {
    live.delete(this.run);
    if (stopped) try { this.write({ kind: "run_stopped", run: this.run, at: Date.now() }); } catch { /* it is kept as one that broke off */ }
  }
  private idOf(base: string, n: number) { return `op_${hash(`${this.task}\n${base}\n${n}`)}`; }
  opId(tool: string, input: unknown): string {
    const base = `${tool}\n${canonical(input)}`;
    const n = this.counts.get(base) ?? 0;
    this.counts.set(base, n + 1);
    return this.idOf(base, n);
  }
  priorOf(op: string) { return this.prior.get(op); }
  // Whether the next call like this one would be held back too: it was also started by a run
  // this one picked up, with no outcome on record (a retry that was cut off in its turn).
  nextHeld(tool: string, input: unknown): boolean {
    const base = `${tool}\n${canonical(input)}`;
    const next = this.prior.get(this.idOf(base, this.counts.get(base) ?? 0));
    return !!next?.started && !next.done;
  }
  // How many times each call has been made so far. Kept with a run's saved transcript (runstore.store.ts):
  // a run restored from it carries on counting where that one stopped, so a call the transcript
  // already holds isn't mistaken for the next one like it, and a call that was under way when the
  // run broke off gets the id it had.
  callCounts(): [string, number][] { return [...this.counts]; }
  seedCounts(counts: [string, number][]) { for (const [k, n] of counts) if (typeof k === "string" && Number.isFinite(n)) this.counts.set(k, n); }
  started(op: string, tool: string) { this.write({ kind: "started", run: this.run, op, tool, at: Date.now() }); }
  notRun(op: string, tool: string) { this.write({ kind: "not_run", run: this.run, op, tool, at: Date.now() }); }
  done(op: string, tool: string, out: ToolOutput, failed = false, where?: string) {
    this.write({ kind: "done", run: this.run, op, tool, at: Date.now(), result: textOf(out).slice(0, 20_000), ...(failed ? { failed: true } : {}), ...(where !== undefined ? { in: where } : {}) });
  }
}

// After a run ends, drop what it wrote down (nothing is ever picked up from a run that ended),
// keeping its run_start/run_end so it's still known to have run, and ended. A run that hasn't ended is left exactly
// as written: it may be going right now beside this one, or have broken off, and what it did is
// handed back word for word to the run that continues it.
export function compactJournal(path: string) {
  try {
    const recs = readJournal(path);
    const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
    const out = recs.filter((r) => r.kind === "run_start" || r.kind === "run_end" || !ended.has(r.run));
    if (out.length < recs.length) writeAtomic(path, out.map((r) => JSON.stringify(r)).join("\n") + "\n");
  } catch { /* a fat journal is no loss next time */ }
}

// What these runs (expeditions) left in a conversation is let go of (kept.service.ts): their runs
// that never ended are ended in every journal of the conversation, so nothing is picked up from
// them any more. Never one that's going now.
export function endRunsOf(thread: string, expeditions: string[]) {
  const start = `${thread}:`.replace(/[^\w.-]+/g, "_");
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return; } // none yet
  for (const name of names) {
    if (!name.startsWith(start) || !name.endsWith(".jsonl")) continue;
    const path = `${OPS_DIR}/${name}`;
    try {
      const recs = readJournal(path);
      const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
      const theirs = [...new Set(recs.filter((r) => r.kind === "run_start").map((r) => r.run))]
        .filter((run) => !ended.has(run) && !live.has(run) && expeditions.some((e) => run.startsWith(`${e}:`)));
      if (!theirs.length) continue;
      for (const run of theirs) appendLine(path, JSON.stringify({ kind: "run_end", run, at: Date.now() } satisfies Rec));
      compactJournal(path);
    } catch { /* left open: pruned later */ }
  }
}

// These runs (expeditions) were stopped by you, and the outpost went down before they had closed
// (kept.service.ts, stoppedBeforeItClosed): their runs that never ended are marked as a stopped
// run's are when it closes, in every journal of the conversation. Never one that's going now.
export function stopRunsOf(thread: string, expeditions: string[]) {
  const start = `${thread}:`.replace(/[^\w.-]+/g, "_");
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return; } // none yet
  for (const name of names) {
    if (!name.startsWith(start) || !name.endsWith(".jsonl")) continue;
    const path = `${OPS_DIR}/${name}`;
    try {
      const recs = readJournal(path);
      const settled = new Set(recs.filter((r) => r.kind === "run_end" || r.kind === "run_stopped").map((r) => r.run));
      for (const run of new Set(recs.filter((r) => r.kind === "run_start").map((r) => r.run))) {
        if (settled.has(run) || live.has(run) || !expeditions.some((e) => run.startsWith(`${e}:`))) continue;
        appendLine(path, JSON.stringify({ kind: "run_stopped", run, at: Date.now() } satisfies Rec));
      }
    } catch { /* it is kept as one that broke off */ }
  }
}

// Whether a journal of the conversation still holds runs of this one (an expedition) that you stopped
// and nothing has ended since. The chain file says so first (runchain.store.ts); this is for when
// it can't: swept a week on while an aside kept the journal fresh, or dropped from a full chain.
export function stoppedInJournal(thread: string, expedition: string): boolean {
  const start = `${thread}:`.replace(/[^\w.-]+/g, "_");
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return false; } // none yet
  for (const name of names) {
    if (!name.startsWith(start) || !name.endsWith(".jsonl")) continue;
    try {
      const recs = readJournal(`${OPS_DIR}/${name}`);
      const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
      if (recs.some((r) => r.kind === "run_stopped" && !ended.has(r.run) && r.run.startsWith(`${expedition}:`))) return true;
    } catch { /* not to be read: as if it weren't there */ }
  }
  return false;
}

// ---------- Old journals ----------
// There's a journal for every task a crew member is given, and each is read for one thing only:
// what its latest runs did, if they never ended. So a journal whose latest run ended holds nothing a
// later run can use, and it goes once it has sat untouched for JOURNAL_KEEP_DAYS. One with a run that
// broke off part-way through its changes (and nothing run since) is what a reply to that run picks
// up from, however long after: that one is never removed here.
// The rest are a run that can still be picked up but isn't waited for for ever: one you stopped
// (Resume carries it on), and one that broke off before it had changed anything (its transcript is
// what a reply picks up). Each goes after the keeping time too, but counted on the outpost's own
// clock (upTime, below), not by the file's date alone: the wall clock can jump a week in a moment (a
// wrong clock put right, a VM resumed), and a run cut off an hour before must not lose the journal
// that says what it already did. While the journal stays, so do the run's transcripts, board and
// chain (pruneRuns, runstore.store.ts, asks openInJournals).
export const JOURNAL_KEEP_DAYS = 7;
const SWEEP_EVERY = 6 * 3_600_000; // how often old journals are looked for (as a run begins)

// Whether a later run could still pick something up from this journal, however long after. A run
// you stopped isn't waited for like that: Resume carries it on while its journal is here, and once
// the outpost has run for the keeping time with the journal untouched, it goes.
function resumable(recs: Rec[]): boolean {
  const stopped = new Set(recs.filter((r) => r.kind === "run_stopped").map((r) => r.run));
  const open = new Set(openRuns(recs).filter((r) => !stopped.has(r)));
  return recs.some((r) => open.has(r.run) && "op" in r);
}

// The outpost's own clock: how long it has been up, summed over its starts, in camp/ops/.kept-clock.json.
// Each count adds the time since this process's last one (or since it started, for its first), as
// the monotonic clock measured it, and never more than the wall clock moved since the file was last
// written (two camp processes don't count the same hour twice). So a jump of the wall clock adds
// nothing, and nor does a machine that was off or asleep: a week on this clock is a week the outpost
// was there to see. It's counted as a sweep looks, every CLOCK_EVERY while the outpost is up, as it
// closes and as the process exits (keepCounting), so an outpost that's up for a morning each day
// counts its mornings. The file also holds, for each journal, its date when first seen with that
// date and the clock then (seen): a journal written to again starts over.
const CLOCK = `${OPS_DIR}/.kept-clock.json`;
const CLOCK_EVERY = 15 * 60_000;
type KeptClock = { up: number; at: number; seen: Record<string, { mtime: number; since: number }> };
let started = performance.now(); // when this process began, as the monotonic clock has it: its first count runs from here
const marks = new Map<string, number>(); // camp folder → performance.now() at this process's last count there
function tick(wall: number, mono = performance.now()): KeptClock {
  const c = readJsonFile<any>(CLOCK, null) as any;
  const kept = c && Number.isFinite(c.up) && Number.isFinite(c.at);
  const was: KeptClock = kept ? { up: c.up, at: c.at, seen: c.seen && typeof c.seen === "object" ? c.seen : {} } : { up: 0, at: wall, seen: {} };
  const camp = process.cwd(), last = marks.get(camp) ?? started;
  marks.set(camp, mono);
  // (With no clock on file there's no other process's count to stay under: this one's time is its own.)
  const step = Math.max(0, kept ? Math.min(mono - last, wall - was.at) : mono - last);
  return { ...was, up: was.up + step, at: wall };
}
const keepClock = (c: KeptClock) => { try { writeJsonAtomic(CLOCK, c); } catch { /* counted again next time */ } };
// How long the outpost has been up, by its own clock, counting up to now.
export function upTime(wall = Date.now(), mono?: number): number {
  const c = tick(wall, mono);
  keepClock(c);
  return c.up;
}
// From the start (in a camp that already keeps the clock) or the first run that begins here, the
// clock is kept up to date while this process is up, and once more as it goes. Only a camp that has
// a clock, or a run here, is counted: a process that only loads this module in a camp with neither
// (a test, a script) writes nothing.
const counting = new Set<string>(); // camp folders this process keeps the clock of
let timer: ReturnType<typeof setInterval> | undefined;
function countNow() {
  for (const camp of counting) {
    if (camp !== process.cwd()) continue; // (paths are the camp folder's own: only that folder's can be written from here)
    try { upTime(); } catch { /* counted next time */ }
  }
}
function keepCounting() {
  counting.add(process.cwd());
  if (timer) return;
  timer = setInterval(countNow, CLOCK_EVERY);
  timer.unref?.();
  process.once("exit", countNow);
}
try { if (existsSync(CLOCK)) keepCounting(); } catch { /* counted from the first run */ }
// For tests: this process's count as if it had just started, at mono on the monotonic clock.
export function restartClockForTests(mono = performance.now()) { started = mono; marks.clear(); }

// Remove the journals nothing can be picked up from. Never one that was written to within the
// keeping time (a run may be going in it, here or in another camp process), nor one of a run going now.
// up: the outpost's clock now (upTime); tests pass a later one.
export function pruneJournals(now = Date.now(), up?: number): { files: number; bytes: number } {
  const gone = { files: 0, bytes: 0 };
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return gone; } // none yet
  const clock = tick(now);
  const at = up ?? clock.up;
  const seen: KeptClock["seen"] = {};
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const path = `${OPS_DIR}/${name}`;
    try {
      const st = statSync(path);
      if (!st.isFile()) continue;
      const was = clock.seen[name];
      seen[name] = { mtime: st.mtimeMs, since: was && was.mtime === st.mtimeMs ? was.since : at };
      if (now - st.mtimeMs < JOURNAL_KEEP_DAYS * DAY) continue;
      const recs = readJournal(path);
      if (resumable(recs) || recs.some((r) => live.has(r.run))) continue;
      // A run that can still be picked up waits the keeping time on the outpost's clock as well.
      if (openRuns(recs).length && at - seen[name].since < JOURNAL_KEEP_DAYS * DAY) continue;
      if (statSync(path).mtimeMs !== st.mtimeMs) continue; // written to while it was being read: in use after all
      archiveFile("ops", path) ?? rmSync(path); // out of the working folder, kept in camp/archive/ops/: what each run changed, and in what order
      delete seen[name];
      gone.files++;
      gone.bytes += st.size;
    } catch { /* gone meanwhile, or not to be read: left as it is */ }
  }
  keepClock({ up: clock.up, at: clock.at, seen });
  return gone;
}

// The runs each journal still holds open, that a run may pick up (one that broke off, or that you
// stopped), by the journal's name without ".jsonl" (it is the transcript's, runstore.store.ts).
// What pruneRuns keeps whatever its age: a transcript, board or chain goes only once its journal has.
export function openInJournals(): Map<string, Set<string>> {
  const open = new Map<string, Set<string>>();
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return open; } // none yet
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const runs = openInJournal(name.slice(0, -".jsonl".length));
    if (runs.size) open.set(name.slice(0, -".jsonl".length), runs);
  }
  return open;
}
// The same for one journal, by that name.
// starting: a run about to begin in it (its expedition, whether it is beside, and what it carries).
// The answer is then the runs that will still be open once it has: the ones it doesn't overtake,
// whose transcripts it must not write over (runstore.store.ts).
export function openInJournal(name: string, starting?: { run: string; exp: string; beside: boolean; carried: string[] }): Set<string> {
  try {
    const recs = readJournal(`${OPS_DIR}/${name}.jsonl`);
    if (!starting) return new Set(openRuns(recs));
    const begun: Rec = { kind: "run_start", run: starting.run, at: Date.now(), exp: starting.exp, ...(starting.beside ? { beside: true as const } : {}) };
    return new Set(openRuns([...recs, begun], undefined, [starting.exp, ...starting.carried]).filter((r) => r !== starting.run));
  } catch { return new Set(); /* not to be read: as if it weren't there */ }
}
// Looked for as a run begins, a few times a day at most. Never a reason for the run to fail.
const sweepDue = oncePerCamp(SWEEP_EVERY); // kept for each camp folder
function sweep(now = Date.now()) {
  if (!sweepDue(now)) return;
  try { pruneJournals(now); } catch { /* a journal left lying is no loss */ }
}

// A tool whose every call is journaled. notice: what to tell the feed when a call is reused or held back.
// One named in JOURNALED is known by its name, and journals() says which of its calls are changes;
// one that says what it's known by (journalAs: an MCP connector's that isn't known to be read-only)
// is journaled on every call. Two calls are the same when what they're known by and their input are.
export function journaled(t: Tool & { reconcile?: (input: any, op: string) => Promise<Reconciled> }, j: OpJournal, notice: (text: string) => void): Tool {
  const run = t.run;
  if (!run || !("name" in t.def)) return t;
  const name = t.def.name;
  const as = t.journalAs ?? (JOURNALED.has(name) ? name : null);
  if (!as) return t;
  return {
    ...t,
    run: async (input: any, ctx?: { opId?: string }) => {
      if (!t.journalAs && !journals(name, input)) return run(input, ctx);
      const op = ctx?.opId ?? j.opId(as, input);
      const before = j.priorOf(op);
      // One that failed did nothing (only those are on record as failed: see failedCleanly), so it
      // runs again, under this id, as if it had never been asked for. Its old error isn't handed back.
      if (before?.done?.failed) notice(`🔁 ${name} failed before this task was picked up again (${op}); a failure did nothing, so it runs again.`);
      else if (before?.done) {
        // A result that holds only where it was made (a browser action's tab), and that isn't the one
        // in hand now (the outpost restarted, the browser closed): not handed back as if it stood, and
        // not run again either, since it may have sent something (a form, an order). The crew looks.
        // Asking again is the next call like it, which runs.
        const now = t.journalIn?.();
        if (t.journalIn && (before.done.in === undefined || now !== before.done.in)) {
          notice(`⚠️ ${name} already ran before this task was picked up again (${op}), on a page that's gone since. It wasn't run again.`);
          j.done(op, name, before.done.result, false, before.done.in);
          throw new Error(`Not run: this exact call already ran earlier in this task (operation ${op}), but the page it acted on is gone (the browser was closed or the outpost restarted since), ` +
            `so what it did may not be there any more. What it said then:\n${before.done.result}\n` +
            "Open the page again and look before going on: a form or order it sent may have gone through, and typing that wasn't sent is lost. " +
            "If it needs doing again, make the same call again and it will run.");
        }
        notice(`↩️ ${name} already ran before this task was picked up again (${op}): its recorded result is reused, and it isn't run a second time.`);
        j.done(op, name, before.done.result, false, before.done.in);
        return `[Recorded result reused: this exact call already ran earlier in this task (operation ${op}), so it wasn't run again. If you need a fresh result, change the call.]\n` + before.done.result;
      }
      // Started, with no outcome on record: held back every time it's asked for under this id,
      // whichever run asks. That a run before this one held it back too says nothing about what
      // this crew knows: that run may have broken off before its transcript took the answer, and
      // then this one was restored without it. (The retry a crew makes once it's told is the next
      // call like it, under the next id: see the top of the file.)
      if (before?.started && !before.done) {
        const settled = t.reconcile ? await t.reconcile(input, op).catch((): Reconciled => ({ state: "unknown" })) : { state: "unknown" as const };
        if (settled.state === "done") {
          notice(`↩️ ${name} had started before this task was picked up again (${op}); it's confirmed to have taken effect, so it isn't run again.`);
          j.done(op, name, settled.result);
          return `[Confirmed already done earlier in this task (operation ${op}): not run again.]\n${settled.result}`;
        }
        if (settled.state === "unknown") {
          const why = settled.why ? ` ${settled.why}` : "";
          notice(`⚠️ ${name} had started before this task was picked up again (${op}), and whether it took effect isn't known.${why} It wasn't run again.`);
          throw new Error(`Not run: this exact call (operation ${op}) started earlier in this task but its outcome was never recorded, so it may already have taken effect.${why} ` +
            "Check whether it did (look for the file, commit, pull request, comment or message it would have made) before running it again. If it didn't, make the same call again" +
            (!ctx?.opId && j.nextHeld(as, input) ? ": a retry of it was cut off as well, so you'll be asked to check once more before it runs." : " and it will run."));
        }
      }
      j.started(op, name);
      // A call that comes back once its run has been cut off (the outpost is closing, or you
      // stopped the run) was cut off by that, however it says so: some tools throw, others answer in
      // words (bash's "Stopped by the user.", a replay that "was stopped", a review "not posted").
      // It's left as started with no outcome, as a crash would leave it, so the run that carries
      // this on checks whether it took effect instead of being handed what the call said as it
      // was cut off. One that came back before that is on record as it finished.
      // One the tool says was refused before it acted did nothing, cut off or not (a card the closing
      // or Stop answered "no" included): it's on record as not run, so no run is told to look for its effect.
      // A tool that answers in words can say what a failure did (tools.tool.ts, notDone and
      // outcomeUnknown): one that did nothing is on record as failed, and runs again when picked up;
      // one whose effect can't be told is left as started with no outcome, like a crash leaves it.
      const cutOff = () => closing || !!currentSignal()?.aborted;
      let refused = false;
      let said: "not_done" | "unknown" | undefined;
      // The outcome can't always be written (a full disk). Then the "started" line is what a later
      // run sees, and holds the call back; this run is told what happened, and the camp's error log too.
      const record = (write: () => void): boolean => {
        try { write(); return true; } catch (e) { failed(`journal: ${name}'s outcome couldn't be recorded (${op})`, e, { op, tool: name }); return false; }
      };
      let out: ToolOutput;
      try {
        out = await run(input, { opId: op, refused: () => { refused = true; }, outcome: (o) => { said = o; } });
      } catch (err: any) {
        if (refused) record(() => j.notRun(op, name));
        // (One that may have taken effect is left as started, with no outcome: failedCleanly.)
        else if (!cutOff() && said !== "unknown" && (said === "not_done" || failedCleanly(name, err))) record(() => j.done(op, name, `Error: ${err?.stderr || err?.message || err}`, true));
        throw err;
      }
      if (refused) record(() => j.notRun(op, name));
      else if (cutOff() || said === "unknown") { /* left as started with no outcome */ }
      else if (said === "not_done") record(() => j.done(op, name, out, true));
      else if (!record(() => j.done(op, name, out, false, t.journalIn?.()))) {
        // It ran, and the journal doesn't say so. Not a failed call: asked again, it would run again.
        notice(`⚠️ ${name} ran (${op}), but its result couldn't be written to this task's journal.`);
        const head = `[This call took effect, but couldn't be recorded in this task's journal (operation ${op}): the disk may be full. ` +
          "Don't make it again: what it did is below. If this task is picked up later, it will be held back and you'll be asked to check.]\n";
        return typeof out === "string" ? head + out : [{ type: "text", text: head }, ...out];
      }
      return out;
    },
  };
}

// Responses IDs, unlike legacy replay ordinals, survive compaction. Keep exact
// results in the private checkpoint DB, never in the general activity log.
export function planJournal(db: import("node:sqlite").DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS plan_ops (
    thread TEXT, call TEXT, signature TEXT NOT NULL, state TEXT NOT NULL, result TEXT,
    PRIMARY KEY(thread, call))`);
  return async (thread: string, call: string, name: string, args: unknown, approved: boolean,
    execute: () => Promise<string>, reconcile: () => Promise<Reconciled>) => {
    const signature = canonical({ name, args });
    const row = db.prepare("SELECT * FROM plan_ops WHERE thread=? AND call=?").get(thread, call);
    if (!approved || row && row.signature !== signature) throw new Error("Tool permission or identity mismatch");
    if (row?.state === "done" && typeof row.result === "string") return row.result;
    let result: string;
    if (row) {
      const found = await reconcile();
      if (found.state !== "done") throw new Error("Uncertain operation. Review before continuing.");
      result = found.result;
    } else {
      db.prepare("INSERT INTO plan_ops VALUES (?, ?, ?, 'started', NULL)").run(thread, call, signature);
      result = await execute();
    }
    db.prepare("UPDATE plan_ops SET state='done', result=? WHERE thread=? AND call=?").run(result, thread, call);
    return result;
  };
}
