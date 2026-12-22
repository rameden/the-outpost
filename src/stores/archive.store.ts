// The archive: where the camp's records go when the working copy lets go of them. The feed is
// cut in half when it gets big, a crew member keeps its newest few hundred transcripts, long tool
// output is swept after a week. All of that used to be deleted; now it is gzipped into
// camp/archive/<kind>/ first, so a run from months ago can still be read back, replayed or
// learned from. It's cold storage, and it only grows (archiveSize says how big it is; delete what
// you don't want by hand). The clean-ups read it, to know what an old run still refers to: with the
// feed's gone, uploads from the conversations it covered are kept, since nothing says whose they are
// (uploadrefs.service.ts).
//
// Nothing in here throws. A log that's cut back goes through trimLog, which drops nothing
// until its archive is down: if the archive can't be written the lines stay in the log, it says so
// once, and tries again later. Any other caller that must not lose data checks for null and skips
// its delete.
//
// Text is redacted on the way in (redact.ts): what's kept for years mustn't hold a key that passed
// through a run. A file that isn't text is kept as it is.
//
// No imports from the rest of the camp but atomic.ts and redact.ts, so anything can use it.
// (errlog.store.ts asks to be told of a trim that couldn't be made, so it's on file as well.)

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, cpSync } from "node:fs";
import { basename, dirname, posix } from "node:path";
import { gzipSync } from "node:zlib";
import { rewriteLog, writeAtomic } from "../utils/atomic.js";
import { cutTo, ownCount, type Carried } from "../utils/carried.js";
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
  try { return putText(kind, name, text, ext, now); } catch { return null; }
}
function putText(kind: string, name: string, text: string, ext = "jsonl", now = Date.now()): string {
  const dir = join(ARCHIVE_DIR, safe(kind));
  mkdirSync(dir, { recursive: true });
  const path = free(join(dir, `${safe(name)}-${stamp(now)}.${ext}.gz`));
  writeAtomic(path, gzipSync(redact(text)));
  return path;
}

// ---------- Cutting a log back ----------

// Which of a log's lines (oldest first) stay and which go to the archive, or null to leave it alone.
// It's asked under the log's lock, of the file as it is then: another process may have cut it back
// while this one waited, so the test for "too big" belongs in here, not before the call.
export type Cut = (lines: string[], bytes: number) => { keep: string[]; drop: string[] } | null;
// Past maxBytes: the newer half stays.
export const halfOver = (maxBytes: number): Cut => (lines, bytes) => {
  const keep = Math.ceil(lines.length / 2);
  return bytes > maxBytes && keep < lines.length ? { keep: lines.slice(-keep), drop: lines.slice(0, lines.length - keep) } : null;
};
// Past max + slack lines: the newest max stay. (The slack is so it isn't rewritten on every line.)
export const newestOver = (max: number, slack = 0): Cut => (lines) =>
  lines.length > max + slack ? { keep: lines.slice(-max), drop: lines.slice(0, lines.length - max) } : null;

// For a log of uses (carried.ts): the newest stay, with the first line the log ever had and the
// last line about each thing the newest don't name, marked carried, so "last used" outlives a cut.
// most: how many of the log's own lines stay, given how many it has (carried ones aren't counted)
// and its size, or null to leave it alone. A line that can't be read names nothing to carry: it
// goes to the archive with what's dropped. The lines that stay as they are aren't written afresh.
export const carriedOver = <T extends Carried>(most: (own: number, bytes: number) => number | null, keyOf: (l: T) => string, o: { days?: number } = {}): Cut => (lines, bytes) => {
  const all: T[] = [], torn: string[] = [], raw = new Map<T, string>();
  for (const line of lines) {
    let v: unknown;
    try { v = JSON.parse(line); } catch { v = null; }
    if (v && typeof v === "object" && !Array.isArray(v)) { all.push(v as T); raw.set(v as T, line); } else torn.push(line);
  }
  const keep = most(ownCount(all), bytes);
  if (keep === null) return null;
  const { kept, dropped } = cutTo(all, keep, keyOf, o);
  return { keep: kept.map((l) => raw.get(l) ?? JSON.stringify(l)), drop: [...torn, ...dropped.map((l) => raw.get(l) ?? JSON.stringify(l))] };
};

const RETRY_MS = 10 * 60_000; // a trim that couldn't be made isn't tried on every line after it
const notBefore = new Map<string, number>();
const told = new Set<string>();
let tell = (what: string, err: unknown) => console.error(`⚠️  ${what}: ${(err as Error)?.message ?? err}`);
export function tellTrimTroubleWith(fn: typeof tell) { tell = fn; }
export function forgetTrimTroubleForTests() { notBefore.clear(); told.clear(); }

// Cut a log back, with what's let go archived first (camp/archive/<kind>/<name>-<time>.jsonl.gz;
// kind null: let go for good, for a log nobody would read back). The file is read, cut and written
// under its lock (rewriteLog), so two processes trimming at once don't each halve it and a line
// added meanwhile isn't lost. Nothing is dropped until its archive is down: if that can't be
// written, or the lock can't be had, or the new file can't be written, the log is left as it is,
// whole. That's said once (until a trim works again), and the next try waits ten minutes: the
// stores ask after every line they add. asked: you asked for this trim yourself, so it's tried now
// whatever went before. Returns whether it was cut. Never throws.
export function trimLog(path: string, kind: string | null, cut: Cut, opts: { name?: string; asked?: boolean } = {}): boolean {
  const at = `${process.cwd()}|${path}`;
  if (!opts.asked && (notBefore.get(at) ?? 0) > performance.now()) return false;
  try {
    const done = rewriteLog(path, (text) => {
      const part = cut(text.split("\n").filter(Boolean), Buffer.byteLength(text));
      if (!part || !part.drop.length) return null;
      if (kind !== null) putText(kind, opts.name ?? kind, part.drop.join("\n") + "\n");
      return part.keep.length ? part.keep.join("\n") + "\n" : "";
    });
    notBefore.delete(at);
    told.delete(at);
    return done;
  } catch (err) {
    notBefore.set(at, performance.now() + RETRY_MS);
    if (!told.has(at)) {
      told.add(at);
      try { tell(`${path} wasn't cut back, and its older lines are kept where they are (it's tried again in ten minutes)`, err); } catch { /* never throws */ }
    }
    return false;
  }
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
