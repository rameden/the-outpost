// The archive: where the camp's records go when the working copy lets go of them. The feed is
// cut in half when it gets big, a crew member keeps its newest few hundred transcripts, long tool
// output is swept after a week. All of that used to be deleted; now it is gzipped into
// camp/archive/<kind>/ first, so a run from months ago can still be read back, replayed or
// learned from. Nothing here is read by the running camp: it's cold storage, and it only grows
// (archiveSize says how big it is; delete what you don't want by hand).
//
// Nothing in here throws: failing to archive must never stop the trim that called it. A caller
// that must not lose data checks for null and skips its delete.
//
// Text is redacted on the way in (redact.ts): what's kept for years mustn't hold a key that passed
// through a run. A file that isn't text is kept as it is.
//
// No imports from the rest of the camp but atomic.ts and redact.ts, so anything can use it.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, cpSync } from "node:fs";
import { basename, dirname, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { writeAtomic } from "../utils/atomic.js";
import { redact } from "../utils/redact.js";
import { campDir } from "../config/paths.js";

export const ARCHIVE_DIR = campDir("archive");
// Where something went is written into the camp's records, so it reads the same on every system.
const join = posix.join;

const safe = (s: string) => s.replace(/[^\w.@+-]+/g, "_").replace(/^\.+/, "_").slice(0, 160) || "item";
const stamp = (now = Date.now()) => new Date(now).toISOString().replace(/[:.]/g, "-");

// A name that isn't taken yet in that folder (two trims in the same millisecond, a file archived twice).
function free(path: string): string {
  if (!existsSync(path)) return path;
  const dot = basename(path).indexOf(".");
  const dir = dirname(path), name = basename(path);
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 2; i < 1000; i++) {
    const next = join(dir, `${stem}-${i}${ext}`);
    if (!existsSync(next)) return next;
  }
  return join(dir, `${stem}-${Date.now().toString(36)}${ext}`);
}

// A file's bytes with credentials taken out. Not text (a NUL byte near its start): as it is.
function clean(buf: Buffer): Buffer {
  if (buf.subarray(0, 8_000).includes(0)) return buf;
  const text = buf.toString("utf8");
  const out = redact(text);
  return out === text ? buf : Buffer.from(out, "utf8");
}

// Keep text that is about to be dropped (the older half of a log). Returns where it went, or null.
// `name` has no extension: it's saved as <name>-<time>.<ext>.gz.
export function archiveText(kind: string, name: string, text: string, ext = "jsonl", now = Date.now()): string | null {
  if (!text) return null;
  try {
    const dir = join(ARCHIVE_DIR, safe(kind));
    mkdirSync(dir, { recursive: true });
    const path = free(join(dir, `${safe(name)}-${stamp(now)}.${ext}.gz`));
    writeAtomic(path, gzipSync(redact(text)));
    return path;
  } catch { return null; }
}

// Move one file into the archive, gzipped, and remove the original. Returns where it went; null
// (and the original left alone) when it couldn't be archived. `under` is a folder inside the kind
// (a crew member's id, a month).
export function archiveFile(kind: string, path: string, under = ""): string | null {
  try {
    const dir = join(ARCHIVE_DIR, safe(kind), ...(under ? under.split("/").map(safe) : []));
    mkdirSync(dir, { recursive: true });
    const to = free(join(dir, `${safe(basename(path))}.gz`));
    writeAtomic(to, gzipSync(clean(readFileSync(path))));
    rmSync(path, { force: true });
    return to;
  } catch { return null; }
}

// Move a whole folder into the archive as it is (a run's checkpoint: many small files that are
// already compact). Returns where it went, or null with the original left alone.
export function archiveDir(kind: string, path: string, under = ""): string | null {
  try {
    const dir = join(ARCHIVE_DIR, safe(kind), ...(under ? under.split("/").map(safe) : []));
    mkdirSync(dir, { recursive: true });
    const to = free(join(dir, safe(basename(path))));
    try { renameSync(path, to); }
    catch { cpSync(path, to, { recursive: true }); rmSync(path, { recursive: true, force: true }); } // another disk
    return to;
  } catch { return null; }
}

// How much the archive holds, by kind. For the usage page and the weekly review.
export function archiveSize(): { files: number; bytes: number; kinds: Record<string, { files: number; bytes: number }> } {
  const total = { files: 0, bytes: 0, kinds: {} as Record<string, { files: number; bytes: number }> };
  const walk = (dir: string, into: { files: number; bytes: number }) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        if (st.isDirectory()) walk(path, into);
        else { into.files++; into.bytes += st.size; }
      } catch { /* gone meanwhile */ }
    }
  };
  let kinds: string[];
  try { kinds = readdirSync(ARCHIVE_DIR); } catch { return total; }
  for (const kind of kinds) {
    const k = { files: 0, bytes: 0 };
    walk(join(ARCHIVE_DIR, kind), k);
    total.kinds[kind] = k;
    total.files += k.files;
    total.bytes += k.bytes;
  }
  return total;
}
