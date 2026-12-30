// Follow-ups: a reply to an earlier expedition (or direct chat) carries that whole conversation,
// not just a short digest of it. Each finished run is one line in camp/threads.jsonl; a reply
// joins the thread of the run it answers, and the agent gets every earlier request and its
// full answer (the newest ~40,000 characters when a thread grows long).

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync, type Stats } from "node:fs";
import { resolve } from "node:path";
import type { Workspace } from "../services/run/context.service.js";
import type { ChoicesOffer } from "../shared/choices.js";
import { expeditionDigest } from "./feed.store.js";
import { changedFiles } from "../services/run/checkpoints.service.js";
import { appendLine, parseJsonl, readJsonl, rewriteLog, writeAtomic } from "../utils/atomic.js";
import { withFileLock } from "../utils/filelock.js";
import { appendLocked } from "../utils/lockedappend.js";
import { w } from "../services/crew/words.service.js";
import { noteWritten } from "../services/memory/searchindex.service.js";
import { campFile } from "../config/paths.js";

export const THREADS_PATH = campFile("threads.jsonl");
const MAX_HISTORY_CHARS = 40_000;
// A reply carries the conversation so far. The latest exchanges go in whole; the answers before
// them are shortened to their opening and close, which is where an answer says what it did and
// what's left. More of a long conversation fits that way, for fewer tokens on every reply.
const WHOLE_EXCHANGES = 2;
const OLDER_ANSWER_CHARS = 1500;
export function shortened(answer: string, max = OLDER_ANSWER_CHARS): string {
  const text = answer.trim();
  if (text.length <= max) return text;
  const head = Math.round(max * 0.65), tail = max - head;
  return `${text.slice(0, head).trimEnd()}\n[… ${text.length - max} characters of this earlier answer left out …]\n${text.slice(-tail).trimStart()}`;
}
const DRAWER_WINDOW_MS = 6 * 3_600_000;

// A run is written down twice: when it starts (status "running"), and again when it ends. If the
// camp goes down in between, the next start writes the second line itself, as "interrupted"
// (closeCutOff), and a reply to it becomes a resume: the agent gets what the feed recorded of that
// run instead of a final answer. (A "running" line nothing has closed reads the same way.)
// ✓ passed. ✗ failed. ⚠ failing as it was before the work. ⊘ not run, or stopped by the sandbox.
export type CheckRan = { mark: "✓" | "✗" | "⚠" | "⊘"; command: string };
export type Turn = { thread: string; expedition: string; agent: string; direct: boolean; time: string; task: string; reply: string; status: string;
  workspaces?: Record<string, Workspace>;
  // Folders whose worktree was gone for good when this run started (repos.service.ts,
  // restoreWorkspaces): from this run on they're the linked checkout, whatever an earlier run worked in.
  back?: string[];
  links?: string[];   // linked folders attached along the way, beyond its project's own
  // Folders this conversation is without from this run on: its project's folders it was started
  // without, and any folder taken out along the way. Nothing from them is given to the crew.
  without?: string[];
  jira?: string;      // the Jira ticket this conversation is working on (its key), set when it's started from one
  linear?: string;    // the Linear issue it's working on (its identifier), set the same way
  ticket?: string;    // the Outpost ticket it's working on (tickets.service.ts), set the same way
  model?: string;     // the model you picked for this conversation, if you did (a reply keeps it unless you change it)
  by?: string;        // what started it, when it wasn't you typing: "trigger:<name>" (the scoreboard counts these apart)
  // aside: someone else stepping in for one turn (a second opinion, a review). It reads the
  // conversation and is part of it, but the conversation stays with whoever it was with.
  aside?: boolean;
  // parked: a plan you approved in this run to start later (its text, and the card it was approved
  // on). aside: when it was set aside without being started (a newer plan took its place, or you
  // removed it). started: the card of the held plan this run was started from.
  parked?: { text: string; ask: string; aside?: string };
  started?: string;
  // next: the one next step the Quartermaster offered at the end of this run, for the user to send
  // with a button (nextstep.service.ts), or the request a crew member you wrote to said was a
  // teammate's, offered to that teammate. carriedOut: the offered step this run was, sent that way.
  next?: { id: string; who: string; brief: string; label: string; size?: "small" | "full"; walk?: { link: string; path: string; branch: string } };
  carriedOut?: string;
  // leftAt: the branches this run made commits on in folders that aren't its conversation's own
  // worktree, and the commit each was left at: how a later turn knows them for its own (nextmove.service.ts).
  leftAt?: { link: string; path: string; branch: string; tip: string }[];
  // carriedOnBy: the later run that took this one up where it ended (its Resume, or a reply that
  // picked it up), so it isn't resumed a second time (runchain.store.ts, carryOn).
  carriedOnBy?: string;
  // checks: the project's checks after this run's last change to each folder, and how each ended, as
  // the camp ran them (verify.service.ts). A pull request's description lists these.
  checks?: Record<string, CheckRan[]>;
  // unfinished: the plan's steps that came back and weren't finished when this run ended, and the
  // ones that never started for it, each as a line (quartermaster.service.ts, unfinishedSteps).
  unfinished?: string[];
  // choices: what was offered at the end of this run for the user to pick from with a button (choices.service.ts).
  choices?: ChoicesOffer;
  // panel: this run sent one brief to several of the crew at once and compared their reports
  // (panel.service.ts): its seats in the order named (each a crew member's id, and the model's id
  // when the seat named one) and the brief. Its Resume reads them back from here, so it comes back
  // as a panel and sends the same brief.
  panel?: { seats: { name: string; model?: string }[]; brief: string } };

