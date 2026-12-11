// The code vectors: what each definition in a linked folder means, as numbers, so the repo map can
// find the definitions a task describes without naming them (services/code/codemeaning.service.ts).
//
// It is derived, never the record, like the code tags it sits beside: one SQLite file next to a
// folder's tags file (camp/cache/code/<link>-<hash>.meaning.db), deleted at any time and filled
// again. Vectors are kept under the blob SHA of the file their definitions are in, so a file that
// hasn't changed is never embedded again, and two worktrees with the same file share its rows. A
// blob with no definitions still gets a row in `blobs`, so it isn't looked at again either.
//
// Each vector is kept as 384 signed bytes and one scale (its largest component / 127): a quarter
// of the floats' size, and the cosine it gives is within about a hundredth of the float one's.
//
// A file made with another model, or by another line format (`made`), is started again. Without
// node:sqlite, or with CAMP_CODE_INDEX=memory (the evals), it's kept in memory.
//
// No imports from the rest of the camp.

import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";

const LAYOUT = 1;

export type DefVector = { name: string; line: number; scale: number; vec: Int8Array };

export interface CodeVectors {
  readonly file: string;                      // the database's path, or "" in memory
  has(sha: string): boolean;                  // this blob's definitions are embedded (maybe none)
  put(sha: string, rows: { name: string; line: number; vec: Float32Array }[]): void;
  of(sha: string): DefVector[];               // this blob's vectors (none if not embedded)
  keepOnly(shas: Set<string>): number;        // drops every blob not in shas; how many went
  size(): number;                             // the file's bytes on disk (0 in memory)
  close(): void;
}

/** A vector as signed bytes and a scale. */
export function quantize(v: Float32Array): { scale: number; vec: Int8Array } {
  let most = 0;
  for (const x of v) most = Math.max(most, Math.abs(x));
  const scale = most / 127 || 1, vec = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) vec[i] = Math.round(v[i] / scale);
  return { scale, vec };
}

/** The dot product of a float vector with a kept one (the cosine, for unit vectors). */
export function dotKept(q: Float32Array, d: DefVector): number {
  let s = 0;
  const v = d.vec;
  for (let i = 0; i < v.length; i++) s += q[i] * v[i];
  return s * d.scale;
}

const open = new Map<string, CodeVectors>();

/**
 * The vectors kept for one folder. key: names the folder when they're kept in memory (its root);
 * file: where they're kept on disk, and then the one store for every folder that shares the file
 * (a repository's worktrees), so there's one handle and one copy of its vectors, not one per
 * worktree. made: the model and line format.
 */
export function openCodeVectors(key: string, file: string, made: string): CodeVectors {
  const at = file && process.env.CAMP_CODE_INDEX !== "memory" ? `${file}|${made}` : `${key}|${file}|${made}`;
  const had = open.get(at);
  if (had && (!had.file || existsSync(had.file))) return had;
  had?.close();
  const sqlite = file && process.env.CAMP_CODE_INDEX !== "memory" ? driver() : null;
  let store: CodeVectors;
  try { store = sqlite ? sqliteStore(sqlite, file, made) : memoryStore(); } catch { store = memoryStore(); }
  open.set(at, store);
  return store;
}

/** Closes a store, or every store kept in a file, and forgets it (the file stays): no folder uses it any more, or the file is about to go. */
export function closeCodeVectors(store: CodeVectors | string): void {
  for (const [at, s] of open) if (s === store || (typeof store === "string" && s.file === store)) { s.close(); open.delete(at); }
}

/** For tests: close and forget every store. */
export function resetCodeVectors(): void {
  for (const s of open.values()) s.close();
  open.clear();
}

type Sqlite = { DatabaseSync: new (path: string) => DatabaseSync };
function driver(): Sqlite | null {
  try {
    const mod = (process as any).getBuiltinModule?.("node:sqlite") as Sqlite | undefined;
    return mod?.DatabaseSync ? mod : null;
  } catch { return null; }
}

