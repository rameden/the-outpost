// The crew's background processes: a dev server or a watcher started with bash's background: true,
// which keeps running while the crew member carries on, and which it can read, write to, wait on
// and stop with the process_* tools (src/tools/procs.tool.ts).
//
// Each process gets an id (p1, p2… counted across restarts, so an id in an old transcript never
// names a new process), an owner (its run, quest and crew member) and a scope: "quest", the default
// inside a quest, ends with the quest; "expedition" keeps it until the run ends, so the Test Pilot can
// check what the Artificer started. It starts in a process group of its own, with stdin piped (some
// watchers quit at end of input), FORCE_COLOR=0 and ANSI codes stripped from what it prints. The
// last 1 MB of output is kept in memory, and all of it (up to 20 MB) in camp/procs/<run>/<id>.log.
//
// Nothing outlives what owns it: a process is stopped when its quest or run ends (before the run's
// changes are sealed), on Stop, when the queue closes, and after 4 hours whatever happens. Stopping
// asks the whole group (SIGTERM), then makes it (SIGKILL) a few seconds later; the exit hook does the
// second at once.
//
// camp/procs.json is what a killed outpost leaves to be found by. The server, the terminal, the
// watcher and a headless run may all be at one camp, so each entry says whose it is (`by`), every
// change is made under the file's lock to this process's own entries only, and the ids are counted
// there. An entry goes in before its process is started, and comes out only once the whole group is
// known to have gone: a stop that didn't take keeps it, and is tried again every minute.
//
// A group's number is its shell's pid. Until this process has collected that shell nobody else can
// have the number. After that, what it left running with & is all that keeps it, so its number is
// proven again before anything is sent to it (standingHere), by the rule the sweep goes by.
//
// The server sweeps the file when it starts and every minute after (sweepOrphans). One whose
// outpost is still going is that one's business. Of the rest, what's proven to be the process on
// record (leftover.ts) is stopped, group and all; what's proven gone comes off; and what can't be
// told either way is left alone, kept on record, and said to the crew member who asks and to you
// in the Terminal pane, where you can take it off the list once you've seen to it.
//
// An ended one is kept, output and all, while its run goes on and for 10 minutes after the run ends
// (one outside any run: 30 minutes after it ended), and never more than 12 ended ones or 4 MB of
// their output in all, the longest-ended let go first (forgetEnded). What's let go leaves a note
// behind (what it was, how it ended, where its log is), so a crew member asking after it is told
// that its output is no longer kept rather than that there's no such process.
//
// Each one is handed a free port of its own in PORT (from PORT_POOL, never one the crew's browser is
// kept out of: the camp's own, the outposts'), so two quests starting `npm run dev` side by side don't
// fight over one. Nothing makes a project use it: a server that picks its own port keeps it, and
// waitFor (process_wait's port) reports the port its process group is actually found listening on,
// or the address it printed.
//
// None of this is journaled (oplog.service.ts): a process can't be handed back to a run that's picked
// up again, so the call simply runs again.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { createServer } from "node:net";
import { constants as osConstants } from "node:os";
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeSync } from "node:fs";
import { campDir } from "../../config/paths.js";
import { basename, dirname, join } from "node:path";
import { changingFile, keepDamaged, readJsonOr, writeAtomic } from "../../utils/atomic.js";
import { emptyGroupsNow, endGroup, groupsMembers, hasOld, pidAlive, standingNow, standingOf, type Leftover, type Standing } from "../../utils/leftover.js";
import { groupAlive, killGroupNow } from "../../utils/platform.js";
import { processStart, processStartLater, startsOf, stillGoing } from "../../utils/procstart.js";
import { maskStream, maskValue, type Hidden } from "../../utils/redact.js";
import { endOnSignals } from "../../utils/signals.js";
import { TooSlow, matcher } from "../../utils/slowregex.js";
import { DAY_MS } from "../../utils/time.js";
import { processLimits } from "../outposts/settings.service.js";
import { w } from "../crew/words.service.js";
import { groupListening, urlOf, type Listening } from "../browser/devservers.service.js";
import { emit } from "./events.service.js";
import { offLimits } from "../browser/address.service.js";
import { onRefused } from "./netproxy.service.js";

export const PROCS_DIR = campDir("procs");
export const PROCS_FILE = campDir("procs.json");
export const BUFFER_BYTES = 1_000_000; // what's kept in memory of each one's output
export const LOG_BYTES = 20_000_000;   // what its log keeps
export const HARD_CAP_MS = 4 * 3_600_000;
// The longest one process_wait holds its tool call: as long as one command bash waits on may take by
// default (SHELL_TIMEOUT_MS in tools.tool.ts), which every path already carries. Longer, and a CLI's
// MCP client may time the call out. Each wait that comes back still waiting is a turn of the run's,
// so this is what a long test run in the background costs: a turn every two minutes.
export const WAIT_MAX_SEC = 120;
const LOG_KEEP_DAYS = 7;               // as long as spill files (spill.store.ts)
const FIRST_LOOK_MS = 2_000;
// How long the end of a piece of output that could be the start of a hidden value waits for the rest.
const HELD_MS = 100;
// How long, and how many, ended ones are kept (the rule at the top).
export const KEEP_AFTER_RUN_MS = 10 * 60_000;
export const KEEP_SOLO_MS = 30 * 60_000;
export const KEEP_ENDED = 12;
export const KEEP_ENDED_BYTES = 4_000_000;
const FORGOTTEN_NOTES = 200;           // the notes of let-go ones kept (a few hundred bytes each)
const GROUP_LOOK_MS = 1_000;           // once its shell has exited, how often to look whether its group is gone, or still its own
const OURS_FOR_MS = 5_000;             // how long that proof holds where ps can't be asked: on exit, or when it won't say
const AGAIN_MS = 60_000;               // how often a stop that didn't take, and what's left on record, is looked at again

export type ProcScope = "quest" | "expedition";
export type ProcOwner = { expedition?: string; quest?: string; agent: string };
export type ProcState = "running" | "exited" | "stopped";
// How a process is started. The local one is a plain shell; the bash tool hands its own, which goes
// through the sandbox and the camp's environment (tools.tool.ts). Later: a container. port: the one it
// was handed, to put in its environment as PORT. id: the process's own, which the bash tool's
// spawner gives the sandbox's proxy so the hosts it refuses can be told to it (refusedHere below).
export type Spawner = (port?: number, id?: string) => ChildProcess | Promise<ChildProcess>;

