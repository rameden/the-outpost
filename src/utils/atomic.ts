// Writing the camp's state files so a crash can't leave one half-written.
//
// writeFileSync straight over the live file empties it first: if the process dies (or the disk
// fills) part-way, what's left is a torn file, and the next read falls back to defaults and
// then saves those over it. Here the new contents go to a temp file beside the real one, are
// flushed to disk, and are renamed into place: a reader sees the old file or the new one, never
// a piece of either.
//
// No imports from the rest of the camp, so anything can use it without import cycles.
//
// State is the outpost's owner's alone: the feed, threads, memory and notes say what you've been
// working on, so a file made here is 0600 and a folder 0700, not readable by another account on
// the machine. Everything that reads them (the server, the terminal, the crew's sandboxed commands,
// the star chart reading camp/.token, the Linux box's systemd user service) runs as that owner.
// The process's umask is left alone: the crew's commands inherit it, and the files they write in
// a linked repository must keep the modes that repository expects.

import { appendFileSync, chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export const PRIVATE_FILE = 0o600;
export const PRIVATE_DIR = 0o700;

// A state folder, and any missing above it, made 0700. One that's already there keeps its mode.
export function makeStateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: PRIVATE_DIR });
}

export function writeAtomic(path: string, text: string | Buffer, opts: { mode?: number } = {}) {
  makeStateDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "w", opts.mode ?? PRIVATE_FILE);
    writeSync(fd, text as any);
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

// A state file that's there but can't be parsed (a hand-edit typo, or damage from before writes
// were atomic). The caller carries on with its defaults, and its next save would replace the
// file: so a copy is set aside first, once per damaged version, and the terminal says where.
const setAside = new Map<string, string>(); // path → "<mtime>:<size>" of the copy already made
function keepDamaged(path: string, why: unknown) {
  try {
    const st = statSync(path);
    const key = `${st.mtimeMs}:${st.size}`;
    const at = `${process.cwd()}|${path}`;
    if (setAside.get(at) === key) return;
    setAside.set(at, key);
    const copy = `${path}.damaged-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    copyFileSync(path, copy);
    console.error(`⚠️  ${path} couldn't be read (${(why as Error)?.message ?? why}). Carrying on with defaults; the file as it was is kept at ${copy}.`);
  } catch { /* it went away meanwhile: nothing to keep */ }
}

// Read a JSON state file. Missing: the fallback. Unreadable: the fallback, with the damaged file kept aside.
export function readJsonFile<T>(path: string, fallback: T): T | unknown {
  if (!existsSync(path)) return fallback;
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return fallback; }
  try {
    return JSON.parse(text);
  } catch (err) {
    keepDamaged(path, err);
    return fallback;
  }
}

// Read a log of one JSON value per line (feed, threads, quest log…), oldest first. No file: no
// lines. A blank line, or one that can't be parsed (torn by a crash mid-append), is skipped.
export function readJsonl<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  const out: T[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try { out.push(JSON.parse(line) as T); } catch { /* a torn line */ }
  }
  return out;
}

// Append one line to a log (feed, threads, quest log). If the camp died mid-append, the file ends
// without a newline and the next line would run into the torn one, losing both: so the first
// append to each file in this process checks the last byte and closes the line off first. An append
// that fails (a full disk) may have written part of its line: the next one checks again.
const checked = new Set<string>();
export function appendLine(path: string, line: string) {
  const at = `${process.cwd()}|${path}`;
  let lead = "";
  if (!checked.has(at)) {
    checked.add(at);
    try {
      const size = statSync(path).size;
      if (size > 0) {
        const fd = openSync(path, "r");
        try {
          const last = Buffer.alloc(1);
          readSync(fd, last, 0, 1, size - 1);
          if (last[0] !== 10) lead = "\n";
        } finally { closeSync(fd); }
      }
    } catch { /* no file yet */ }
  }
  makeStateDir(dirname(path));
  try {
    appendFileSync(path, lead + line + "\n", { mode: PRIVATE_FILE }); // the mode is used only when the file is new
  } catch (err) {
    checked.delete(at);
    throw err;
  }
}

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
