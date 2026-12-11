// A run's transcript, saved as it goes, so a task that's picked up again (after a crash, a dropped
// connection, a restart) carries on from the messages it had instead of starting over from a
// summary of the conversation. The operation journal (oplog.service.ts) still guards what the tools
// changed; this keeps what the model knew.
//
// One file per task: camp/runs/<thread>_<agent>.json, written atomically (in the background) after every turn and
// removed when the run ends on its own terms (done, stopped, out of turns…). A run that failed
// part-way leaves its file, exactly as the journal leaves that run open. It's restored under the
// journal's own rule: only by a run that replies to the one that broke off (or to a run that picked
// it up and broke off in turn before it got to this work: runchain.store.ts), and never while that
// one is still going in this process. With no file, a task is picked up the way it always was.
// A crew member with several quests in one conversation has a file for each, and each says what it
// was for (the plan step, or a quest off the plan): the quest that carries that work on gets it
// back, and no other (savedFor, oplog.service.ts).

import { readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { PRIVATE_FILE, makeStateDir, readJsonFile, writeAtomic } from "../utils/atomic.js";
import { isLiveRun, savedFor } from "../services/run/oplog.service.js";
import type { Work } from "../services/run/context.service.js";
import { DAY_MS as DAY } from "../utils/time.js";
import { textOf } from "../utils/messages.js";
import { oncePerCamp } from "../utils/throttle.js";
import { campDir } from "../config/paths.js";

export const RUNS_DIR = campDir("runs");
export const RUN_KEEP_DAYS = 7; // a transcript nobody came back for in a week is removed; the journal still covers its side effects
const SWEEP_EVERY = 6 * 3_600_000;

type Msg = Anthropic.MessageParam;
export type SavedRun = {
  v: 1;
  run: string;                  // the run's id (expedition:quest:agent:n), as in the journal
  agent: string;
  model: string;
  turn: number;
  savedAt: number;
  messages: Msg[];
  authors: (string | null)[];   // which model wrote each assistant message (a switch of model keeps reasoning with its author)
  ops: [string, number][];      // the journal's call counts as of these messages
  work?: string;                // what the run is for (context.service.ts, Work); none in a file saved before this was kept
  brief?: string;               // and its brief, hashed
};

const held = new Set<string>(); // files a run in this process is writing to
const baseOf = (thread: string, agent: string) => `${thread}_${agent}`.replace(/[^\w.-]+/g, "_").slice(0, 120);
// The task's file, and the ones beside it when the same crew member has two quests going in one conversation.
const candidates = (base: string): string[] => {
  const names = runNames();
  return names.filter((n) => n === `${base}.json` || (n.startsWith(`${base}.`) && /^\.\d+\.json$/.test(n.slice(base.length)))).sort().map((n) => `${RUNS_DIR}/${n}`);
};
const valid = (v: any): v is SavedRun => !!v && v.v === 1 && typeof v.run === "string" && Array.isArray(v.messages) && v.messages.length > 0
  && v.messages.every((m: any) => m && (m.role === "user" || m.role === "assistant") && (typeof m.content === "string" || Array.isArray(m.content)));

export class RunStore {
  readonly path: string;
  readonly restored: SavedRun | null = null;
  private closed = false;
  // continues: the run this one replies to, then the runs that one carried on when it broke off
  // (runchain.store.ts), nearest first (as for the journal).
  // work: what this run is for. Of the files those runs left it takes one saved for the same work,
  // the nearest run's first.
  constructor(thread: string, readonly agent: string, readonly run: string, continues?: string | string[], private readonly work?: Work) {
    const base = baseOf(thread, agent);
    const from = [continues ?? []].flat();
    const nearness = (run: string) => from.findIndex((r) => run.startsWith(`${r}:`));
    // What those runs left, and nobody has picked up yet.
    const left = candidates(base).flatMap((path) => {
      if (held.has(path)) return [];
      const saved = readRun(path);
      return valid(saved) && nearness(saved.run) >= 0 && !isLiveRun(saved.run) ? [{ path, saved, work: saved.work, brief: saved.brief, near: nearness(saved.run) }] : [];
    }).sort((a, b) => a.near - b.near);
    const mine = savedFor(left, work)[0];
    if (mine) {
      this.restored = mine.saved;
      this.path = mine.path; // carried on in the same file
      held.add(mine.path);
      return;
    }
    // A fresh file. One left by a run nobody is continuing is written over, unless a run here holds
    // it. One the run this replies to left for other work is still that work's to pick up: it stays.
    const theirs = new Set(left.map((l) => l.path));
    let path = `${RUNS_DIR}/${base}.json`;
    for (let n = 2; held.has(path) || theirs.has(path); n++) path = `${RUNS_DIR}/${base}.${n}.json`;
    this.path = path;
    held.add(path);
  }
  // After every turn. Never a reason for the run to fail. The messages and the journal's counts are
  // turned into text here and now, together, so the copy on disk always pairs the two as they were
  // at one moment; the write itself happens off the event loop (queueWrite, below).
  save(s: { model: string; turn: number; messages: Msg[]; authorOf: (m: Msg) => string | undefined; ops: [string, number][] }) {
    if (this.closed) return;
    try {
      const out: SavedRun = { v: 1, run: this.run, agent: this.agent, model: s.model, turn: s.turn, savedAt: Date.now(),
        messages: s.messages, authors: s.messages.map((m) => s.authorOf(m) ?? null), ops: s.ops,
        ...(this.work ? { work: this.work.key, ...(this.work.brief ? { brief: this.work.brief } : {}) } : {}) };
      queueWrite(this.path, JSON.stringify(out));
      sweep();
    } catch { /* the run goes on without a saved copy */ }
  }
  // The run ended on its own terms: nothing of it is continued.
  finish() {
    this.closed = true;
    held.delete(this.path);
    dropWrites(this.path);
    try { rmSync(this.path, { force: true }); } catch { /* pruned later */ }
  }
  // The run failed part-way: its transcript stays for the run that picks it up.
  abandon() { this.closed = true; held.delete(this.path); }
}

// The transcripts of a conversation's runs that are going right now, to read and nothing else (a
// side question: services/run/side.service.ts). Each save writes the file whole and swaps it in,
// so a read here never sees half of one (and one still on its way to disk is read from memory),
// and the run that's writing it is none the wiser.
export function liveTranscripts(thread: string): SavedRun[] {
  const start = `${thread}_`.replace(/[^\w.-]+/g, "_");
  return runNames().filter((n) => n.startsWith(start) && n.endsWith(".json")).sort()
    .map((n) => readRun(`${RUNS_DIR}/${n}`))
    .filter((s): s is SavedRun => valid(s) && isLiveRun(s.run));
}

// How many messages are kept of a run's work, over every crew member's transcript of it: what a
// run that picks it up has restored to it.
// expeditions: the run, and the runs it carried on (runchain.store.ts).
export function keptMessages(expeditions: string | string[]): number {
  const from = [expeditions].flat();
  let n = 0;
  for (const name of runNames()) {
    if (!name.endsWith(".json")) continue;
    const saved = readRun(`${RUNS_DIR}/${name}`);
    if (valid(saved) && from.some((e) => saved.run.startsWith(`${e}:`))) n += saved.messages.length;
  }
  return n;
}

const INTERRUPTED = "[Interrupted: this task broke off before a result for this call was recorded. If you still need it, make the call again: anything that already changed something is not done a second time.]";
// What a run is told when it's sent back to work it finished a moment ago (a failing check, a merge
// that met someone else's change, findings from a review): its own transcript is above.
export const SENT_BACK_NOTE = "[Outpost note: you finished this work and reported on it, and you're being sent back to it. The messages above are your own transcript of it, " +
  "so what you read and changed then is still in front of you: don't start over. Why you're back follows.]";
export const RESTORED_NOTE = "[Outpost note: this task broke off part-way and was picked up again. The messages above are its transcript as it stood, restored. " +
  "Carry on from where it stopped: don't redo steps that already finished, and check anything you're unsure of before repeating it. What was said on picking it up again follows.]";

// A saved transcript made ready to carry on: every tool call answered (one that was under way when
// the run broke off gets a note in place of its result), then the new message on the end.
// note: what the run is told before the new message (by default, that it broke off and was picked up).
// finished: the transcript is of a run that ended, so its last reply is its report and stays.
export function resumeMessages(saved: Msg[], task: string | Anthropic.ContentBlockParam[], note = RESTORED_NOTE, finished = false): Msg[] {
  const out: Msg[] = saved.slice();
  // A reply the run never got to act on (cut off mid-thought, with nothing called): dropped.
  const said = (m: Msg) => (typeof m.content === "string" ? !!m.content.trim() : m.content.length > 0);
  while (out.length > 1 && out.at(-1)!.role === "assistant" && !hasToolUse(out.at(-1)!) && !(finished && said(out.at(-1)!))) out.pop();
  const last = out.at(-1)!;
  const taskBlocks: Anthropic.ContentBlockParam[] = [{ type: "text", text: note }, ...(typeof task === "string" ? [{ type: "text" as const, text: task }] : task)];
  if (last.role === "assistant") {
    const answers = (last.content as any[]).filter((b) => b?.type === "tool_use").map((b) => ({ type: "tool_result" as const, tool_use_id: String(b.id), content: INTERRUPTED, is_error: true }));
    out.push({ role: "user", content: [...answers, ...taskBlocks] });
    return out;
  }
  // The last word was the user's side (tool results, a note): the new message joins it, so the roles still take turns.
  const before: Anthropic.ContentBlockParam[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
  const prev = out.at(-2);
  const answered = new Set(before.flatMap((b: any) => (b?.type === "tool_result" ? [String(b.tool_use_id)] : [])));
  const missing = prev?.role === "assistant" && Array.isArray(prev.content)
    ? (prev.content as any[]).filter((b) => b?.type === "tool_use" && !answered.has(String(b.id))).map((b) => ({ type: "tool_result" as const, tool_use_id: String(b.id), content: INTERRUPTED, is_error: true }))
    : [];
  const results = before.filter((b: any) => b?.type === "tool_result");
  const rest = before.filter((b: any) => b?.type !== "tool_result");
  out[out.length - 1] = { role: "user", content: [...results, ...missing, ...rest, ...taskBlocks] };
  return out;
}
const hasToolUse = (m: Msg) => Array.isArray(m.content) && (m.content as any[]).some((b) => b?.type === "tool_use");

// A restored transcript as words, for a runtime that can't be handed messages (Claude Code keeps
// its own): what was said, what was called, and the start of what came back. The latest of it is
// kept when it's too long.
export function transcriptText(messages: Msg[], max = 60_000): string {
  const lines: string[] = [];
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… [${(s.length - n).toLocaleString()} more characters]` : s);
  for (const m of messages) {
    const blocks: any[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content as any[]);
    for (const b of blocks) {
      if (b?.type === "text" && b.text?.trim()) lines.push(`${m.role === "assistant" ? "You" : "User"}: ${clip(b.text.trim(), 4_000)}`);
      else if (b?.type === "tool_use") lines.push(`You called ${String(b.name).replace(/^mcp__camp__/, "")}: ${clip(JSON.stringify(b.input ?? {}), 600)}`);
      else if (b?.type === "tool_result") lines.push(`Result${b.is_error ? " (failed)" : ""}: ${clip(textOf(b.content).trim(), 1_200)}`);
    }
  }
  let text = lines.join("\n");
  if (text.length > max) text = `[…the earlier part is left out…]\n${text.slice(-max)}`;
  return text;
}

// Remove transcripts nobody came back for. Never one a run here is writing to.
export function pruneRuns(now = Date.now()): { files: number; bytes: number } {
  const gone = { files: 0, bytes: 0 };
  let names: string[];
  try { names = readdirSync(RUNS_DIR); } catch { return gone; }
  for (const name of names) {
    const path = `${RUNS_DIR}/${name}`;
    try {
      const st = statSync(path);
      if (!st.isFile() || held.has(path) || now - st.mtimeMs < RUN_KEEP_DAYS * DAY) continue;
      rmSync(path);
      gone.files++;
      gone.bytes += st.size;
    } catch { /* gone meanwhile */ }
  }
  return gone;
}
const sweepDue = oncePerCamp(SWEEP_EVERY); // kept for each camp folder
function sweep(now = Date.now()) {
  if (!sweepDue(now)) return;
  try { pruneRuns(now); } catch { /* an old file left lying is no loss */ }
}

// ---------- Writing, off the event loop ----------
// A transcript can run to megabytes, and it's saved after every message: written in one go on the
// event loop, each save would hold up the live stream and every request while it went to disk. So a
// save is queued here and written in the background, one write at a time for each file, the
// latest text winning: a save made while one is under way replaces any still waiting, and is
// written when that one is done. Each write still goes to a temp file beside the real one, is
// flushed to disk and renamed into place, so a reader sees the old copy or the new one, never half.
// The rename is done on the event loop (it's quick), so a write never lands over a newer one put
// there meanwhile (flushRuns), nor brings back a file that was removed (dropWrites).
//
// What a crash can lose: the saves still queued or being written when the process died, a turn or
// two at most. The copy on disk is then an earlier one, and still whole: its messages and the
// journal's counts were taken together, and the journal (oplog.service.ts) was written before
// either, so it already holds every call made since. A run that picks it up gets those calls back
// under their old ids, and what already ran isn't run again. On a clean close (any process.exit)
// what's waiting is written there and then (flushRuns).
type Slot = {
  gen: number;     // saves queued, ever
  text?: string;   // the newest not yet known to be on disk (waiting, or being written)
  textGen: number; // which save that is
  done: number;    // the newest save on disk, or removed (nothing older may be renamed in after it)
  busy: boolean;   // a background write is under way
  tmp?: string;    // its temp file
};
const slots = new Map<string, Slot>(); // by absolute path: a test or tool may change folder meanwhile
let hooked = false;

function queueWrite(path: string, text: string) {
  const abs = resolve(path);
  const s = slots.get(abs) ?? { gen: 0, textGen: 0, done: 0, busy: false };
  slots.set(abs, s);
  s.text = text;
  s.textGen = ++s.gen;
  if (!hooked) { hooked = true; process.on("exit", () => flushRuns()); }
  if (!s.busy) void drain(abs, s);
}

async function drain(abs: string, s: Slot) {
  s.busy = true;
  try {
    while (s.text !== undefined && s.textGen > s.done) {
      const gen = s.textGen, text = s.text;
      const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
      s.tmp = tmp;
      try {
        makeStateDir(dirname(abs));
        const fh = await open(tmp, "w", PRIVATE_FILE);
        try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
        if (gen > s.done) { renameSync(tmp, abs); s.done = gen; } else rmSync(tmp, { force: true });
      } catch {
        rmSync(tmp, { force: true }); // the run goes on; the next save tries again
        if (s.textGen === gen) s.done = gen;
      }
      s.tmp = undefined;
      if (s.textGen <= s.done) s.text = undefined;
    }
  } finally {
    s.busy = false;
    if (s.text === undefined && slots.get(abs) === s) slots.delete(abs);
    if (![...slots.values()].some((x) => x.busy)) for (const f of settling.splice(0)) f();
  }
}

// Whatever is waiting, written now, on the event loop: as the process exits, and before anything
// outside this file reads or removes the runs folder (a hand-over, a clean-up).
export function flushRuns() {
  for (const [abs, s] of slots) {
    if (s.text !== undefined && s.textGen > s.done) {
      try { writeAtomic(abs, s.text); } catch { /* as a crash would leave it */ }
      s.done = s.textGen;
    }
    s.text = undefined;
    if (s.tmp) try { rmSync(s.tmp, { force: true }); } catch { /* */ }
    if (!s.busy) slots.delete(abs);
  }
}

// The file is being removed: nothing waiting for it is written, and nothing under way is renamed in.
function dropWrites(path: string) {
  const s = slots.get(resolve(path));
  if (!s) return;
  s.done = s.gen;
  s.text = undefined;
  if (!s.busy) slots.delete(resolve(path));
}

// Once every background write has finished (for tests and measurements).
const settling: (() => void)[] = [];
export const runsSettled = (): Promise<void> =>
  [...slots.values()].some((s) => s.busy) ? new Promise((r) => settling.push(r)) : Promise.resolve();

// A saved run as this process last left it: from memory while its write is still on the way, else
// from disk. Files saved before saves were written compactly (pretty-printed) read the same.
function readRun(path: string): SavedRun | null {
  const text = slots.get(resolve(path))?.text;
  if (text !== undefined) try { return JSON.parse(text); } catch { /* read from disk */ }
  return readJsonFile<SavedRun | null>(path, null) as SavedRun | null;
}
// The names in the runs folder, with any whose first write hasn't reached it yet.
function runNames(): string[] {
  let names: string[] = [];
  try { names = readdirSync(RUNS_DIR); } catch { /* none yet */ }
  const dir = resolve(RUNS_DIR);
  for (const [abs, s] of slots) if (s.text !== undefined && dirname(abs) === dir && !names.includes(basename(abs))) names.push(basename(abs));
  return names;
}