export type Proc = {
  id: string; pid: number; command: string; cwd: string; owner: ProcOwner; scope: ProcScope;
  startedAt: number; log: string;
  state: ProcState; exitCode: number | null; endedAt?: number; why?: string;
  port?: number;      // the PORT it was handed
  listening?: number; // the port it was last found serving on (process_wait), which may not be that one
  unstopped?: boolean; // stopped, but its group is still there: tried again every minute
  unsure?: boolean;    // and what's there can't be told from something else, so nothing was sent to it
};
type Live = Proc & {
  child: ChildProcess;
  seen: number;                     // when its group was last known to be its own (once its shell has gone)
  doubted?: boolean;                // the last look at it found only what can't be told from a stranger's
  buf: string; dropped: number;     // the ring buffer: the newest output, and how much came before it
  logFd: number | null; logged: number;
  cursors: Map<string, number>;     // each reader's place: what it has seen of the output
  closed: Promise<void>;            // its pipes have closed (it and anything holding them have gone)
  waiters: Set<() => void>;         // woken by new output and by the end
  timer: NodeJS.Timeout;
  onLook: (at: Standing) => void;   // what a look at its group says, once its shell has gone
  stopping?: Promise<void>;
  stopped?: boolean;                // that stop has seen the group gone
  killed?: boolean;                 // killProcsNow has sent it SIGKILL already
  forgotten?: boolean;              // let go of (forgetEnded): what it still prints is read and dropped
  refused?: Set<string>;            // hosts the sandbox's proxy turned away for it (each said once)
};
type Was = Pick<Proc, "id" | "pid" | "command" | "cwd" | "owner" | "scope" | "startedAt" | "log">;
// An outpost process: its pid, its start, and a name of its own for as long as it runs.
type By = { pid: number; start?: string | null; run: string };
// What camp/procs.json keeps of each: whose it is, enough to find it again after a crash, and what
// it was. No pid: about to be started. start: processStart(pid), once read. seen: when it was last
// known to be running. (startTime: what an earlier Outpost wrote for start, as startTimeOf has it.)
export type OnRecord = Omit<Was, "pid"> & { pid?: number; port?: number; by?: By; start?: string; seen?: number; startTime?: string };
type ProcsFile = { next?: number; procs: OnRecord[]; unusable: number };
// What's kept of one let go of (forgetEnded): enough to say what it was, how it ended, and where its log is.
export type Forgotten = Was & Pick<Proc, "state" | "exitCode" | "endedAt" | "why">;
// What became of one an outpost that's gone left on record: being looked at or stopped; stopped
// here; gone already; can't be told; or it wouldn't stop. The last two are still on record.
export type Fate = "stopping" | "stopped" | "gone" | "unknown" | "unstopped";
export type LeftBehind = OnRecord & { fate: Fate };

const procs = new Map<string, Live>();
const mine = new Map<string, OnRecord>();          // this process's own entries in procs.json
const leftBehind = new Map<string, LeftBehind>(); // what the sweeps found, by id
const starting = new Map<string, number>(); // per run: ones on their way up, counted against the limits
const forgotten = new Map<string, Forgotten>(); // ended ones let go of, oldest first
const runOver = new Map<string, number>();      // runs that have ended (stopProcs), and when
let next = 0;

// ---------- the file ----------

let me: By | undefined;
const by = (): By => (me ??= { pid: process.pid, start: processStart(process.pid), run: randomUUID() });
const isMine = (k: OnRecord) => k.by?.run === by().run;
// Whether the outpost process that started it is still going, so that it's not for this one to
// touch. (One with this process's own pid and another name was a process before it. An entry that
// names nobody was written by an earlier Outpost, which left them only when it was killed.)
const othersNow = (k: OnRecord, startOf = processStart): boolean => !!k.by && !isMine(k) && k.by.pid !== process.pid && stillGoing(k.by, startOf);
const sameEntry = (a: OnRecord, b: OnRecord) => a.id === b.id && a.pid === b.pid && a.by?.run === b.by?.run;

// An entry as the rest of this file may take it, whatever was in the file (a hand-edit, a bad disk).
// What's missing that only says what it was is filled in; a number or a time that can't be right is
// left out, and nothing is then proven by it. null: whose it is or what it names can't be known.
const isPid = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 1;
const text = (s: unknown): string | undefined => (typeof s === "string" && s ? s : undefined);
const aTime = (n: unknown): number | undefined => (typeof n === "number" && n > 0 && n <= Date.now() + 60_000 ? n : undefined);
function usable(e: any): OnRecord | null {
  if (!e || typeof e !== "object" || !text(e.id)) return null;
  const by = e.by;
  if (by !== undefined && !(by && typeof by === "object" && isPid(by.pid) && text(by.run) && (by.start == null || typeof by.start === "string"))) return null;
  if (!isPid(e.pid) && !by) return null;
  const o = e.owner && typeof e.owner === "object" ? e.owner : {};
  const start = text(e.start), startTime = text(e.startTime), seen = aTime(e.seen);
  return {
    id: e.id, ...(isPid(e.pid) ? { pid: e.pid } : {}), command: text(e.command) ?? "(what it ran isn't on record)", cwd: text(e.cwd) ?? "",
    owner: { ...(text(o.expedition) ? { expedition: o.expedition } : {}), ...(text(o.quest) ? { quest: o.quest } : {}), agent: text(o.agent) ?? "unknown" },
    scope: e.scope === "quest" ? "quest" : "expedition", startedAt: aTime(e.startedAt) ?? 0, log: text(e.log) ?? "",
    ...(isPid(e.port) ? { port: e.port } : {}), ...(by ? { by } : {}), ...(start ? { start } : {}), ...(seen ? { seen } : {}), ...(startTime ? { startTime } : {}),
  };
}
// An entry that can't be used is left out, and the file it was in is set aside first and said
// (keepDamaged), since the next write is without it.
function readFile(): ProcsFile {
  const raw = readJsonOr(PROCS_FILE, { procs: [] }) as { next?: unknown; procs?: unknown } | null;
  const all = Array.isArray(raw?.procs) ? raw.procs : null;
  const procs = (all ?? []).map(usable).filter((k) => k !== null);
  const unusable = all ? all.length - procs.length : 1;
  if (unusable) keepDamaged(PROCS_FILE, all ? `${unusable} of the background processes on record can't be made out, so if ${unusable === 1 ? "it's" : "they're"} still running, ${unusable === 1 ? "it" : "they"} won't be found and stopped` : "it isn't a list of background processes");
  return { ...(Number.isSafeInteger(raw?.next) && (raw!.next as number) >= 0 ? { next: raw!.next as number } : {}), procs, unusable };
}
// The highest id there's any trace of, for a file that doesn't say (gone, damaged): in the names of
// the logs, and in what was set aside. An id is never to name two processes, nor two share a log.
function highestId(): number {
  let top = 0;
  const count = (n: string | undefined) => { const v = Number(n); if (Number.isSafeInteger(v)) top = Math.max(top, v); };
  const names = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
  for (const run of names(PROCS_DIR)) for (const log of names(join(PROCS_DIR, run))) count(log.match(/^p(\d+)\.log$/)?.[1]);
  const dir = dirname(PROCS_FILE);
  for (const name of names(dir)) {
    if (!name.startsWith(`${basename(PROCS_FILE)}.damaged-`)) continue;
    try { for (const m of readFileSync(join(dir, name), "utf8").matchAll(/"id"\s*:\s*"p(\d+)"|"next"\s*:\s*(\d+)/g)) count(m[1] ?? m[2]); } catch { /* the logs say */ }
  }
  return top;
}
const countedTo = (file: ProcsFile) => Math.max(next, file.next ?? highestId(), ...file.procs.map((k) => Number(k.id.match(/^p(\d+)$/)?.[1] ?? 0)));
// Puts this process's entries in the file as they are now, and leaves everyone else's as they
// stand there, less any `off` names. What can't be read isn't written over (atomic.ts).
let toldUnsaved = false;
function save(off: OnRecord[] = [], first?: () => void): void {
  try {
    changingFile(PROCS_FILE, () => {
      const file = readFile();
      next = countedTo(file);
      first?.();
      const others = file.procs.filter((k) => !isMine(k) && !off.some((o) => sameEntry(o, k)));
      writeAtomic(PROCS_FILE, JSON.stringify({ next, procs: [...others, ...mine.values()] }, null, 1));
    });
    toldUnsaved = false;
  } catch (e: any) {
    if (!toldUnsaved) console.error(`⚠️  ${PROCS_FILE} couldn't be written (${e?.message ?? e}): if the outpost is killed outright, the background processes it's running now won't be found and stopped at the next start.`);
    toldUnsaved = true;
  }
}
// The next id, and its entry in the file before there's a process to go with it: an outpost killed
// between starting one and writing it down would leave one nobody knows of.
function enter(entry: Omit<OnRecord, "id" | "log">, logOf: (id: string) => string): OnRecord {
  let made: OnRecord | undefined;
  const make = () => { if (made) return; const id = `p${++next}`; made = { ...entry, id, log: logOf(id) }; mine.set(id, made); };
  save([], make);
  if (!made) next = Math.max(next, highestId());
  make(); // (the file can't be read or written: counted on from what's known here)
  return made!;
}
// Its whole group is known to have gone (or it never started).
function offRecord(id: string): void { if (mine.delete(id)) save(); }

