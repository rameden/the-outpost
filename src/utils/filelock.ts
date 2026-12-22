// A lock across processes around one read-change-write of a file, held only for the few
// milliseconds the change takes. Two processes that each read a file, change it and write it back
// would otherwise put back what the other just changed.
//
// The lock is a small file beside the one it guards, naming its holder: "<pid> <token>". It's
// created whole or not at all (written to a file of its own, then linked into place, which fails
// if the name is taken); a create that fails part-way removes what it made. A waiter naps a few
// milliseconds and tries again, and gives up after WAIT_MS, saying why: the folder can't be
// written, the disk is full, or who holds the lock. Every try naps and looks at the deadline, so a
// lock that can't be had never spins: this is synchronous, and a spin would freeze the server.
//
// A lock is stale, and is taken over, when the process it names has ended; when it names nobody
// (empty or garbage) and stays so for a moment; or when it's far older than any change takes and
// has stayed put while we waited (a holder killed mid-change whose pid has since been reused).
// Its age is read against a file written just now in the same folder, never against this
// process's clock: the soak moves Date, and a clock correction can, while file times stay the file
// system's. Taking over happens under a second, short-lived lock and only if the file is still the
// one judged stale, so two waiters that both judge it stale can't both take it.
//
// Synchronous on purpose: the changes it guards are synchronous, so nothing else in this process
// runs while it's held, and a nested take in the same process just goes ahead. `fn` must not be
// async: the lock is let go when it returns. Letting go never throws, so a change that was saved
// is never reported as failed.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

import { closeSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";

const STALE_MS = 10_000; // a change takes milliseconds: a lock this old has no live change behind it
const WAIT_MS = 5_000;   // how long a writer waits for a live holder before it gives up
const SEEN_MS = 1_000;   // an old lock must also sit unchanged this long while we wait (not a clock jump)
const BLANK_MS = 250;    // a lock naming nobody is being written, or was left half-made: this long tells
const SWEEP_MS = 60_000; // stray temp files are looked for at most this often, per lock

// What can't come right while we wait: there's no use trying again for five seconds.
const LASTING = new Set(["EACCES", "EPERM", "EROFS", "ENOSPC", "EDQUOT", "ENOTDIR"]);

// The lock couldn't be taken. Its message is the jobs' ("…: a change to the file was not saved"),
// which is what happened there. `why` is its first half alone (who holds it, or what's wrong with
// the folder), for a caller that goes on to do something else about it and says so itself.
const LOST = "a change to the file was not saved.";
export class LockNotTaken extends Error {
  get why(): string { return this.message.split(`: ${LOST}`)[0]; }
}

const held = new Set<string>();
const swept = new Map<string, number>();
const nap = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms: number) => Atomics.wait(nap, 0, 0, ms);

// wait: how long to wait for a live holder before giving up, for a caller that has something better
// to do than wait the whole WAIT_MS (it skips a trim, or carries on as it would have with no lock).
// It only moves the deadline: what counts as stale is the same however long the wait.
// waiting: called once, the first time the lock is found taken and this is about to wait for it.
export function withFileLock<T>(lock: string, fn: () => T, opts: { wait?: number; waiting?: () => void } = {}): T {
  if (held.has(lock)) return fn(); // this process holds it already, further up the stack
  const mine = take(lock, opts.wait ?? WAIT_MS, opts.waiting);
  held.add(lock);
  try { return fn(); } finally {
    held.delete(lock);
    try { if (read(lock) === mine) rmSync(lock, { force: true }); } catch { /* left for the next taker: it names us */ }
  }
}

// (A folder made for the lock is a state folder, and private like the rest: atomic.ts, makeStateDir.)
function take(lock: string, wait: number, waiting?: () => void): string {
  const mine = `${process.pid} ${randomUUID()}\n`;
  try { mkdirSync(dirname(lock), { recursive: true, mode: 0o700 }); } catch (e) { throw new LockNotTaken(cantMake(lock, e)); }
  const until = performance.now() + wait; // not the wall clock, which can jump
  let seen = null as { raw: string; since: number } | null;
  let why = "";
  for (;;) {
    const got = create(lock, mine);
    if (got.made) { sweep(lock); return mine; }
    if (got.error) {
      if (LASTING.has(got.error.code ?? "")) throw new LockNotTaken(cantMake(lock, got.error));
      if (got.error.code === "ENOENT") { try { mkdirSync(dirname(lock), { recursive: true, mode: 0o700 }); } catch { /* said below if it lasts */ } }
      why = cantMake(lock, got.error);
    } else {
      const raw = read(lock);
      if (raw === null) {
        why = `${lock} is there but can't be read: ${LOST}`; // or let go just now
      } else {
        if (seen?.raw !== raw) seen = { raw, since: performance.now() };
        if (stale(raw, got.age, performance.now() - seen.since)) {
          const failed = removeStale(lock, raw);
          if (failed && LASTING.has(failed.code ?? "")) throw new LockNotTaken(cantMake(lock, failed));
        }
        why = `${lock} is held by ${holder(raw)}: ${LOST} Try again.`;
      }
    }
    if (performance.now() > until) throw new LockNotTaken(why);
    if (waiting) { const tell = waiting; waiting = undefined; tell(); }
    sleep(2 + Math.random() * 3);
  }
}

