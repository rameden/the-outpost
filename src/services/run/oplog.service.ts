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
//     told to check before trying again (the next identical call then runs).
// The journal lives in camp/ops/<task>.jsonl. One that nothing can be picked up from any more is
// removed once it has sat untouched for a week (pruneJournals, below).

import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { appendLine, readJsonl, writeAtomic } from "../../utils/atomic.js";
import { sha256 } from "../../utils/hash.js";
import { archiveFile } from "../../stores/archive.store.js";
import { autoApproval } from "./shell.service.js";
import type { Tool, ToolOutput } from "../../tools/tools.tool.js";
import { DAY_MS as DAY } from "../../utils/time.js";
import { oncePerCamp } from "../../utils/throttle.js";
import { campDir } from "../../config/paths.js";
import type { Work } from "./context.service.js";

export const OPS_DIR = campDir("ops");
// The tools whose calls change something outside the conversation. tickets and calendar only change
// something for some actions; journals() below says which, but they must be here to be wrapped at all.
export const JOURNALED = new Set(["tickets", "calendar", "bash", "write_file", "edit_file", "post_review", "describe_pull_request", "generate_image", "browser_click", "browser_type", "browser_key", "figma_comment", "bug_report_replay"]);
// A command that only reads, or checks (tests, linters, builds, type checks), is run afresh every
// time: its answer is the point, and an old one would be stale.
const VERIFYING = [
  "(npm|pnpm|yarn|bun)\\s+(run\\s+)?(test|lint|typecheck|check|build)\\b",
  "npx\\s+(tsc|eslint|jest|vitest|mocha|tsx\\s+--test)\\b",
  "(tsc|eslint|pytest|jest|vitest|mocha)\\b", "go\\s+(test|vet|build)\\b", "cargo\\s+(test|check|build|clippy)\\b",
  "make\\s+(test|check|lint)\\b", "node\\s+\\S*(test|check|spec)\\S*",
];
const anyOf = (list: string[]) => new RegExp("(^|[;&|]\\s*)(" + list.join("|") + ")");
const CHECK = anyOf([...VERIFYING, "git\\s+(status|diff|log|show)\\b"]);
// A command that puts the work to the test (tests, a linter, a build, a type check): what it says
// is whether the work holds up. Looking at git isn't one.
const VERIFIES = anyOf(VERIFYING);
export const verifies = (command: string) => VERIFIES.test(command);
export function journals(tool: string, input: any): boolean {
  // Filing or changing an Outpost ticket (tickets.service.ts) is a change; listing or reading them isn't.
  if (tool === "tickets") return input?.action === "create" || input?.action === "update";
  // Adding a Google Calendar event (gcal.service.ts) is a change; reading the calendar isn't.
  if (tool === "calendar") return input?.action === "add";
  if (!JOURNALED.has(tool)) return false;
  if (tool !== "bash") return true;
  // A background process (procs.service.ts) can't be handed back to a run that's picked up again:
  // it ended with the run (or the outpost) that started it, so starting it again is the right
  // thing. The process_* tools that work with one aren't journaled either.
  if (input?.background === true) return false;
  const command = String(input?.command ?? "");
  let readOnly = false;
  try { readOnly = autoApproval(command) === "builtin"; } catch { /* treat as one that changes something */ }
  return !readOnly && !CHECK.test(command);
}

type Rec =
  // exp: the expedition the run belongs to, so two quests of one crew member in one expedition (they
  // share this file) are known to be side by side, not one after the other.
  // work, brief: what the run is for (context.service.ts, Work), so the quest that carries the same
  // work on after a restart picks it up, and no other quest of that crew member does.
  | { kind: "run_start"; run: string; at: number; exp?: string; work?: string; brief?: string }
  | { kind: "run_end"; run: string; at: number }
  | { kind: "started"; run: string; op: string; tool: string; at: number }
  | { kind: "done"; run: string; op: string; tool: string; at: number; result: string; failed?: boolean }
  | { kind: "surfaced"; run: string; op: string; at: number };