// When a process started, as ps says it in this process's own language and time zone: how an
// earlier Outpost wrote it down.
export function startTimeOf(pid: number): string | undefined {
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined; } catch { return undefined; }
}
// An entry as leftover.ts looks at it.
const asLeftover = (k: OnRecord): Leftover => ({ pid: k.pid, start: k.start ?? (k.startTime ? `ps ${k.startTime}` : null), seen: k.seen ?? (k.startedAt || NaN) }); // (NaN: no time to go by, so nothing in it is proven by one)
const startOfFor = (k: OnRecord, startOf = processStart) => k.start || !k.startTime ? startOf : (pid: number) => { const t = startTimeOf(pid); return t ? `ps ${t}` : null; };

// How a group is stopped and looked at, for tests to stand in for one that won't stop.
let stopIt: typeof endGroup = endGroup;
export function setGroupStopForTests(fn: typeof endGroup | null): void { stopIt = fn ?? endGroup; }
let membersOf: typeof groupsMembers = groupsMembers;
export function setGroupLookForTests(fn: typeof groupsMembers | null): void { membersOf = fn ?? groupsMembers; }

// ---------- whose a group is ----------

// Whether its shell has been collected. Until then the number is certainly its own.
const shellGone = (p: Live) => p.child.exitCode !== null || p.child.signalCode !== null;
// What can be said at once of one whose shell has gone. Something has that pid again: the number was
// free to hand out, so the group had ended, and it's a stranger that leads this one.
const goneNow = (p: Live) => !groupAlive(p.pid) || pidAlive(p.pid);
// Known to be its own a moment ago, and nothing since says otherwise.
const latelyOurs = (p: Live, now = Date.now()) => !p.doubted && Math.abs(now - p.seen) <= OURS_FOR_MS && !goneNow(p);

// Whether each one's group is still its own; a proof is noted (seen). null: ps wouldn't say.
async function standingsHere(ps: Live[]): Promise<Map<Live, Standing | null>> {
  const at = Date.now();
  const all = new Map<Live, Standing | null>();
  const ask = ps.filter((p) => {
    if (!shellGone(p)) { p.seen = at; all.set(p, "ours"); return false; }
    if (goneNow(p)) { all.set(p, "gone"); return false; }
    return true;
  });
  const there = ask.length ? await membersOf(ask.map((p) => p.pid)) : null;
  for (const p of ask) {
    const members = there?.get(p.pid);
    if (!members) all.set(p, null);
    else if (!members.length) all.set(p, "gone"); // only zombies, or it ended meanwhile
    else if (hasOld(members, p.seen)) { p.seen = Math.max(p.seen, at); p.doubted = false; all.set(p, "ours"); }
    else { p.doubted = true; all.set(p, "unknown"); }
  }
  return all;
}
const standingHere = async (p: Live): Promise<Standing> => (await standingsHere([p])).get(p) ?? (latelyOurs(p) ? "ours" : "unknown");

// The ones whose shell has exited while its group goes on: looked at every second, together. What
// becomes of one is its onLook's to say.
const leaderless = new Set<Live>();
let looking: NodeJS.Timeout | undefined;
let lookUnderWay = false;
function watchGroup(p: Live): void {
  leaderless.add(p);
  looking ??= setInterval(() => void lookAtGroups(), GROUP_LOOK_MS);
  looking.unref();
}
async function lookAtGroups(): Promise<void> {
  for (const p of leaderless) if (p.state !== "running") leaderless.delete(p);
  if (!leaderless.size) { clearInterval(looking); looking = undefined; return; }
  if (lookUnderWay) return;
  lookUnderWay = true;
  try {
    for (const [p, at] of await standingsHere([...leaderless])) if (at && p.state === "running") p.onLook(at);
  } finally { lookUnderWay = false; }
}

// ---------- output ----------

// Colour and cursor codes, and the title-setting sequences some tools print.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, "");

function take(p: Live, text: string): void {
  if (!text || p.forgotten) return;
  p.buf += text;
  // (cut back a little below the cap, so a chatty process isn't sliced on every line)
  if (p.buf.length > BUFFER_BYTES) { const cut = p.buf.length - Math.floor(BUFFER_BYTES * 0.9); p.buf = p.buf.slice(cut); p.dropped += cut; }
  if (p.logFd !== null) {
    try {
      const bytes = Buffer.from(text);
      if (p.logged + bytes.length <= LOG_BYTES) { writeSync(p.logFd, bytes); p.logged += bytes.length; }
      else { writeSync(p.logFd, `\n[The log stops here at ${LOG_BYTES / 1_000_000} MB. The newest output is still kept: process_output has it.]\n`); closeLog(p); }
    } catch { closeLog(p); }
  }
  for (const wake of [...p.waiters]) wake();
}
// A host the sandbox's proxy refused for a background process goes into its output, where
// process_output shows it next to whatever the process made of it (a failed install, a retry).
function refusedHere(host: string, id: string): void {
  const p = procs.get(id);
  if (!p || p.state !== "running") return;
  p.refused ??= new Set();
  if (p.refused.has(host)) return;
  p.refused.add(host);
  take(p, `${p.buf && !p.buf.endsWith("\n") ? "\n" : ""}[The sandbox refused a connection to ${host}: it isn't on the user's list of allowed hosts. Ask the user to allow it, or to run this outside the sandbox.]\n`);
}
onRefused(refusedHere);
function closeLog(p: Live): void {
  if (p.logFd === null) return;
  try { closeSync(p.logFd); } catch { /* already closed */ }
  p.logFd = null;
}
const written = (p: Live) => p.dropped + p.buf.length;
// What's still in the buffer from offset `from` on (and how much before it has been dropped).
function textFrom(p: Live, from: number): { text: string; lost: number } {
  const at = Math.max(from, p.dropped);
  return { text: p.buf.slice(at - p.dropped), lost: at - from };
}

