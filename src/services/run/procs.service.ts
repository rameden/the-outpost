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
// second at once. camp/procs.json lists what's running, so a camp that was killed outright stops its
// orphans when it starts again (each checked by pid and start time, so a reused pid is never hit),
// and can tell a crew member asking after one that it ended when the outpost restarted.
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

import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createServer } from "node:net";
import { constants as osConstants } from "node:os";
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, statSync, writeSync } from "node:fs";
import { campDir } from "../../config/paths.js";
import { readJsonFile, writeAtomic } from "../../utils/atomic.js";
import { groupAlive, killGroupNow, stopGroup } from "../../utils/platform.js";
import { endOnSignals } from "../../utils/signals.js";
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
export const WAIT_MAX_SEC = 60;        // a CLI's MCP client may time a tool call out: process_wait is asked again
const LOG_KEEP_DAYS = 7;               // as long as spill files (spill.store.ts)
const FIRST_LOOK_MS = 2_000;
// How long, and how many, ended ones are kept (the rule at the top).
export const KEEP_AFTER_RUN_MS = 10 * 60_000;
export const KEEP_SOLO_MS = 30 * 60_000;
export const KEEP_ENDED = 12;
export const KEEP_ENDED_BYTES = 4_000_000;
const FORGOTTEN_NOTES = 200;           // the notes of let-go ones kept (a few hundred bytes each)
const GROUP_LOOK_MS = 1_000;           // once its shell has exited, how often to look whether its group is gone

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
  startedAt: number; startTime?: string; log: string;
  state: ProcState; exitCode: number | null; endedAt?: number; why?: string;
  port?: number;      // the PORT it was handed
  listening?: number; // the port it was last found serving on (process_wait), which may not be that one
};
type Live = Proc & {
  child: ChildProcess;
  buf: string; dropped: number;     // the ring buffer: the newest output, and how much came before it
  logFd: number | null; logged: number;
  cursors: Map<string, number>;     // each reader's place: what it has seen of the output
  closed: Promise<void>;            // its pipes have closed (it and anything holding them have gone)
  waiters: Set<() => void>;         // woken by new output and by the end
  timer: NodeJS.Timeout;
  stopping?: Promise<void>;
  stopped?: boolean;                // that stop has seen the group gone (or done all it can)
  killed?: boolean;                 // killProcsNow has sent it SIGKILL already
  forgotten?: boolean;              // let go of (forgetEnded): what it still prints is read and dropped
  refused?: Set<string>;            // hosts the sandbox's proxy turned away for it (each said once)
};
// What camp/procs.json keeps of each: enough to find it again after a crash, and to say what it was.
type Kept = Pick<Proc, "id" | "pid" | "command" | "cwd" | "owner" | "scope" | "startedAt" | "startTime" | "log">;
type ProcsFile = { next: number; procs: Kept[] };
// What's kept of one let go of (forgetEnded): enough to say what it was, how it ended, and where its log is.
export type Forgotten = Kept & Pick<Proc, "state" | "exitCode" | "endedAt" | "why">;

const procs = new Map<string, Live>();
// Ones the last camp left running, stopped (or found gone) when this one started.
const endedAtRestart = new Map<string, Kept>();
const starting = new Map<string, number>(); // per run: ones on their way up, counted against the limits
const forgotten = new Map<string, Forgotten>(); // ended ones let go of, oldest first
const runOver = new Map<string, number>();      // runs that have ended (stopProcs), and when
let next = 0;

// ---------- the file ----------

function readFile(): ProcsFile {
  const raw = readJsonFile<ProcsFile>(PROCS_FILE, { next: 0, procs: [] }) as Partial<ProcsFile> | null;
  return { next: Number(raw?.next) || 0, procs: Array.isArray(raw?.procs) ? raw!.procs.filter((p) => p && typeof p.pid === "number" && typeof p.id === "string") : [] };
}
function save(): void {
  const running = [...procs.values()].filter((p) => p.state === "running").map(kept);
  try { writeAtomic(PROCS_FILE, JSON.stringify({ next, procs: running }, null, 1)); } catch { /* a read-only camp: no sweep next time, no worse */ }
}
const kept = (p: Proc): Kept => ({ id: p.id, pid: p.pid, command: p.command, cwd: p.cwd, owner: p.owner, scope: p.scope, startedAt: p.startedAt, ...(p.startTime ? { startTime: p.startTime } : {}), log: p.log });
function nextId(): string {
  if (!next) next = readFile().next;
  return `p${++next}`;
}

