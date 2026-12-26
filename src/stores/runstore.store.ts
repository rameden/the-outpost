// A run's transcript, saved as it goes, so a task that's picked up again (after a crash, a dropped
// connection, a restart) carries on from the messages it had instead of starting over from a
// summary of the conversation. The operation journal (oplog.service.ts) still guards what the tools
// changed; this keeps what the model knew.
//
// One file per task: camp/runs/<thread>_<agent>.json, added to (in the background) after every turn and
// removed when the run ends on its own terms (done, out of turns…). (A run that starts while another
// run's file there can still be carried on keeps its own beside it, <thread>_<agent>.<n>.json.) A run that failed part-way
// leaves its file, exactly as the journal leaves that run open, and so does one the outpost closed
// under or you stopped (kept.service.ts has the rule, and says who may take it up). It's restored
// under the journal's own rule: only by a run that replies to the one that left it (or to a run
// that picked it up and broke off in turn before it got to this work: runchain.store.ts), and never
// while that one is still going in this process. With no file, a task is picked up the way it always was.
// A crew member with several quests in one conversation has a file for each, and each says what it
// was for (the plan step, or a quest off the plan): the quest that carries that work on gets it
// back, and no other (savedFor, oplog.service.ts).
//
// The file is lines of JSON, and a save adds one: only what is new since the save before, so what a
// run writes grows with its transcript and not with the square of it.
//   line 1   {"v":2,"run","agent","work"?,"brief"?}                    what the file is of
//   a save   {"at","model","turn","savedAt","authors","ops","messages"}
// A save's messages stand from message `at` on: whatever the file held from there is replaced by
// them (so the last message can be added to, as carrying on past the turn limit does). Its authors
// go with those messages one for one, and its ops are the journal's counts that changed since the
// save before. Read from the top, the lines give the transcript as the last save left it. A line
// that can't be read (torn when the process died half-way through adding it), or that starts past
// the messages read so far, ends the reading there: what stands is the save before it, whole, with
// its own counts. Lines already in the file are never written again, so a crash can't harm them.
// A run's first save writes the file whole, to a temp file renamed into place (one line, at 0), and
// so does any save an added line can't say: more than the last message changed (the context was
// made smaller), a count went away, or the last write failed. That first save is also how a file
// from before is brought over: one JSON object ("v":1, the whole transcript, written again at every
// save) reads as it always did, and the run that picks it up writes it back in lines.

