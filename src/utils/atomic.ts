// Writing the camp's state files so a crash can't leave one half-written.
//
// writeFileSync straight over the live file empties it first: if the process dies (or the disk
// fills) part-way, what's left is a torn file, and the next read falls back to defaults and
// then saves those over it. Here the new contents go to a temp file beside the real one, are
// flushed to disk, and are renamed into place: a reader sees the old file or the new one, never
// a piece of either.
//
// Reading has a rule to match: only a file that isn't there is an empty one. One that's there but
// can't be opened (its mode, a failing disk, no file handles left) is an error, and nothing is saved
// over it until it has been read, since whatever would be saved was made without what's in it.
//
// And so two processes can't lose each other's work. The server, the terminal, the watcher and a
// headless run may all be at one camp. Each write here is whole, but a change is a read and a write:
// between them another process can write, and the one that writes second puts back what it read.
// So a read-change-write of a file two processes can make goes in changingFile, and a log's rewrite
// (a trim, a compaction) in rewriteLog: both hold the file's lock (filelock.ts) from the read to the
// write. An append takes no lock, since it's one write and on every hot path there is. What keeps an
// append from being lost under a rewrite is at appendLine and rewriteLog.
//
// No imports from the rest of the camp but filelock.ts, so anything can use it without import cycles.
//
// State is the outpost's owner's alone: the feed, threads, memory and notes say what you've been
// working on, so a file made here is 0600 and a folder 0700, not readable by another account on
// the machine. Everything that reads them (the server, the terminal, the crew's sandboxed commands,
// the star chart reading camp/.token, the Linux box's systemd user service) runs as that owner.
// The process's umask is left alone: the crew's commands inherit it, and the files they write in
// a linked repository must keep the modes that repository expects.

import { appendFileSync, chmodSync, closeSync, constants, copyFileSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { LockNotTaken, withFileLock } from "./filelock.js";

export const PRIVATE_FILE = 0o600;
export const PRIVATE_DIR = 0o700;

// A state folder, and any missing above it, made 0700. One that's already there keeps its mode.
export function makeStateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: PRIVATE_DIR });
}

// One write may put down only part of what it's given and still not fail (a disk that fills part-way
// does this on Linux): so it goes on until every byte is down, or the write that can't throws.
function writeAll(fd: number, text: string | Buffer) {
  const bytes = typeof text === "string" ? Buffer.from(text) : text;
  for (let at = 0; at < bytes.length;) {
    const n = writeSync(fd, bytes, at, bytes.length - at);
    if (n <= 0) throw new Error(`only ${at} of ${bytes.length} bytes could be written`);
    at += n;
  }
}

// Throws if this file's last read failed: for whoever is about to replace it (writeAtomic asks
// itself) or remove it because nothing is left to keep in it.
export function mustHaveRead(path: string) {
  const last = unread.get(keyOf(path));
  if (last) throw new Error(`${path} couldn't be read (${last.why}), so it wasn't saved over`);
}

// Every byte is in place when this returns; if it throws, the old file is as it was.
export function writeAtomic(path: string, text: string | Buffer, opts: { mode?: number } = {}) {
  mustHaveRead(path);
  makeStateDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "w", opts.mode ?? PRIVATE_FILE);
    writeAll(fd, text);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, path);
  } catch (err) {
    if (fd !== undefined) try { closeSync(fd); } catch { /* already closed */ }
    rmSync(tmp, { force: true });
    throw err;
  }
}

export const writeJsonAtomic = (path: string, value: unknown, opts: { mode?: number } = {}) =>
  writeAtomic(path, JSON.stringify(value, null, 2) + "\n", opts);

const keyOf = (path: string) => `${process.cwd()}|${path}`;
const reason = (err: unknown) => (err as Error)?.message ?? String(err);
export const isMissing = (err: unknown) => (err as NodeJS.ErrnoException)?.code === "ENOENT";

// The files whose last read failed, and why: writeAtomic won't replace one of these. The next read
// that works takes it off the list. `damaged`: it opened, but isn't JSON and couldn't be copied.
const unread = new Map<string, { path: string; why: string; damaged?: boolean }>();

// A state file that's there but can't be opened. Its message is what you're shown wherever the throw
// ends up (a route's answer, a failed run or job), so it names the file and says what to do about it.
export class UnreadableFile extends Error {
  readonly path: string;
  readonly code?: string;
  constructor(path: string, cause: unknown) {
    super(`${path} couldn't be read (${reason(cause)}). Check its permissions and the disk: it's left as it is, and nothing is saved over it until it can be read.`, { cause });
    this.name = "UnreadableFile";
    this.path = path;
    this.code = (cause as NodeJS.ErrnoException)?.code;
  }
}

