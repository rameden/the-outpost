// Telling one process from another that later got the same pid. A pid is reused (after a reboot
// most of all), but a process's start time is fixed for its life: the pair names one process.
//
// Linux: field 22 of /proc/<pid>/stat is the start in clock ticks since boot, with the boot's own
// id in front, so a process started at the same tick after another boot still reads differently.
// macOS: `ps -o lstart=` is the start as the kernel recorded it, to the second, read in UTC.
// Neither moves when the machine sleeps or its clock is changed.

import { execFileSync } from "node:child_process";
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

// The program the process is running, by its file name ("node"); null if there's no such process.
export function processName(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === "linux") {
    try { return readFileSync(`/proc/${pid}/comm`, "utf8").trim() || null; } catch { return null; }
  }
  const comm = ps(pid, "comm");
  return comm ? basename(comm) : null;
}

function ps(pid: number, field: string): string | null {
  try {
    // The same words and time zone whoever asks: a server and a background watcher started with
    // different settings must read the same start for the same process.
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" };
    const out = execFileSync("ps", ["-o", `${field}=`, "-p", String(pid)], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 });
    return out.trim().replace(/\s+/g, " ") || null;
  } catch { return null; } // ps exits 1 when there's no such process
}
