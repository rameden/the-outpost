// The code tags: what each source file defines and what names it uses, as tree-sitter finds
// them (services/code/tags.service.ts), kept so a file is parsed once and not on every search.
//
// It is derived, never the record. One SQLite file per linked folder (or the outpost's own),
// camp/cache/code/<link>-<hash>.db, where the hash names the repository (its shared .git folder,
// so every worktree of one repository shares one file). It can be deleted at any time: it's
// filled again from the files the next time something asks.
//
// Tags are kept under the file's git blob SHA, not its path: two worktrees with the same file,
// or a file that moves, are parsed once, and a file that changes gets a new SHA and is parsed
// again while the rest are left alone. A row per path says which SHA it had when last looked at,
// with its size and time, so a file that hasn't changed isn't even read.
//
// Rows are kept by absolute path, so a worktree's rows sit in its repository's file beside the
// checkout's. When the worktree goes they're dropped (dropRange, from code/codecache.service.ts,
// which also sweeps what was left by worktrees removed some other way), and the file is vacuumed
// in a worker thread once enough of it is free (vacuumFile).
//
// A file whose reading was given up has a row too, so it isn't tried on every search: only again
// when it changes, or a week later, in case it was the machine that was slow and not the file.
//
// A file made with another engine (other queries, another grammar) or another layout is started
// again, as is one that's damaged. Without node:sqlite (Node before 22.13) the same is kept in
// memory for as long as the server runs.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

import { existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { DatabaseSync } from "node:sqlite";
import { campDir } from "../config/paths.js";

const LAYOUT = 1; // raise it when the tables change: an older file is made again

export type Stamp = { size: number; mtime: number; sha: string };
// line, col: where the name is (1-based line, 0-based column). endLine and depth: the whole
// definition's last line and how many definitions it sits inside (0 for references).
export type StoredTag = { name: string; kind: string; def: boolean; line: number; col: number; endLine: number; depth: number };
export type TagRow = StoredTag & { path: string };
// Paths from lo to hi, inclusive: one file (lo = hi), or everything under a folder.
export type PathRange = { lo: string; hi: string };
export type Found = { rows: TagRow[]; total: number };
export type DefQuery = { name?: string; like?: string; kind?: string; limit: number };

export interface CodeTags {
  readonly file: string; // the database's path, or "" when it's kept in memory
  stamps(range: PathRange): Map<string, Stamp>;
  hasBlob(sha: string): boolean; // false too for one given up so long ago that it's due another try
  putBlob(sha: string, lang: string, tags: StoredTag[] | null): void; // null: reading it was given up, so it has none (tags it already has stay)
  slow(range: PathRange): string[]; // the paths whose content was given up
  setFile(path: string, stamp: Stamp): void;
  dropFiles(paths: string[]): void;
  dropRange(range: PathRange): number; // drops the path rows in range; how many went
  paths(): Iterable<string>; // every path row, in order (the sweep's look through them)
  pages(): { bytes: number; free: number }; // the file's size and how much of it is free pages (0 in memory)
  batch<T>(fn: () => T): T;
  prune(): number; // drops tags no path has any more; how many blobs went
  defs(range: PathRange, q: DefQuery): Found;
  refs(range: PathRange, name: string, limit: number): Found;
  ofFile(path: string): StoredTag[] | null;
  close(): void;
}

export const codeCacheDir = (): string => campDir("cache", "code");
/** A link's name as its files spell it. */
export const codeTagsName = (link: string): string => link.replace(/[^\w.-]+/g, "_").slice(0, 60) || "outpost";
export const codeTagsPath = (link: string, hash: string): string => resolve(codeCacheDir(), `${codeTagsName(link)}-${hash}.db`);

type Sqlite = { DatabaseSync: new (path: string) => DatabaseSync };
let sqlite: Sqlite | null | undefined;
function driver(): Sqlite | null {
  if (sqlite !== undefined) return sqlite;
  sqlite = null;
  if (process.env.CAMP_CODE_INDEX === "memory") return sqlite;
  try {
    const mod = (process as any).getBuiltinModule?.("node:sqlite") as Sqlite | undefined;
    if (mod?.DatabaseSync) sqlite = mod;
  } catch { /* no sqlite here: kept in memory */ }
  return sqlite;
}
// For tests: forget which store was picked, so CAMP_CODE_INDEX is read again, and close what's open.
export function resetCodeTags() {
  for (const s of open.values()) s.close();
  open.clear();
  sqlite = undefined;
}

const open = new Map<string, CodeTags>();

/** Whether the tags are kept on disk here (else in memory, for as long as the server runs). */
export const codeTagsOnDisk = (): boolean => !!driver();
/** The stores open in this process. */
export const openCodeTagStores = (): CodeTags[] => [...open.values()];
/** Closes a file's store, if it's open, so the file can be deleted. */
export function closeCodeTags(file: string): void {
  const s = open.get(file);
  if (s) { s.close(); open.delete(file); }
}

// The store for one linked folder. engine: a stamp of the parser and queries that made the tags.
export function openCodeTags(link: string, hash: string, engine: string): CodeTags {
  const file = codeTagsPath(link, hash);
  const had = open.get(file);
  if (had && (!had.file || existsSync(had.file))) return had;
  had?.close();
  const d = driver();
  const store = d ? sqliteStore(d, file, engine) : memoryStore();
  open.set(file, store);
  return store;
}

// ---------- SQLite ----------
const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL, sha TEXT NOT NULL);
CREATE INDEX files_sha ON files(sha);
CREATE TABLE blobs(id INTEGER PRIMARY KEY, sha TEXT NOT NULL UNIQUE, lang TEXT NOT NULL, ntags INTEGER NOT NULL);
CREATE TABLE tags(name TEXT NOT NULL, def INTEGER NOT NULL, blob INTEGER NOT NULL, line INTEGER NOT NULL, col INTEGER NOT NULL,
  kind TEXT NOT NULL, end_line INTEGER NOT NULL, depth INTEGER NOT NULL,
  PRIMARY KEY(name, def, blob, line, col)) WITHOUT ROWID;