// Files that aren't read through here (a log, a memory file) that couldn't be read, for unreadFiles
// to list. They aren't guarded: a log is only added to.
const alsoUnread = new Map<string, { path: string; why: string; damaged?: boolean }>();
export function noteUnread(path: string, err: unknown) {
  alsoUnread.set(keyOf(path), { path, why: reason((err as Error)?.cause ?? err) });
}

// The files here that can't be read now, and why, for the page to say. One that was mended since is
// left out, but stays guarded until it's really been read.
export function unreadFiles(): { path: string; why: string }[] {
  const here = `${process.cwd()}|`;
  for (const [at, u] of alsoUnread) if (at.startsWith(here) && reads(u.path)) alsoUnread.delete(at);
  const still = [...unread].filter(([at, u]) => at.startsWith(here) && (u.damaged || !reads(u.path)));
  return [...new Map([...[...alsoUnread].filter(([at]) => at.startsWith(here)), ...still]).values()].map(({ path, why }) => ({ path, why }));
}
// Whether there's nothing in the way of reading it: it can be, or it's gone.
function reads(path: string): boolean {
  try { readFileSync(path); return true; } catch (err) { return isMissing(err); }
}

// A state file that's there but can't be parsed (a hand-edit typo, or damage from before writes
// were atomic). The caller carries on with its defaults, and its next save would replace the
// file: so a copy is set aside first, once per damaged version, and the terminal says where. If the
// copy can't be made, the file is the only one there is, and isn't saved over.
const setAside = new Map<string, string>(); // path → "<mtime>:<size>" of the copy already made
export function keepDamaged(path: string, why: unknown) {
  const at = keyOf(path);
  try {
    const st = statSync(path);
    const key = `${st.mtimeMs}:${st.size}`;
    if (setAside.get(at) !== key) {
      const to = `${path}.damaged-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      copyFileSync(path, to, constants.COPYFILE_EXCL);
      setAside.set(at, key);
      console.error(`⚠️  ${path} couldn't be read (${reason(why)}). The file as it was is kept at ${to}.`);
    }
    unread.delete(at);
  } catch (err) {
    if (isMissing(err)) return void unread.delete(at); // it went away meanwhile: nothing to keep
    if (!unread.has(at)) console.error(`⚠️  ${path} couldn't be read (${reason(why)}), and no copy of it could be made (${reason(err)}). It's left as it is.`);
    unread.set(at, { path, why: reason(why), damaged: true });
  }
}

// Read a JSON state file. Missing: the fallback. There but not JSON: the fallback, with the damaged
// file kept aside. There but can't be opened: it throws an UnreadableFile, and the file isn't saved
// over meanwhile. So whoever calls this needs something above them that tells you; where nothing does,
// or where the throw would take more down than the file is worth, use readJsonOr.
export function readJsonFile<T>(path: string, fallback: T): T | unknown {
  const at = keyOf(path);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if (isMissing(err)) { unread.delete(at); return fallback; }
    unread.set(at, { path, why: reason(err) });
    throw new UnreadableFile(path, err);
  }
  try {
    const value = JSON.parse(text);
    unread.delete(at);
    return value;
  } catch (err) {
    keepDamaged(path, err);
    return fallback;
  }
}

// The same for what's read as the outpost starts, on a timer, for the page or during a run, where a
// file that can't be opened mustn't take the rest down: `instead` stands in for it (what was last
// read, or the fallback) and the terminal says so once. `instead` is never what's in the file, so
// don't keep it under the file's stamp; a save made from it is refused by writeAtomic. It's given the
// error, to throw it after all when there's nothing fit to stand in.
const told = new Set<string>();
export function readJsonOr(path: string, fallback: unknown, instead: (err: unknown) => unknown = () => fallback): unknown {
  try {
    const value = readJsonFile(path, fallback);
    told.delete(keyOf(path));
    return value;
  } catch (err) {
    if (!told.has(keyOf(path))) {
      told.add(keyOf(path));
      console.error(`⚠️  ${reason(err)}`);
    }
    return instead(err);
  }
}

// Read a log of one JSON value per line (feed, threads, quest log…), oldest first. No file: no
// lines. A blank line, or one that can't be parsed (torn by a crash mid-append), is skipped. A file
// that's there but can't be opened throws an UnreadableFile.
export function readJsonl<T>(path: string): T[] {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch (err) { if (isMissing(err)) return []; throw new UnreadableFile(path, err); }
  return parseJsonl<T>(text);
}
// The same from the log's text (what rewriteLog hands over).
export function parseJsonl<T>(text: string): T[] {
  const out: T[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try { out.push(JSON.parse(line) as T); } catch { /* a torn line */ }
  }
  return out;
}