// When a process started, as ps says it (a pid used again by something else won't match).
export function startTimeOf(pid: number): string | undefined {
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined; } catch { return undefined; }
}
const startTimeLater = (pid: number) => new Promise<string | undefined>((ok) => {
  execFile("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }, (err, out) => ok(err ? undefined : out.trim() || undefined));
});
const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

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
export type StartOpts = { command: string; cwd: string; owner: ProcOwner; scope?: ProcScope; spawn?: Spawner; signal?: AbortSignal; port?: false };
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
  const id = nextId();
  const dir = `${PROCS_DIR}/${procsRunFolder(o.owner.expedition)}`;
  const log = `${dir}/${id}.log`;
  let logFd: number | null = null;
  try { mkdirSync(dir, { recursive: true }); logFd = openSync(log, "a"); } catch { /* no log: the buffer still has it */ }
  pruneProcLogs();

  killOnExit();
  sweepEveryMinute();
  let child: ChildProcess;
  const run = o.owner.expedition ?? "solo";
  starting.set(run, (starting.get(run) ?? 0) + 1);
  runOver.delete(run); // (a run picked up again goes on)
  const port = o.port === false ? undefined : await freePort();
  if (port !== undefined) handedOut.set(port, id);
  try {
    if (o.signal?.aborted) throw new Error("the run was stopped"); // (while the port was picked)
    child = await (o.spawn ?? localSpawner(o.command, o.cwd))(port, id);
  } catch (e: any) {
    unstart(run);
    if (port !== undefined) handedOut.delete(port);
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${e?.message ?? e}` };
  }
  if (!child.pid) {
    unstart(run);
    if (port !== undefined) handedOut.delete(port);
    const err = await new Promise<string>((ok) => { child.once("error", (e) => ok(e.message)); setTimeout(() => ok("it didn't start"), 200); });
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${err}` };
  }
  let closedNow!: () => void;
  const p: Live = {
    id, pid: child.pid, command: o.command.trim().slice(0, 2_000), cwd: o.cwd, owner: o.owner, scope,
    startedAt: Date.now(), log, state: "running", exitCode: null, ...(port !== undefined ? { port } : {}),
    child, buf: "", dropped: 0, logFd, logged: 0, cursors: new Map(), waiters: new Set(),
    closed: new Promise<void>((ok) => { closedNow = ok; }),
    timer: setTimeout(() => { void stopProc(id, `stopped after ${HARD_CAP_MS / 3_600_000} hours, the longest a background process may run`); }, HARD_CAP_MS),
  };
  p.timer.unref();
  procs.set(id, p);
  unstart(run);
  save();
  told(p, "started");
  void startTimeLater(p.pid).then((t) => { if (t && p.state === "running") { p.startTime = t; save(); } });

  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    const dec = new StringDecoder("utf8");
    stream.on("data", (chunk: Buffer) => take(p, stripAnsi(dec.write(chunk))));
    stream.on("end", () => take(p, stripAnsi(dec.end())));
    stream.on("error", () => { /* the pipe went away with it */ });
  }
  child.stdin?.on("error", () => { /* it stopped reading */ });
  let closed = false;
  child.on("exit", (code, sig) => {
    p.exitCode = code ?? (sig ? 128 + (signalNumber(sig) ?? 0) : null);
    // Its pipes close once nothing holds them, and it has ended then. Until they do, what it started
    // with & is still running in its group; once the group is gone too, whatever still holds them
    // detached itself (setsid, a daemon's double fork) and isn't its to account for: it has ended,
    // and its port goes back.
    const look = setInterval(() => {
      if (closed || p.state !== "running") return clearInterval(look);
      if (groupAlive(p.pid)) return;
      clearInterval(look);
      ended(p, "exited", `${p.exitCode === null ? "it ended" : `exited with code ${p.exitCode}`}, leaving something running that detached itself and still holds its output (it isn't stopped with the run)`);
      letGo(p);
    }, GROUP_LOOK_MS);
    look.unref();
  });
  child.on("error", (e) => take(p, `\n[${e.message}]\n`));
  child.on("close", (code) => {
    closed = true;
    p.exitCode ??= code;
    ended(p, "exited");
    letGo(p); // (whatever it started has gone too)
    closedNow();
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
  save();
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

const view = (p: Live): Proc => ({ id: p.id, pid: p.pid, command: p.command, cwd: p.cwd, owner: p.owner, scope: p.scope, startedAt: p.startedAt, ...(p.startTime ? { startTime: p.startTime } : {}), log: p.log, state: p.state, exitCode: p.exitCode, ...(p.endedAt ? { endedAt: p.endedAt } : {}), ...(p.why ? { why: p.why } : {}), ...(p.port !== undefined ? { port: p.port } : {}), ...(p.listening !== undefined ? { listening: p.listening } : {}) });
export const getProc = (id: string): Proc | undefined => { const p = procs.get(id); return p && view(p); };
export const listProcs = (filter: (p: Proc) => boolean = () => true): Proc[] => [...procs.values()].map(view).filter(filter);
// What the last camp left running, for a crew member asking after one by its old id.
export const endedOnRestart = (id: string): Kept | undefined => endedAtRestart.get(id);
export const endedOnRestartList = (): Kept[] => [...endedAtRestart.values()];
// One that ended and was let go of (forgetEnded), for a crew member or the page asking after it.
export const forgottenProc = (id: string): Forgotten | undefined => forgotten.get(id);
export const forgottenList = (): Forgotten[] => [...forgotten.values()];
// The folder under camp/procs/ a run's logs are kept in, and whose a log is (of the ones still
// known): camp/procs/ is private (tools.tool.ts), and a crew member reads only its own run's.
export const procsRunFolder = (expedition: string | undefined): string => safe(expedition ?? "solo");
export function procLogOwner(log: string): ProcOwner | undefined {
  for (const p of [...procs.values(), ...forgotten.values(), ...endedAtRestart.values()]) if (p.log === log) return p.owner;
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
    forgotten.set(p.id, { ...kept(p), command: p.command.slice(0, 300), state: p.state, exitCode: p.exitCode, ...(p.endedAt ? { endedAt: p.endedAt } : {}), ...(p.why ? { why: p.why } : {}) });
  }
  for (const id of forgotten.keys()) { if (forgotten.size <= FORGOTTEN_NOTES) break; forgotten.delete(id); }
  // (a run's end is remembered while it has ones kept, or for as long as they could be)
  const runsKept = new Set([...procs.values()].map((p) => p.owner.expedition));
  for (const [run, at] of runOver) if (!runsKept.has(run) && now - at >= KEEP_AFTER_RUN_MS) runOver.delete(run);
  return gone;
}
// Looked at every minute too, for the ones whose time is up.
let sweeping: NodeJS.Timeout | undefined;
function sweepEveryMinute(): void {
  if (sweeping) return;
  sweeping = setInterval(() => forgetEnded(), 60_000);
  sweeping.unref();
}

// start: where text begins in all it has printed (text runs from there to total); lost: how much
// of what was asked for is no longer kept.
export type Output = { text: string; lost: number; total: number; start: number };
// since "new": what reader hasn't seen yet (and it's then marked seen); "all": everything still kept.
// from: what's kept from that offset on (a page that has the rest), leaving reader's place alone; an
// offset past the end (from another life of the camp) reads everything kept.
// tail: only the last n lines. grep: only the lines that match.
export function readOutput(id: string, reader: string, o: { since?: "new" | "all"; from?: number; tail?: number; grep?: RegExp } = {}): Output | null {
  const p = procs.get(id);
  if (!p) return null;
  const end = written(p);
  let from: number;
  if (o.from !== undefined) from = o.from >= 0 && o.from <= end ? Math.floor(o.from) : 0;
  else { from = o.since === "all" ? 0 : (p.cursors.get(reader) ?? 0); p.cursors.set(reader, end); }
  const start = Math.max(from, p.dropped);
  let { text, lost } = textFrom(p, from);
  if (o.grep) { const re = o.grep; text = text.split("\n").filter((l) => { re.lastIndex = 0; return re.test(l); }).join("\n"); }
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
  const look = (): Waited | undefined => {
    if (!o.line && !wantPort) return undefined;
    const { text } = textFrom(p, scanned);
    const lastNl = text.lastIndexOf("\n");
    // whole lines only, unless it has ended (its last line is then whole too)
    const upTo = p.state === "running" ? lastNl + 1 : text.length;
    const lines = text.slice(0, upTo).split("\n");
    scanned = Math.max(scanned, p.dropped) + upTo;
    for (const l of lines) {
      if (!l) continue;
      const head = l.slice(0, 4_000);
      if (o.line) { o.line.lastIndex = 0; if (o.line.test(head)) return { found: l.trim() }; }
      const at = wantPort ? addressIn(head) : undefined;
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
      const found = look();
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

export const describeEnd = (p: Pick<Proc, "state" | "why" | "exitCode">): string =>
  p.state === "running" ? "still running" : p.why ? p.why : p.exitCode === null ? "it ended" : `exited with code ${p.exitCode}`;

// ---------- stopping ----------

// Stops one and everything it started: SIGTERM to its group, SIGKILL to what's left after graceMs.
export async function stopProc(id: string, why = "stopped", graceMs?: number): Promise<Proc | null> {
  const p = procs.get(id);
  if (!p) return null;
  if (p.state === "running") {
    // (under way before it's marked ended, so forgetEnded leaves it be until it's done)
    p.stopping ??= (async () => {
      try { p.child.stdin?.end(); } catch { /* closed */ }
      await stopGroup(p.pid, graceMs);
      p.stopped = true;
      // (the pipes close once nothing holds them; a moment for its last words)
      await Promise.race([p.closed, new Promise((ok) => setTimeout(ok, 500))]);
      letGo(p); // (its group is gone, whatever still holds its pipes)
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

// The exit hook: nothing can be waited for, so straight to SIGKILL. That includes one whose stop is still under way: the process ending now would leave the
// rest of that stop undone. procs.json is left as it was, so the next start can say these ended
// when the outpost restarted. kill: for tests.
export function killProcsNow(kill: (pid: number) => void = (pid) => killGroupNow(pid)): void {
  for (const p of procs.values()) {
    const live = p.state === "running" || (p.stopping !== undefined && !p.stopped);
    if (!live || p.killed) continue;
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
  process.on("exit", () => killProcsNow());
  endOnSignals(); // (a signal that would end it without running "exit" hooks)
}
export const exitHooked = (): boolean => hooked;

// ---------- at boot ----------

// What the last camp left in procs.json: each still running (the same pid, started at the same
// time; or, its leader gone, its process group still there) is stopped. Run before the queue is
// brought back, so nothing new is confused with them. Says how many were stopped.
export async function sweepOrphans(graceMs?: number): Promise<number> {
  const file = readFile();
  next = Math.max(next, file.next);
  let stopped = 0;
  const left: Promise<void>[] = [];
  for (const k of file.procs) {
    endedAtRestart.set(k.id, k);
    if (procs.has(k.id)) continue;
    const leader = pidAlive(k.pid);
    // A pid can't be handed out again while a process group of that number exists: a group with
    // its leader gone is still the one it started. A live leader has to have started when it did.
    const ours = leader ? !!k.startTime && startTimeOf(k.pid) === k.startTime : groupAlive(k.pid);
    if (!ours) continue;
    stopped++;
    left.push(stopGroup(k.pid, graceMs));
  }
  await Promise.all(left);
  try { writeAtomic(PROCS_FILE, JSON.stringify({ next, procs: [...procs.values()].filter((p) => p.state === "running").map(kept) }, null, 1)); } catch { /* fine */ }
  pruneProcLogs(Date.now(), true);
  return stopped;
}

// Logs of runs untouched for a week go (a folder per run).
let lastPrune = 0;
export function pruneProcLogs(now = Date.now(), force = false): number {
  if (!force && now - lastPrune < 6 * 3_600_000) return 0;
  lastPrune = now;
  let gone = 0;
  let names: string[];
  try { names = readdirSync(PROCS_DIR); } catch { return 0; }
  const busy = new Set([...procs.values()].filter((p) => p.state === "running").map((p) => safe(p.owner.expedition ?? "solo")));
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
  forgotten.clear();
  runOver.clear();
  handedOut.clear();
  lastPort = o.from !== undefined ? o.from - 1 : startOfWalk();
  endedAtRestart.clear();
  next = 0;
}