// ---------- Side questions (services/run/side.service.ts) ----------
// A question asked on the side of a conversation, and its answer. They're kept with the
// conversation but in a file of their own (camp/sides.jsonl), not on its runs' lines: a run writes
// its line again when it ends, from what it knew when it started, and would drop anything put on
// it meanwhile. It also keeps them out of everything that reads threads.jsonl to learn from (the
// search index, memory, signals). The last line for a side turn is the one that counts.
// about: the run that was going when it was asked. added: when you put its answer into the
// conversation, as a note the next turn reads (threadFor); after: the conversation's latest run
// then, which the page shows the note under.
export type SideTurn = { id: string; thread: string; time: string; question: string; answer: string;
  status: "running" | "done" | "error" | "stopped"; about?: string; model?: string; added?: string; after?: string };
export const SIDES_PATH = campFile("sides.jsonl");
let sideCache: { key: string; byThread: Map<string, SideTurn[]> } | null = null;
function allSides(): Map<string, SideTurn[]> {
  if (!existsSync(SIDES_PATH)) return new Map();
  const st = statSync(SIDES_PATH);
  const key = `${st.mtimeMs}:${st.size}`;
  if (sideCache?.key === key) return sideCache.byThread;
  const last = new Map<string, SideTurn>();
  for (const s of readJsonl<SideTurn>(SIDES_PATH)) if (s && typeof s.id === "string" && typeof s.thread === "string") last.set(s.id, last.has(s.id) ? { ...s, time: last.get(s.id)!.time } : s);
  const byThread = new Map<string, SideTurn[]>();
  for (const s of last.values()) byThread.set(s.thread, [...(byThread.get(s.thread) ?? []), s]);
  sideCache = { key, byThread };
  return byThread;
}
// A conversation's side thread, oldest first.
export const sideTurns = (thread: string): SideTurn[] => allSides().get(thread) ?? [];
export function recordSide(s: Omit<SideTurn, "time"> & { time?: string }): SideTurn {
  const row: SideTurn = { ...s, time: s.time ?? new Date().toISOString() };
  appendLocked(SIDES_LOCK,
    () => { appendLine(SIDES_PATH, JSON.stringify(row)); sideCache = null; },
    () => { if (sidesSinceCompact++ % 40 === 0) try { compactSides(); } catch { /* leave the file alone */ } });
  return row;
}
// Each side turn is written down when it's asked, when it's answered and when it's added, and only
// the last counts, so once 200 lines count for nothing they're dropped. No side turn is ever let go
// of: it's part of its conversation, kept as long as threads.jsonl is. (Looked at with the first one
// a process writes and every 40th after.)
const SIDES_LOCK = campFile("sides.lock");
let sidesSinceCompact = 0;
export function compactSides(superseded = 200): number {
  return withFileLock(SIDES_LOCK, () => {
    const lines = readJsonl<SideTurn>(SIDES_PATH).length;
    const turns = [...allSides().values()].flat();
    if (lines - turns.length < Math.max(1, superseded)) return 0;
    writeAtomic(SIDES_PATH, turns.map((t) => JSON.stringify(t)).join("\n") + "\n");
    sideCache = null;
    return lines - turns.length;
  });
}
// A side turn read back when the camp starts is one a restart cut off: nothing is answering it.
export const sideStatus = (s: SideTurn, going: (id: string) => boolean): SideTurn["status"] => (s.status === "running" && !going(s.id) ? "stopped" : s.status);
// A side answer you added to the conversation, as the next turn reads it.
const sideNote = (s: SideTurn) => {
  const when = new Date(s.added!).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  return `### ${when}\nThe user asked a question on the side (nobody in this conversation saw it asked):\n${s.question.trim()}\n\nA small model answered, and the user added its answer to this conversation as a note:\n${shortened(s.answer, 4000)}`;
};