// ---------- ports ----------

// Where the PORTs come from: clear of the usual dev servers' own (3000, 5173, 8080…), which a
// project that ignores PORT will take anyway.
export const PORT_POOL = { from: 3100, to: 3999 };
const PORT_TRIES = 64;
const handedOut = new Map<number, string>(); // port → the process it's for ("" while it's being checked)
// Where the walk round the pool starts: somewhere in it at random, not its first port. Every process
// that hands ports out (each outpost on the machine, each test file run side by side) keeps its own
// walk, and a port is only free between the check and the server's listen: all starting at the
// first port, two of them starting servers at once were handed the same one, and the second
// server's listen failed.
const startOfWalk = () => PORT_POOL.from - 1 + Math.floor(Math.random() * (PORT_POOL.to - PORT_POOL.from + 1));
let lastPort = startOfWalk();

// Whether nothing on this machine listens on port at host (any address, without one).
const freeAt = (port: number, host?: string) => new Promise<boolean>((ok) => {
  const s = createServer();
  s.unref();
  s.once("error", () => ok(false));
  s.listen({ port, ...(host ? { host } : {}), exclusive: true }, () => s.close(() => ok(true)));
});

// A port for the next process: not handed to one still running, not one the crew is kept out of,
// and free right now. Taken in turn round the pool, so one just let go isn't handed straight out
// again while what had it may still be letting go of it. undefined if none is found.
export async function freePort(): Promise<number | undefined> {
  let off: Set<number>;
  try { off = new Set(offLimits().ports.keys()); } catch { off = new Set(); }
  const size = PORT_POOL.to - PORT_POOL.from + 1;
  let tried = 0;
  for (let i = 1; i <= size && tried < PORT_TRIES; i++) {
    const port = PORT_POOL.from + ((lastPort - PORT_POOL.from + i) % size);
    if (handedOut.has(port) || off.has(port)) continue;
    tried++;
    handedOut.set(port, ""); // (held while it's checked: two starting together get two)
    lastPort = port;
    if ((await freeAt(port, "127.0.0.1")) && (await freeAt(port))) return port;
    handedOut.delete(port);
  }
  return undefined;
}
// The ports handed out now (for tests).
export const handedOutPorts = (): number[] => [...handedOut.keys()];
// (only if it's still this process's: one let go of may have been handed to another since)
const letGo = (p: Proc) => { if (p.port !== undefined && handedOut.get(p.port) === p.id) handedOut.delete(p.port); };