export type Reconciled = { state: "done"; result: string } | { state: "not_done" } | { state: "unknown" };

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
function openRuns(recs: Rec[], me?: { run: string; exp: string }, carried: string[] = []): string[] {
  const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
  const starts = recs.flatMap((r, at) => (r.kind === "run_start" ? [{ run: r.run, exp: r.exp ?? r.run, at }] : []));
  const mine = (s: { run: string; exp: string }) => !!me && (s.run === me.run || s.exp === me.exp);
  const line = new Set(carried);
  const overtakes = (later: { exp: string; at: number }, s: { exp: string; at: number }) => later.at > s.at && later.exp !== s.exp && !(line.has(later.exp) && line.has(s.exp));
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
export function markCampClosing(on = true) { closing = on; }

// Same input, same text: keys sorted, so {a,b} and {b,a} are one operation.
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
const hash = (s: string) => sha256(s, 16);
const textOf = (out: ToolOutput) => (typeof out === "string" ? out : out.map((b: any) => (b?.type === "text" ? b.text : `[${b?.type ?? "content"}]`)).join("\n"));

export class OpJournal {
  readonly path: string;
  private counts = new Map<string, number>();
  private prior = new Map<string, { tool: string; started?: boolean; done?: { result: string; failed?: boolean }; surfaced?: boolean }>();
  private taken: string[] = []; // the runs this one picked up from: they end when it does
  // continues: the expedition this one replies to, then the ones that one carried on when it broke
  // off (runchain.store.ts). Only their unfinished work is picked up: their runs of this task that
  // never finished, aren't going now, and that nothing outside them has run after.
  // expedition: the one this run is part of (left out, it's taken to be on its own).
  // work: what this run is for. Of those runs it picks up the ones that were for the same work
  // (savedFor): a crew member's quests in one conversation share this file, and each gets its own back.
  constructor(readonly task: string, readonly run: string, continues?: string | string[], private readonly expedition?: string, private readonly work?: Work) {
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
      if (r.kind === "started") slot.started = true;
      if (r.kind === "done") slot.done = { result: r.result, ...(r.failed ? { failed: true } : {}) };
      if (r.kind === "surfaced") slot.surfaced = true;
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
  begin() {
    live.add(this.run);
    this.write({ kind: "run_start", run: this.run, at: Date.now(), ...(this.expedition ? { exp: this.expedition } : {}),
      ...(this.work ? { work: this.work.key, ...(this.work.brief ? { brief: this.work.brief } : {}) } : {}) });
    for (const [op, p] of this.prior) {
      if (p.done) this.done(op, p.tool, p.done.result, p.done.failed);
      else if (p.started) this.started(op, p.tool);
      if (!p.done && p.surfaced) this.surfaced(op);
    }
    sweep();
  }
  // A run that ended on its own terms (done, stopped, out of turns…): nothing of it is continued,
  // nor of the runs it picked up from (what they did is now part of what it did).
  end() {
    live.delete(this.run);
    for (const run of this.taken) this.write({ kind: "run_end", run, at: Date.now() });
    this.write({ kind: "run_end", run: this.run, at: Date.now() });
    compactJournal(this.path);
  }
  // A run that failed part-way: left open, so a run that continues it can reuse what it did.
  abandon() { live.delete(this.run); }
  opId(tool: string, input: unknown): string {
    const base = `${tool}\n${canonical(input)}`;
    const n = this.counts.get(base) ?? 0;
    this.counts.set(base, n + 1);
    return `op_${hash(`${this.task}\n${base}\n${n}`)}`;
  }
  priorOf(op: string) { return this.prior.get(op); }
  // How many times each call has been made so far. Kept with a run's saved transcript (runstore.store.ts):
  // a run restored from it carries on counting where that one stopped, so a call the transcript
  // already holds isn't mistaken for the next one like it, and a call that was under way when the
  // run broke off gets the id it had.
  callCounts(): [string, number][] { return [...this.counts]; }
  seedCounts(counts: [string, number][]) { for (const [k, n] of counts) if (typeof k === "string" && Number.isFinite(n)) this.counts.set(k, n); }
  started(op: string, tool: string) { this.write({ kind: "started", run: this.run, op, tool, at: Date.now() }); }
  done(op: string, tool: string, out: ToolOutput, failed = false) {
    this.write({ kind: "done", run: this.run, op, tool, at: Date.now(), result: textOf(out).slice(0, 20_000), ...(failed ? { failed: true } : {}) });
  }
  surfaced(op: string) { this.write({ kind: "surfaced", run: this.run, op, at: Date.now() }); }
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

// ---------- Old journals ----------
// There's a journal for every task a crew member is given, and each is read for one thing only:
// what its latest runs did, if they never ended. So a journal whose latest run ended, or broke
// off before it had changed anything, holds nothing a later run can use, and it goes once it has
// sat untouched for JOURNAL_KEEP_DAYS. One with a run that broke off part-way through its changes
// (and nothing run since) is what a reply to that run picks up from, however long after: that one
// is never removed here.
export const JOURNAL_KEEP_DAYS = 7;
const SWEEP_EVERY = 6 * 3_600_000; // how often old journals are looked for (as a run begins)

// Whether a later run could still pick something up from this journal.
function resumable(recs: Rec[]): boolean {
  const open = new Set(openRuns(recs));
  return recs.some((r) => open.has(r.run) && "op" in r);
}
// Remove the journals nothing can be picked up from. Never one that was written to within the
// keeping time (a run may be going in it, here or in another camp process), nor one of a run going now.
export function pruneJournals(now = Date.now()): { files: number; bytes: number } {
  const gone = { files: 0, bytes: 0 };
  let names: string[];
  try { names = readdirSync(OPS_DIR); } catch { return gone; } // none yet
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const path = `${OPS_DIR}/${name}`;
    try {
      const st = statSync(path);
      if (!st.isFile() || now - st.mtimeMs < JOURNAL_KEEP_DAYS * DAY) continue;
      const recs = readJournal(path);
      if (resumable(recs) || recs.some((r) => live.has(r.run))) continue;
      if (statSync(path).mtimeMs !== st.mtimeMs) continue; // written to while it was being read: in use after all
      archiveFile("ops", path) ?? rmSync(path); // out of the working folder, kept in camp/archive/ops/: what each run changed, and in what order
      gone.files++;
      gone.bytes += st.size;
    } catch { /* gone meanwhile, or not to be read: left as it is */ }
  }
  return gone;
}
// Looked for as a run begins, a few times a day at most. Never a reason for the run to fail.
const sweepDue = oncePerCamp(SWEEP_EVERY); // kept for each camp folder
function sweep(now = Date.now()) {
  if (!sweepDue(now)) return;
  try { pruneJournals(now); } catch { /* a journal left lying is no loss */ }
}

// A tool whose every call is journaled. notice: what to tell the feed when a call is reused or held back.
export function journaled(t: Tool & { reconcile?: (input: any, op: string) => Promise<Reconciled> }, j: OpJournal, notice: (text: string) => void): Tool {
  const run = t.run;
  if (!run || !("name" in t.def) || !JOURNALED.has(t.def.name)) return t;
  const name = t.def.name;
  return {
    ...t,
    run: async (input: any, ctx?: { opId?: string }) => {
      if (!journals(name, input)) return run(input, ctx);
      const op = ctx?.opId ?? j.opId(name, input);
      const before = j.priorOf(op);
      if (before?.done) {
        notice(`↩️ ${name} already ran before this task was picked up again (${op}): its recorded result is reused, and it isn't run a second time.`);
        j.done(op, name, before.done.result, before.done.failed);
        const note = `[Recorded result reused: this exact call already ran earlier in this task (operation ${op}), so it wasn't run again. If you need a fresh result, change the call.]\n`;
        if (before.done.failed) throw new Error(note + before.done.result);
        return note + before.done.result;
      }
      if (before?.started && !before.surfaced) {
        const settled = t.reconcile ? await t.reconcile(input, op).catch((): Reconciled => ({ state: "unknown" })) : { state: "unknown" as const };
        if (settled.state === "done") {
          notice(`↩️ ${name} had started before this task was picked up again (${op}); it's confirmed to have taken effect, so it isn't run again.`);
          j.done(op, name, settled.result);
          return `[Confirmed already done earlier in this task (operation ${op}): not run again.]\n${settled.result}`;
        }
        if (settled.state === "unknown") {
          j.surfaced(op);
          notice(`⚠️ ${name} had started before this task was picked up again (${op}), and whether it took effect isn't known. It wasn't run again.`);
          throw new Error(`Not run: this exact call (operation ${op}) started earlier in this task but its outcome was never recorded, so it may already have taken effect. ` +
            "Check whether it did (look for the file, commit, pull request, comment or message it would have made) before running it again. If it didn't, make the same call again and it will run.");
        }
      }
      j.started(op, name);
      // A call that comes back while the outpost is closing was cut off by it, however it says so:
      // some tools throw, others answer in words (bash's "Stopped by the user.", a replay that "was
      // stopped", a review "not posted"). It's left as started with no outcome, as a crash would
      // leave it, so the run that picks this up checks whether it took effect instead of being
      // handed what the call said as it was cut off. One that came back before the closing began
      // is on record as it finished.
      let out: ToolOutput;
      try {
        out = await run(input, { opId: op });
      } catch (err: any) {
        if (!closing) j.done(op, name, `Error: ${err?.stderr || err?.message || err}`, true);
        throw err;
      }
      if (!closing) j.done(op, name, out);
      return out;
    },
  };
}