// made: the lock is ours. error: it couldn't be made, for a reason other than being taken.
// Otherwise it's taken, and age is how old it is by the file system's clock (when that could be read).
type Made = { made: boolean; error?: NodeJS.ErrnoException; age?: number };

function create(lock: string, text: string): Made {
  const tmp = `${lock}.${process.pid}-${randomUUID().slice(0, 8)}`;
  try {
    try { writeFileSync(tmp, text, { flag: "wx" }); } catch (e: any) { return { made: false, error: e }; }
    try {
      linkSync(tmp, lock);
      return { made: true };
    } catch (e: any) {
      if (e?.code === "EEXIST") return { made: false, age: ageOf(lock, tmp) };
      return createInPlace(lock, text, tmp); // no hard links here
    }
  } finally { try { rmSync(tmp, { force: true }); } catch { /* swept later */ } }
}

// Where there are no hard links: the lock is made in place, and removed again if its text can't be
// written (a full disk lets an empty file be made), so it's never left naming nobody.
function createInPlace(lock: string, text: string, tmp: string): Made {
  let fd: number;
  try { fd = openSync(lock, "wx"); } catch (e: any) {
    return e?.code === "EEXIST" ? { made: false, age: ageOf(lock, tmp) } : { made: false, error: e };
  }
  try {
    writeFileSync(fd, text);
    closeSync(fd);
    return { made: true };
  } catch (e: any) {
    try { closeSync(fd); } catch { /* closed already */ }
    try { rmSync(lock, { force: true }); } catch { /* named nobody: taken over as stale */ }
    return { made: false, error: e };
  }
}

// How old `file` is, read against `now`, a file written just now in the same folder: both times
// are the file system's, whatever this process's Date says.
function ageOf(file: string, now: string): number | undefined {
  try { return statSync(now).mtimeMs - statSync(file).mtimeMs; } catch { return undefined; }
}

function read(lock: string): string | null {
  try { return readFileSync(lock, "utf8"); } catch { return null; }
}

const pidOf = (raw: string): number | null => {
  const m = /^(\d+) \S+\n?$/.exec(raw);
  const pid = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
};
const holder = (raw: string) => { const pid = pidOf(raw); return pid ? `pid ${pid}` : "nobody it names"; };

// age: how old the lock is by the file system's clock. seen: how long it has sat unchanged while we waited.
function stale(raw: string, age: number | undefined, seen: number): boolean {
  const pid = pidOf(raw);
  if (pid === null) return seen >= BLANK_MS; // empty or garbage: not a lock being made, once it stays so
  if (pid === process.pid || !alive(pid)) return true; // ours but not held here: an earlier process with our pid
  return age !== undefined && age > STALE_MS && seen >= SEEN_MS;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}

// Returns why it couldn't, when the takeover lock couldn't be made or the stale lock removed.
function removeStale(lock: string, raw: string): NodeJS.ErrnoException | undefined {
  const takeover = `${lock}.takeover`;
  const got = create(takeover, `${process.pid} ${randomUUID()}\n`);
  if (got.error) return got.error;
  if (!got.made) {
    // Another waiter is taking it over, or one was killed doing it and left this behind.
    if (got.age !== undefined && got.age > STALE_MS) { try { rmSync(takeover, { force: true }); } catch { /* gone already */ } }
    return undefined;
  }
  try {
    if (read(lock) === raw) rmSync(lock, { force: true });
    return undefined;
  } catch (e: any) {
    return e;
  } finally { try { rmSync(takeover, { force: true }); } catch { /* old by the next look, and removed then */ } }
}

// Temp files a process was killed between writing and removing ("<lock>.<pid>-<id>", and the same
// under "<lock>.takeover."): cleared once they're older than any take, now and then.
function sweep(lock: string) {
  const at = performance.now();
  const last = swept.get(lock);
  if (last !== undefined && at - last < SWEEP_MS) return;
  swept.set(lock, at);
  try {
    const dir = dirname(lock), prefix = `${basename(lock)}.`;
    for (const name of readdirSync(dir)) {
      if (!name.startsWith(prefix) || !/^(takeover\.)?\d+-[0-9a-f]{8}$/.test(name.slice(prefix.length))) continue;
      const age = ageOf(join(dir, name), lock); // the lock was made just now
      if (age !== undefined && age > STALE_MS) { try { rmSync(join(dir, name), { force: true }); } catch { /* next time */ } }
    }
  } catch { /* next time */ }
}

function cantMake(lock: string, e: unknown): string {
  const code = (e as NodeJS.ErrnoException)?.code ?? "";
  const lost = LOST;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return `${dirname(lock)} can't be written (${code}), so ${basename(lock)} couldn't be taken: ${lost}`;
  if (code === "ENOSPC" || code === "EDQUOT") return `The disk is full (${code}), so ${lock} couldn't be taken: ${lost}`;
  if (code === "EMFILE" || code === "ENFILE") return `Too many files are open (${code}), so ${lock} couldn't be taken: ${lost}`;
  return `${lock} couldn't be taken (${(e as Error)?.message ?? e}): ${lost}`;
}