import { constants, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { PRIVATE_FILE, makeStateDir, readJsonFile, writeAtomic } from "../utils/atomic.js";
import { isLiveRun, openInJournal, openInJournals, savedFor } from "../services/run/oplog.service.js";
import { runsBeside, type Work } from "../services/run/context.service.js";
import { DAY_MS as DAY } from "../utils/time.js";
import { textOf } from "../utils/messages.js";
import { oncePerCamp } from "../utils/throttle.js";
import { campDir } from "../config/paths.js";

export const RUNS_DIR = campDir("runs");
export const RUN_KEEP_DAYS = 7; // a transcript nobody came back for in a week is removed, unless its run can still be picked up (pruneRuns)
const SWEEP_EVERY = 6 * 3_600_000;

type Msg = Anthropic.MessageParam;
// A saved run as it reads, whichever way its file was written.
export type SavedRun = {
  v: 1 | 2;                     // 1: a file from before saves were added as lines
  run: string;                  // the run's id (expedition:quest:agent:n), as in the journal
  agent: string;
  model: string;
  turn: number;
  savedAt: number;
  messages: Msg[];
  authors: (string | null)[];   // which model wrote each assistant message (a switch of model keeps reasoning with its author)
  on?: string[];                // every model the run has been on, with the runs it carried on from (a CLI's replies have no author); none in a file saved before this was kept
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
const valid = (v: any): v is SavedRun => !!v && (v.v === 1 || v.v === 2) && typeof v.run === "string" && Array.isArray(v.messages) && v.messages.length > 0
  && v.messages.every((m: any) => m && (m.role === "user" || m.role === "assistant") && (typeof m.content === "string" || Array.isArray(m.content)));

export class RunStore {
  readonly path: string;
  readonly restored: SavedRun | null = null;
  private closed = false;
  // What this run's last save left the file holding: each message as its text in the file, who wrote
  // it, and the journal's counts. None before its first save, which writes the file whole.
  // (And what each message said then, shapeOf below: a message that still says it keeps that text.)
  private last: { texts: string[]; shapes: (Shape | null)[]; authors: (string | null)[]; counts: Map<string, number> } | null = null;
  // continues: the run this one replies to, then the runs that one carried on when it broke off
  // (runchain.store.ts), nearest first (as for the journal).
  // work: what this run is for. Of the files those runs left it takes one saved for the same work,
  // the nearest run's first.
  // beside: it wasn't a message of yours that started this run (as for the journal: left out, the
  // run's own context says).
  constructor(thread: string, readonly agent: string, readonly run: string, continues?: string | string[], private readonly work?: Work, beside = runsBeside()) {
    const base = baseOf(thread, agent);
    const from = [continues ?? []].flat();
    const nearness = (run: string) => from.findIndex((r) => run.startsWith(`${r}:`));
    // The task's files that no run here is writing to.
    const there = candidates(base).flatMap((path) => {
      if (held.has(path)) return [];
      const saved = readRun(path);
      return valid(saved) ? [{ path, saved }] : [];
    });
    // What those runs left, and nobody has picked up yet.
    const left = there.flatMap(({ path, saved }) =>
      (nearness(saved.run) >= 0 && !isLiveRun(saved.run) ? [{ path, saved, work: saved.work, brief: saved.brief, near: nearness(saved.run) }] : [])).sort((a, b) => a.near - b.near);
    const mine = savedFor(left, work)[0];
    if (mine) {
      this.restored = mine.saved;
      this.path = mine.path; // carried on in the same file
      held.add(mine.path);
      return;
    }
    // A fresh file. One left by a run nobody can carry on any more is written over, unless a run
    // here holds it. One the run this replies to left for other work is still that work's to pick
    // up: it stays. So does one another expedition left that its journal will still hold open once
    // this run has begun (the journal has the transcript's name, and says what a later run
    // overtakes: oplog.service.ts, openRuns): a run you stopped, whatever this run is, or one that
    // broke off when this run works beside it (a job, a trigger or a goal's round in the
    // conversation, someone stepping in). This run isn't carrying that one on, and the run that
    // does still needs its transcript. This run's file is then one beside it, removed alone when
    // this run ends.
    const theirs = new Set(left.map((l) => l.path));
    const exp = run.split(":")[0];
    const others = there.filter((t) => t.saved.run.split(":")[0] !== exp);
    const open = others.length ? openInJournal(base, { run, exp, beside, carried: from }) : new Set<string>();
    for (const t of others) if (open.has(t.saved.run)) theirs.add(t.path);
    let path = `${RUNS_DIR}/${base}.json`;
    for (let n = 2; held.has(path) || theirs.has(path); n++) path = `${RUNS_DIR}/${base}.${n}.json`;
    this.path = path;
    held.add(path);
  }
  // After every turn. Never a reason for the run to fail. The messages and the journal's counts are
  // turned into text here and now, together, so each line on disk pairs the two as they were at
  // one moment; the write itself happens off the event loop (queueWrite, below).
  // Every message is read each time and its text set against the text it had at the last save:
  // the loop changes messages where they stand (compaction, carrying on), so that they are the same
  // objects says nothing. What is written is only what differs. A message that says what it said
  // at the last save keeps the text it had then (shapeOf, below), so a picture isn't turned into
  // text again at every save after the one that brought it.
  save(s: { model: string; turn: number; messages: Msg[]; authorOf: (m: Msg) => string | undefined; ops: [string, number][]; on?: string[] }) {
    if (this.closed) return;
    try {
      const was = this.last;
      const shapes: (Shape | null)[] = [];
      const texts = s.messages.map((m, i) => {
        const shape = shapeOf(m);
        if (shape && !shape.long.length) { shapes[i] = null; return shape.rest; } // nothing was left out: its shape is its text
        shapes[i] = shape;
        return sameShape(shape, was?.shapes[i]) ? was!.texts[i] : JSON.stringify(m);
      });
      const authors = s.messages.map((m) => s.authorOf(m) ?? null);
      const now = { model: s.model, turn: s.turn, savedAt: Date.now(), ...(s.on ? { on: s.on } : {}) };
      const head = LINES + JSON.stringify({ run: this.run, agent: this.agent, ...(this.work ? { work: this.work.key, ...(this.work.brief ? { brief: this.work.brief } : {}) } : {}) }).slice(1);
      // This save as a whole file: what is written when a line won't do, and what a read gets while the write is on its way.
      const whole = () => `${head}\n${saveLine(0, now, texts, authors, s.ops)}`;
      let same = 0;
      if (was) while (same < was.texts.length && same < texts.length && was.texts[same] === texts[same] && was.authors[same] === authors[same]) same++;
      // (Every count the last save had is still there: one that's gone can't be said by adding a line.)
      const addable = !!was && same >= was.texts.length - 1 && s.ops.filter(([k]) => was.counts.has(k)).length === was.counts.size;
      queueWrite(this.path, addable ? saveLine(same, now, texts.slice(same), authors.slice(same), s.ops.filter(([k, n]) => was.counts.get(k) !== n)) : null, whole);
      this.last = { texts, shapes, authors, counts: new Map(s.ops) };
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
  // The run failed part-way, the outpost closed under it or you stopped it: its transcript stays for the run that carries it on.
  abandon() { this.closed = true; held.delete(this.path); }
}

// What these runs left in a conversation is let go of (kept.service.ts): their transcripts go.
// Never a file a run here is writing to, nor one of a run still going.
export function forgetRuns(thread: string, expeditions: string[]) {
  const start = `${thread}_`.replace(/[^\w.-]+/g, "_");
  for (const name of runNames()) {
    if (!name.startsWith(start) || !name.endsWith(".json")) continue;
    const path = `${RUNS_DIR}/${name}`;
    if (held.has(path)) continue;
    const saved = readRun(path);
    if (!valid(saved) || isLiveRun(saved.run) || !expeditions.some((e) => saved.run.startsWith(`${e}:`))) continue;
    dropWrites(path);
    try { rmSync(path, { force: true }); } catch { /* pruned later */ }
  }
}

// What a message says, read in a way that costs next to nothing however large its pictures are:
// its text with every long string left out (a mark put where each was), and those strings
// themselves, in order. Turning a megabyte of base64 into text is where a save's time went, and a
// transcript keeps every picture it was shown. A string can't be changed where it stands, so two
// messages with the same shape and the same long strings have the same text, letter for letter,
// and the text made at the last save still stands. Anything else that changed, however deep and
// wherever it stands, changes the shape, which is made afresh at every save.
// A message with long strings that also holds the mark in a string of its own (there are then more
// marks in the shape than long strings) has no shape: it is turned into text every time. One with
// no long string has its whole text for a shape, and that is the text saved.
const LONG = 1_000;
const MARK = "outpost-long-string-left-out"; // (nothing in it that JSON writes another way)
type Shape = { rest: string; long: string[] };
function shapeOf(m: Msg): Shape | null {
  const long: string[] = [];
  const rest: string | undefined = JSON.stringify(m, (_k, v) => (typeof v === "string" && v.length >= LONG ? (long.push(v), MARK) : v));
  return typeof rest === "string" && (!long.length || rest.split(`"${MARK}"`).length - 1 === long.length) ? { rest, long } : null;
}
const sameShape = (a: Shape | null, b: Shape | null | undefined) =>
  !!a && !!b && a.rest === b.rest && a.long.length === b.long.length && a.long.every((s, i) => s === b.long[i]);

const LINES = '{"v":2,'; // how a file of lines starts; one from before starts {"v":1 or, pretty-printed, with a brace alone
// One save as a line of the file. The messages are already text (the save compared them), so they
// are put in as they are.
const saveLine = (at: number, now: { model: string; turn: number; savedAt: number; on?: string[] }, texts: string[], authors: (string | null)[], ops: [string, number][]) =>
  `{"at":${at},"model":${JSON.stringify(now.model)},"turn":${JSON.stringify(now.turn)},"savedAt":${now.savedAt},${now.on ? `"on":${JSON.stringify(now.on)},` : ""}"authors":${JSON.stringify(authors)},"ops":${JSON.stringify(ops)},"messages":[${texts.join(",")}]}\n`;

// A file's text as the run it holds. Lines: read from the top until one can't be read or doesn't
// follow on, and what stands is the last save before it. Anything else is taken as a file from
// before (one JSON object, on one line or pretty-printed). Null: neither.
function parseRun(text: string): SavedRun | null {
  if (!text.startsWith(LINES)) { try { return JSON.parse(text); } catch { return null; } }
  const lines = text.split("\n");
  let head: any;
  try { head = JSON.parse(lines[0]); } catch { return null; }
  const messages: Msg[] = [], authors: (string | null)[] = [], counts = new Map<string, number>();
  let saves = 0, now: { model: string; turn: number; savedAt: number; on?: string[] } = { model: "", turn: 0, savedAt: 0 };
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    let l: any;
    try { l = JSON.parse(lines[i]); } catch { break; }
    if (!l || !Number.isInteger(l.at) || l.at < 0 || l.at > messages.length || !Array.isArray(l.messages) || !Array.isArray(l.ops)) break;
    messages.length = authors.length = l.at;
    l.messages.forEach((m: Msg, j: number) => { messages.push(m); authors.push(typeof l.authors?.[j] === "string" ? l.authors[j] : null); });
    for (const op of l.ops) if (Array.isArray(op) && typeof op[0] === "string") counts.set(op[0], op[1]);
    now = { model: String(l.model ?? ""), turn: Number(l.turn) || 0, savedAt: Number(l.savedAt) || 0, ...(Array.isArray(l.on) ? { on: l.on.filter((m: unknown): m is string => typeof m === "string") } : {}) };
    saves++;
  }
  if (!saves) return null;
  return { v: 2, run: head.run, agent: head.agent, ...now, messages, authors, ops: [...counts],
    ...(typeof head.work === "string" ? { work: head.work } : {}), ...(typeof head.brief === "string" ? { brief: head.brief } : {}) };
}

// The run a file in the runs folder holds, as its last whole save left it; null when there's none to read.
export function savedRun(path: string): SavedRun | null {
  const saved = readRun(path);
  return valid(saved) ? saved : null;
}

// The transcripts of a conversation's runs that are going right now, to read and nothing else (a
// side question: services/run/side.service.ts). A save still on its way to disk is read from
// memory, and a line half-written is never taken for a save, so a read here never sees half of
// one, and the run that's writing it is none the wiser.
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

// Remove transcripts nobody came back for. Never one a run here is writing to, and never what a run
// that can still be picked up left (kept.service.ts), whatever the clock says: a transcript whose run
// its journal still holds open, nor a conversation's board or chain while any of its journals holds
// a run open. Those go once the journal has (pruneJournals, oplog.service.ts, which waits on a clock
// that doesn't jump), so a run is never picked up without the journal that says what it already did.
export function pruneRuns(now = Date.now()): { files: number; bytes: number } {
  const gone = { files: 0, bytes: 0 };
  let names: string[];
  try { names = readdirSync(RUNS_DIR); } catch { return gone; }
  let open: Map<string, Set<string>> | undefined; // read once, and only when an old file is found
  for (const name of names) {
    const path = `${RUNS_DIR}/${name}`;
    try {
      const st = statSync(path);
      if (!st.isFile() || held.has(path) || now - st.mtimeMs < RUN_KEEP_DAYS * DAY) continue;
      if (waitedFor(name, path, (open ??= openInJournals()))) continue;
      rmSync(path);
      gone.files++;
      gone.bytes += st.size;
    } catch { /* gone meanwhile */ }
  }
  return gone;
}
// Whether a file in the runs folder is part of what a run that can still be picked up left. A board
// (<thread>_plan-board[_<run>].json) or chain (<thread>_carried-on.json) is its conversation's: kept
// while a journal of that conversation (<thread>_<agent>.jsonl) holds a run open. A transcript
// (<thread>_<agent>[.n].json) is its run's: kept while its own journal holds that run open.
function waitedFor(name: string, path: string, open: Map<string, Set<string>>): boolean {
  const side = /^(.*)_(?:plan-board(?:_.*)?|carried-on)\.json$/.exec(name);
  if (side) {
    const thread = `${side[1]}_`.slice(0, 120); // a journal's name is cut there
    return [...open.keys()].some((j) => j.startsWith(thread));
  }
  const base = /^(.*?)(?:\.\d+)?\.json$/.exec(name)?.[1];
  const runs = base === undefined ? undefined : open.get(base);
  if (!runs) return false;
  const saved = readRun(path);
  return !!saved && runs.has(saved.run);
}
const sweepDue = oncePerCamp(SWEEP_EVERY); // kept for each camp folder
function sweep(now = Date.now()) {
  if (!sweepDue(now)) return;
  try { pruneRuns(now); } catch { /* an old file left lying is no loss */ }
}

// ---------- Writing, off the event loop ----------
// A transcript can run to megabytes, and it's saved after every message: written on the event loop,
// each save would hold up the live stream and every request while it went to disk. So a save is
// queued here and written in the background, one write at a time for each file and in the order
// the saves were made. A line is added to the end of the file and flushed to disk; lines saved
// while a write is under way wait and go in together. A whole file goes to a temp file beside the
// real one, is flushed and renamed into place, and takes with it every line that was waiting (it
// already holds them). So a reader sees the file as some save left it, with at most a piece of
// the next line on the end, which it leaves out (parseRun).
// A write under way stands down when the file is settled without it (flushRuns wrote the newest
// save whole, or the file was removed: dropWrites): a whole file isn't renamed in, checked on the
// event loop where the rename is done, and a line isn't added. A line is only ever added to a file
// that is there, so one that was removed isn't brought back by it. A write that fails leaves what
// it was writing to wait as a whole file: the next save writes that, never a line after a gap.
//
// What a crash can lose: the saves still queued or being written when the process died, a turn or
// two at most. The copy on disk then ends at an earlier save, and is still whole: that save's
// messages and the journal's counts were taken together, and the journal (oplog.service.ts) was
// written before either, so it already holds every call made since. A run that picks it up gets
// those calls back under their old ids, and what already ran isn't run again. On a clean close (any
// process.exit) what's waiting is written there and then (flushRuns).
type Slot = {
  whole: (() => string) | null; // the newest save as a whole file, while any of it may not be on disk; null once the file is settled without us
  queue: string;   // lines waiting to be added, in order
  rewrite: boolean; // the next write is the whole file, not lines
  epoch: number;   // goes up each time the file is settled from outside the queue (flushRuns, dropWrites)
  busy: boolean;   // a background write is under way
  tmp?: string;    // its temp file
};
const slots = new Map<string, Slot>(); // by absolute path: a test or tool may change folder meanwhile
const waiting = (s: Slot) => s.rewrite || !!s.queue;
const ADD = constants.O_WRONLY | constants.O_APPEND; // and not O_CREAT
let hooked = false;

// line: what this save adds to the file; null when it can't be said that way, and the file is written whole.
function queueWrite(path: string, line: string | null, whole: () => string) {
  const abs = resolve(path);
  const s = slots.get(abs) ?? { whole: null, queue: "", rewrite: false, epoch: 0, busy: false };
  slots.set(abs, s);
  s.whole = whole;
  if (line === null) s.rewrite = true;
  if (s.rewrite) s.queue = ""; // the whole file holds them
  else s.queue += line;
  if (!hooked) { hooked = true; process.on("exit", () => flushRuns()); }
  if (!s.busy) void drain(abs, s);
}

async function drain(abs: string, s: Slot) {
  s.busy = true;
  try {
    while (waiting(s)) {
      const epoch = s.epoch;
      try {
        if (s.rewrite) {
          const text = s.whole!();
          s.rewrite = false;
          s.queue = "";
          const tmp = `${abs}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
          s.tmp = tmp;
          try {
            makeStateDir(dirname(abs));
            const fh = await open(tmp, "w", PRIVATE_FILE);
            try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
            if (s.epoch === epoch) renameSync(tmp, abs);
          } finally {
            rmSync(tmp, { force: true }); // (renamed away by now, unless it failed or stood down)
            s.tmp = undefined;
          }
        } else {
          const text = s.queue;
          s.queue = "";
          const fh = await open(abs, ADD);
          try { if (s.epoch === epoch) { await fh.appendFile(text); await fh.sync(); } } finally { await fh.close(); }
        }
      } catch {
        // The run goes on. Unless the file was settled meanwhile, what was being written (and any
        // line saved since) waits as a whole file for the next save, or the close, to write.
        if (s.epoch === epoch && s.whole) { s.rewrite = true; s.queue = ""; break; }
      }
    }
  } finally {
    s.busy = false;
    if (!waiting(s) && slots.get(abs) === s) slots.delete(abs);
    if (![...slots.values()].some((x) => x.busy)) for (const f of settling.splice(0)) f();
  }
}

// Whatever is waiting or under way, written now, whole, on the event loop: as the process exits,
// and before anything outside this file reads or removes the runs folder (a hand-over, a clean-up).
export function flushRuns() {
  for (const [abs, s] of slots) {
    if (s.whole) try { writeAtomic(abs, s.whole()); } catch { /* as a crash would leave it */ }
    settle(abs, s);
  }
}

// The file is being removed: nothing waiting for it is written, and nothing under way lands.
function dropWrites(path: string) {
  const s = slots.get(resolve(path));
  if (s) settle(resolve(path), s);
}

// The file is as it should be without the queue: a write under way stands down, nothing waits.
function settle(abs: string, s: Slot) {
  s.epoch++;
  s.whole = null;
  s.rewrite = false;
  s.queue = "";
  if (s.tmp) try { rmSync(s.tmp, { force: true }); } catch { /* */ }
  if (!s.busy) slots.delete(abs);
}

// Once every background write has finished (for tests and measurements).
const settling: (() => void)[] = [];
export const runsSettled = (): Promise<void> =>
  [...slots.values()].some((s) => s.busy) ? new Promise((r) => settling.push(r)) : Promise.resolve();

// A saved run as this process last left it: from memory while any of it may not be on disk yet,
// else from the file, written either way (parseRun). A file that is neither is set aside as damaged
// (readJsonFile) and read as none.
function readRun(path: string): SavedRun | null {
  const whole = slots.get(resolve(path))?.whole;
  if (whole) { const saved = parseRun(whole()); if (saved) return saved; }
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  return parseRun(text) ?? (text.startsWith(LINES) ? null : readJsonFile<SavedRun | null>(path, null) as SavedRun | null);
}
// The names in the runs folder, with any whose first write hasn't reached it yet.
function runNames(): string[] {
  let names: string[] = [];
  try { names = readdirSync(RUNS_DIR); } catch { /* none yet */ }
  const dir = resolve(RUNS_DIR);
  for (const [abs, s] of slots) if (s.whole && dirname(abs) === dir && !names.includes(basename(abs))) names.push(basename(abs));
  return names;
}