// A local address in a line of output ("Local: http://localhost:5173/", "listening at
// http://127.0.0.1:3000"): the port, and the address to open it at.
const URL_IN = /\bhttps?:\/\/(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|[\w-]+\.localhost):(\d{2,5})(?=[\/\s"'),\]>]|$)[^\s"'),\]>]*/i;
export function addressIn(line: string): { port: number; url: string } | undefined {
  const m = line.match(URL_IN);
  if (!m) return undefined;
  const port = Number(m[2]);
  if (!(port > 0 && port < 65536)) return undefined;
  const url = m[0].replace(/^(https?:\/\/)(?:0\.0\.0\.0|\[::\])/i, "$1localhost");
  return { port, url: /^https?:\/\/[^/]+$/i.test(url) ? `${url}/` : url };
}

// ---------- starting ----------

// port: false for one that's handed no PORT.
// hide: a secret it was given on purpose (the token of the outpost's GitHub account): masked in the
// command as it's kept on record, and in what it prints before that reaches the buffer or the log.
export type StartOpts = { command: string; cwd: string; owner: ProcOwner; scope?: ProcScope; spawn?: Spawner; signal?: AbortSignal; port?: false; hide?: Hidden };
export type Started = { proc: Proc; first: string } | { refused: string };

// Why another background process can't start for this run now (the limits), or null if it can.
export function procsFull(expedition: string | undefined): string | null {
  const { perRun, perCamp } = processLimits();
  const running = [...procs.values()].filter((p) => p.state === "running");
  const run = expedition ?? "solo";
  const mine = running.filter((p) => (p.owner.expedition ?? "solo") === run);
  const coming = starting.get(run) ?? 0, comingAll = [...starting.values()].reduce((a, b) => a + b, 0);
  if (mine.length + coming >= perRun) return `Not started: this run already has ${mine.length} background processes running (${mine.map((p) => p.id).join(", ")}), the most it may (${perRun}). Stop one you're done with (process_stop) first.`;
  if (running.length + comingAll >= perCamp) return `Not started: ${running.length} background processes are running across the outpost, the most it allows (${perCamp}). Stop one you're done with first, or wait.`;
  return null;
}

// Starts command in the background. Refused over the limits, or when the run was stopped.
export async function startProc(o: StartOpts): Promise<Started> {
  if (o.signal?.aborted) return { refused: "Not started: the run was stopped." };
  const full = procsFull(o.owner.expedition);
  if (full) return { refused: full };

  const scope: ProcScope = o.scope ?? (o.owner.quest ? "quest" : "expedition");
  const command = maskValue(o.command.trim(), o.hide?.value, o.hide?.kind).slice(0, 2_000);
  const dir = `${PROCS_DIR}/${procsRunFolder(o.owner.expedition)}`;
  killOnExit();
  sweepEveryMinute();
  let child: ChildProcess;
  const run = o.owner.expedition ?? "solo";
  starting.set(run, (starting.get(run) ?? 0) + 1);
  runOver.delete(run); // (a run picked up again goes on)
  const port = o.port === false ? undefined : await freePort(); // (first, so that the entry has it)
  const entry = enter({ command, cwd: o.cwd, owner: o.owner, scope, startedAt: Date.now(), by: by(), seen: Date.now(), ...(port !== undefined ? { port } : {}) }, (id) => `${dir}/${id}.log`);
  const { id, log } = entry;
  if (port !== undefined) handedOut.set(port, id);
  let logFd: number | null = null;
  try { mkdirSync(dir, { recursive: true }); logFd = openSync(log, "a"); } catch { /* no log: the buffer still has it */ }
  pruneProcLogs();
  try {
    if (o.signal?.aborted) throw new Error("the run was stopped"); // (while the port was picked)
    child = await (o.spawn ?? localSpawner(o.command, o.cwd))(port, id);
  } catch (e: any) {
    unstart(run);
    offRecord(id);
    if (port !== undefined) handedOut.delete(port);
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${e?.message ?? e}` };
  }
  if (!child.pid) {
    unstart(run);
    offRecord(id);
    if (port !== undefined) handedOut.delete(port);
    const err = await new Promise<string>((ok) => { child.once("error", (e) => ok(e.message)); setTimeout(() => ok("it didn't start"), 200); });
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${err}` };
  }
  entry.pid = child.pid;
  entry.seen = Date.now();
  let closed = false;
  let closedNow!: () => void;
  const p: Live = {
    id, pid: child.pid, command, cwd: o.cwd, owner: o.owner, scope,
    startedAt: Date.now(), log, state: "running", exitCode: null, ...(port !== undefined ? { port } : {}),
    child, seen: Date.now(), buf: "", dropped: 0, logFd, logged: 0, cursors: new Map(), waiters: new Set(),
    closed: new Promise<void>((ok) => { closedNow = ok; }),
    timer: setTimeout(() => { void stopProc(id, `stopped after ${HARD_CAP_MS / 3_600_000} hours, the longest a background process may run`); }, HARD_CAP_MS),
    onLook: (at) => {
      const how = p.exitCode === null ? "it ended" : `exited with code ${p.exitCode}`;
      if (at === "gone") {
        ended(p, "exited", closed ? undefined : `${how}, leaving something running that detached itself and still holds its output (it isn't stopped with the run)`);
        letGo(p);
      } else if (at === "unknown") void stopProc(id, how); // (which leaves it alone, and says so)
    },
  };
  p.timer.unref();
  procs.set(id, p);
  unstart(run);
  save();
  told(p, "started");
  // (macOS: ps is asked. Until it has said, what started by `seen` tells the group from a stranger.)
  void processStartLater(p.pid).then((t) => { if (t && p.state === "running" && mine.get(id) === entry) { entry.start = t; save(); } });

  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    const dec = new StringDecoder("utf8");
    const mask = maskStream(o.hide?.value, o.hide?.kind);
    let quiet: NodeJS.Timeout | undefined;
    stream.on("data", (chunk: Buffer) => {
      clearTimeout(quiet);
      take(p, mask.push(stripAnsi(dec.write(chunk))));
      if (mask.holding()) quiet = setTimeout(() => take(p, mask.pause()), HELD_MS).unref();
    });
    stream.on("end", () => { clearTimeout(quiet); take(p, mask.push(stripAnsi(dec.end())) + mask.end()); });
    stream.on("error", () => { /* the pipe went away with it */ });
  }
  child.stdin?.on("error", () => { /* it stopped reading */ });
  // Its shell has exited. What it started with & may still be running in its group, holding its
  // pipes or not (`npm run dev > log &`): it has ended once the group has gone, and until then it's
  // running, and stopped with its run like any other. Whatever still holds the pipes after that
  // detached itself (setsid, a daemon's double fork) and isn't its to account for.
  child.on("exit", (code, sig) => {
    p.exitCode = code ?? (sig ? 128 + (signalNumber(sig) ?? 0) : null);
    p.seen = Date.now(); // (just collected: whatever is in the group now is its own)
    if (p.state === "running") watchGroup(p);
  });
  child.on("error", (e) => take(p, `\n[${e.message}]\n`));
  child.on("close", (code) => {
    closed = true;
    p.exitCode ??= code;
    void (async () => {
      // (what's left in its group, if anything, is looked at every second: watchGroup)
      if (p.state === "running" && await standingHere(p) !== "gone") return;
      ended(p, "exited");
      letGo(p);
    })().finally(closedNow);
  });
  // Stop ends it with the run (and a run that ends any other way stops it too: stopProcs).
  // (A Stop while it was being spawned came before there was a listener to hear it.)
  o.signal?.addEventListener("abort", () => { void stopProc(id, "stopped with the run"); }, { once: true });
  if (o.signal?.aborted) void stopProc(id, "stopped with the run");

  // The first moments of what it prints: whether it came up, or failed straight away.
  // (which whoever started it has now seen: process_output carries on from there)
  await Promise.race([p.closed, new Promise((ok) => setTimeout(ok, FIRST_LOOK_MS))]);
  // Stopped meanwhile (a Stop, the memory limit): its pipes can close while what it forked is
  // still in its group, so the stop is waited for, and whoever started it isn't told of a
  // process that's still going.
  await p.stopping;
  p.cursors.set(o.owner.agent, written(p));
  return { proc: view(p), first: textFrom(p, 0).text };
}

function unstart(run: string): void {
  const n = (starting.get(run) ?? 1) - 1;
  if (n > 0) starting.set(run, n); else starting.delete(run);
}

function ended(p: Live, state: ProcState, why?: string): void {
  if (p.state !== "running") return;
  p.state = state;
  p.endedAt = Date.now();
  if (why) p.why = why;
  clearTimeout(p.timer);
  closeLog(p);
  if (state === "exited") offRecord(p.id); // (a stop takes it off once it has seen the group gone)
  told(p, "exited");
  for (const wake of [...p.waiters]) wake();
  forgetEnded();
}

// The feed and the Terminal pane hear of it: started, serving on a port (ready), and ended.
function told(p: Proc, state: "started" | "ready" | "exited"): void {
  emit({
    type: "process", id: p.id, state, command: p.command.slice(0, 300), who: p.owner.agent,
    ...(p.owner.expedition ? { expeditionId: p.owner.expedition } : {}), ...(p.owner.quest ? { questId: p.owner.quest } : {}),
    ...(p.listening ?? p.port) !== undefined ? { port: p.listening ?? p.port } : {},
    ...(state === "exited" ? { exitCode: p.exitCode, end: describeEnd(p) } : {}),
  });
}
// It was found serving on a port: the feed's chip shows that one.
function serving(p: Live, port: number): void {
  const was = p.listening;
  p.listening = port;
  if (was !== port && p.state === "running") told(p, "ready");
}

// A plain shell, for tests and for anything without a sandbox to go through.
export function localSpawner(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env): Spawner {
  return (port) => {
    return spawn("/bin/sh", ["-c", command], { cwd, detached: true, stdio: ["pipe", "pipe", "pipe"], env: { ...env, FORCE_COLOR: "0", ...(port !== undefined ? { PORT: String(port) } : {}) } });
  };
}

// ---------- reading, writing, waiting ----------

