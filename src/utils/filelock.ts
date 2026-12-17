// A lock across processes around one read-change-write of a file, held only for the few
// milliseconds the change takes. Two processes that each read a file, change it and write it back
// would otherwise put back what the other just changed.
//
// The lock is a small file beside the one it guards, naming its holder: "<pid> <token>". It's
// created whole or not at all (written to a file of its own, then linked into place, which fails
// if the name is taken). A waiter naps a few milliseconds and tries again. A lock is stale, and is
// taken over, when the process it names has ended or when it's far older than any change takes
// (a holder that was killed mid-write and whose pid has since been reused). Taking over happens
// under a second, short-lived lock and only if the file is still the one judged stale, so two
// waiters that both judge it stale can't both take it.
//
// Synchronous on purpose: the changes it guards are synchronous, so nothing else in this process
// runs while it's held, and a nested take in the same process just goes ahead. `fn` must not be
// async: the lock is let go when it returns.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

import { linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

const STALE_MS = 10_000; // a change takes milliseconds: a lock this old has no live change behind it
const WAIT_MS = 5_000;   // how long a writer waits for a live holder before it gives up

const held = new Set<string>();
const nap = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms: number) => Atomics.wait(nap, 0, 0, ms);

export function withFileLock<T>(lock: string, fn: () => T): T {
  if (held.has(lock)) return fn(); // this process holds it already, further up the stack
  const mine = take(lock);
  held.add(lock);
  try { return fn(); } finally {
    held.delete(lock);
    if (read(lock) === mine) rmSync(lock, { force: true });
  }
}

function take(lock: string): string {
  const mine = `${process.pid} ${randomUUID()}\n`;
  mkdirSync(dirname(lock), { recursive: true });
  const until = performance.now() + WAIT_MS; // not the wall clock, which can jump
  for (;;) {
    if (create(lock, mine)) return mine;
    const raw = read(lock);
    if (raw === null) continue; // let go just now
    if (stale(lock, raw)) { removeStale(lock, raw); continue; }
    if (performance.now() > until) throw new Error(`${lock} is held by pid ${raw.split(" ")[0]}: a change to the file was not saved. Try again.`);
    sleep(2 + Math.random() * 3);
  }
}

function create(lock: string, text: string): boolean {
  const tmp = `${lock}.${process.pid}-${randomUUID().slice(0, 8)}`;
  try {
    writeFileSync(tmp, text, { flag: "wx" });
    linkSync(tmp, lock);
    return true;
  } catch (e: any) {
    if (e?.code === "EEXIST") return false;
    try { writeFileSync(lock, text, { flag: "wx" }); return true; } catch { return false; } // no hard links here
  } finally { rmSync(tmp, { force: true }); }
}

function read(lock: string): string | null {
  try { return readFileSync(lock, "utf8"); } catch { return null; }
}

function stale(lock: string, raw: string): boolean {
  const pid = Number(raw.split(" ")[0]);
  if (Number.isInteger(pid) && pid > 0 && (pid === process.pid || !alive(pid))) return true; // ours but not held here: an earlier process with our pid
  try { return Math.abs(Date.now() - statSync(lock).mtimeMs) > STALE_MS; } catch { return false; }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}

function removeStale(lock: string, raw: string) {
  const takeover = `${lock}.takeover`;
  try { writeFileSync(takeover, String(process.pid), { flag: "wx" }); } catch {
    try { if (Math.abs(Date.now() - statSync(takeover).mtimeMs) > STALE_MS) rmSync(takeover, { force: true }); } catch { /* gone already */ }
    sleep(2);
    return;
  }
  try { if (read(lock) === raw) rmSync(lock, { force: true }); } finally { rmSync(takeover, { force: true }); }
}