function memoryStore(): CodeVectors {
  const held = new Map<string, DefVector[]>();
  return {
    file: "",
    has: (sha) => held.has(sha),
    put: (sha, rows) => { held.set(sha, rows.map((r) => ({ name: r.name, line: r.line, ...quantize(r.vec) }))); },
    of: (sha) => held.get(sha) ?? [],
    keepOnly: (shas) => { let n = 0; for (const k of [...held.keys()]) if (!shas.has(k)) { held.delete(k); n++; } return n; },
    size: () => 0,
    close: () => held.clear(),
  };
}

const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE blobs(sha TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE vecs(sha TEXT NOT NULL, line INTEGER NOT NULL, name TEXT NOT NULL, scale REAL NOT NULL, vec BLOB NOT NULL,
  PRIMARY KEY(sha, line, name)) WITHOUT ROWID;
`;

function sqliteStore(d: Sqlite, file: string, made: string): CodeVectors {
  const removeFiles = () => { for (const tail of ["", "-wal", "-shm", "-journal"]) rmSync(file + tail, { force: true }); };
  const make = (): DatabaseSync => {
    mkdirSync(resolve(file, ".."), { recursive: true });
    const db = new d.DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout = 4000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
      const version = (db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0;
      const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as any).n;
      if (version === LAYOUT && tables === 3) {
        if ((db.prepare("SELECT value FROM meta WHERE key = 'made'").get() as any)?.value === made) return db;
        throw new Error("another model");
      }
      if (tables || version) throw new Error("another layout");
      db.exec(`BEGIN IMMEDIATE; ${SCHEMA} PRAGMA user_version = ${LAYOUT}; COMMIT;`);
      db.prepare("INSERT INTO meta(key, value) VALUES ('made', ?)").run(made);
      return db;
    } catch (err) { try { db.close(); } catch { /* */ } throw err; }
  };
  let db: DatabaseSync;
  try { db = make(); } catch { removeFiles(); db = make(); } // only a cache: made again

  // Everything is read once and held: a repository's definitions are some thousands, a few MB.
  const held = new Map<string, DefVector[]>();
  for (const r of db.prepare("SELECT sha FROM blobs").all() as any[]) held.set(r.sha, []);
  for (const r of db.prepare("SELECT sha, line, name, scale, vec FROM vecs").all() as any[]) {
    const b = r.vec as Uint8Array;
    held.get(r.sha)?.push({ name: r.name, line: r.line, scale: r.scale, vec: new Int8Array(b.buffer, b.byteOffset, b.byteLength) });
  }
  const tx = <T>(fn: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try { const out = fn(); db.exec("COMMIT"); return out; } catch (err) { try { db.exec("ROLLBACK"); } catch { /* */ } throw err; }
  };

  return {
    file,
    has: (sha) => held.has(sha),
    put: (sha, rows) => {
      const kept = rows.map((r) => ({ name: r.name, line: r.line, ...quantize(r.vec) }));
      tx(() => {
        db.prepare("INSERT OR IGNORE INTO blobs(sha) VALUES (?)").run(sha);
        const ins = db.prepare("INSERT OR REPLACE INTO vecs(sha, line, name, scale, vec) VALUES (?, ?, ?, ?, ?)");
        for (const k of kept) ins.run(sha, k.line, k.name, k.scale, new Uint8Array(k.vec.buffer, k.vec.byteOffset, k.vec.byteLength));
      });
      held.set(sha, kept);
    },
    of: (sha) => held.get(sha) ?? [],
    keepOnly: (shas) => {
      const gone = [...held.keys()].filter((k) => !shas.has(k));
      if (!gone.length) return 0;
      tx(() => {
        const a = db.prepare("DELETE FROM blobs WHERE sha = ?"), b = db.prepare("DELETE FROM vecs WHERE sha = ?");
        for (const s of gone) { a.run(s); b.run(s); }
      });
      for (const s of gone) held.delete(s);
      return gone.length;
    },
    size: () => {
      try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* busy: the WAL counts below */ }
      return ["", "-wal"].reduce((n, t) => n + (existsSync(file + t) ? statSync(file + t).size : 0), 0);
    },
    close: () => { try { db.close(); } catch { /* already closed */ } held.clear(); },
  };
}