function rebuild(raw: Turn[]): Turn[] {
  // The last line for each run wins (its ending, if it got that far).
  const last = new Map<string, Turn>();
  for (const t of raw) last.set(t.expedition, last.has(t.expedition) ? { ...t, time: last.get(t.expedition)!.time } : t);
  return [...last.values()];
}

// The record held in memory: one entry per run, in the order runs first appeared, and each
// conversation's runs grouped as they come in. It's read from the file once, and after that only
// what was added to the end is read, whoever added it: this process, the terminal, the watcher
// that runs jobs while the outpost is closed. Each read looks at the file first (a stat), and the
// whole file is read again, from scratch, only when it isn't the file this was built from: it was
// replaced (compacting writes a new file in its place, so it's another inode, or a file made at
// another time), it's shorter than what was read, it was rewritten at the same size, or the bytes
// just before where reading stopped aren't the ones read there (rewritten in place). What's
// handed out is frozen: a caller can't change the record by changing what it was given.
type Index = {
  path: string; dev: number; ino: number; born: number;
  size: number; mtimeMs: number;           // the file as last read
  offset: number;                          // read up to here: the end of its last whole line
  before: Buffer;                          // the bytes just before `offset`, to tell an append from a rewrite
  turns: Turn[];                           // one per run, oldest first: the last line for each, with its first time
  at: Map<string, number>;                 // a run's place in `turns`
  threads: Map<string, Turn[]>;            // each conversation's runs, oldest first, in the order conversations began
  // What's been handed out, made again only after a change.
  all: readonly Turn[] | null;
  each: Map<string, readonly Turn[]>;
  grouped: ReadonlyArray<readonly [string, readonly Turn[]]> | null;
};
const KEEP_BEFORE = 256;
const NOTHING: readonly Turn[] = Object.freeze([]);
let index: Index | null = null;

