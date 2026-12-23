// The commands running in the foreground: runShell's (tools.tool.ts), which the crew's bash calls,
// the camp's hooks and the jobs' scripts wait on to the end, unlike a background process
// (procs.service.ts). Each starts in a process group of its own, which Stop and the time limit
// stop, and which this process stops too however it ends that it gets to see (its "exit" hook: an
// uncaught error, a signal, process.exit).
//
// Killed outright (kill -9, the OOM killer, a crash that runs no hook) none of that happens, and
// the command would run on with nothing left to stop it, while the run picked up after the restart
// is told the call may have taken effect and looks: a command still going looks unfinished, so it
// was made again beside the first. So each one is written down while it runs, in a file of this
// process's own (camp/foreground/<pid>-<when>.json: two processes on one camp never write over each
// other): this process (pid and start), and each command's group (its leader's pid and start), the
// command, and the journal's operation id it ran under (oplog.service.ts).
//
// The next server start (sweepForeground, from server.ts, before the queue comes back) reads the
// files whose owner is gone and stops each group still there that's proven to be the command's
// (leftover.ts: a number used again by something else is never touched). One that finished on its
// own in between is left alone. A command comes off its file once its group is known to have gone;
// one that wouldn't stop, or can't be told from something else, stays there, and is looked at again
// every minute. A file whose owner is still running (a terminal camp on the same folder) is that
// one's own.
//
// The run picked up after that start asks the bash tool's reconcile what became of a call that
// started and never finished (foundAtStart): stopped then, ended by itself, not to be told, or
// there still; it is answered only once the sweep is done with it.
//
// Out of reach: something a command started that left its group (setsid, a daemon's double fork;
// runShell says so when it's seen). On Linux a sandboxed command runs under bubblewrap's
// --die-with-parent (sandbox.service.ts), so it goes with the outpost by itself.

import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { uptime } from "node:os";
import { join } from "node:path";
import { campDir, outpostPath } from "../../config/paths.js";
import { writeAtomic } from "../../utils/atomic.js";
import { endGroup, pidAlive, standingNow, standingOf } from "../../utils/leftover.js";
import { groupAlive, killGroupNow } from "../../utils/platform.js";
import { processStart, processStartLater, startsOf, stillGoing } from "../../utils/procstart.js";
import { endOnSignals } from "../../utils/signals.js";

export const FOREGROUND_DIR = campDir("foreground");

export type Running = { pid: number; start?: string; command: string; cwd: string; at: number; op?: string; seen?: number };
// at: when it was started. seen: when its group was last known to be its own (written every minute).
type Kept = { owner: { pid: number; start: string | null }; commands: Running[] };

const mine = new Map<number, Running & { exited?: boolean }>();
let file: string | undefined;
let ownStart: string | null | undefined;

const short = (command: string) => command.trim().split("\n")[0]!.slice(0, 300);

// One whose shell has exited has gone with its group, or when its number leads something again
// (it can't be handed out while anything of the group is left): that's a stranger's.
const over = (pid: number) => !groupAlive(pid) || pidAlive(pid);

function save(): void {
  // A command whose shell has exited but left something running in its group (`npm run dev &`)
  // stays on record until that has gone too.
  for (const [pid, c] of mine) if (c.exited && over(pid)) mine.delete(pid);
  if (!mine.size) {
    if (file) { try { rmSync(file, { force: true }); } catch { /* the next start reads it, finds nothing running */ } }
    return;
  }
  // (Absolute, so a test moving to another folder still clears its own. Named for this process and
  // the moment it first wrote, so one given a dead one's pid never writes over what that one left.)
  file ??= outpostPath(FOREGROUND_DIR, `${process.pid}-${Date.now().toString(36)}.json`);
  ownStart ??= processStart(process.pid);
  const kept: Kept = { owner: { pid: process.pid, start: ownStart }, commands: [...mine.values()].map(({ exited: _, ...c }) => c) };
  try { writeAtomic(file, JSON.stringify(kept)); } catch { /* a read-only camp: no sweep next time, no worse */ }
}

// While something runs, the record says every minute that it still does: what was in its group by
// then is known to be its own, should the leader have gone by the next start.
let ticking: NodeJS.Timeout | undefined;
function sayStillRunning(): void {
  ticking ??= setInterval(() => stillRunning(), 60_000);
  ticking.unref();
}
export function stillRunning(now = Date.now()): void {
  for (const [pid, c] of mine) if (groupAlive(pid) && !(c.exited && over(pid))) c.seen = now;
  if (mine.size) save();
}

// runShell has started a command: pid leads its process group. op: the journal's operation id it
// runs under, for a bash call that's journaled.
export function noteForeground(pid: number | undefined, o: { command: string; cwd: string; op?: string }): void {
  if (!pid) return;
  hookExit();
  const c: Running = { pid, command: short(o.command), cwd: o.cwd, at: Date.now(), ...(o.op ? { op: o.op } : {}) };
  mine.set(pid, c);
  save();
  sayStillRunning();
  // Its start, once ps has said (macOS): until then a live leader of that pid isn't taken for it.
  void processStartLater(pid).then((start) => {
    if (!start || mine.get(pid) !== c) return;
    c.start = start;
    save();
  });
}

// Its shell has exited and runShell has come back.
export function foregroundEnded(pid: number | undefined): void {
  const c = pid ? mine.get(pid) : undefined;
  if (!c) return;
  c.exited = true;
  save();
}

