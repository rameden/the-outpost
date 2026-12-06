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
// None of this is journaled (oplog.service.ts): a process can't be handed back to a run that's picked
// up again, so the call simply runs again.

import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { constants as osConstants } from "node:os";
import { closeSync, mkdirSync, openSync, readdirSync, rmSync, statSync, writeSync } from "node:fs";
import { campDir } from "../../config/paths.js";
import { readJsonFile, writeAtomic } from "../../utils/atomic.js";
import { groupAlive, stopGroup } from "../../utils/platform.js";
import { DAY_MS } from "../../utils/time.js";
import { processLimits } from "../outposts/settings.service.js";
import { w } from "../crew/words.service.js";

export const PROCS_DIR = campDir("procs");
export const PROCS_FILE = campDir("procs.json");
export const BUFFER_BYTES = 1_000_000; // what's kept in memory of each one's output
export const LOG_BYTES = 20_000_000;   // what its log keeps
export const HARD_CAP_MS = 4 * 3_600_000;
export const WAIT_MAX_SEC = 60;        // a CLI's MCP client may time a tool call out: process_wait is asked again
const LOG_KEEP_DAYS = 7;               // as long as spill files (spill.store.ts)
const FIRST_LOOK_MS = 2_000;

export type ProcScope = "quest" | "expedition";
export type ProcOwner = { expedition?: string; quest?: string; agent: string };
export type ProcState = "running" | "exited" | "stopped";
// How a process is started. The local one is a plain shell; the bash tool hands its own, which goes
// through the sandbox and the camp's environment (tools.tool.ts). Later: a container.
export type Spawner = () => ChildProcess | Promise<ChildProcess>;

export type Proc = {
  id: string; pid: number; command: string; cwd: string; owner: ProcOwner; scope: ProcScope;
  startedAt: number; startTime?: string; log: string;
  state: ProcState; exitCode: number | null; endedAt?: number; why?: string;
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
};
// What camp/procs.json keeps of each: enough to find it again after a crash, and to say what it was.
type Kept = Pick<Proc, "id" | "pid" | "command" | "cwd" | "owner" | "scope" | "startedAt" | "startTime" | "log">;
type ProcsFile = { next: number; procs: Kept[] };

const procs = new Map<string, Live>();
// Ones the last camp left running, stopped (or found gone) when this one started.
const endedAtRestart = new Map<string, Kept>();
const starting = new Map<string, number>(); // per run: ones on their way up, counted against the limits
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
  if (process.platform === "win32") return undefined;
  try { return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined; } catch { return undefined; }
}
const startTimeLater = (pid: number) => new Promise<string | undefined>((ok) => {
  if (process.platform === "win32") return ok(undefined);
  execFile("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8" }, (err, out) => ok(err ? undefined : out.trim() || undefined));
});
const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

// ---------- output ----------

// Colour and cursor codes, and the title-setting sequences some tools print.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, "");