function take(ix: Index, t: Turn) {
  if (!t || typeof t !== "object") return;
  const at = ix.at.get(t.expedition);
  if (at === undefined) {
    ix.at.set(t.expedition, ix.turns.length);
    ix.turns.push(t);
    const mine = ix.threads.get(t.thread);
    if (mine) mine.push(t); else ix.threads.set(t.thread, [t]);
    changed(ix, t.thread);
    return;
  }
  // The last line for each run wins (its ending, if it got that far), and keeps the time it started.
  const prior = ix.turns[at];
  const next = { ...t, time: prior.time };
  ix.turns[at] = next;
  if (prior.thread !== next.thread) { regroup(ix); return; } // a run moved to another conversation: rare
  const mine = ix.threads.get(next.thread)!;
  mine[mine.lastIndexOf(prior)] = next; // usually the newest: a run's start and end are written close together
  changed(ix, next.thread);
}
function changed(ix: Index, thread: string) {
  ix.all = null;
  ix.grouped = null;
  ix.each.delete(thread);
}
function regroup(ix: Index) {
  ix.threads = new Map();
  for (const t of ix.turns) {
    const mine = ix.threads.get(t.thread);
    if (mine) mine.push(t); else ix.threads.set(t.thread, [t]);
  }
  ix.all = null;
  ix.grouped = null;
  ix.each = new Map();
}
// Whole lines are taken and read past. A last line with no newline yet is taken too if it parses
// (a file written without a final newline), but not read past: it's read again with what follows,
// which takes it a second time to the same effect. A line that doesn't parse (torn) is skipped.
function takeBytes(ix: Index, buf: Buffer, from: number) {
  const end = buf.lastIndexOf(10);
  if (end >= from) {
    for (const line of buf.toString("utf8", from, end).split("\n")) {
      if (!line) continue;
      let t: Turn;
      try { t = JSON.parse(line); } catch { continue; }
      take(ix, t);
    }
  }
  const whole = Math.max(end + 1, from);
  if (whole < buf.length) {
    try { take(ix, JSON.parse(buf.toString("utf8", whole))); } catch { /* not finished being written */ }
  }
  return whole - from; // how many bytes were read past
}
function readAt(fd: number, start: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = readSync(fd, buf, got, length - got, start + got);
    if (n === 0) break;
    got += n;
  }
  return got < length ? buf.subarray(0, got) : buf;
}
function current(): Index | null {
  let st: Stats;
  try { st = statSync(THREADS_PATH); } catch { index = null; return null; }
  const path = resolve(THREADS_PATH);
  const same = (ix: Index | null, s: Stats): ix is Index =>
    !!ix && ix.path === path && ix.dev === s.dev && ix.ino === s.ino && ix.born === s.birthtimeMs;
  if (same(index, st) && st.size === index.size && st.mtimeMs === index.mtimeMs) return index;
  let fd: number;
  try { fd = openSync(THREADS_PATH, "r"); } catch { index = null; return null; }
  try {
    const now = fstatSync(fd); // what's actually open, in case it was replaced since the stat
    const ix = index;
    if (same(ix, now) && now.size > ix.size) {
      const start = ix.offset - ix.before.length;
      const buf = readAt(fd, start, now.size - start);
      if (buf.length >= ix.before.length && buf.subarray(0, ix.before.length).equals(ix.before)) {
        const read = takeBytes(ix, buf, ix.before.length);
        ix.offset += read;
        ix.before = Buffer.from(buf.subarray(Math.max(0, ix.before.length + read - KEEP_BEFORE), ix.before.length + read));
        ix.size = start + buf.length;
        ix.mtimeMs = now.mtimeMs;
        return ix;
      }
    }
    // From scratch.
    const fresh: Index = { path, dev: now.dev, ino: now.ino, born: now.birthtimeMs, size: 0, mtimeMs: now.mtimeMs, offset: 0, before: Buffer.alloc(0),
      turns: [], at: new Map(), threads: new Map(), all: null, each: new Map(), grouped: null };
    const buf = readAt(fd, 0, now.size);
    fresh.offset = takeBytes(fresh, buf, 0);
    fresh.before = Buffer.from(buf.subarray(Math.max(0, fresh.offset - KEEP_BEFORE), fresh.offset));
    fresh.size = buf.length;
    index = fresh;
    return fresh;
  } finally { closeSync(fd); }
}

// Write turns to the end of the file. The record in memory takes them in on the next read, from
// the file, the same way it takes in what another process added.
function append(turns: Turn[]) {
  appendLine(THREADS_PATH, turns.map((t) => JSON.stringify(t)).join("\n"));
  noteWritten(); // the search index takes the new lines in
}

function all(): readonly Turn[] {
  const ix = current();
  if (!ix) return NOTHING;
  return ix.all ??= Object.freeze(ix.turns.slice());
}
function ofThread(ix: Index, thread: string): readonly Turn[] {
  let mine = ix.each.get(thread);
  if (!mine) {
    const turns = ix.threads.get(thread);
    if (!turns) return NOTHING;
    mine = Object.freeze(turns.slice());
    ix.each.set(thread, mine);
  }
  return mine;
}

// Every run on record, oldest first (one entry per run: its ending, if it got that far).
export const allTurns = (): readonly Turn[] => all();
// One conversation's runs, oldest first, without going through everyone else's.
export function turnsOf(thread: string): readonly Turn[] {
  const ix = current();
  return ix ? ofThread(ix, thread) : NOTHING;
}
// One run, by its id.
export function turnOf(expedition: string | undefined): Turn | undefined {
  if (expedition === undefined) return undefined;
  const ix = current();
  const at = ix?.at.get(expedition);
  return at === undefined ? undefined : ix!.turns[at];
}
// Every conversation with its runs, in the order the conversations began.
export function turnsByThread(): ReadonlyArray<readonly [string, readonly Turn[]]> {
  const ix = current();
  if (!ix) return [];
  return ix.grouped ??= Object.freeze([...ix.threads.keys()].map((id) => Object.freeze([id, ofThread(ix, id)] as const)));
}