// Append one line to a log (feed, threads, quest log). If a camp died mid-append, or the disk filled,
// the file ends without a newline and the next line would run into the torn one, losing both: so
// every append looks at the last byte and closes the line off first. Every one, not the first in
// this process: the star chart, the terminal and the server append to the same logs, and any of them
// can tear one. If the last byte can't be read the line is closed off anyway, since a blank one is skipped.
//
// No lock is taken: it's one write. But another process may be rewriting the log (rewriteLog), and a
// line written to the file it has already read goes nowhere once the new file is renamed over it. A
// line that lands before the rename is carried over by the rewrite. One that lands after it went into
// a file that's gone, and only this side can know: so after the write the file that was written to is
// compared with the one at the path now. If they differ, the line is put down again unless the
// rewrite carried it, which is looked for under the log's lock, once the rewrite is over.
export function appendLine(path: string, line: string) {
  makeStateDir(dirname(path));
  let fd: number, lead = "";
  try { fd = openSync(path, "a+", PRIVATE_FILE); } // the mode is used only when the file is new
  catch { fd = openSync(path, "a", PRIVATE_FILE); lead = "\n"; } // it can be added to but not read: closed off unseen
  try {
    if (!lead) {
      try {
        const size = fstatSync(fd).size;
        const last = Buffer.alloc(1);
        if (size > 0 && (readSync(fd, last, 0, 1, size - 1) !== 1 || last[0] !== 10)) lead = "\n";
      } catch { lead = "\n"; }
    }
    seam.opened?.(path);
    writeAll(fd, lead + line + "\n");
    seam.appended?.(path);
    if (sameFile(fd, path)) return;
  } finally { closeSync(fd); }
  changingFile(path, () => { if (!holdsLine(path, line)) appendFileSync(path, endsLine(path) + line + "\n", { mode: PRIVATE_FILE }); });
}

// Whether what's open as fd is still the file at path: not once it's been renamed over or removed.
function sameFile(fd: number, path: string): boolean {
  try {
    const open = fstatSync(fd), there = statSync(path);
    return open.nlink > 0 && open.ino === there.ino && open.dev === there.dev;
  } catch { return false; }
}
// Whether the log has these lines, whole and together (a rewrite carries what it missed over as it was written).
// It goes by the bytes: a log that already held the very same line, written earlier, counts as
// having it, and the late one isn't written again. That needs two lines alike to the byte, time
// stamp included, one of them written across a rewrite; what's lost then is a line the log has.
function holdsLine(path: string, line: string): boolean {
  let all: Buffer;
  try { all = readFileSync(path); } catch { return false; }
  const want = Buffer.from(line + "\n");
  for (let at = all.indexOf(want); at >= 0; at = all.indexOf(want, at + 1)) if (at === 0 || all[at - 1] === 10) return true;
  return false;
}
// "\n" when the file ends part-way through a line (or can't be looked at), so the next one starts its own.
function endsLine(path: string): string {
  let fd: number;
  try { fd = openSync(path, "r"); } catch (err) { return isMissing(err) ? "" : "\n"; }
  try {
    const size = fstatSync(fd).size;
    const last = Buffer.alloc(1);
    return size > 0 && (readSync(fd, last, 0, 1, size - 1) !== 1 || last[0] !== 10) ? "\n" : "";
  } catch { return "\n"; } finally { closeSync(fd); }
}

// ---------- Two processes on one file ----------

// The lock for a file: a small file beside it, there only while a change is being made.
export const lockOf = (path: string): string => `${path}.lock`;

// How long a change waits for another process to be done with the file. A change takes milliseconds
// and nearly every rewrite well under a second, and these changes are made on the server's event
// loop, which isn't held for longer than this. The one holder that can outlast it is a trim of a
// feed of tens of megabytes (its archive is redacted and gzipped under the lock: 0.7 to 2.2 s
// measured at 41 MB with another process appending). A process that meets one carries on as it
// would with any lock it can't have: a trim is skipped, a change is made without it.
const SHARED_WAIT_MS = 1_500;