function take(p: Live, text: string): void {
  if (!text) return;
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

// ---------- starting ----------

export type StartOpts = { command: string; cwd: string; owner: ProcOwner; scope?: ProcScope; spawn?: Spawner; signal?: AbortSignal };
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
  const dir = `${PROCS_DIR}/${safe(o.owner.expedition ?? "solo")}`;
  const log = `${dir}/${id}.log`;
  let logFd: number | null = null;
  try { mkdirSync(dir, { recursive: true }); logFd = openSync(log, "a"); } catch { /* no log: the buffer still has it */ }
  pruneProcLogs();

  let child: ChildProcess;
  const run = o.owner.expedition ?? "solo";
  starting.set(run, (starting.get(run) ?? 0) + 1);
  try {
    child = await (o.spawn ?? localSpawner(o.command, o.cwd))();
  } catch (e: any) {
    unstart(run);
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${e?.message ?? e}` };
  }
  if (!child.pid) {
    unstart(run);
    const err = await new Promise<string>((ok) => { child.once("error", (e) => ok(e.message)); setTimeout(() => ok("it didn't start"), 200); });
    if (logFd !== null) try { closeSync(logFd); } catch { /* fine */ }
    return { refused: `Couldn't start it: ${err}` };
  }
  let closedNow!: () => void;
  const p: Live = {
    id, pid: child.pid, command: o.command.trim().slice(0, 2_000), cwd: o.cwd, owner: o.owner, scope,
    startedAt: Date.now(), log, state: "running", exitCode: null,
    child, buf: "", dropped: 0, logFd, logged: 0, cursors: new Map(), waiters: new Set(),
    closed: new Promise<void>((ok) => { closedNow = ok; }),
    timer: setTimeout(() => { void stopProc(id, `stopped after ${HARD_CAP_MS / 3_600_000} hours, the longest a background process may run`); }, HARD_CAP_MS),
  };
  p.timer.unref();
  procs.set(id, p);
  unstart(run);
  save();
  void startTimeLater(p.pid).then((t) => { if (t && p.state === "running") { p.startTime = t; save(); } });

  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    const dec = new StringDecoder("utf8");
    stream.on("data", (chunk: Buffer) => take(p, stripAnsi(dec.write(chunk))));
    stream.on("end", () => take(p, stripAnsi(dec.end())));
    stream.on("error", () => { /* the pipe went away with it */ });
  }
  child.stdin?.on("error", () => { /* it stopped reading */ });
  child.on("exit", (code, sig) => { p.exitCode = code ?? (sig ? 128 + (signalNumber(sig) ?? 0) : null); });
  child.on("error", (e) => take(p, `\n[${e.message}]\n`));
  child.on("close", (code) => {
    p.exitCode ??= code;
    ended(p, "exited");
    closedNow();
  });
  // Stop ends it with the run (and a run that ends any other way stops it too: stopProcs).
  o.signal?.addEventListener("abort", () => { void stopProc(id, "stopped with the run"); }, { once: true });

  // The first moments of what it prints: whether it came up, or failed straight away.
  // (which whoever started it has now seen: process_output carries on from there)
  await Promise.race([p.closed, new Promise((ok) => setTimeout(ok, FIRST_LOOK_MS))]);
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
  for (const wake of [...p.waiters]) wake();
}

// A plain shell, for tests and for anything without a sandbox to go through.
export function localSpawner(command: string, cwd: string, env: NodeJS.ProcessEnv = process.env): Spawner {
  return () => {
    const shell = process.platform === "win32" ? { file: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", command] } : { file: "/bin/sh", args: ["-c", command] };
    return spawn(shell.file, shell.args, { cwd, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], env: { ...env, FORCE_COLOR: "0" }, windowsHide: true });
  };
}

// ---------- reading, writing, waiting ----------

const view = (p: Live): Proc => ({ id: p.id, pid: p.pid, command: p.command, cwd: p.cwd, owner: p.owner, scope: p.scope, startedAt: p.startedAt, ...(p.startTime ? { startTime: p.startTime } : {}), log: p.log, state: p.state, exitCode: p.exitCode, ...(p.endedAt ? { endedAt: p.endedAt } : {}), ...(p.why ? { why: p.why } : {}) });
export const getProc = (id: string): Proc | undefined => { const p = procs.get(id); return p && view(p); };
export const listProcs = (filter: (p: Proc) => boolean = () => true): Proc[] => [...procs.values()].map(view).filter(filter);
// What the last camp left running, for a crew member asking after one by its old id.
export const endedOnRestart = (id: string): Kept | undefined => endedAtRestart.get(id);
export const endedOnRestartList = (): Kept[] => [...endedAtRestart.values()];