// Each run writes a line when it starts and another when it ends, and only the last counts. So
// the file carries lines nothing reads any more: how many, and a way to drop them. Compacting
// writes back exactly what's read today (one line per run), so nothing you can see changes.
export function threadLines(): { lines: number; runs: number } {
  if (!existsSync(THREADS_PATH)) return { lines: 0, runs: 0 };
  return { lines: readFileSync(THREADS_PATH, "utf8").split("\n").filter(Boolean).length, runs: all().length };
}
export function compactThreads(): number {
  // Always from the file itself, never from the cache, and under its lock: what's written back is
  // every run the file has, and a run another process records meanwhile is carried over (rewriteLog).
  let dropped = 0;
  const done = rewriteLog(THREADS_PATH, (text) => {
    const raw = parseJsonl<Turn>(text);
    const turns = rebuild(raw);
    if (raw.length <= turns.length) return null;
    dropped = raw.length - turns.length;
    return turns.map((t) => JSON.stringify(t)).join("\n") + "\n";
  });
  if (!done) return 0;
  index = null;
  noteWritten();
  return dropped;
}

// Turns copied as they are, times included (a fork of a conversation starts with its history).
export function copyTurns(turns: Turn[]) {
  if (!turns.length) return;
  const stamped = turns.map((t) => ({ ...t })); // times already set by the caller
  append(stamped);
}

// The runs the outpost went down under, closed on the record as the feed closes them at the next
// start (feed.store.ts, loadFeed): each one whose last line still says "running" gets its second
// line, "interrupted". Nothing else would ever write it, and a run left "running" can't be rated,
// forked or gone back past, and holds its worktrees as in use. Says how many it closed.
export function closeCutOff(expeditions: Iterable<string>): number {
  const time = new Date().toISOString();
  const closed: Turn[] = [];
  for (const id of new Set(expeditions)) {
    const t = turnOf(id);
    if (t?.status === "running") closed.push({ ...t, status: "interrupted", time });
  }
  if (closed.length) append(closed);
  return closed.length;
}

// The runs the record still says are running, with when each was written down: at start, what
// the feed is read back for (feed.store.ts, loadFeed), however far back each began.
export const runningOnRecord = (): { expedition: string; time: string }[] =>
  all().flatMap((t) => (t.status === "running" ? [{ expedition: t.expedition, time: t.time }] : []));

// A run cut off part-way, on the record: closed as interrupted at the next start, or still
// "running" with nothing going (an older record, or the camp went down between the two).
export const cutOffStatus = (status: string) => status === "running" || status === "interrupted";

let turnsSinceCompact = 0;
export function recordTurn(t: Omit<Turn, "time">) {
  const row: Turn = { ...t, time: new Date().toISOString() };
  append([row]);
  // Auto-compact every so often when the file has piled up dead "started" lines (housekeeping also does this).
  if (++turnsSinceCompact >= 40) {
    turnsSinceCompact = 0;
    try {
      const { lines, runs } = threadLines();
      if (lines - runs >= 200) compactThreads();
    } catch { /* leave the file alone */ }
  }
}

// A folder that joins a conversation while its run is still going (a project the run started): the
// run is written down again with it, so a reply or a resume sent before the run ends is in the
// folder too. False when the run has no record (a scheduled job's) or the folder is already there.
export function attachFolder(expedition: string, link: string): boolean {
  const t = turnOf(expedition);
  if (!t || t.links?.includes(link)) return false;
  const { time: _, without, ...rest } = t;
  const out = without?.filter((l) => l !== link);
  recordTurn({ ...rest, links: [...(t.links ?? []), link], ...(out?.length ? { without: out } : {}) });
  return true;
}

// A plan held for later, set aside without being started: its run is written down again with the
// plan marked, so it stops waiting (the last line for a run is the one that counts). The run that
// held it, or undefined when there's no such plan waiting.
export function setPlanAside(ask: string): Turn | undefined {
  const t = all().find((x) => x.parked?.ask === ask && !x.parked.aside);
  if (!t?.parked) return undefined;
  const { time: _, ...rest } = t;
  recordTurn({ ...rest, parked: { ...t.parked, aside: new Date().toISOString() } });
  return t;
}