CREATE INDEX tags_blob ON tags(blob);
`;
// (Tags are kept in name order, with a blob's number rather than its SHA: a repository has a
// few hundred tags per file, so what each row repeats is what the file's size is made of.)
// blobs.ntags of a file whose reading was given up is below 0: minus the second it was given up.
const givenUpNow = (): number => -Math.floor(Date.now() / 1000);
/** How long a file that was given up is left alone before it's tried again. */
export const RETRY_GIVEN_UP_MS = 7 * 24 * 3_600_000;
// Given up long enough ago to try again: ntags between this and 0.
const lapsed = (): number => givenUpNow() + RETRY_GIVEN_UP_MS / 1000;
const DAMAGED = /malformed|corrupt|not a database|no such table|no such column|disk image/i;

function sqliteStore(d: Sqlite, file: string, engine: string): CodeTags {
  const removeFiles = () => { for (const tail of ["", "-wal", "-shm", "-journal"]) rmSync(file + tail, { force: true }); };
  const make = (): DatabaseSync => {
    mkdirSync(resolve(file, ".."), { recursive: true });
    const db = new d.DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout = 4000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = 4194304;");
      const version = (db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0;
      const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as any).n;
      if (version === LAYOUT && tables === 4) {
        const made = (db.prepare("SELECT value FROM meta WHERE key = 'engine'").get() as any)?.value;
        if (made === engine) return db;
        throw new Error("another engine");
      }
      if (tables || version) throw new Error("another layout");
      db.exec(`BEGIN IMMEDIATE; ${SCHEMA} PRAGMA user_version = ${LAYOUT}; COMMIT;`);
      db.prepare("INSERT INTO meta(key, value) VALUES ('engine', ?)").run(engine);
      return db;
    } catch (err) { try { db.close(); } catch { /* */ } throw err; }
  };
  let db: DatabaseSync;
  try { db = make(); } catch { removeFiles(); db = make(); } // it's only a cache: made again

  // Run something; if the file turns out to be damaged (or was deleted under us), start again once.
  const guard = <T>(fn: () => T): T => {
    try {
      if (!existsSync(file)) throw new Error("not a database: deleted");
      return fn();
    } catch (err: any) {
      if (!DAMAGED.test(String(err?.message ?? err))) throw err;
      try { db.close(); } catch { /* */ }
      removeFiles();
      db = make();
      return fn();
    }
  };
  let depth = 0;
  const rowOf = (r: any): TagRow => ({ path: r.path, name: r.name, kind: r.kind, def: !!r.def, line: r.line, col: r.col, endLine: r.end_line, depth: r.depth });
  const JOIN = "FROM tags t JOIN blobs b ON b.id = t.blob JOIN files f ON f.sha = b.sha";
  const IN = "f.path BETWEEN ? AND ?";

  return {
    file,
    stamps: (range) => guard(() => {
      const out = new Map<string, Stamp>();
      for (const r of db.prepare(`SELECT path, size, mtime, sha FROM files f WHERE ${IN}`).all(range.lo, range.hi) as any[]) out.set(r.path, { size: r.size, mtime: r.mtime, sha: r.sha });
      // One that's due another try is as good as never looked at.
      const due = db.prepare(`SELECT path FROM files f WHERE ${IN} AND sha IN (SELECT sha FROM blobs WHERE ntags < 0 AND ntags > ?)`).all(range.lo, range.hi, lapsed()) as any[];
      for (const r of due) out.set(r.path, { size: 0, mtime: 0, sha: "" });
      return out;
    }),
    hasBlob: (sha) => guard(() => !!db.prepare("SELECT 1 FROM blobs WHERE sha = ? AND (ntags >= 0 OR ntags <= ?)").get(sha, lapsed())),
    putBlob: (sha, lang, tags) => guard(() => {
      const had = db.prepare("SELECT id, ntags FROM blobs WHERE sha = ?").get(sha) as any;
      if (had && !tags && had.ntags >= 0) return; // another writer could read it
      const ntags = tags?.length ?? givenUpNow();
      if (had) {
        db.prepare("DELETE FROM tags WHERE blob = ?").run(had.id);
        db.prepare("UPDATE blobs SET ntags = ? WHERE id = ?").run(ntags, had.id);
      }
      const id = had ? had.id : Number(db.prepare("INSERT INTO blobs(sha, lang, ntags) VALUES (?, ?, ?)").run(sha, lang, ntags).lastInsertRowid);
      const add = db.prepare("INSERT OR IGNORE INTO tags(name, def, blob, line, col, kind, end_line, depth) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      for (const t of tags ?? []) add.run(t.name, t.def ? 1 : 0, id, t.line, t.col, t.kind, t.endLine, t.depth);
    }),
    slow: (range) => guard(() => (db.prepare(`SELECT path FROM files f WHERE ${IN} AND sha IN (SELECT sha FROM blobs WHERE ntags < 0) ORDER BY path`).all(range.lo, range.hi) as any[]).map((r) => r.path)),
    setFile: (path, s) => guard(() => { db.prepare("INSERT OR REPLACE INTO files(path, size, mtime, sha) VALUES (?, ?, ?, ?)").run(path, s.size, s.mtime, s.sha); }),
    dropFiles: (paths) => guard(() => { const del = db.prepare("DELETE FROM files WHERE path = ?"); for (const p of paths) del.run(p); }),
    dropRange: (range) => guard(() => Number(db.prepare(`DELETE FROM files WHERE path BETWEEN ? AND ?`).run(range.lo, range.hi).changes)),
    paths: () => {
      const rows = guard(() => db.prepare("SELECT path FROM files ORDER BY path").iterate()) as IterableIterator<any>;
      return (function* () { for (const r of rows) yield r.path as string; })();
    },
    pages: () => guard(() => {
      const n = (k: string) => Number((db.prepare(`PRAGMA ${k}`).get() as any)?.[k] ?? 0);
      const size = n("page_size");
      return { bytes: n("page_count") * size, free: n("freelist_count") * size };
    }),
    batch: (fn) => {
      if (depth) return fn();
      return guard(() => {
        db.exec("BEGIN IMMEDIATE");
        depth++;
        try { const out = fn(); db.exec("COMMIT"); return out; }
        catch (err) { try { db.exec("ROLLBACK"); } catch { /* nothing open */ } throw err; }
        finally { depth--; }
      });
    },
    prune: () => guard(() => {
      const gone = (db.prepare("SELECT id FROM blobs WHERE sha NOT IN (SELECT sha FROM files)").all() as any[]).map((r) => r.id as number);
      if (!gone.length) return 0;
      const delTags = db.prepare("DELETE FROM tags WHERE blob = ?"), delBlob = db.prepare("DELETE FROM blobs WHERE id = ?");
      for (const id of gone) { delTags.run(id); delBlob.run(id); }
      return gone.length;
    }),
    defs: (range, q) => guard(() => {
      const where = [`t.def = 1`, IN];
      const args: (string | number)[] = [range.lo, range.hi];
      if (q.name) { where.push("t.name = ?"); args.push(q.name); }
      const like = q.like ? `%${q.like.replace(/[\\%_]/g, "\\$&")}%` : "";
      if (like) { where.push("t.name LIKE ? ESCAPE '\\'"); args.push(like); }
      if (q.kind) { where.push("t.kind = ?"); args.push(q.kind); }
      const w = where.join(" AND ");
      const order = q.like
        ? "ORDER BY (t.name = ?) DESC, (t.name LIKE ? ESCAPE '\\') DESC, length(t.name), f.path, t.line"
        : "ORDER BY f.path, t.line";
      const orderArgs = q.like ? [q.like, `${q.like.replace(/[\\%_]/g, "\\$&")}%`] : [];
      const rows = (db.prepare(`SELECT f.path, t.* ${JOIN} WHERE ${w} ${order} LIMIT ?`).all(...args, ...orderArgs, q.limit) as any[]).map(rowOf);
      const total = (db.prepare(`SELECT count(*) AS n ${JOIN} WHERE ${w}`).get(...args) as any).n;
      return { rows, total };
    }),
    refs: (range, name, limit) => guard(() => {
      const w = `t.def = 0 AND t.name = ? AND ${IN}`;
      const rows = (db.prepare(`SELECT f.path, t.* ${JOIN} WHERE ${w} ORDER BY f.path, t.line, t.col LIMIT ?`).all(name, range.lo, range.hi, limit) as any[]).map(rowOf);
      const total = (db.prepare(`SELECT count(*) AS n ${JOIN} WHERE ${w}`).get(name, range.lo, range.hi) as any).n;
      return { rows, total };
    }),
    ofFile: (path) => guard(() => {
      const f = db.prepare("SELECT b.id FROM files f JOIN blobs b ON b.sha = f.sha WHERE f.path = ?").get(path) as any;
      if (!f) return null;
      return (db.prepare("SELECT ? AS path, * FROM tags WHERE blob = ? ORDER BY line, col").all(path, f.id) as any[]).map(rowOf);
    }),
    close: () => { try { db.close(); } catch { /* already closed */ } },
  };
}

// ---------- In memory (no node:sqlite) ----------
function memoryStore(): CodeTags {
  const files = new Map<string, Stamp>();
  const blobs = new Map<string, StoredTag[] | number>(); // a number: given up, at that time
  const tagsOf = (sha: string): StoredTag[] => { const b = blobs.get(sha); return Array.isArray(b) ? b : []; };
  const due = (sha: string): boolean => { const b = blobs.get(sha); return typeof b === "number" && Date.now() - b > RETRY_GIVEN_UP_MS; };
  const inRange = (p: string, r: PathRange) => p >= r.lo && p <= r.hi;
  const all = (range: PathRange, keep: (t: StoredTag) => boolean): TagRow[] => {
    const out: TagRow[] = [];
    for (const [path, s] of files) {
      if (!inRange(path, range)) continue;
      for (const t of tagsOf(s.sha)) if (keep(t)) out.push({ ...t, path });
    }
    return out;
  };
  const byPlace = (a: TagRow, b: TagRow) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || a.col - b.col);
  return {
    file: "",
    stamps: (range) => new Map([...files].filter(([p]) => inRange(p, range)).map(([p, s]) => [p, due(s.sha) ? { size: 0, mtime: 0, sha: "" } : s])),
    hasBlob: (sha) => blobs.has(sha) && !due(sha),
    putBlob: (sha, _lang, tags) => { if (tags || !Array.isArray(blobs.get(sha))) blobs.set(sha, tags ?? Date.now()); },
    slow: (range) => [...files].filter(([p, s]) => inRange(p, range) && typeof blobs.get(s.sha) === "number").map(([p]) => p).sort(),
    setFile: (path, s) => { files.set(path, s); },
    dropFiles: (paths) => { for (const p of paths) files.delete(p); },
    dropRange: (range) => { let n = 0; for (const p of [...files.keys()]) if (inRange(p, range)) { files.delete(p); n++; } return n; },
    paths: () => [...files.keys()].sort(),
    pages: () => ({ bytes: 0, free: 0 }),
    batch: (fn) => fn(),
    prune: () => {
      const used = new Set([...files.values()].map((s) => s.sha));
      let n = 0;
      for (const sha of blobs.keys()) if (!used.has(sha)) { blobs.delete(sha); n++; }
      return n;
    },
    defs: (range, q) => {
      const like = q.like?.toLowerCase();
      const rows = all(range, (t) => t.def && (!q.name || t.name === q.name) && (!like || t.name.toLowerCase().includes(like)) && (!q.kind || t.kind === q.kind));
      if (like) {
        const rank = (t: TagRow) => (t.name === q.like ? 0 : t.name.toLowerCase().startsWith(like) ? 1 : 2);
        rows.sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || byPlace(a, b));
      } else rows.sort(byPlace);
      return { rows: rows.slice(0, q.limit), total: rows.length };
    },
    refs: (range, name, limit) => {
      const rows = all(range, (t) => !t.def && t.name === name).sort(byPlace);
      return { rows: rows.slice(0, limit), total: rows.length };
    },
    ofFile: (path) => {
      const s = files.get(path);
      return s ? [...tagsOf(s.sha)].sort((a, b) => a.line - b.line || a.col - b.col) : null;
    },
    close: () => {},
  };
}

// ---------- Vacuum ----------
// Deleted rows leave free pages that later rows reuse, but the file never shrinks by itself. A
// VACUUM rewrites it, which on a file of a hundred MB or more takes a second or two: so it runs on a
// connection of its own in a worker thread, and the server goes on answering meanwhile. One that
// can't get the file (another connection writing for longer than the timeout) just doesn't happen
// this time. Plain JavaScript, so the worker needs no loader.
const VACUUM_JS = `
const { workerData, parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
let db;
try {
  db = new DatabaseSync(workerData.file);
  db.exec("PRAGMA busy_timeout = 10000; VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
  parentPort.postMessage(true);
} catch (e) { parentPort.postMessage(String((e && e.message) || e)); }
finally { try { db && db.close(); } catch {} }
`;
/** Rewrites a cache file without its free pages, off the main thread. Whether it was done. */
export function vacuumFile(file: string): Promise<boolean> {
  return new Promise((done) => {
    if (!existsSync(file) || !driver()) return done(false);
    let ok = false, w: Worker;
    try { w = new Worker(VACUUM_JS, { eval: true, workerData: { file } }); } catch { return done(false); }
    w.on("message", (m) => { ok = m === true; });
    w.on("error", () => done(false));
    w.on("exit", () => done(ok));
  });
}