export type Output = { text: string; lost: number; total: number };
// since "new": what reader hasn't seen yet (and it's then marked seen); "all": everything still kept.
// tail: only the last n lines. grep: only the lines that match.
export function readOutput(id: string, reader: string, o: { since?: "new" | "all"; tail?: number; grep?: RegExp } = {}): Output | null {
  const p = procs.get(id);
  if (!p) return null;
  const end = written(p);
  const from = o.since === "all" ? 0 : (p.cursors.get(reader) ?? 0);
  p.cursors.set(reader, end);
  let { text, lost } = textFrom(p, from);
  if (o.grep) { const re = o.grep; text = text.split("\n").filter((l) => { re.lastIndex = 0; return re.test(l); }).join("\n"); }
  if (o.tail && o.tail > 0) text = text.replace(/\n$/, "").split("\n").slice(-o.tail).join("\n");
  return { text, lost, total: end };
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

export type Waited = { found?: string; ended?: boolean; timedOut?: boolean };
// Waits until a line of its output matches `line` (whatever it printed already counts), until it
// ends, or until timeoutSec (at most WAIT_MAX_SEC) has passed. Without `line`: until it ends.
export async function waitFor(id: string, o: { line?: RegExp; timeoutSec?: number; signal?: AbortSignal }): Promise<Waited | null> {
  const p = procs.get(id);
  if (!p) return null;
  const ms = Math.min(WAIT_MAX_SEC, Math.max(1, o.timeoutSec ?? 30)) * 1000;
  let scanned = p.dropped; // from the start of what's kept
  const look = (): string | undefined => {
    if (!o.line) return undefined;
    const { text } = textFrom(p, scanned);
    const lastNl = text.lastIndexOf("\n");
    // whole lines only, unless it has ended (its last line is then whole too)
    const upTo = p.state === "running" ? lastNl + 1 : text.length;
    const lines = text.slice(0, upTo).split("\n");
    scanned = Math.max(scanned, p.dropped) + upTo;
    for (const l of lines) { o.line.lastIndex = 0; if (l && o.line.test(l.slice(0, 4_000))) return l.trim(); }
    return undefined;
  };
  return new Promise<Waited>((done) => {
    const finish = (w: Waited) => { clearTimeout(timer); p.waiters.delete(check); o.signal?.removeEventListener("abort", onAbort); done(w); };
    const check = () => {
      const found = look();
      if (found !== undefined) return finish({ found });
      if (p.state !== "running") return finish({ ended: true });
    };
    const onAbort = () => finish({ timedOut: true });
    const timer = setTimeout(() => finish({ timedOut: true }), ms);
    o.signal?.addEventListener("abort", onAbort, { once: true });
    p.waiters.add(check);
    check();
  });
}

export const describeEnd = (p: Proc): string =>
  p.state === "running" ? "still running" : p.why ? p.why : p.exitCode === null ? "it ended" : `exited with code ${p.exitCode}`;

// ---------- stopping ----------

// Stops one and everything it started: SIGTERM to its group, SIGKILL to what's left after graceMs.
export async function stopProc(id: string, why = "stopped", graceMs?: number): Promise<Proc | null> {
  const p = procs.get(id);
  if (!p) return null;
  if (p.state === "running") {
    ended(p, "stopped", why);
    p.stopping ??= (async () => {
      try { p.child.stdin?.end(); } catch { /* closed */ }
      await stopGroup(p.pid, process.platform, graceMs);
      // (the pipes close once nothing holds them; a moment for its last words)
      await Promise.race([p.closed, new Promise((ok) => setTimeout(ok, 500))]);
    })();
  }
  await p.stopping;
  return view(p);
}

// What ends with a quest (its quest-scoped ones), a run (all of its), or the camp.
export async function stopProcs(of: { quest: string } | { expedition: string } | "all", why?: string, graceMs?: number): Promise<number> {
  const theirs = [...procs.values()].filter((p) => p.state === "running" && (
    of === "all" ? true : "quest" in of ? p.owner.quest === of.quest && p.scope === "quest" : p.owner.expedition === of.expedition));
  const reason = why ?? (of === "all" ? "stopped as the outpost closed" : "quest" in of ? `stopped when its ${w("quest")} ended` : "stopped when its run ended");
  await Promise.all(theirs.map((p) => stopProc(p.id, reason, graceMs)));
  return theirs.length;
}

// The exit hook: nothing can be waited for, so straight to SIGKILL. procs.json is left as it was, so
// the next start can say these ended when the outpost restarted.
export function killProcsNow(): void {
  for (const p of procs.values()) {
    if (p.state !== "running") continue;
    try { process.platform === "win32" ? p.child.kill("SIGKILL") : process.kill(-p.pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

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
    if (process.platform === "win32" || procs.has(k.id)) continue;
    const leader = pidAlive(k.pid);
    // A pid can't be handed out again while a process group of that number exists: a group with
    // its leader gone is still the one it started. A live leader has to have started when it did.
    const ours = leader ? !!k.startTime && startTimeOf(k.pid) === k.startTime : groupAlive(k.pid);
    if (!ours) continue;
    stopped++;
    left.push(stopGroup(k.pid, process.platform, graceMs));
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
export async function resetProcsForTests(): Promise<void> {
  await stopProcs("all", undefined, 200);
  procs.clear();
  endedAtRestart.clear();
  next = 0;
}