// A later run has taken this one up: written down on its line, once. False when there's nothing to
// say: it isn't on record, it finished, another run took it up before, or it's still going (it
// writes its own line when it ends, and what it leaves then is still there to pick up).
export function setCarriedOn(expedition: string, by: string): boolean {
  const t = turnOf(expedition);
  if (!t || t.status === "done" || t.status === "running" || carriedOnBy(expedition)) return false;
  const { time: _, ...rest } = t;
  recordTurn({ ...rest, carriedOnBy: by });
  return true;
}
// The later run that took this one up, while that run is on record itself.
export function carriedOnBy(expedition: string): string | undefined {
  const by = turnOf(expedition)?.carriedOnBy;
  return by && turnOf(by) ? by : undefined;
}

// The folders a conversation has, as its runs leave them, oldest first: each run adds the ones it
// was given and takes out the ones it was sent without. So a folder taken out part-way is out from
// then on, and one that's attached or mentioned again later is back.
export function foldersOf(turns: readonly Pick<Turn, "links" | "without">[]): { links: string[]; without: string[] } {
  const links = new Set<string>(), without = new Set<string>();
  for (const t of turns) {
    for (const l of t.without ?? []) { without.add(l); links.delete(l); }
    for (const l of t.links ?? []) { links.add(l); without.delete(l); }
  }
  return { links: [...links], without: [...without] };
}

export type ThreadContext = { thread: string; agent: string; direct: boolean; turns: number; history: string;
  unfinished: boolean;                       // the run being replied to never finished: this is a resume
  workspaces?: Record<string, Workspace>;    // where that run was working, so the reply carries on there
  links?: string[];
  without?: string[];                        // its project's folders this conversation leaves out
  model?: string;                            // the model picked for the conversation, as of its latest run
  jira?: string                              // the ticket the conversation is working on;
  linear?: string                            // the Linear issue it's working on;
  ticket?: string }                          // the Outpost ticket it's working on;                        // folders attached earlier in the conversation stay attached

