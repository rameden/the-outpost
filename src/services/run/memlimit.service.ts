// The memory limit for one crew command. A command that takes all of the machine's memory takes
// the outpost with it: the machine swaps until nothing answers, and the kernel then kills what it
// likes (under systemd, the whole unit the command ran in: the star chart and every outpost). So
// each command, with everything it started, is watched while it runs and stopped when it holds
// more than the limit, and whoever ran it is told why, which a kill from the kernel never says.
//
// The limit is a share of the machine's memory, or CAMP_CMD_MEMORY in GB ("off" for none). It is
// read with ps, the same on macOS and Linux, every couple of seconds: memory is what the command's
// processes hold in RAM (their resident sizes added up, so pages they share count more than once).
// What a command started that then detached itself from it (a daemon's double fork) isn't counted.
import { execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { totalmem } from "node:os";

const GB = 1024 ** 3;
// Of the machine's memory, what one command may hold: enough for a big build, with room left for
// the outpost and the desktop. Never under MIN_BYTES, on a small machine.
const SHARE = 0.6;
const MIN_BYTES = 2 * GB;
const LOOK_MS = 2_000;

// The limit in bytes, or null for none.
export function memoryLimit(setting: string | undefined = process.env.CAMP_CMD_MEMORY, total: number = totalmem()): number | null {
  const s = (setting ?? "").trim().toLowerCase();
  if (s === "off" || s === "0" || s === "none") return null;
  const gb = Number(s);
  if (s && Number.isFinite(gb) && gb > 0) return Math.round(gb * GB);
  return Math.max(MIN_BYTES, Math.round(total * SHARE));
}

export type PsRow = { pid: number; ppid: number; pgid: number; rss: number };
// What `ps -A -o pid=,ppid=,pgid=,rss=` printed: rss comes in KB.
export function parsePs(text: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), rss: Number(m[4]) * 1024 });
  }
  return rows;
}

// What the command `root` and everything it started hold: its process group (it leads one of its
// own) and every process descended from it (in the sandbox on Linux they are in a session, and so
// a group, of their own).
export function treeBytes(rows: PsRow[], root: number): number {
  const children = new Map<number, PsRow[]>();
  for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r]);
  const seen = new Set<number>();
  let bytes = 0;
  const queue = rows.filter((r) => r.pid === root || r.pgid === root);
  for (let r = queue.shift(); r; r = queue.shift()) {
    if (seen.has(r.pid)) continue;
    seen.add(r.pid);
    bytes += r.rss;
    queue.push(...(children.get(r.pid) ?? []));
  }
  return bytes;
}

const gb = (bytes: number) => `${(bytes / GB).toFixed(1)} GB`;
// What whoever ran the command is told.
export const overNote = (held: number, limit: number, total: number = totalmem()): string =>
  `Stopped: it was using ${gb(held)} of memory, over the limit for one command (${gb(limit)} of this machine's ${gb(total)}). `
  + "Run the same way it will be stopped again: give it less to do at once (one package or folder at a time, fewer workers, a smaller heap), or ask the user to raise the limit (CAMP_CMD_MEMORY, in GB).";

const readPs = (): Promise<PsRow[]> => new Promise((done) => {
  execFile("ps", ["-A", "-o", "pid=,ppid=,pgid=,rss="], { maxBuffer: 8_000_000, timeout: LOOK_MS }, (err, stdout) => done(err ? [] : parsePs(stdout)));
});

type Watched = { over: (note: string) => void };
const watched = new Map<number, Watched>();
let timer: NodeJS.Timeout | undefined;
let looking = false;

// One look at everything watched. read, limit: named only by tests.
export async function lookNow(read: () => Promise<PsRow[]> = readPs, limit: number | null = memoryLimit()): Promise<void> {
  if (looking || limit === null || !watched.size) return;
  looking = true;
  try {
    const rows = await read();
    for (const [pid, w] of [...watched]) {
      const held = treeBytes(rows, pid);
      if (held <= limit) continue;
      watched.delete(pid); // (told once: stopping it is the caller's, and takes a moment)
      try { w.over(overNote(held, limit)); } catch { /* the caller's to get right */ }
    }
  } finally {
    looking = false;
    if (!watched.size) stopLooking();
  }
}

function stopLooking(): void {
  clearInterval(timer);
  timer = undefined;
}

// Watches a command until it ends. over: called once, when it holds more than the limit, with what
// to tell whoever ran it; stopping the command is over's to do.
export function watchMemory(child: ChildProcess, over: (note: string) => void): void {
  const pid = child.pid;
  if (!pid || memoryLimit() === null) return;
  watched.set(pid, { over });
  const done = () => { watched.delete(pid); if (!watched.size) stopLooking(); };
  child.once("exit", done);
  child.once("error", done);
  if (!timer) { timer = setInterval(() => { void lookNow(); }, LOOK_MS); timer.unref(); }
}

export const watchedForTests = (): number[] => [...watched.keys()];
