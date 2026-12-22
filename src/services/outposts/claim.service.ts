// One server per outpost, however two starts of it race: two clicks on the star chart, the chart
// and `npm run outpost -- start`, the desktop app and a terminal, a job that starts by itself.
//
// Each of those looks at the outpost's port first, but looking and starting are two steps, and the
// port doesn't settle it either: on macOS a server on 127.0.0.1 and one on the network's address
// (LAN mode) can both have it, and nothing stops two servers of one folder on two ports. Two of
// them would write the same feed, queue and memory. So the server itself claims its folder as it
// comes up, before it takes its port and before anything in camp/ is read back or written, and
// holds the claim (camp/.server.json) until it ends. Every way of starting an outpost comes through
// here, since every one of them runs src/server.ts.
//
// The look and the claim are one step: both happen inside a file lock (utils/filelock.ts). A claim
// names a process by its pid and its start time, so one left by a server that was killed, or by one
// from before the machine restarted, holds nothing, even once its pid is somebody else's. It names
// the folder it was made in too: a copy of an outpost made while it ran has its claim in it, and
// isn't that outpost.
//
// A holder whose port answers is an outpost that's up: the second start goes at once. One that's
// there and doesn't answer is on its way up or on its way out, so the second start waits a little
// to see which.
//
// If the claim can't be made at all (a full disk, a folder that can't be written), the outpost
// starts without one, as it did before there were claims, with the port to go by. One that's there
// already still counts: it can be read where a new one can't be written.

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname } from "node:path";
import { makeStateDir, writeAtomic } from "../../utils/atomic.js";
import { withFileLock } from "../../utils/filelock.js";
import { processStart, stillGoing } from "../../utils/procstart.js";

export type Claim = {
  pid: number;
  start: string | null; // when that process started (utils/procstart.ts), null if it couldn't be read
  folder: string;       // which folder it's a claim on
  port: number;         // where the server is, or is about to be
  host: string;         // and on which address to ask for it
};

const SETTLE_MS = 15_000; // how long a holder that doesn't answer gets, to come up or to go (a server closing takes 3 seconds at most)
const LOOK_MS = 150;
const lockOf = (file: string) => `${file}.lock`;

const folderOf = (file: string): string => { const s = statSync(dirname(file)); return `${s.dev}:${s.ino}`; };

// The claim on file, or null: none, or one that can't be made out (it's written whole, so that's nobody's).
export function readClaim(file: string): Claim | null {
  try {
    const c = JSON.parse(readFileSync(file, "utf8")) as Claim;
    return c && Number.isSafeInteger(c.pid) && c.pid > 0 && typeof c.folder === "string" && Number.isInteger(c.port) && typeof c.host === "string" ? c : null;
  } catch { return null; }
}

// Whether the process that made this claim is still going. (A start time that can't be read now
// leaves the pid to go by: better a start that's turned away than two servers.)
export function holds(c: Claim, file: string, startOf = processStart): boolean {
  return c.folder === folderOf(file) && stillGoing(c, startOf);
}

// The process that has this outpost, or null: the claim on file, if whoever made it is still going.
export function holderOf(file: string): Claim | null {
  const c = readClaim(file);
  try { return c && holds(c, file) ? c : null; } catch { return null; }
}

// One try. null: it's ours now. Else whoever has it.
export function tryClaim(file: string, at: { port: number; host: string }): Claim | null {
  makeStateDir(dirname(file));
  const mine: Claim = { pid: process.pid, start: processStart(process.pid), folder: folderOf(file), ...at };
  return withFileLock(lockOf(file), () => {
    const held = readClaim(file);
    if (held && held.pid !== process.pid && holds(held, file)) return held;
    writeAtomic(file, JSON.stringify(mine) + "\n");
    return null;
  });
}

// Let go, as the process ends: only of a claim that's still ours. Never throws.
export function releaseClaim(file: string): void {
  try {
    withFileLock(lockOf(file), () => { if (readClaim(file)?.pid === process.pid) rmSync(file, { force: true }); });
  } catch { /* it names a process that has ended: the next start takes it */ }
}

export const answers = (c: { port: number; host: string }) => new Promise<boolean>((done) => {
  const s = createConnection({ host: c.host, port: c.port });
  const say = (yes: boolean) => { s.destroy(); done(yes); };
  s.setTimeout(1000);
  s.once("connect", () => say(true)); s.once("error", () => say(false)); s.once("timeout", () => say(false));
});

// Claim the outpost for this process, waiting out one that's coming up or going. null: it's ours
// (or no claim could be made, which `warn` is told). Else who has it, and whether it answers.
export async function claimOutpost(file: string, at: { port: number; host: string }, {
  settleMs = SETTLE_MS, up = answers, warn = (_s: string): void => {}, waiting = (_c: Claim): void => {},
} = {}): Promise<{ by: Claim; up: boolean } | null> {
  const until = performance.now() + settleMs;
  for (let said = false; ;) {
    let by: Claim | null;
    try {
      by = tryClaim(file, at);
      if (!by) return null;
    } catch (e) {
      // No claim can be made just now. Whoever has one holds the outpost all the same.
      by = holderOf(file);
      if (by?.pid === process.pid) by = null;
      // Others at the lock are worth waiting for; a folder that can't be written isn't.
      if (!by && (!existsSync(lockOf(file)) || performance.now() >= until)) { warn(e instanceof Error ? e.message : String(e)); return null; }
    }
    if (by) {
      if (await up(by)) return { by, up: true };
      if (performance.now() >= until) return { by, up: false };
      if (!said) { said = true; waiting(by); }
    }
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
}