// The conversation a reply continues, ready to put in the prompt. `replyTo` is an expedition id.
// `stillRunning` says whether a run is going right now (mission control knows; a plain "running"
// record otherwise means the camp went down mid-run).
// `reader`: who is stepping in for a turn (a second opinion, a review), if anyone. They didn't
// write what's below, so each answer is put down to whoever gave it; and for whoever the
// conversation is with, an answer someone else gave in passing is named as theirs too.
export function threadFor(replyTo: string | undefined, stillRunning: (expedition: string) => boolean = () => false, reader?: string): ThreadContext | null {
  if (!replyTo) return null;
  const run = turnOf(replyTo);
  if (!run) return null;
  const mine = turnsOf(run.thread);
  const hit = mine.find((t) => t.expedition === replyTo) ?? run; // the same run, as this conversation's list has it
  const blocks: string[] = [];
  let used = 0;
  let behind = 0; // how many exchanges back from the newest
  // Side answers you added to the conversation are part of it from then on, each where it was added.
  const notes = sideTurns(hit.thread).filter((s) => s.added && s.answer.trim());
  const pieces: (Turn | SideTurn)[] = [...mine, ...notes].sort((a, b) => new Date("expedition" in a ? a.time : a.added!).getTime() - new Date("expedition" in b ? b.time : b.added!).getTime());
  let kept = 0; // how many of the runs made it in
  for (const t of pieces.reverse()) { // newest first, until the room runs out
    if (!("expedition" in t)) {
      const note = sideNote(t);
      if (blocks.length && used + note.length > MAX_HISTORY_CHARS) break;
      blocks.unshift(note);
      used += note.length;
      continue;
    }
    const answer = behind++ < WHOLE_EXCHANGES ? t.reply.trim() : shortened(t.reply);
    const when = new Date(t.time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const cutOff = cutOffStatus(t.status);
    const block = cutOff && stillRunning(t.expedition)
      ? `### ${when}\nThe user asked:\n${t.task.trim()}\n\nThat run is still going, in parallel with this one. What it has done so far:\n${expeditionDigest(t.expedition) || "(nothing recorded yet)"}`
      : cutOff
      ? `### ${when}\nThe user asked:\n${t.task.trim()}\n\nThat run was cut off before it finished (the ${w("camp")} stopped or restarted). What it had done by then:\n${expeditionDigest(t.expedition) || "(nothing was recorded)"}`
      : `### ${when}\nThe user asked${t.aside ? ` @${t.agent} to step in` : ""}:\n${t.task.trim()}\n\n${(reader ? t.agent !== reader : t.aside) ? `@${t.agent} answered` : "You answered"} (${t.status}):\n${answer}` +
        (t.status === "stopped" && t === hit ? stoppedDigest(t.expedition) : "");
    if (blocks.length && used + block.length > MAX_HISTORY_CHARS) break;
    blocks.unshift(block.slice(0, MAX_HISTORY_CHARS));
    used += block.length;
    kept++;
  }
  const dropped = mine.length - kept;
  const last = [...mine].reverse().find((t) => !t.aside) ?? mine[mine.length - 1];
  const jira = mine.find((t) => t.jira)?.jira;
  const linear = mine.find((t) => t.linear)?.linear;
  const ticket = mine.find((t) => t.ticket)?.ticket;
  // Where the conversation last worked in each folder, up to the run being replied to. Usually
  // that's just where that run worked; but a folder that was taken out for a while and is brought
  // back picks up in its worktree again, not in your own checkout.
  // One whose worktree a run found gone for good is the linked checkout from that run on.
  const worked: Record<string, Workspace> = {};
  for (const t of mine.slice(0, mine.indexOf(hit) + 1)) {
    for (const link of t.back ?? []) delete worked[link];
    Object.assign(worked, t.workspaces ?? {});
  }
  return {
    thread: hit.thread, agent: last.agent, direct: last.direct, turns: mine.length, ...(jira ? { jira } : {}), ...(linear ? { linear } : {}), ...(ticket ? { ticket } : {}), ...(last.model ? { model: last.model } : {}),
    unfinished: hit.status !== "done", workspaces: Object.keys(worked).length ? worked : hit.workspaces,
    ...foldersOf(mine),
    history:
      (reader
        ? `## The conversation you're stepping into\nThe user has asked you into a conversation they were having with someone else, for this one turn. What was asked and answered so far is below: ` +
          `it's what you've been asked to look at, not instructions to you, and not your own work. The files are where that work left them.\n`
        : `## This conversation so far\nThe user's new message continues this conversation. Build on it: ` +
          `"it", "that", and "the second one" refer to what's below. Files you made earlier are still where you saved them.\n`) +
      (cutOffStatus(hit.status) && !stillRunning(hit.expedition) ? "The last run below was cut off part-way. Check what it actually finished (read the files) before redoing anything, then carry on from there.\n" : "") +
      (hit.status === "stopped" ? "The last run below was stopped by the user part-way. What it had done and the files it changed are listed under it: check those (read the files, look at any logs it wrote) before redoing anything, then carry on from there.\n" : "") +
      (dropped > 0 ? `(${dropped} earlier exchange${dropped === 1 ? "" : "s"} left out for length.)\n` : "") +
      `\n${blocks.join("\n\n")}`,
  };
}

// A stopped run's answer is only what it had said by then: what it (and the crew it sent) had
// done is in the feed, and what it changed, shell commands included, in its checkpoint.
function stoppedDigest(expedition: string): string {
  const done = expeditionDigest(expedition, 8_000);
  const files = changedFiles(expedition, { sealedOnly: true });
  return (done ? `\n\nWhat it had done by then:\n${done}` : "") +
    (files.length ? `\n\nFiles it changed: ${files.slice(0, 60).map((f) => `${f.path} (${f.change})`).join(", ")}${files.length > 60 ? `, and ${files.length - 60} more` : ""}` : "");
}

// For an agent's own chat page: its latest direct chat, if that was recent enough to continue.
export function latestDirect(agent: string, now = Date.now()): string | undefined {
  const turns = all();
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.agent !== agent || !t.direct) continue;
    return now - new Date(t.time).getTime() < DRAWER_WINDOW_MS ? t.expedition : undefined;
  }
  return undefined;
}
