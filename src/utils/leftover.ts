// A process group that an outpost which is gone had on record: whether what has its number now is
// still that group. A number (the pid of the command's shell, which leads the group) is handed out
// again once the group has ended, and a stranger is never to be signalled, so "ours" takes proof:
//
//   - the leader is there, and started when the record says; or
//   - something in the group started no later than `seen`, the last moment the group was known to
//     be the command's. The number can't be handed out while anything is left in the group, so
//     whatever was in it by then is the command's, its leader gone or not.
//
// "gone" takes proof too: nothing has the number, or its holder started at another time than the
// record says. Anything between is "unknown": left alone, and kept on record by whoever asks.

import { execFile, execFileSync } from "node:child_process";
import { uptime } from "node:os";
import { groupAlive, stopGroup } from "./platform.js";
import { processStart } from "./procstart.js";

// start: processStart(pid), once it had been read. seen: when it was last known to be running
// (ms), by whoever started it. No pid: killed between writing the record and starting the process.
export type Leftover = { pid?: number; start?: string | null; seen: number };
export type Standing = "ours" | "gone" | "unknown";
export type Member = { pid: number; started: number };

export const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

// ps gives a start to the second, and on Linux works it out from the boot time, which can put it a
// second out either way. (Nothing hands out every other pid and comes back to one in that time.)
const SLACK_MS = 2_000;

// What's running in each of these groups, with when each started; null when ps can't say. One that
// has ended and hasn't been collected (a zombie) isn't running.
export function groupsMembers(pgids: number[]): Promise<Map<number, Member[]> | null> {
  return new Promise((done) => {
    execFile("ps", ["-A", "-o", "pid=,pgid=,stat=,lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" }, maxBuffer: 16_000_000, timeout: 10_000 }, (err, out) => {
      if (err) return done(null);
      const found = new Map<number, Member[]>(pgids.map((g) => [g, []]));
      for (const line of out.split("\n")) {
        const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/);
        if (!m || m[3]!.startsWith("Z")) continue;
        found.get(Number(m[2]))?.push({ pid: Number(m[1]), started: Date.parse(`${m[4]} UTC`) }); // (NaN proves nothing below)
      }
      done(found);
    });
  });
}
export const groupMembers = async (pgid: number): Promise<Member[] | null> => (await groupsMembers([pgid]))?.get(pgid) ?? null;

// Which of these groups have nothing running in them, for a process on its way out, which can't wait
// for an answer or collect its own children. None, when ps can't say.
export function emptyGroupsNow(pgids: number[]): number[] {
  try {
    const out = execFileSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16_000_000, timeout: 2_000 });
    const running = new Set(out.split("\n").map((l) => l.trim().split(/\s+/)).filter((c) => c[1] && !c[1].startsWith("Z")).map((c) => Number(c[0])));
    return running.size ? pgids.filter((g) => !running.has(g)) : [];
  } catch { return []; }
}

// Whether one of them was in the group by `seen`, and so whether the group is still the command's.
export const hasOld = (there: Member[], seen: number): boolean => there.some((m) => m.started <= seen + SLACK_MS);

export type Looks = { alive?: (pid: number) => boolean; group?: (pgid: number) => boolean; startOf?: (pid: number) => string | null; members?: typeof groupMembers; bootedAt?: () => number };

// What can be said at once, without asking ps for the whole group: null when it has to be.
export function standingNow(k: Leftover, look: Looks = {}): Standing | null {
  const { alive = pidAlive, group = groupAlive, startOf = processStart } = look;
  if (!k.pid || k.pid <= 1) return null;
  const leader = alive(k.pid);
  if (!leader && !group(k.pid)) return "gone";
  if (!leader || !k.start) return null;
  const now = startOf(k.pid);
  if (now !== null) return now === k.start ? "ours" : "gone";
  return !alive(k.pid) && !group(k.pid) ? "gone" : null; // (it ended while it was looked at)
}

export async function standingOf(k: Leftover, look: Looks = {}): Promise<Standing> {
  const { members = groupMembers, bootedAt = () => Date.now() - uptime() * 1000 } = look;
  const atOnce = standingNow(k, look);
  if (atOnce) return atOnce;
  if (k.pid && k.pid > 1) {
    const there = await members(k.pid);
    if (there && hasOld(there, k.seen)) return "ours";
    if (there && !there.length) return "gone"; // only zombies, or it ended meanwhile
  }
  // (Nothing outlives the machine going down. A minute's slack: a clock set right after a start.)
  return k.seen < bootedAt() - 60_000 ? "gone" : "unknown";
}

// Stops the group, and says whether it's gone. A group of nothing but zombies (a container with
// nobody to collect them) still answers to its number, and is gone all the same.
export async function endGroup(pgid: number, graceMs?: number): Promise<boolean> {
  if (await stopGroup(pgid, graceMs)) return true;
  const there = await groupMembers(pgid);
  return there !== null && !there.length;
}