const view = (p: Live): Proc => ({ id: p.id, pid: p.pid, command: p.command, cwd: p.cwd, owner: p.owner, scope: p.scope, startedAt: p.startedAt, log: p.log, state: p.state, exitCode: p.exitCode, ...(p.endedAt ? { endedAt: p.endedAt } : {}), ...(p.why ? { why: p.why } : {}), ...(p.port !== undefined ? { port: p.port } : {}), ...(p.listening !== undefined ? { listening: p.listening } : {}), ...(p.unstopped ? { unstopped: true } : {}), ...(p.unsure ? { unsure: true } : {}) });
export const getProc = (id: string): Proc | undefined => { const p = procs.get(id); return p && view(p); };
export const listProcs = (filter: (p: Proc) => boolean = () => true): Proc[] => [...procs.values()].map(view).filter(filter);
// What an outpost that's gone left on record and what became of it, for a crew member asking after
// one by its old id (once the sweep under way has settled: sweepSettled).
export const endedOnRestart = (id: string): LeftBehind | undefined => leftBehind.get(id);
export const endedOnRestartList = (): LeftBehind[] => [...leftBehind.values()];
// The ones still on record: not known to have gone.
export const stillLeft = (): LeftBehind[] => endedOnRestartList().filter((k) => k.fate === "unknown" || k.fate === "unstopped");
// One that another outpost process on this camp (the terminal, a headless run) has running now.
export const elsewhere = (id: string): OnRecord | undefined => readFile().procs.find((k) => k.id === id && othersNow(k));
// One that ended and was let go of (forgetEnded), for a crew member or the page asking after it.
export const forgottenProc = (id: string): Forgotten | undefined => forgotten.get(id);
export const forgottenList = (): Forgotten[] => [...forgotten.values()];
// The folder under camp/procs/ a run's logs are kept in, and whose a log is (of the ones still
// known): camp/procs/ is private (tools.tool.ts), and a crew member reads only its own run's.
export const procsRunFolder = (expedition: string | undefined): string => safe(expedition ?? "solo");
export function procLogOwner(log: string): ProcOwner | undefined {
  for (const p of [...procs.values(), ...forgotten.values(), ...leftBehind.values()]) if (p.log === log) return p.owner;
  return undefined;
}

// Lets go of ended ones by the rule at the top: kept while their run goes on and KEEP_AFTER_RUN_MS
// after (outside a run, KEEP_SOLO_MS after it ended), and no more than KEEP_ENDED of them, or
// KEEP_ENDED_BYTES of their output, the longest-ended first. One whose stop is still under way stays
// (killProcsNow may still have to finish it). Says how many were let go of.
export function forgetEnded(now = Date.now()): number {
  const ended = [...procs.values()].filter((p) => p.state !== "running" && !(p.stopping && !p.stopped)).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  let count = ended.length, bytes = ended.reduce((n, p) => n + p.buf.length, 0), gone = 0;
  for (const p of ended) {
    const over = p.owner.expedition ? runOver.get(p.owner.expedition) : p.endedAt;
    const expired = over !== undefined && now - over >= (p.owner.expedition ? KEEP_AFTER_RUN_MS : KEEP_SOLO_MS);
    if (!expired && count <= KEEP_ENDED && bytes <= KEEP_ENDED_BYTES) continue;
    count--; bytes -= p.buf.length; gone++;
    // (anything still holding its pipes is read and dropped from here on, never cut off)
    p.forgotten = true;
    p.buf = ""; p.cursors.clear(); p.waiters.clear();
    procs.delete(p.id);
    forgotten.set(p.id, { id: p.id, pid: p.pid, cwd: p.cwd, owner: p.owner, scope: p.scope, startedAt: p.startedAt, log: p.log, command: p.command.slice(0, 300), state: p.state, exitCode: p.exitCode, ...(p.endedAt ? { endedAt: p.endedAt } : {}), ...(p.why ? { why: p.why } : {}) });
  }
  for (const id of forgotten.keys()) { if (forgotten.size <= FORGOTTEN_NOTES) break; forgotten.delete(id); }
  // (a run's end is remembered while it has ones kept, or for as long as they could be)
  const runsKept = new Set([...procs.values()].map((p) => p.owner.expedition));
  for (const [run, at] of runOver) if (!runsKept.has(run) && now - at >= KEEP_AFTER_RUN_MS) runOver.delete(run);
  return gone;
}
// Looked at every minute too, for the ones whose time is up, the stops that didn't take, and to
// write down that what's running still is.
let sweeping: NodeJS.Timeout | undefined;
function sweepEveryMinute(): void {
  if (sweeping) return;
  sweeping = setInterval(() => {
    forgetEnded();
    for (const p of procs.values()) if (p.unstopped) void stopProc(p.id);
    stillRunning();
  }, AGAIN_MS);
  sweeping.unref();
}
export function stillRunning(now = Date.now()): void {
  let any = false;
  for (const p of procs.values()) {
    const k = mine.get(p.id);
    if (!k || (p.state !== "running" && !p.unstopped)) continue;
    // (once its shell has gone, only as far as its group was proven its own)
    const seen = shellGone(p) ? p.seen : now;
    if (k.seen !== seen) { k.seen = seen; any = true; }
  }
  if (any) save();
}

// start: where text begins in all it has printed (text runs from there to total); lost: how much
// of what was asked for is no longer kept.
export type Output = { text: string; lost: number; total: number; start: number };
// since "new": what reader hasn't seen yet (and it's then marked seen); "all": everything still kept.
// from: what's kept from that offset on (a page that has the rest), leaving reader's place alone; an
// offset past the end (from another life of the camp) reads everything kept.
// tail: only the last n lines. grep: only the lines that match; a pattern too slow to run throws
// TooSlow (slowregex.ts), and the reader's place is left where it was.
export function readOutput(id: string, reader: string, o: { since?: "new" | "all"; from?: number; tail?: number; grep?: RegExp } = {}): Output | null {
  const p = procs.get(id);
  if (!p) return null;
  const end = written(p);
  let from: number;
  if (o.from !== undefined) from = o.from >= 0 && o.from <= end ? Math.floor(o.from) : 0;
  else from = o.since === "all" ? 0 : (p.cursors.get(reader) ?? 0);
  const start = Math.max(from, p.dropped);
  let { text, lost } = textFrom(p, from);
  if (o.grep) { const lines = text.split("\n"), hit = matcher(o.grep)(lines); text = lines.filter((_, i) => hit[i]).join("\n"); }
  if (o.from === undefined) p.cursors.set(reader, end);
  if (o.tail && o.tail > 0) text = text.replace(/\n$/, "").split("\n").slice(-o.tail).join("\n");
  return { text, lost, total: end, start };
}

export function writeInput(id: string, text: string, eof = false): string | null {
  const p = procs.get(id);
  if (!p) return null;
  if (p.state !== "running") return `${id} isn't running any more (${describeEnd(p)}).`;
  const stdin = p.child.stdin;
  if (!stdin || stdin.destroyed || stdin.writableEnded) return `${id}'s input is already closed.`;
  if (text) stdin.write(text);
  if (eof) stdin.end();
  return "";
}