// The exit hook: nothing can be waited for, so straight to SIGKILL for each group still there,
// and the record goes (what it named has been seen to). kill: for tests.
export function killForegroundNow(kill: (pgid: number) => void = killGroupNow): void {
  for (const [pid, c] of mine) if (groupAlive(pid) && !(c.exited && over(pid))) kill(pid);
  mine.clear();
  if (file) { try { rmSync(file, { force: true }); } catch { /* the next start finds them gone */ } }
}
let hooked = false;
function hookExit(): void {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => killForegroundNow());
  endOnSignals(); // (a signal that would end it without running "exit" hooks)
}

// ---------- at the next start ----------

// What the sweep found of each journaled command an outpost that's gone left (read once done says
// it's settled): "stopped", still running and stopped by this one; "ended", no longer running by
// then; "unknown", something has its number and can't be told from it; "unstopped", it wouldn't stop.
export type FoundAtStart = { how: "stopped" | "ended" | "unknown" | "unstopped"; pid: number; command: string; done: Promise<void> };
const found = new Map<string, FoundAtStart>();
export const foundAtStart = (op: string): FoundAtStart | undefined => found.get(op);

// The files a process that's gone left behind: each group still there is stopped (SIGTERM now,
// SIGKILL a few seconds later), and each comes off its file once it has gone. Run before the queue
// is brought back; the signals to those whose start is on record are sent before it returns its
// promise. Says how many it stopped.
let sweep: Promise<number> | undefined;
export function sweepForeground(graceMs?: number): Promise<number> {
  return (sweep ??= sweepOnce(graceMs).finally(() => { sweep = undefined; }));
}
// How a group is stopped, for tests to stand in for one that won't.
let stopIt: typeof endGroup = endGroup;
export function setGroupStopForTests(fn: typeof endGroup | null): void { stopIt = fn ?? endGroup; }

// The ones still on record after a sweep: not known to have gone.
const remaining = new Map<string, { how: "unknown" | "unstopped"; pid: number; command: string }>();
export const commandsLeft = () => [...remaining.entries()].map(([key, c]) => ({ key, ...c }));

async function sweepOnce(graceMs?: number): Promise<number> {
  let names: string[];
  const dir = outpostPath(FOREGROUND_DIR);
  try { names = readdirSync(dir); } catch { return 0; }
  let stopped = 0;
  // (Each file is named for its owner's pid, so the starts of them all are read at once.)
  const starts = startsOf(names.map((n) => parseInt(n, 10)));
  const startOf = (pid: number) => starts(pid) ?? processStart(pid);
  await Promise.all(names.map(async (name) => {
    const path = join(dir, name);
    if (path === file) return;
    const old = (ms: number) => { try { return Date.now() - statSync(path).mtimeMs > ms; } catch { return false; } };
    if (!name.endsWith(".json")) {
      // Half written by a process killed mid-write (atomic.ts's tmp names): gone once it's old.
      if (old(60_000)) try { rmSync(path, { force: true }); } catch { /* next time */ }
      return;
    }
    let kept: Partial<Kept> | null = null;
    try { kept = JSON.parse(readFileSync(path, "utf8")); } catch { /* can't be read: below */ }
    if (!kept || typeof kept !== "object" || !Array.isArray(kept.commands)) {
      // Whose it is and what it names can't be known: left where it is, until the machine has been
      // down since (nothing it named outlived that).
      if (old(uptime() * 1000 + 60_000)) try { rmSync(path, { force: true }); } catch { /* next time */ }
      return;
    }
    const owner = kept.owner;
    if (owner && typeof owner.pid === "number" && owner.pid !== process.pid && stillGoing(owner, startOf)) return; // its own
    const left: Running[] = [];
    await Promise.all(kept.commands.map(async (c) => {
      if (!c || !Number.isInteger(c.pid) || c.pid <= 1) return;
      const how = await settle(c, graceMs);
      if (how === "stopped") stopped++;
      const key = `${name}:${c.pid}`;
      if (how === "unknown" || how === "unstopped") { left.push(c); remaining.set(key, { how, pid: c.pid, command: String(c.command ?? "") }); }
      else remaining.delete(key);
    }));
    if (left.length === kept.commands.length) return;
    try {
      if (left.length) writeAtomic(path, JSON.stringify({ ...kept, commands: left }));
      else rmSync(path, { force: true });
    } catch { /* read again next time, and found gone */ }
  }));
  return stopped;
}

// One command on record: stopped if it's proven to be the one, and what became of it noted for the
// run that asks.
async function settle(c: Running, graceMs?: number): Promise<FoundAtStart["how"]> {
  let settled!: () => void;
  const note: FoundAtStart = { how: "unknown", pid: c.pid, command: String(c.command ?? ""), done: new Promise((ok) => { settled = ok; }) };
  const before = c.op ? found.get(c.op) : undefined;
  if (c.op) found.set(c.op, note);
  try {
    const k = { pid: c.pid, start: c.start, seen: Number(c.seen ?? c.at) || 0 };
    const at = standingNow(k) ?? await standingOf(k);
    if (at === "ours") note.how = await stopIt(c.pid, graceMs) ? "stopped" : "unstopped";
    else if (at === "gone") {
      note.how = before?.how === "stopped" ? "stopped" : "ended";
      // (its number is something else's now: nothing is said of how the command ended)
      if (c.op && pidAlive(c.pid)) found.delete(c.op);
    }
  } finally { settled(); }
  return note.how;
}

// For tests: forget everything, without stopping anything.
export function resetForegroundForTests(): void {
  mine.clear();
  found.clear();
  remaining.clear();
  file = undefined;
  ownStart = undefined;
}