// Read, change and write one file (fn does all three) with no other process changing it in between.
// When the lock can't be had (a holder that's stuck, a folder that can't be written), the change is
// made anyway, as it was before there was a lock, and the terminal says so once: the lock is there
// to close a gap, never to be a new way for a save to fail. Where a change must not be made without
// it, use withFileLock itself, as the jobs do.
//
// fn must not be async, and should take no other file's lock: two processes taking two locks in
// opposite orders would each wait the other out. In this process a second take of the same file's
// lock, further down the stack, just goes ahead.
//
// A holder that stays put is waited for once, not at every change after it: for the next ten
// seconds the file's changes go ahead without asking, so a stopped process holds the event loop
// for one wait and not for one per line. (By then its lock is old enough to be taken over.)
const NO_LOCK_REST_MS = 10_000;
const toldNoLock = new Set<string>();
const noLockUntil = new Map<string, number>();
export const changingFile = <T>(path: string, fn: () => T): T =>
  underLockIfHad(lockOf(path), () => fn(), `, so ${path} is being changed without its lock.`, path);

// What changingFile is made of, for a caller with a lock file of its own or one that does less
// without the lock (lockedappend.ts: the line goes in, the trim waits). fn is told whether the lock
// is held. without: the rest of what's said, once, when it isn't (after who holds it, or what's
// wrong with its folder). path: the file it's about, for the tests' seam.
export function underLockIfHad<T>(lock: string, fn: (had: boolean) => T, without: string, path = lock): T {
  const key = keyOf(lock);
  if ((noLockUntil.get(key) ?? 0) > performance.now()) return fn(false);
  let began = false;
  try {
    const out = withFileLock(lock, () => { began = true; seam.locked?.(path); return fn(true); }, lockWait(path));
    toldNoLock.delete(key);
    noLockUntil.delete(key);
    return out;
  } catch (err) {
    if (began) throw err; // fn's own failure
    noLockUntil.set(key, performance.now() + NO_LOCK_REST_MS);
    if (!toldNoLock.has(key)) {
      toldNoLock.add(key);
      console.error(`⚠️  ${err instanceof LockNotTaken ? err.why : reason(err)}${without}`);
    }
    return fn(false);
  }
}

// Rewrite a log whole (a trim, a compaction): `change` is given the file's text and returns the new
// text, or null to leave the file as it is. No file: nothing to do. Returns whether it was rewritten.
// It throws when the lock can't be had, the file can't be read or the new one can't be written; the
// log is then as it was, and a caller that trims just tries again later.
//
// The lock keeps two rewrites apart. Appends take none, so one can land after the read: it is in the
// old file, which the rename is about to replace. So the old file is kept open, and what was added
// to it since the read is put after the new text (replaceCarrying). After the rename nobody new can
// open the old file, and an append that had it open already and writes later sees for itself that
// the file was replaced (appendLine). `change` should take no lock.
export function rewriteLog(path: string, change: (text: string) => string | null): boolean {
  try {
    return withFileLock(lockOf(path), () => {
      let old: number;
      try { old = openSync(path, "r"); } catch (err) { if (isMissing(err)) return false; throw new UnreadableFile(path, err); }
      try {
        let was: Buffer;
        try { was = readFileSync(old); } catch (err) { throw new UnreadableFile(path, err); }
        const next = change(was.toString("utf8"));
        if (next === null) return false;
        seam.read?.(path);
        replaceCarrying(path, old, was.length, next);
        return true;
      } finally { closeSync(old); }
    }, lockWait(path));
  } catch (err) {
    if (err instanceof LockNotTaken) throw new Error(`${err.why}, so ${path} wasn't rewritten: it's as it was.`, { cause: err });
    throw err;
  }
}

