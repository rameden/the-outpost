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
// files whose owner is gone and stops each group still there, the way the background ones are
// swept: a live leader only if it started when the record says (a pid used again by something else
// is never touched); a group whose leader has gone because a pid isn't handed out again while a
// process group of that number exists. One that finished on its own in between is left alone. A
// file whose owner is still running (a terminal camp on the same folder) is that one's own.
//
// The run picked up after that start asks the bash tool's reconcile what became of a call that
// started and never finished (foundAtStart): whether the command was still running and was stopped
// then, or had ended by itself, and it is answered only once that stop is done.
//
// Out of reach: something a command started that left its group (setsid, a daemon's double fork;
// runShell says so when it's seen). On Linux a sandboxed command runs under bubblewrap's
// --die-with-parent (sandbox.service.ts), so it goes with the outpost by itself.

import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { campDir, outpostPath } from "../../config/paths.js";
import { writeAtomic } from "../../utils/atomic.js";
import { groupAlive, killGroupNow, stopGroup } from "../../utils/platform.js";
import { processStart, processStartLater } from "../../utils/procstart.js";
import { endOnSignals } from "../../utils/signals.js";

export const FOREGROUND_DIR = campDir("foreground");

export type Running = { pid: number; start?: string; command: string; cwd: string; at: number; op?: string };
type Kept = { owner: { pid: number; start: string | null }; commands: Running[] };

const mine = new Map<number, Running & { exited?: boolean }>();
let file: string | undefined;
let ownStart: string | null | undefined;

const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const short = (command: string) => command.trim().split("\n")[0]!.slice(0, 300);

function save(): void {
  // A command whose shell has exited but left something running in its group (`npm run dev &`)
  // stays on record until that has gone too.
  for (const [pid, c] of mine) if (c.exited && !groupAlive(pid)) mine.delete(pid);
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

// runShell has started a command: pid leads its process group. op: the journal's operation id it
// runs under, for a bash call that's journaled.
export function noteForeground(pid: number | undefined, o: { command: string; cwd: string; op?: string }): void {
  if (!pid) return;
  hookExit();
  const c: Running = { pid, command: short(o.command), cwd: o.cwd, at: Date.now(), ...(o.op ? { op: o.op } : {}) };
  mine.set(pid, c);
  save();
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
  for (const [pid] of mine) if (groupAlive(pid)) kill(pid);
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

// What the sweep found of each journaled command the last outpost left: "stopped", still running
// and stopped by this start (done once it's gone); "ended", no longer running by then.
export type FoundAtStart = { how: "stopped" | "ended"; command: string; done: Promise<void> };
const found = new Map<string, FoundAtStart>();
export const foundAtStart = (op: string): FoundAtStart | undefined => found.get(op);

// The files a process that's gone left behind: each group still there is stopped (SIGTERM now,
// SIGKILL a few seconds later), and the file goes. Run before the queue is brought back; the
// signals are sent before it returns its promise. Says how many it stopped.
export async function sweepForeground(graceMs?: number): Promise<number> {
  let names: string[];
  const dir = outpostPath(FOREGROUND_DIR);
  try { names = readdirSync(dir); } catch { return 0; }
  const stops: Promise<void>[] = [];
  for (const name of names) {
    const path = join(dir, name);
    if (path === file) continue;
    if (!name.endsWith(".json")) {
      // Half written by a process killed mid-write (atomic.ts's tmp names): gone once it's old.
      try { if (Date.now() - statSync(path).mtimeMs > 60_000) rmSync(path, { force: true }); } catch { /* gone meanwhile */ }
      continue;
    }
    let kept: Partial<Kept> | null = null;
    try { kept = JSON.parse(readFileSync(path, "utf8")); } catch { /* torn: nothing to go on */ }
    const owner = kept?.owner;
    if (owner && typeof owner.pid === "number" && pidAlive(owner.pid) && (!owner.start || processStart(owner.pid) === owner.start)) continue; // still running: its own
    for (const c of Array.isArray(kept?.commands) ? kept!.commands : []) {
      if (!c || typeof c.pid !== "number" || c.pid <= 1) continue;
      const leader = pidAlive(c.pid);
      const ours = leader ? !!c.start && processStart(c.pid) === c.start : groupAlive(c.pid);
      if (ours) {
        const done = stopGroup(c.pid, graceMs);
        stops.push(done);
        if (c.op) found.set(c.op, { how: "stopped", command: String(c.command ?? ""), done });
      } else if (!leader && c.op) found.set(c.op, { how: "ended", command: String(c.command ?? ""), done: Promise.resolve() });
      // (A live leader that isn't the one on record: a reused pid, or one whose start was never
      // read. Left alone, and nothing is said of how the command ended.)
    }
    try { rmSync(path, { force: true }); } catch { /* read again next time, and found gone */ }
  }
  await Promise.all(stops);
  return stops.length;
}

// For tests: forget everything, without stopping anything.
export function resetForegroundForTests(): void {
  mine.clear();
  found.clear();
  file = undefined;
  ownStart = undefined;
}