export type Waited = {
  found?: string;              // the line it printed that was waited for (a matching one, or one with its address)
  port?: number; url?: string; // the port it was found serving on, and the address to open it at
  ended?: boolean; timedOut?: boolean;
  tooSlow?: boolean;           // its line pattern took too long to run and was stopped (slowregex.ts)
  elsewhere?: number[];        // timed out waiting for one port: the ones it does listen on
};
const LISTEN_EVERY_MS = 500; // how often to look at what it listens on, while waiting for a port

// Waits until a line of its output matches `line` (whatever it printed already counts); or, with
// port (a number, or "any"), until its process group listens on that port, or it prints a local
// address with it ("Local: http://localhost:5173/"); or until it ends, or timeoutSec (at most
// WAIT_MAX_SEC) has passed. With neither: until it ends. With both: whichever comes first. Where
// it listens on more than one port, "any" finds the PORT it was handed first, else the lowest.
export async function waitFor(id: string, o: { line?: RegExp; port?: number | "any"; timeoutSec?: number; signal?: AbortSignal }): Promise<Waited | null> {
  const p = procs.get(id);
  if (!p) return null;
  const ms = Math.min(WAIT_MAX_SEC, Math.max(1, o.timeoutSec ?? 30)) * 1000;
  const wantPort = o.port !== undefined;
  const portOk = (n: number) => o.port === "any" || n === o.port;
  let scanned = p.dropped; // from the start of what's kept
  const match = o.line ? matcher(o.line) : undefined; // (one time limit for the whole wait, however often it looks)
  const look = (): Waited | undefined => {
    if (!o.line && !wantPort) return undefined;
    const { text } = textFrom(p, scanned);
    const lastNl = text.lastIndexOf("\n");
    // whole lines only, unless it has ended (its last line is then whole too)
    const upTo = p.state === "running" ? lastNl + 1 : text.length;
    const lines = text.slice(0, upTo).split("\n").filter(Boolean);
    scanned = Math.max(scanned, p.dropped) + upTo;
    const heads = lines.map((l) => l.slice(0, 4_000));
    const hit = match?.(heads);
    for (const [i, l] of lines.entries()) {
      if (hit?.[i]) return { found: l.trim() };
      const at = wantPort ? addressIn(heads[i]) : undefined;
      if (at && portOk(at.port)) { serving(p, at.port); return { found: l.trim(), ...at }; }
    }
    return undefined;
  };
  let seen: Listening[] = [];
  const pick = (ls: Listening[]): Listening | undefined => {
    const ok = ls.filter((l) => portOk(l.port)).sort((a, b) => a.port - b.port);
    return ok.find((l) => l.port === p.port) ?? ok[0];
  };
  return new Promise<Waited>((done) => {
    let over = false;
    let poll: NodeJS.Timeout | undefined;
    const finish = (w: Waited) => {
      if (over) return;
      over = true;
      clearTimeout(timer); clearTimeout(poll);
      p.waiters.delete(check); o.signal?.removeEventListener("abort", onAbort);
      done(w);
    };
    const check = () => {
      let found: Waited | undefined;
      // A line pattern too slow to run ends the wait: it isn't tried again on whatever is printed next.
      try { found = look(); } catch (e) { if (!(e instanceof TooSlow)) throw e; return finish({ tooSlow: true }); }
      if (found) return finish(found);
      if (p.state !== "running") return finish({ ended: true });
    };
    // What its process group listens on (devservers.service.ts), looked at again until it's there.
    const listen = async () => {
      if (over || p.state !== "running") return;
      const ls = await groupListening(p.pid).catch((): Listening[] => []);
      if (over) return;
      seen = ls;
      const hit = pick(ls);
      if (hit) { serving(p, hit.port); return finish({ port: hit.port, url: urlOf(hit.host, hit.port) }); }
      poll = setTimeout(() => void listen(), LISTEN_EVERY_MS);
    };
    const onAbort = () => finish({ timedOut: true });
    const timer = setTimeout(() => {
      const elsewhere = typeof o.port === "number" ? [...new Set(seen.map((l) => l.port))].sort((a, b) => a - b) : [];
      finish({ timedOut: true, ...(elsewhere.length ? { elsewhere } : {}) });
    }, ms);
    o.signal?.addEventListener("abort", onAbort, { once: true });
    p.waiters.add(check);
    check();
    if (wantPort) void listen();
  });
}

export const describeEnd = (p: Pick<Proc, "state" | "why" | "exitCode" | "unstopped" | "pid" | "unsure">): string =>
  p.state === "running" ? "still running" : (p.why ? p.why : p.exitCode === null ? "it ended" : `exited with code ${p.exitCode}`) +
    (p.unsure ? `, but something may be left of it: what has its process group's number now (${p.pid}) can't be told from something else, so it has been left alone, and it's looked at again every minute`
    : p.unstopped ? `, but not all of it would stop: something in its process group (${p.pid}) is still there, and it's tried again every minute` : "");

// ---------- stopping ----------

// Stops one and everything it started: SIGTERM to its group, SIGKILL to what's left after graceMs.
// One that wouldn't stop before is tried again.
export async function stopProc(id: string, why = "stopped", graceMs?: number): Promise<Proc | null> {
  const p = procs.get(id);
  if (!p) return null;
  if (p.state === "running" || (p.unstopped && p.stopped === false)) {
    const again = p.state !== "running";
    p.stopped = undefined;
    // (under way before it's marked ended, so forgetEnded leaves it be until it's done)
    p.stopping = (async () => {
      try { p.child.stdin?.end(); } catch { /* closed */ }
      // (once its shell has gone, its number may be somebody else's: looked at first)
      const standing: Standing = shellGone(p) ? await standingHere(p) : "ours";
      const gone = standing === "gone" || (standing === "ours" && await stopIt(p.pid, graceMs));
      p.stopped = gone;
      p.unstopped = !gone;
      p.unsure = standing === "unknown";
      if (!gone) { if (!again) told(p, "exited"); return; } // (it stays on record, and keeps its port)
      offRecord(id);
      // (the pipes close once nothing holds them; a moment for its last words)
      if (!again) await Promise.race([p.closed, new Promise((ok) => setTimeout(ok, 500))]);
      letGo(p); // (its group is gone, whatever still holds its pipes)
      if (again) told(p, "exited");
      forgetEnded();
    })();
    ended(p, "stopped", why);
  }
  await p.stopping;
  return view(p);
}

// What ends with a quest (its quest-scoped ones), a run (all of its), or the camp.
export async function stopProcs(of: { quest: string } | { expedition: string } | "all", why?: string, graceMs?: number): Promise<number> {
  const theirs = [...procs.values()].filter((p) => p.state === "running" && (
    of === "all" ? true : "quest" in of ? p.owner.quest === of.quest && p.scope === "quest" : p.owner.expedition === of.expedition));
  const reason = why ?? (of === "all" ? "stopped as the outpost closed" : "quest" in of ? `stopped when its ${w("quest")} ended` : "stopped when its run ended");
  if (of !== "all" && "expedition" in of) runOver.set(of.expedition, Date.now());
  await Promise.all(theirs.map((p) => stopProc(p.id, reason, graceMs)));
  forgetEnded();
  return theirs.length;
}