// Put `next` in place of the log at `path`, with everything that was added to the old file (open as
// `old`) past `from` after it, as it was written.
//
// Most of that is put into the new file before it's renamed into place, while nobody else can see
// it: the new text is written and synced, then whatever the old file has gained is added, looked
// for again, and so on until a look finds nothing. Only then the rename. What lands in the old
// file between that last look and the rename (microseconds) is added to the new file afterwards,
// where others are appending by now. Each such addition is everything the old file has gained, read
// to its size as it is and put down in one write: an append is one write of whole lines, so what's
// read is whole lines, and nothing another process appends can land inside it. (Carried in pieces,
// a line cut at a piece's end was closed off by the next process's append and lost.)
//
// Two things this leaves, both needing a line to land in those microseconds before the rename:
// - Such a line ends up after any line another append put in the new file in the microseconds after
//   the rename, though it was written first. Readers that take a key's last line (threads.store.ts)
//   could then take the older one. It would take one run's two lines written either side of the
//   rename, both within those few system calls, and a run's lines come from one process, an append
//   at a time. Going by each line's own time instead would be the worse trade: a clock set back
//   between a run's start and its end is likelier than that, and would leave the run looking unended.
// - If this process is killed right after the rename, before that line is carried, the line is gone:
//   its writer has returned. (Before the rename nothing is lost by a kill: the old file is the log.)
function replaceCarrying(path: string, old: number, from: number, next: string) {
  mustHaveRead(path);
  makeStateDir(dirname(path));
  // What the old file has gained since the last look, whole, or null.
  const gained = (): Buffer | null => {
    const size = fstatSync(old).size;
    if (size <= from) return null;
    const buf = Buffer.alloc(size - from);
    let got = 0;
    for (let n = 1; got < buf.length && n > 0; got += n) n = readSync(old, buf, got, buf.length - got, from + got);
    from += got;
    return got ? buf.subarray(0, got) : null;
  };
  // (The first of it starts a line of its own, if the new text doesn't end one.)
  let open = next.length > 0 && !next.endsWith("\n");
  const closed = (more: Buffer) => { const out = open ? Buffer.concat([Buffer.from("\n"), more]) : more; open = false; return out; };

  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "w", PRIVATE_FILE);
    writeAll(fd, next);
    fsyncSync(fd); // the new text is down for good; what's carried is as safe as any appended line
    // (A few looks at most: appends that never pause would keep this going, and the carry after the rename takes the rest.)
    for (let look = 0; look < 20; look++) {
      const more = gained();
      if (!more) break;
      writeAll(fd, closed(more));
    }
    closeSync(fd);
    fd = undefined;
    seam.copied?.(path);
    renameSync(tmp, path);
  } catch (err) {
    if (fd !== undefined) try { closeSync(fd); } catch { /* already closed */ }
    rmSync(tmp, { force: true });
    throw err;
  }
  seam.replaced?.(path);
  for (let more = gained(); more; more = gained()) {
    appendFileSync(path, closed(more), { mode: PRIVATE_FILE });
    seam.carried?.(path);
  }
}

// For tests of two processes at one file: each is called at its point, so a test can hold a process
// there while the other acts. opened: an append has the file open and hasn't written. appended: it
// has written and hasn't looked at what's at the path. read: a rewrite has read the file and made
// the new text. copied: the new file is written, with all the old one had gained at the last look,
// and isn't renamed yet. replaced: it has renamed the new file into place and hasn't looked at the
// old one again. carried: it has just added to the new file something the old one gained late.
// locked: a change has the file's lock and hasn't read anything under it. waiting: the lock is
// another process's, and this one is about to wait for it. wait: how long it waits, in place of
// SHARED_WAIT_MS, so a test's second process waits for as long as the first is held.
type Point = (path: string) => void;
type Seam = { opened?: Point; appended?: Point; read?: Point; copied?: Point; replaced?: Point; carried?: Point; locked?: Point; waiting?: Point; wait?: number };
let seam: Seam = {};
const lockWait = (path: string) => ({ wait: seam.wait ?? SHARED_WAIT_MS, waiting: seam.waiting && (() => seam.waiting?.(path)) });
export function setSharedFileSeamForTests(s: Seam | null) { seam = s ?? {}; }

// An outpost made before state was private has a 0755 camp/ full of 0644 files. Taking group and
// other off the folder itself is what matters: nobody else can then reach anything inside it, at
// any depth. Its own entries lose them too, so a file stays private if it's ever moved out. A
// symlink is never followed (it may point into a linked repository) and nothing deeper is walked,
// so this is one folder's listing, and only on the first start after the change: once the folder
// is 0700 it's one lstat. A mode already stricter is kept (& ~0o077 only takes bits away).
// Returns whether anything was changed.
export function tightenStateFolder(dir: string): boolean {
  let st;
  try { st = lstatSync(dir); } catch { return false; } // no camp/ yet: what's made from now on is private
  if (!st.isDirectory() || (st.mode & 0o077) === 0) return false;
  const tighten = (path: string, mode: number) => { try { chmodSync(path, mode & 0o7777 & ~0o077); } catch { /* not ours: leave it */ } };
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* unreadable: the folder itself is still tightened */ }
  for (const name of names) {
    const path = join(dir, name);
    let s;
    try { s = lstatSync(path); } catch { continue; }
    if (s.isSymbolicLink() || (s.mode & 0o077) === 0) continue;
    if (s.isFile() || s.isDirectory()) tighten(path, s.mode);
  }
  tighten(dir, st.mode); // last, so a stop part-way leaves it to be done again next start
  return true;
}
