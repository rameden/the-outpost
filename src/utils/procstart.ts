// Telling one process from another that later got the same pid. A pid is reused (after a reboot
// most of all), but a process's start time is fixed for its life: the pair names one process.
//
// Linux: field 22 of /proc/<pid>/stat is the start in clock ticks since boot, with the boot's own
// id in front, so a process started at the same tick after another boot still reads differently.
// macOS: `ps -o lstart=` is the start as the kernel recorded it, to the second, read in UTC.
// Neither moves when the machine sleeps or its clock is changed.

import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

// The process's start, as a string to compare for equality only; null if there's no such process
// or its start can't be read.
export function processStart(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // The command name (field 2) is in parentheses and may hold spaces or parentheses itself.
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const ticks = fields[19]; // field 22 counted from the state, which is field 3
      if (!ticks) return null;
      let boot = "";
      try { boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch { /* no boot id: ticks alone */ }
      return `${boot}:${ticks}`;
    } catch { return null; }
  }
  return ps(pid, "lstart");
}

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  // One that ended and that nobody has collected yet (a container with no init) still has its pid.
  if (process.platform === "linux") { try { return !/\) [ZX] /.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { /* go by the pid */ } }
  return true;
};

// Whether the process noted by its pid and its start is still going. (A start that couldn't be
// read, then or now, or that isn't in the note, leaves the pid to go by.)
export function stillGoing(p: { pid: number; start?: string | null }, startOf = processStart): boolean {
  if (!alive(p.pid)) return false;
  const start = startOf(p.pid);
  return start === null || (p.start ?? null) === null ? alive(p.pid) : start === p.start;
}

// The starts of all of these, read at once (macOS: one ps for the lot, not one each), to be asked
// one by one as processStart is. One that has ended, or wasn't asked for, reads as null.
export function startsOf(pids: Iterable<number | undefined>, run = psAll): (pid: number) => string | null {
  const live = [...new Set(pids)].filter((pid): pid is number => Number.isInteger(pid) && pid! > 0 && alive(pid!));
  if (process.platform === "linux") { const all = new Map(live.map((pid) => [pid, processStart(pid)])); return (pid) => all.get(pid) ?? null; }
  const all = new Map<number, string>();
  if (live.length) for (const line of run(live).split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    if (m) all.set(Number(m[1]), m[2]!.replace(/\s+/g, " "));
  }
  return (pid) => all.get(pid) ?? null;
}

// The program the process is running, by its file name ("node"); null if there's no such process.
export function processName(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === "linux") {
    try { return readFileSync(`/proc/${pid}/comm`, "utf8").trim() || null; } catch { return null; }
  }
  const comm = ps(pid, "comm");
  return comm ? basename(comm) : null;
}

// The same as processStart, without holding the process up while ps runs (macOS): for a start
// read once per command, where the synchronous one would stall everything else each time.
export function processStartLater(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve(null);
  if (process.platform === "linux") return Promise.resolve(processStart(pid));
  return new Promise((done) => {
    execFile("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: PS_ENV(), timeout: 5_000 }, (err, out) => done(err ? null : out.trim().replace(/\s+/g, " ") || null));
  });
}

// The same words and time zone whoever asks: a server and a background watcher started with
// different settings must read the same start for the same process.
const PS_ENV = () => ({ ...process.env, LC_ALL: "C", TZ: "UTC" });

function psAll(pids: number[]): string {
  try { return execFileSync("ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], { encoding: "utf8", env: PS_ENV(), stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 }); }
  catch (e) { return String((e as { stdout?: unknown }).stdout ?? ""); } // (it may say 1 when one of them has ended)
}

function ps(pid: number, field: string): string | null {
  try {
    const out = execFileSync("ps", ["-o", `${field}=`, "-p", String(pid)], { encoding: "utf8", env: PS_ENV(), stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 });
    return out.trim().replace(/\s+/g, " ") || null;
  } catch { return null; } // ps exits 1 when there's no such process
}