// The exit hook: nothing can be waited for, so straight to SIGKILL. That includes one whose stop is
// still under way: the process ending now would leave the rest of that stop undone. Only a group
// whose number is certainly its own is sent it: its shell not collected yet, or proven in the last
// OURS_FOR_MS. Any other stays on record for the next start's sweep, which can ask ps. procs.json is
// left as it was, so the next start can say these ended when the outpost restarted. kill, now: for tests.
export function killProcsNow(kill: (pid: number) => void = (pid) => killGroupNow(pid), now = Date.now()): void {
  for (const p of procs.values()) {
    const live = p.state === "running" || (p.stopping !== undefined && !p.stopped);
    if (!live || p.killed || (shellGone(p) && !latelyOurs(p, now))) continue;
    p.killed = true;
    kill(p.pid);
  }
}

// However the process ends (the server, the terminal, a headless run, the watch; a signal, an
// uncaught error, or the end of the work), what the crew left running ends with it. Hooked when
// the first one starts, once.
let hooked = false;
function killOnExit(): void {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => { killProcsNow(); if (leavesNone) offRecordNow(); });
  endOnSignals(); // (a signal that would end it without running "exit" hooks)
}
// A terminal, a headless run or the watcher may be at a camp no server ever sweeps, so it takes what it
// ended off the record itself on its way out. (The server leaves it for its next start, which says
// what became of each.) What isn't seen to have gone in half a second stays.
let leavesNone = false;
export function clearRecordOnExit(): void { leavesNone = true; }
function offRecordNow(): void {
  const by = Date.now() + 500;
  for (;;) {
    const left = [...mine.values()].filter((k) => k.pid !== undefined);
    if (!left.length) return;
    const empty = new Set(emptyGroupsNow(left.map((k) => k.pid!)));
    for (const k of left) if (empty.has(k.pid!)) mine.delete(k.id);
    if (empty.size === left.length || Date.now() >= by) return save();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
}
export const exitHooked = (): boolean => hooked;

// ---------- at boot ----------

// What outposts that are gone left in procs.json. Each proven to be the process on record is stopped
// (asked right away where its start says so, before this returns its promise), and comes off the
// record once its group has gone; each proven gone comes off; the rest stay, marked in leftBehind.
// Run at start before the queue is brought back, then every minute (startLeftoverSweeps, ticks.service.ts): for what
// wouldn't stop, and for what a terminal or a headless run killed since has left. Says how many
// were stopped.
let sweep: Promise<number> | undefined;
export function sweepOrphans(graceMs?: number): Promise<number> {
  return (sweep ??= sweepOnce(graceMs).finally(() => { sweep = undefined; }));
}
export const sweepSettled = async (): Promise<void> => { await sweep?.catch(() => {}); };

async function sweepOnce(graceMs?: number): Promise<number> {
  const file = readFile();
  next = countedTo(file);
  if (file.unusable) save(); // (set aside and said; the file goes on without what can't be used)
  let stopped = 0;
  const theirs = file.procs.filter((k) => !isMine(k));
  const startOf = startsOf(theirs.flatMap((k) => [k.by?.pid, k.pid]));
  await Promise.all(theirs.filter((k) => !othersNow(k, startOf)).map(async (k) => {
    const was = leftBehind.get(k.id);
    const found: LeftBehind = was && sameEntry(was, k) ? was : { ...k, fate: "stopping" };
    leftBehind.set(k.id, found);
    const look = { startOf: startOfFor(k, startOf) };
    const at = standingNow(asLeftover(k), look) ?? await standingOf(asLeftover(k), look);
    if (at === "unknown") { found.fate = "unknown"; return; }
    if (at === "ours") {
      if (!(await stopIt(k.pid!, graceMs))) { found.fate = "unstopped"; return; }
      stopped++;
      found.fate = "stopped";
    } else if (found.fate !== "stopped") found.fate = "gone";
    save([k]);
  }));
  pruneProcLogs(Date.now(), true);
  return stopped;
}

// What's said of one that's still on record, to you and to the crew.
export function describeLeft(k: LeftBehind): string {
  if (k.fate === "stopping") return `it was still running when the outpost restarted, and is being stopped now`;
  if (k.fate === "unstopped") return `it was still running when the outpost restarted, and wouldn't stop: something in its process group (${k.pid}) is still there, and it's tried again every minute`;
  if (!k.pid) return `it was being started when the outpost went down, and whether it did start isn't known: if so it's still running${k.port !== undefined ? `, most likely on port ${k.port}` : ""}, and has been left alone`;
  return `it may still be running: the outpost went down with it, and what has its process group's number now (${k.pid}) can't be told from something else, so it has been left alone`;
}

// You've seen to one that couldn't be told or stopped: it comes off the record. False if it isn't there.
export function dismissLeft(id: string): boolean {
  const k = leftBehind.get(id);
  if (!k || (k.fate !== "unknown" && k.fate !== "unstopped")) return false;
  leftBehind.delete(id);
  save([k]);
  return true;
}

// Logs of runs untouched for a week go (a folder per run).
let lastPrune = 0;
export function pruneProcLogs(now = Date.now(), force = false): number {
  if (!force && now - lastPrune < 6 * 3_600_000) return 0;
  lastPrune = now;
  let gone = 0;
  let names: string[];
  try { names = readdirSync(PROCS_DIR); } catch { return 0; }
  // (every entry on record counts, another outpost process's too)
  const busy = new Set([...mine.values(), ...readFile().procs].map((p) => safe(p.owner.expedition ?? "solo")));
  for (const name of names) {
    if (busy.has(name)) continue;
    try {
      if (now - statSync(`${PROCS_DIR}/${name}`).mtimeMs < LOG_KEEP_DAYS * DAY_MS) continue;
      rmSync(`${PROCS_DIR}/${name}`, { recursive: true, force: true });
      gone++;
    } catch { /* gone meanwhile */ }
  }
  return gone;
}

const safe = (s: string) => s.replace(/[^\w.-]+/g, "_").slice(0, 80) || "solo";
const signalNumber = (sig: NodeJS.Signals): number | undefined => osConstants.signals[sig];

// For tests: forget everything (after stopping what's running).
// from: the port the walk round the pool tries first (else somewhere at random, as at the start).
export async function resetProcsForTests(o: { from?: number } = {}): Promise<void> {
  await stopProcs("all", undefined, 200);
  procs.clear();
  leaderless.clear();
  forgotten.clear();
  runOver.clear();
  handedOut.clear();
  lastPort = o.from !== undefined ? o.from - 1 : startOfWalk();
  await sweepSettled();
  leftBehind.clear();
  // (one whose stop couldn't be seen to finish, ps being slow to answer on a busy machine, would
  // otherwise stay on record into every test after it)
  if (mine.size) { mine.clear(); save(); }
  next = 0;
}
