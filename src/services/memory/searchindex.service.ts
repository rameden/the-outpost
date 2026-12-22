// The search index: one SQLite file (camp/index.db) that makes the camp's records findable by
// words without reading them all again for every search.
//
// It is derived, never the record. The files under camp/ stay the source of truth: sessions
// (camp/agents/<id>/sessions), conversations (camp/threads.jsonl), the wiki (camp/wiki) and the
// lines of memory (each agent's memory.md, about-you.md, each project's notes.md, and the archive
// beside each: memory.archive.md, about-you.archive.md, notes.archive.md). The index
// can be deleted at any time: the next search starts building it again from those files, a batch at
// a time between the server's other work (rebuildIndex), and until that's done searches read the
// records instead (indexBuilding() says so). Where there's little to read it's built there and then.
// The same happens when it's missing, from an older layout, or damaged. One made by a
// newer Outpost is left alone, and so is one that only can't be had now (another process holds it,
// its permissions, a full disk): searches read the records instead, and each tries the index again
// (indexTrouble() says why, for the answers that were made without it).
//
// Two processes may use one camp (the server and a terminal). The file is opened, removed and swapped
// only under a lock (camp/index.db.lock), and each process looks before every use whether the file it
// has open is still the one in place: after another's swap it opens the new one. A build a search
// started leaves an index that appeared meanwhile where it is, and uses that.
//
// Keeping in step: every source file has a stamp here (size, time, inode). Before a search the
// stamps are compared, and only what changed is read again: a new session is added, a changed
// memory file or wiki page has its lines replaced, and threads.jsonl (which only grows) is read
// from where the last read stopped (after a compaction all of it is read, and only what differs is
// written). Writers also call noteWritten() so the index catches up shortly after in the background
// (coalescing bursts without blocking the writer); a file changed by hand is caught by its stamp
// just the same.
//
// What's in it: one row per piece of text (docs): a session's request, any follow-up user prompts
// and its answer (intermediate assistant steps and tool results aren't indexed—they're 90%+ of
// the rows and drown out real matches, and docsOf() reads a session's transcript file on demand
// when recall scrolls or reads it whole); each run of a conversation; each stretch of a wiki page;
// each memory line. Two FTS5 tables index those rows: docs_fts (words, by their roots, ranked with
// BM25) and docs_tri (trigrams, so part of a word matches: "turns" in "maxTurns").
//
// It runs on Node's built-in node:sqlite. Where that isn't there (Node before 22.13), nothing
// here is available and the callers search the files directly, as they did before.
//
// No imports from the rest of the camp but its paths and utils, so anything can use it without import cycles.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { posix } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { agentDir, agentsDir, campDir, campFile, projectsDir, sessionsDir } from "../../config/paths.js";
import { lockOf, noteUnread } from "../../utils/atomic.js";
import { LockNotTaken, withFileLock } from "../../utils/filelock.js";

const join = posix.join;
export const INDEX_PATH = campFile("index.db");
const LAYOUT = 2;              // v1 → v2 migrates in place (drops intermediate session tool/assistant rows); anything else is rebuilt
const SETTLE_MS = 2000;        // a file changed this recently is read again next time (its time may not have moved: see wiki.service.ts)
const TEXT_MAX = 20_000;       // characters of one piece that are kept and indexed
const TOOL_INPUT_MAX = 300, TOOL_RESULT_MAX = 600;
const WIKI_STRETCH = 1500;     // about how long a stretch of a wiki page is
const WAL_LIMIT_BYTES = 4 * 1024 * 1024;
export const WAL_CHECKPOINT_BYTES = 2 * 1024 * 1024; // truncate the WAL after a sync once it reaches this size
const WAL_CHECKPOINT_MS = 6 * 3_600_000;             // or once this long has passed since the last truncate
const VACUUM_FREELIST_PAGES = 1000;                  // ~4 MB of free pages: reclaim with VACUUM on open / periodic tidy
const NOTE_DEBOUNCE_MS = 150;                        // coalesce bursts of noteWritten() calls into one background sync
const REBUILD_FILE_BATCH = 8;                        // small files per transaction during async rebuild
const REBUILD_SESSION_BATCH = 20;                    // sessions per transaction during async rebuild
const REBUILD_TURN_BATCH = 100;                      // thread turns per transaction during async rebuild
const QUICK_BYTES = 128 * 1024;                      // a camp with no more than this to read has its index built on the spot
const BUILD_REST_MS = 60_000;                        // a build that failed isn't started again by a search sooner than this
const SKIPPED_SESSION_ROLES = new Set(["tool", "assistant"]);

export type DocKind = "session" | "turn" | "wiki" | "memory";
// kind session: owner the agent, project the one it was recorded in ("" for none), key the transcript's name, seq the message, role asked | answered | user | assistant | tool.
// kind turn:    key the conversation (thread), seq the run's place in it, ref the run, role "turn" ("open" while it has no answer), extra how long the request is.
// kind wiki:    key the page's path, seq the stretch.
// kind memory:  key the place ("agent:<id>", "project:<id>", "about"), seq the line, extra the line as written;
//               role "archived" for a line of the place's archive (notearchive.store.ts), "" for one of its notes.
export type Doc = { id: number; kind: DocKind; owner: string; project: string; key: string; seq: number; role: string; ref: string; time: string; text: string; extra: string };
export type Hit = Doc & { rank: number; partial: boolean }; // rank: BM25, higher is better. partial: found only as part of a word

type Sqlite = { DatabaseSync: new (path: string, opts?: { readOnly?: boolean }) => DatabaseSync };
let sqlite: Sqlite | null | undefined;
function driver(): Sqlite | null {
  if (sqlite !== undefined) return sqlite;
  sqlite = null;
  if (process.env.CAMP_SEARCH_INDEX === "off") return sqlite;
  try {
    const mod = (process as any).getBuiltinModule?.("node:sqlite") as Sqlite | undefined;
    if (mod?.DatabaseSync) {
      // FTS5 and its trigram tokenizer have to be in this build of SQLite.
      const probe = new mod.DatabaseSync(":memory:");
      try { probe.exec("CREATE VIRTUAL TABLE a USING fts5(t, tokenize='trigram'); CREATE VIRTUAL TABLE b USING fts5(t, tokenize='porter unicode61')"); sqlite = mod; }
      finally { probe.close(); }
    }
  } catch { /* no sqlite here: the callers search the files */ }
  return sqlite;
}
// For tests: forget whether sqlite was found, so CAMP_SEARCH_INDEX is read again.
export function resetIndexDriver() { closeIndex(); sqlite = undefined; }

export const indexAvailable = () => !!driver();

const DOCS_TRIGGERS = `
CREATE TRIGGER docs_ai AFTER INSERT ON docs BEGIN
  INSERT INTO docs_fts(rowid, text) VALUES (new.id, new.text);
  INSERT INTO docs_tri(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER docs_ad AFTER DELETE ON docs BEGIN
  INSERT INTO docs_fts(docs_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO docs_tri(docs_tri, rowid, text) VALUES ('delete', old.id, old.text);
END;
`;

const SCHEMA = `
CREATE TABLE docs(
  id INTEGER PRIMARY KEY, src TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '',
  key TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '',
  time TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '');
CREATE INDEX docs_key ON docs(kind, key, seq);
CREATE INDEX docs_src ON docs(src);
CREATE INDEX docs_ref ON docs(ref) WHERE ref <> '';
CREATE VIRTUAL TABLE docs_fts USING fts5(text, content='docs', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE docs_tri USING fts5(text, content='docs', content_rowid='id', tokenize='trigram');
${DOCS_TRIGGERS}
CREATE TABLE sources(path TEXT PRIMARY KEY, stamp TEXT NOT NULL, hash TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0);
`;

// One open index per camp folder (tests move between folders; a camp server stays in one).
const open = new Map<string, { db: DatabaseSync; file: string }>(); // file: which file it is (fileAt)
const lastCheckpoint = new Map<string, number>();
const pendingSync = new Map<string, ReturnType<typeof setTimeout>>();
const inFlightRebuild = new Map<string, Promise<number>>();
type Build = { staging: string; db: DatabaseSync | null; stopped: boolean; asked: boolean }; // asked: it replaces the index that's there
const builds = new Map<string, Build>();      // what each rebuild in flight has made so far
const unbuilt = new Set<string>();            // the camps a search found with no index to use, whose build is going
const failedBuild = new Map<string, number>(); // when a build a search started last failed
const trouble = new Map<string, string>();     // why the index couldn't be used or built, until it can be
const at = () => `${process.cwd()}|${INDEX_PATH}`;
// Which file is at the index's path now ("" for none).
function fileAt(): string {
  try { const st = statSync(INDEX_PATH, { bigint: true }); return `${st.dev}:${st.ino}`; } catch { return ""; }
}
// How long to wait for another process that holds the index. It's waited for on the event loop, so
// only once: after a wait that got nothing the next tries don't wait at all, until one gets through.
const BUSY_MS = 4000;
const heldElsewhere = new Set<string>();
const patience = () => (heldElsewhere.has(at()) ? 0 : BUSY_MS);
const isBusy = (err: unknown) => /database (table )?is locked/i.test(whyOf(err));
const whyOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const yieldLoop = () => new Promise<void>((r) => setImmediate(r));
// For tests: what a rebuild waits for between two batches, in place of a turn of the event loop.
let betweenBatches = yieldLoop;
export function holdRebuild(gate?: () => Promise<void>) { betweenBatches = gate ?? yieldLoop; }

function cancelPending(key = at()) {
  const timer = pendingSync.get(key);
  if (timer) {
    clearTimeout(timer);
    pendingSync.delete(key);
  }
}

function walSize(): number {
  try { return statSync(INDEX_PATH + "-wal").size; } catch { return 0; }
}

export type CheckpointResult = { busy: number; log: number; checkpointed: number };

// (It never waits for another process: a WAL that can't be truncated now is truncated another time.)
function tryCheckpoint(db: DatabaseSync): CheckpointResult | null {
  try {
    db.exec("PRAGMA busy_timeout = 0");
    const row = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as CheckpointResult | undefined;
    if (row && !row.busy) lastCheckpoint.set(at(), Date.now());
    return row ?? null;
  } catch { return null; }
  finally { try { db.exec(`PRAGMA busy_timeout = ${patience()}`); } catch { /* closed */ } }
}

function tryCompact(db: DatabaseSync): boolean {
  try {
    const free = (db.prepare("PRAGMA freelist_count").get() as { freelist_count?: number } | undefined)?.freelist_count ?? 0;
    if (free < VACUUM_FREELIST_PAGES) return false;
    tryCheckpoint(db);
    db.exec("VACUUM;");
    tryCheckpoint(db);
    return true;
  } catch { return false; }
}

function maybeCheckpoint(db: DatabaseSync) {
  const wal = walSize();
  if (!wal) return;
  const elapsed = Date.now() - (lastCheckpoint.get(at()) ?? 0);
  if (wal >= WAL_CHECKPOINT_BYTES || elapsed >= WAL_CHECKPOINT_MS) tryCheckpoint(db);
}

// Migrate layout 1 -> 2 in place: drop already-indexed intermediate session tool/assistant rows
// without throwing away rows that can't be rebuilt (such as full asked/answered text from
// sessions whose transcripts were already pruned), rebuild both FTS5 tables to purge tombstones,
// then VACUUM and truncate the WAL.
function migrateV1ToV2(db: DatabaseSync) {
  tx(db, () => {
    const now = (db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0;
    if (now !== 1) return; // another process already migrated while we waited for the lock
    db.exec(`
      DROP TRIGGER IF EXISTS docs_ai;
      DROP TRIGGER IF EXISTS docs_ad;
      DELETE FROM docs WHERE kind = 'session' AND role IN ('tool', 'assistant');
      INSERT INTO docs_fts(docs_fts) VALUES('rebuild');
      INSERT INTO docs_tri(docs_tri) VALUES('rebuild');
      ${DOCS_TRIGGERS}
      PRAGMA user_version = ${LAYOUT};
    `);
  });
  try {
    tryCheckpoint(db);
    db.exec("VACUUM;");
    tryCheckpoint(db);
  } catch { /* busy or low disk: data is migrated, and tryCompact() will reclaim pages later */ }
}

function removeFilesAt(path: string) {
  for (const tail of ["", "-wal", "-shm", "-journal"]) rmSync(path + tail, { force: true });
}
function removeFiles() {
  removeFilesAt(INDEX_PATH);
}
// Let go of the index. A rebuild that's going is dropped with it, and what it had made is removed:
// the next search starts it again.
export function closeIndex() {
  const key = at();
  const build = builds.get(key);
  if (build) {
    build.stopped = true;
    try { build.db?.close(); } catch { /* already closed */ }
    build.db = null;
    removeFilesAt(build.staging);
    builds.delete(key);
    inFlightRebuild.delete(key);
    unbuilt.delete(key);
  }
  failedBuild.delete(key);
  trouble.delete(key);
  letGo();
}
function letGo() {
  const key = at();
  cancelPending(key);
  const had = open.get(key);
  lastCheckpoint.delete(key);
  if (!had) return;
  open.delete(key);
  try { had.db.close(); } catch { /* already closed */ }
}
// What's left of builds as the process ends: nothing carries on with them.
function dropStaging() { for (const b of builds.values()) try { b.db?.close(); removeFilesAt(b.staging); } catch { /* the next build sweeps it */ } }
let dropsAtExit = false;

// For a process that's about to end (a headless run, one pass of the watcher): waits for a build that's
// going, which would otherwise be thrown away and started again by every run that's shorter than it.
export async function finishIndex(signal?: AbortSignal): Promise<void> {
  if (inFlightRebuild.has(at()) && !signal?.aborted) {
    await new Promise<void>((done) => {
      signal?.addEventListener("abort", () => done(), { once: true });
      void indexBuilt().then(() => done());
    });
  }
  closeIndex();
}

// Opening, removing and swapping the file happen under this lock, so no process opens it (and makes its
// -wal beside it) between another's removing the old one and putting the new one in place. Where the lock
// can't be made at all, `without` says whether to go on: SQLite then says what's wrong with the folder.
function underLock<T>(fn: () => T, without: boolean): T {
  let began = false;
  try { return withFileLock(lockOf(INDEX_PATH), () => { began = true; return fn(); }, { wait: patience() }); }
  catch (err) {
    if (began || !(err instanceof LockNotTaken)) throw err;
    if (existsSync(lockOf(INDEX_PATH))) throw new Error(`database is locked: ${err.why}`); // as SQLite says it (isBusy)
    if (without) return fn();
    throw new Error(err.why);
  }
}

function connect(opts?: { skipTidy?: boolean }): DatabaseSync {
  const d = driver();
  if (!d) throw new Error("node:sqlite isn't available");
  const had = open.get(at());
  if (had) {
    if (fileAt() === had.file) return had.db;
    letGo(); // deleted under us, or another process put a new one in its place
  }
  mkdirSync(campDir(), { recursive: true });
  const make = () => {
    const db = new d.DatabaseSync(INDEX_PATH);
    try {
      db.exec(`PRAGMA busy_timeout = ${patience()}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = ${WAL_LIMIT_BYTES};`);
      // (Read in one go: another process making the file between two reads would look like another layout.)
      const { version, tables } = db.prepare("SELECT user_version AS version, (SELECT count(*) FROM sqlite_master WHERE name IN ('docs','docs_fts','docs_tri','sources')) AS tables FROM pragma_user_version").get() as { version: number; tables: number };
      if (version > LAYOUT) throw newer(version);
      if (version === 1 && tables === 4) {
        migrateV1ToV2(db);
      } else if (version !== LAYOUT || tables !== 4) {
        if (tables || version) throw Object.assign(new Error("another layout"), { stale: true });
        tx(db, () => {
          const now = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
          if (!now) db.exec(`${SCHEMA} PRAGMA user_version = ${LAYOUT};`); // (else another process made it while we waited for the lock)
        });
      } else if (!opts?.skipTidy) {
        if (walSize() > 0) tryCheckpoint(db);
        tryCompact(db);
      }
      return db;
    } catch (err) { try { db.close(); } catch { /* */ } throw err; }
  };
  const opened = underLock(() => {
    try { return { db: make(), file: fileAt() }; }
    catch (err) {
      // Not a database, from an older layout, or half made: it's only an index, so it's made again. Anything
      // else is no reason to: it holds the text of sessions whose transcripts are gone, which no rebuild gets back.
      if (!(err as { stale?: boolean }).stale && !isDamage(err)) { sayNotUsed(err); throw err; }
      removeFiles();
      return { db: make(), file: fileAt() };
    }
  }, true);
  open.set(at(), opened);
  if (!lastCheckpoint.has(at())) lastCheckpoint.set(at(), Date.now());
  return opened.db;
}

// Whether an error says the file itself is damaged, not that it couldn't be had just now.
const DAMAGED = /malformed|corrupt|not a database|no such table|no such column|vtable constructor failed|missing from index/i;
const isDamage = (err: unknown) => DAMAGED.test(whyOf(err));

const newer = (version: number) => Object.assign(new Error(`it was made by a newer version of Outpost: its layout is ${version}, and this version reads up to ${LAYOUT}`), { newer: true });
// Before an index is deleted or replaced: throws if the one there is a newer version's, or can't be
// read to tell. A damaged one says nothing of its version, and may go. True when the one there is good
// to use: it's in a layout this version reads, and has been filled.
function mayReplace(d: Sqlite): boolean {
  if (!existsSync(INDEX_PATH)) return false;
  let old: DatabaseSync | undefined, version = 0, filled = false;
  try {
    old = new d.DatabaseSync(INDEX_PATH, { readOnly: true });
    old.exec(`PRAGMA busy_timeout = ${patience()}`);
    version = (old.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    if (version > 0 && version <= LAYOUT) filled = !!old.prepare("SELECT 1 FROM sources LIMIT 1").get();
  } catch (err) {
    if (!isDamage(err)) { sayNotUsed(err); throw err; }
  } finally { try { old?.close(); } catch { /* already closed */ } }
  if (version > LAYOUT) { const err = newer(version); sayNotUsed(err); throw err; }
  return filled;
}

// Said once for each spell of not getting it, not at every search in it. A file that can't be opened at
// all is on the page's list of files that couldn't be read too, until it can.
const notUsed = new Map<string, string>();
function sayNotUsed(err: unknown) {
  const why = whyOf(err);
  if (isBusy(err)) heldElsewhere.add(at());
  if (notUsed.get(at()) === why) return;
  notUsed.set(at(), why);
  if (/unable to open/i.test(why)) noteUnread(INDEX_PATH, err);
  console.error(`⚠️  The search index (${INDEX_PATH}) couldn't be used (${why}). It's left as it is, and searches read the records themselves until it can be. ${whatToDo(err)}`);
}
function whatToDo(err: unknown): string {
  const why = whyOf(err);
  if ((err as { newer?: boolean })?.newer) return "Update this checkout to use it, or move the file somewhere else and this version makes its own.";
  if (isBusy(err)) return `Another process is using it. If this goes on, \`lsof ${INDEX_PATH}\` says which.`;
  if (/unable to open|readonly|permission|not authorized/i.test(why)) return `Check that it's a file you own and can write to, and the same for its folder: \`ls -l ${INDEX_PATH}*\`, then \`chmod u+rw ${INDEX_PATH}*\`.`;
  if (/full/i.test(why)) return "Free some space on this disk.";
  if (/I\/O/i.test(why)) return "Check that this disk has space and is healthy. If the file itself can't be read, move it somewhere else and it's made again, without the text of sessions whose transcripts are gone.";
  return "If this goes on, move the file somewhere else and it's made again, without the text of sessions whose transcripts are gone.";
}

// Thrown in place of an answer while there's no index to answer from: the caller reads the records.
const notBuilt = (why: string) => Object.assign(new Error(why), { notBuilt: true });
// Whether searches are answered without the index because it's still being built.
export const indexBuilding = () => unbuilt.has(at()) && inFlightRebuild.has(at());
// Once the build that's going has ended: whether it made an index.
export const indexBuilt = (): Promise<boolean> => inFlightRebuild.get(at())?.then((docs) => docs > 0, () => false) ?? Promise.resolve(false);

// Whether everything the index is made from is little enough to read in one go.
function quickToBuild(): boolean {
  let bytes = 0;
  for (const j of jobs()) {
    bytes += j.stat.size;
    if (bytes > QUICK_BYTES) return false;
    if (posix.basename(j.path) !== "index.jsonl") continue;
    const dir = posix.dirname(j.path); // a list of sessions: the transcripts beside it are read too
    for (const f of names(dir)) {
      if (!f.endsWith(".json")) continue;
      try { bytes += statSync(join(dir, f)).size; } catch { /* pruned meanwhile */ }
      if (bytes > QUICK_BYTES) return false;
    }
  }
  return true;
}

// Why searches are answered without the index, when it isn't that it's being built: it couldn't be built, or
// the one there can't be used. With what to do about it, for whoever is reading the answer. Null when all is well.
export const indexTrouble = (): string | null => (indexBuilding() ? null : trouble.get(at()) ?? null);
function noteTrouble(err: unknown, building = false) {
  const why = whyOf(err).replace(/\.$/, "");
  const known = (err as { newer?: boolean })?.newer || isBusy(err) || /unable to open|readonly|permission|not authorized|full|I\/O/i.test(why);
  trouble.set(at(), `The search index couldn't be ${building ? "built" : "used"} (${why}).${building && !known ? "" : ` ${whatToDo(err)}`}`);
}

// Have the index built in the background, once however many searches ask for it.
function startBuild() {
  const key = at();
  if (unbuilt.has(key)) return;
  if (!inFlightRebuild.has(key) && Date.now() - (failedBuild.get(key) ?? -Infinity) < BUILD_REST_MS) throw notBuilt("the search index couldn't be built a moment ago");
  unbuilt.add(key);
  const run = build(false);
  run.then(() => { failedBuild.delete(key); }, (err: unknown) => {
    failedBuild.set(key, Date.now());
    if (at() === key) { noteTrouble(err, true); sayNotUsed(err); }
  }).finally(() => { if (!inFlightRebuild.has(key)) unbuilt.delete(key); });
}

// Run something against the index, in step with the files. If the index turns out to be damaged,
// it's deleted and made again. Where there's none to use (missing, damaged, or empty from a layout this
// version doesn't read), a camp with little in it has it made here; any other has it built in the
// background, and this throws until it's there. `none` is what to do then instead: "make" it here
// however long that takes (the end of a rebuild), or only "throw".
function withIndex<T>(fn: (db: DatabaseSync) => T, none: "build" | "make" | "throw" = "build"): T {
  cancelPending();
  const missing = () => {
    if (none === "make" || (!indexBuilding() && quickToBuild())) return;
    if (none === "build") startBuild();
    throw notBuilt("the search index is still being built");
  };
  const go = () => {
    if (!existsSync(INDEX_PATH)) missing();
    const db = connect();
    if (!db.prepare("SELECT 1 FROM sources LIMIT 1").get()) missing();
    sync(db);
    const out = fn(db);
    notUsed.delete(at());
    trouble.delete(at());
    if (heldElsewhere.delete(at())) db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
    return out;
  };
  const noted = (err: unknown) => { if (!(err as { notBuilt?: boolean })?.notBuilt) noteTrouble(err); return err; };
  try { return go(); }
  catch (err: unknown) {
    if ((err as { notBuilt?: boolean })?.notBuilt) throw err;
    if (isBusy(err)) {
      sayNotUsed(err);
      try { open.get(at())?.db.exec("PRAGMA busy_timeout = 0"); } catch { /* closed */ }
    }
    if (!isDamage(err)) throw noted(err);
    const damaged = open.get(at())?.file;
    letGo();
    try {
      underLock(() => {
        if (damaged && fileAt() !== damaged) return; // another process has put a new one there since
        mayReplace(driver()!);
        removeFiles();
      }, true);
      return go();
    } catch (again) { throw noted(again); }
  }
}

function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const out = fn(); db.exec("COMMIT"); return out; }
  catch (err) { try { db.exec("ROLLBACK"); } catch { /* nothing open */ } throw err; }
}

// ---------- Reading the camp's files into rows ----------
type Row = Omit<Doc, "id">;
type Stat = { stamp: string; settled: boolean; size: number; ino: number };
function statOf(path: string): Stat | null {
  try {
    const st = statSync(path);
    if (!st.isFile()) return null;
    return { stamp: `${st.size}:${st.mtimeMs}:${st.ino}`, settled: Date.now() - st.mtimeMs > SETTLE_MS, size: st.size, ino: Number(st.ino) };
  } catch { return null; }
}
const hashOf = (text: string | Buffer) => createHash("sha1").update(text).digest("hex");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const names = (dir: string) => { try { return readdirSync(dir).sort(); } catch { return []; } };

function insert(db: DatabaseSync, rows: Row[]) {
  const add = db.prepare("INSERT INTO docs(src, kind, owner, project, key, seq, role, ref, time, text, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) {
    const text = clip(r.text, TEXT_MAX);
    if (text.trim()) add.run((r as any).src, r.kind, r.owner, r.project, r.key, r.seq, r.role, r.ref, r.time, text, r.extra);
  }
}
const row = (src: string, kind: DocKind, key: string, seq: number, text: string, more: Partial<Row> = {}): Row & { src: string } =>
  ({ src, kind, key, seq, text, owner: "", project: "", role: "", ref: "", time: "", extra: "", ...more });

// The lines of a memory file that are entries ("- …"), each as its own row. role: "archived" for an archive's.
function memoryRows(src: string, key: string, text: string, role = ""): Row[] {
  const out: Row[] = [];
  text.split("\n").forEach((line, n) => {
    if (!line.trim().startsWith("- ")) return;
    out.push(row(src, "memory", key, n, line.trim().slice(2), { time: line.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "", extra: line, role }));
  });
  return out;
}

// A wiki page in stretches of whole paragraphs, so a match has a place and a long page ranks by the part that answers.
export function stretches(text: string, size = WIKI_STRETCH): string[] {
  const out: string[] = [];
  let now = "";
  for (const para of text.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    if (!para.trim()) continue;
    if (now && now.length + para.length > size) { out.push(now); now = ""; }
    now = now ? `${now}\n\n${para}` : para;
    while (now.length > size * 4) { out.push(now.slice(0, size * 4)); now = now.slice(size * 4); } // one enormous paragraph
  }
  if (now) out.push(now);
  return out;
}
function wikiRows(src: string, text: string): Row[] {
  const updated = text.match(/^updated:\s*(.+)$/m)?.[1]?.trim() ?? "";
  return stretches(text).map((part, n) => row(src, "wiki", src, n, part, { time: updated }));
}

// What a message of a transcript says, as text: its words, the tools it used (briefly), what they gave back (briefly).
const resultText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (typeof b?.text === "string" ? b.text : "")).filter(Boolean).join("\n") : "";
export function messageText(m: any): { role: string; text: string } {
  const c = m?.content;
  const who = m?.role === "assistant" ? "assistant" : "user";
  if (typeof c === "string") return { role: who, text: c };
  if (!Array.isArray(c)) return { role: who, text: "" };
  const parts: string[] = [];
  let said = false;
  for (const b of c) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text" && typeof b.text === "string") { parts.push(b.text); said = true; }
    else if (b.type === "tool_use") { let input = ""; try { input = JSON.stringify(b.input ?? {}); } catch { /* */ } parts.push(`[used ${b.name}: ${clip(input, TOOL_INPUT_MAX)}]`); }
    else if (b.type === "tool_result") parts.push(`[result: ${clip(resultText(b.content).trim(), TOOL_RESULT_MAX)}]`);
  }
  return { role: who === "user" && !said ? "tool" : who, text: parts.join("\n").trim() };
}

type SessionLine = { time?: string; task?: string; result?: string; file?: string; project?: string };
const sessionKey = (file: string) => posix.basename(file.replace(/\\/g, "/")).replace(/\.json$/, "");

function transcriptRows(
  src: string,
  key: string,
  base: { owner: string; project: string; time: string },
  full: { task?: unknown; result?: unknown; messages?: unknown } | null,
  fallback?: { task?: string; result?: string },
  includeIntermediate = false,
): (Row & { src: string })[] {
  const task = typeof full?.task === "string" ? full.task : String(fallback?.task ?? "");
  const result = typeof full?.result === "string" ? full.result : String(fallback?.result ?? "");
  const out: (Row & { src: string })[] = [row(src, "session", key, 0, task, { ...base, role: "asked" })];
  const messages = Array.isArray(full?.messages) ? full.messages : [];
  messages.forEach((m, n) => {
    if (n === 0 && m?.role === "user") return; // the request itself (with what was put in front of it)
    const { role, text } = messageText(m);
    if (!text) return;
    if (!includeIntermediate && SKIPPED_SESSION_ROLES.has(role)) return;
    if (n === messages.length - 1 && role === "assistant" && result.trim().startsWith(text)) return; // the answer, which comes next
    out.push(row(src, "session", key, n, text, { ...base, role }));
  });
  out.push(row(src, "session", key, Math.max(1, messages.length), result, { ...base, role: "answered" }));
  return out;
}

// One session: what was asked (0), any follow-up user prompts, and the answer (last). Intermediate
// assistant steps and tool results are left out of the index (docsOf() reads the transcript file on
// demand when recall scrolls or reads a session whole). Once a transcript is pruned, the index
// line's opening is what there is.
function sessionRows(src: string, owner: string, line: SessionLine): Row[] {
  const key = sessionKey(String(line.file ?? ""));
  const base = { owner, project: line.project ?? "", time: line.time ?? "" };
  let full: { task?: unknown; result?: unknown; messages?: unknown } | null = null;
  try { full = JSON.parse(readFileSync(String(line.file), "utf8")); } catch { /* pruned, or not a transcript */ }
  return transcriptRows(src, key, base, full, { task: String(line.task ?? ""), result: String(line.result ?? "") }, false);
}

type TurnLine = { thread?: string; expedition?: string; time?: string; task?: string; reply?: string };
type Turn = TurnLine & { thread: string; expedition: string };
const isTurn = (t: TurnLine | null): t is Turn => typeof t?.thread === "string" && typeof t.expedition === "string" && !!t.expedition;
// What was asked, a blank line, what was answered; extra says where the request ends (see turnParts).
function turnRow(src: string, t: Turn, seq: number, time: string): Row & { src: string } {
  const task = String(t.task ?? ""), reply = String(t.reply ?? "");
  return row(src, "turn", t.thread, seq, reply ? `${task}\n\n${reply}` : task, { ref: t.expedition, role: reply ? "turn" : "open", time, extra: String(task.length) });
}
// One more line of threads.jsonl. The last line for a run is the one that counts; it keeps the time and the place of the first.
function putTurn(db: DatabaseSync, src: string, t: TurnLine | null) {
  if (!isTurn(t)) return;
  // (ref <> '' is what lets SQLite use docs_ref, which only has such rows: without it every run is read to find one.)
  const prior = db.prepare("SELECT id, seq, time FROM docs WHERE ref = ? AND ref <> '' AND kind = 'turn'").get(t.expedition) as { id: number; seq: number; time: string } | undefined;
  if (prior) db.prepare("DELETE FROM docs WHERE id = ?").run(prior.id);
  // (The last place there is, plus one: counting the runs would read all of a long conversation for each.)
  const seq = prior?.seq ?? (db.prepare("SELECT coalesce(max(seq) + 1, 0) AS n FROM docs WHERE kind = 'turn' AND key = ?").get(t.thread) as { n: number }).n;
  insert(db, [turnRow(src, t, seq, prior?.time ?? String(t.time ?? ""))]);
}
// All of threads.jsonl again, after a compaction replaced it: the same rows putTurn makes of its lines,
// but only those that differ from what's there are written. A compaction changes no run, and putting
// one in the two word indexes costs far more than reading it.
function putAllTurns(db: DatabaseSync, src: string, lines: string[]) {
  const want = new Map<string, Row & { src: string }>(), next = new Map<string, number>();
  for (const l of lines) {
    let t: TurnLine | null;
    try { t = JSON.parse(l); } catch { continue; } // a torn line
    if (!isTurn(t)) continue;
    const prior = want.get(t.expedition), seq = prior?.seq ?? next.get(t.thread) ?? 0;
    const r = turnRow(src, t, seq, prior?.time ?? String(t.time ?? ""));
    r.text = clip(r.text, TEXT_MAX);
    if (!r.text.trim()) { want.delete(t.expedition); continue; }
    want.set(t.expedition, r);
    next.set(t.thread, Math.max(next.get(t.thread) ?? 0, seq + 1));
  }
  const drop: number[] = [];
  for (const d of db.prepare("SELECT id, kind, key, seq, role, ref, time, text, extra FROM docs WHERE src = ?").iterate(src) as Iterable<any>) {
    const w = want.get(d.ref);
    if (w && d.kind === w.kind && d.key === w.key && d.seq === w.seq && d.role === w.role && d.time === w.time && d.extra === w.extra && d.text === w.text) want.delete(d.ref);
    else drop.push(d.id);
  }
  const del = db.prepare("DELETE FROM docs WHERE id = ?");
  for (const id of drop) del.run(id);
  insert(db, [...want.values()]);
}

// A run's row, back in its two parts.
export function turnParts(d: Pick<Doc, "text" | "extra">): { task: string; reply: string } {
  const at = Math.min(Number(d.extra) || 0, d.text.length);
  return { task: d.text.slice(0, at), reply: d.text.slice(at).replace(/^\n\n/, "") };
}

// ---------- Keeping in step ----------
const THREADS = campFile("threads.jsonl");
type Job = {
  path: string;
  stat: Stat;
  run: (db: DatabaseSync, known: Known | undefined) => { hash?: string; at?: number };
  rebuild?: (db: DatabaseSync, pause: () => Promise<void>) => Promise<{ hash?: string; at?: number }>;
};
type Known = { stamp: string; hash: string; at: number };

// A file that is read whole when it changes: its rows are replaced (unless it reads the same as before).
function whole(path: string, stat: Stat, rows: (text: string) => Row[]): Job {
  return { path, stat, run: (db, known) => {
    const text = readFileSync(path, "utf8");
    const hash = hashOf(text);
    if (known?.hash !== hash) {
      db.prepare("DELETE FROM docs WHERE src = ?").run(path);
      insert(db, rows(text));
    }
    return { hash };
  } };
}

function parseSessionIndex(text: string): Map<string, SessionLine> {
  const listed = new Map<string, SessionLine>();
  for (const l of text.split("\n")) {
    if (!l) continue;
    try { const s = JSON.parse(l) as SessionLine; if (typeof s?.file === "string") listed.set(sessionKey(s.file), s); } catch { /* a torn line */ }
  }
  return listed;
}

// (+src keeps SQLite off docs_src, which it would choose over docs_key and read all of the agent's rows for each session.)
const DROP_SESSION = "DELETE FROM docs WHERE kind = 'session' AND key = ? AND +src = ?";

// An agent's sessions: the ones its index lists that aren't in yet are added; ones it no longer lists are dropped.
function sessionsJob(path: string, stat: Stat, owner: string): Job {
  return {
    path,
    stat,
    run: (db, known) => {
      const text = readFileSync(path, "utf8");
      const hash = hashOf(text);
      if (known?.hash === hash) return { hash };
      const listed = parseSessionIndex(text);
      const have = new Set((db.prepare("SELECT DISTINCT key FROM docs WHERE src = ?").all(path) as { key: string }[]).map((r) => r.key));
      const drop = db.prepare(DROP_SESSION);
      for (const key of have) if (!listed.has(key)) drop.run(key, path);
      for (const [key, line] of listed) if (!have.has(key)) insert(db, sessionRows(path, owner, line));
      return { hash };
    },
    rebuild: async (db, pause) => {
      const text = readFileSync(path, "utf8");
      const hash = hashOf(text);
      const listed = [...parseSessionIndex(text).values()];
      for (let i = 0; i < listed.length; i += REBUILD_SESSION_BATCH) {
        const batch = listed.slice(i, i + REBUILD_SESSION_BATCH);
        tx(db, () => {
          for (const line of batch) insert(db, sessionRows(path, owner, line));
        });
        await pause();
      }
      return { hash };
    },
  };
}

function readWholeLines(path: string, from: number, size: number): { text: string; end: number } {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, size - from));
    const got = readSync(fd, buf, 0, buf.length, from);
    const end = buf.lastIndexOf(0x0a, got - 1) + 1; // whole lines only: a line still being written waits for next time
    return { text: buf.toString("utf8", 0, end), end: from + end };
  } finally { closeSync(fd); }
}

// threads.jsonl only grows (a compaction replaces the file): read from where the last read stopped.
function threadsJob(stat: Stat): Job {
  return {
    path: THREADS,
    stat,
    run: (db, known) => {
      const [, , inoWas] = (known?.stamp ?? "").replace(/\?$/, "").split(":");
      const from = known && Number(inoWas) === stat.ino && known.at <= stat.size ? known.at : 0;
      const { text, end } = readWholeLines(THREADS, from, stat.size);
      const lines = text.split("\n").filter(Boolean);
      if (from === 0) putAllTurns(db, THREADS, lines);
      else for (const l of lines) {
        try { putTurn(db, THREADS, JSON.parse(l) as TurnLine); } catch { /* a torn line */ }
      }
      return { at: end };
    },
    rebuild: async (db, pause) => {
      const { text, end } = readWholeLines(THREADS, 0, stat.size);
      const lines = text.split("\n").filter(Boolean);
      for (let i = 0; i < lines.length; i += REBUILD_TURN_BATCH) {
        const batch = lines.slice(i, i + REBUILD_TURN_BATCH);
        tx(db, () => {
          for (const l of batch) {
            try { putTurn(db, THREADS, JSON.parse(l) as TurnLine); } catch { /* a torn line */ }
          }
        });
        await pause();
      }
      return { at: end };
    },
  };
}

function jobs(): Job[] {
  const out: Job[] = [];
  const add = (path: string, make: (stat: Stat) => Job) => { const st = statOf(path); if (st) out.push(make(st)); };
  for (const id of names(agentsDir())) {
    add(join(agentDir(id), "memory.md"), (st) => whole(join(agentDir(id), "memory.md"), st, (text) => memoryRows(join(agentDir(id), "memory.md"), `agent:${id}`, text.replace(/^# .*\n+/, ""))));
    const shelf = join(agentDir(id), "memory.archive.md");
    add(shelf, (st) => whole(shelf, st, (text) => memoryRows(shelf, `agent:${id}`, text, "archived")));
    add(join(sessionsDir(id), "index.jsonl"), (st) => sessionsJob(join(sessionsDir(id), "index.jsonl"), st, id));
  }
  add(campFile("about-you.md"), (st) => whole(campFile("about-you.md"), st, (text) => memoryRows(campFile("about-you.md"), "about", text)));
  add(campFile("about-you.archive.md"), (st) => whole(campFile("about-you.archive.md"), st, (text) => memoryRows(campFile("about-you.archive.md"), "about", text, "archived")));
  for (const id of names(projectsDir())) {
    const path = join(projectsDir(id), "notes.md");
    add(path, (st) => whole(path, st, (text) => memoryRows(path, `project:${id}`, text)));
    const shelf = join(projectsDir(id), "notes.archive.md");
    add(shelf, (st) => whole(shelf, st, (text) => memoryRows(shelf, `project:${id}`, text, "archived")));
  }
  for (const section of ["facts", "notes"]) for (const f of names(campDir("wiki", section))) {
    if (!f.endsWith(".md")) continue;
    const path = campDir("wiki", section, f);
    add(path, (st) => whole(path, st, (text) => wikiRows(path, text)));
  }
  add(THREADS, (st) => threadsJob(st));
  return out;
}

const isEnoent = (err: unknown): boolean => typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";

function sync(db: DatabaseSync) {
  const known = new Map((db.prepare("SELECT path, stamp, hash, at FROM sources").all() as (Known & { path: string })[]).map((s) => [s.path, s]));
  const all = jobs();
  const seen = new Set(all.map((j) => j.path));
  const changed = all.filter((j) => known.get(j.path)?.stamp !== j.stat.stamp);
  const gone = [...known.keys()].filter((p) => !seen.has(p));
  if (!changed.length && !gone.length) return;
  tx(db, () => {
    const put = db.prepare("INSERT INTO sources(path, stamp, hash, at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp, hash = excluded.hash, at = excluded.at");
    for (const j of changed) {
      // (Read again inside the transaction: another camp process may have brought it in step meanwhile.)
      const was = db.prepare("SELECT stamp, hash, at FROM sources WHERE path = ?").get(j.path) as Known | undefined;
      if (was?.stamp === j.stat.stamp) continue;
      try {
        const now = j.run(db, was);
        const nextStamp = j.stat.settled ? j.stat.stamp : `${j.stat.stamp}?`;
        const nextHash = now.hash ?? "";
        const nextAt = now.at ?? 0;
        if (!was || was.stamp !== nextStamp || was.hash !== nextHash || was.at !== nextAt) {
          put.run(j.path, nextStamp, nextHash, nextAt);
        }
      } catch (err: unknown) {
        if (!isEnoent(err)) throw err; // gone between the listing and the read: next time drops it
      }
    }
    for (const path of gone) {
      db.prepare("DELETE FROM docs WHERE src = ?").run(path);
      db.prepare("DELETE FROM sources WHERE path = ?").run(path);
    }
  });
  maybeCheckpoint(db);
}

// Truncate the index's WAL (and optionally VACUUM when the freelist has grown). Safe to call on a
// schedule or at start-up: does nothing if no index exists yet and never throws on lock contention.
export function checkpointIndex(opts?: { compact?: boolean }): CheckpointResult | null {
  if (!driver()) return null;
  if (!open.has(at()) && !existsSync(INDEX_PATH)) return null;
  try {
    const db = connect({ skipTidy: true });
    const res = tryCheckpoint(db);
    if (opts?.compact) tryCompact(db);
    return res;
  } catch { return null; }
}

// Bring the index in step with the files now. True when it's there and in step.
export function syncIndex(): boolean {
  if (!driver()) return false;
  try { withIndex(() => undefined); return true; } catch { return false; }
}

// A camp file that's indexed was just written. Schedule a short background sync (coalescing bursts
// of writes) instead of blocking the writer on filesystem walks and SQLite writes. Readers always
// call sync() via withIndex() before querying, so nothing reads stale data. A writer must never
// fail because of the index.
export function noteWritten() {
  try {
    const key = at();
    if (pendingSync.has(key)) return;
    if (!driver() || (!open.has(key) && !existsSync(INDEX_PATH))) return;
    const cwd = process.cwd();
    const timer = setTimeout(() => {
      pendingSync.delete(key);
      if (process.cwd() !== cwd) return;
      try { if (driver() && (open.has(key) || existsSync(INDEX_PATH))) withIndex(() => undefined); } catch { /* the next search catches up */ }
    }, NOTE_DEBOUNCE_MS);
    timer.unref();
    pendingSync.set(key, timer);
  } catch { /* the next search catches up */ }
}

// Run any pending noteWritten() sync right now (for graceful shutdown or before a tidy checkpoint).
// Does nothing when no write is pending.
export function flushIndex(): boolean {
  const key = at();
  if (!pendingSync.has(key)) return false;
  cancelPending(key);
  try {
    if (driver() && (open.has(key) || existsSync(INDEX_PATH))) {
      withIndex(() => undefined, "throw"); // (it's asked for on the way out too: no time to start a build)
      return true;
    }
  } catch { /* the next search catches up */ }
  return false;
}

// Where a session's transcript is kept: beside its agent's index.jsonl, by the session's key.
const transcriptOf = (src: string, key: string) => join(posix.dirname(src.replace(/\\/g, "/")), `${key}.json`);
const safeKey = (key: string) => !!key && !/[/\\\0]|\.\./.test(key);

// A session whose transcript has been pruned can't be read again, so what the old index holds of it
// (the whole request, follow-ups and answer, from when the transcript was there) is worth more than
// the opening lines index.jsonl keeps. Before the swap those rows take the place of the short ones.
// An old index that's damaged leaves the rebuild as it is; one that just can't be read now stops it,
// since the swap would lose what only it has. How many sessions it kept.
function carryPrunedSessions(stage: DatabaseSync, d: Sqlite): number {
  if (!existsSync(INDEX_PATH)) return 0;
  let old: DatabaseSync | undefined;
  try {
    const listed = stage.prepare("SELECT DISTINCT src, key FROM docs WHERE kind = 'session'").all() as { src: string; key: string }[];
    const pruned = listed.filter(({ src, key }) => safeKey(key) && !existsSync(transcriptOf(src, key)));
    if (!pruned.length) return 0;
    old = new d.DatabaseSync(INDEX_PATH, { readOnly: true });
    old.exec("PRAGMA busy_timeout = 4000;");
    const read = old.prepare("SELECT src, kind, owner, project, key, seq, role, ref, time, text, extra FROM docs WHERE kind = 'session' AND src = ? AND key = ? ORDER BY seq, id");
    const drop = stage.prepare(DROP_SESSION);
    let carried = 0;
    tx(stage, () => {
      for (const { src, key } of pruned) {
        // (A layout-1 index still has the steps in between: those stay out, as they do everywhere now.)
        const rows = (read.all(src, key) as unknown as (Row & { src: string })[]).filter((r) => !SKIPPED_SESSION_ROLES.has(r.role));
        if (!rows.length) continue;
        drop.run(key, src);
        insert(stage, rows);
        carried++;
      }
    });
    return carried;
  } catch (err) {
    if (isDamage(err)) return 0;
    throw err;
  } finally { try { old?.close(); } catch { /* already closed */ } }
}

// What a rebuild cut off with its process (a kill, a power cut) left beside the index. One another
// living process is making is left alone.
function sweepRebuilds() {
  const start = `${posix.basename(INDEX_PATH)}.rebuild.`;
  for (const f of names(campDir())) {
    if (!f.startsWith(start)) continue;
    const pid = Number(f.slice(start.length).split(".")[0]);
    if (pid !== process.pid && alive(pid)) continue;
    rmSync(join(campDir(), f), { force: true });
  }
}
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === "EPERM"; }
}

// Throw the index away and build it from the camp's files asynchronously in bounded batches,
// yielding to the event loop between batches so the server stays responsive. Builds into a
// staging DB and swaps atomically so live searches keep working until the new index is ready.
// Sessions whose transcripts have already been pruned keep what the old index had of them
// (carryPrunedSessions); only one the old index never had falls back to index.jsonl's opening lines.
// An index a newer Outpost made, or one that can't be read, isn't replaced: it throws, saying which.
// closeIndex() drops one that's going; what one cut off by a kill left behind is swept by the next.
// Returns how many rows it has (0 when it was dropped).
export const rebuildIndex = (): Promise<number> => build(true);
// asked: someone asked for it, so it replaces the index that's there. One a search started is only for
// want of one, and leaves an index another process has put there meanwhile.
function build(asked: boolean): Promise<number> {
  const d = driver();
  if (!d) return Promise.resolve(0);
  const key = at();
  const existing = inFlightRebuild.get(key);
  if (existing) {
    const going = builds.get(key);
    if (going && asked) going.asked = true;
    return existing;
  }
  if (!dropsAtExit) { dropsAtExit = true; process.once("exit", dropStaging); }

  const cwd = process.cwd();
  const mine: Build = { staging: posix.resolve(`${INDEX_PATH}.rebuild.${process.pid}.${Date.now()}`), db: null, stopped: false, asked };
  const { staging } = mine;
  const dropped = () => mine.stopped || process.cwd() !== cwd;
  const pause = async () => {
    await betweenBatches();
    if (dropped()) throw new Error("the rebuild was dropped");
  };
  const run = (async (): Promise<number> => {
    let stageDb: DatabaseSync | null = null;
    try {
      mkdirSync(campDir(), { recursive: true });
      sweepRebuilds();
      mayReplace(d);
      stageDb = mine.db = new d.DatabaseSync(staging);
      stageDb.exec(`PRAGMA busy_timeout = 4000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = ${WAL_LIMIT_BYTES};`);
      stageDb.exec(`BEGIN IMMEDIATE; ${SCHEMA} PRAGMA user_version = ${LAYOUT}; COMMIT;`);
      await pause();

      const all = jobs();
      const put = stageDb.prepare("INSERT INTO sources(path, stamp, hash, at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp, hash = excluded.hash, at = excluded.at");
      const recordSource = (j: Job, now: { hash?: string; at?: number }) => {
        const nextStamp = j.stat.settled ? j.stat.stamp : `${j.stat.stamp}?`;
        put.run(j.path, nextStamp, now.hash ?? "", now.at ?? 0);
      };

      let smallBatch: Job[] = [];
      const flushSmall = async () => {
        if (!smallBatch.length || !stageDb) return;
        const batch = smallBatch;
        smallBatch = [];
        const db = stageDb;
        tx(db, () => {
          for (const j of batch) {
            try {
              const now = j.run(db, undefined);
              recordSource(j, now);
            } catch (err: unknown) {
              if (!isEnoent(err)) throw err;
            }
          }
        });
        await pause();
      };

      for (const j of all) {
        if (j.rebuild) {
          await flushSmall();
          try {
            const now = await j.rebuild(stageDb, pause);
            tx(stageDb, () => recordSource(j, now));
          } catch (err: unknown) {
            if (!isEnoent(err)) throw err;
          }
          await pause();
        } else {
          smallBatch.push(j);
          if (smallBatch.length >= REBUILD_FILE_BATCH) await flushSmall();
        }
      }
      await flushSmall();
      // Looked at and swapped under one hold of the lock: another process may have put one there meanwhile.
      underLock(() => {
        if (mayReplace(d) && !mine.asked) return;
        carryPrunedSessions(stageDb!, d);
        tryCheckpoint(stageDb!);
        stageDb!.close();
        stageDb = mine.db = null;
        for (const tail of ["-wal", "-shm", "-journal"]) rmSync(staging + tail, { force: true });
        letGo();
        for (const tail of ["-wal", "-shm", "-journal"]) rmSync(INDEX_PATH + tail, { force: true });
        renameSync(staging, INDEX_PATH);
      }, false);

      return withIndex((db) => {
        tryCheckpoint(db);
        return (db.prepare("SELECT count(*) AS n FROM docs").get() as { n: number }).n;
      }, "make");
    } catch (err) {
      if (dropped()) return 0;
      throw err;
    } finally {
      if (stageDb) { try { stageDb.close(); } catch { /* already closed */ } }
      removeFilesAt(staging);
    }
  })().finally(() => { if (builds.get(key) === mine) { builds.delete(key); inFlightRebuild.delete(key); } }); // (after they're set below, even for one that fails at once)

  builds.set(key, mine);
  inFlightRebuild.set(key, run);
  return run;
}

export function indexStats(): { docs: number; sources: number; byKind: Record<string, number> } | null {
  if (!driver()) return null;
  return withIndex((db) => ({
    docs: (db.prepare("SELECT count(*) AS n FROM docs").get() as any).n,
    sources: (db.prepare("SELECT count(*) AS n FROM sources").get() as any).n,
    byKind: Object.fromEntries((db.prepare("SELECT kind, count(*) AS n FROM docs GROUP BY kind").all() as any[]).map((r) => [r.kind, r.n])),
  }));
}

// ---------- Searching ----------
// What a search may look through. Each part that is given is one more place; none given, nothing.
export type Scope = {
  sessions?: { owner: string; projects: string[] };  // one agent's sessions, recorded in these projects ("" is "none")
  threads?: string[];                                // these conversations' answered runs
  wiki?: boolean;
  memory?: string[];                                 // these places' lines ("agent:scout", "project:abc", "about")
  archived?: boolean;                                // with memory: their archives' lines too (role "archived")
};
function scopeSql(scope: Scope): { sql: string; args: string[] } | null {
  const parts: string[] = [], args: string[] = [];
  if (scope.sessions) { parts.push("(d.kind = 'session' AND d.owner = ? AND d.project IN (SELECT value FROM json_each(?)))"); args.push(scope.sessions.owner, JSON.stringify(scope.sessions.projects)); }
  if (scope.threads?.length) { parts.push("(d.kind = 'turn' AND d.role = 'turn' AND d.key IN (SELECT value FROM json_each(?)))"); args.push(JSON.stringify(scope.threads)); }
  if (scope.wiki) parts.push("d.kind = 'wiki'");
  if (scope.memory?.length) { parts.push(`(d.kind = 'memory' AND d.key IN (SELECT value FROM json_each(?))${scope.archived ? "" : " AND d.role != 'archived'"})`); args.push(JSON.stringify(scope.memory)); }
  return parts.length ? { sql: `(${parts.join(" OR ")})`, args } : null;
}

const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`;
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// A term for the word index: itself, or a phrase when it has marks inside ("nav.test.tsx" is nav, test, tsx in a row).
const asWords = (term: string) => { const ws = wordsOf(term); return ws.length ? quoted(ws.join(" ")) : ""; };
const COLS = "d.id, d.kind, d.owner, d.project, d.key, d.seq, d.role, d.ref, d.time, d.text, d.extra";
const chars = (s: string) => [...s].length;

// The rows that hold any of the terms, the best first by BM25. Whole words first (by their roots,
// so "tests" finds "test"); then rows where a term is only part of a word (trigrams: "turns" in
// "maxTurns"), which rank after them. The caller decides what counts as a match among these.
export function searchDocs(terms: string[], scope: Scope, limit = 300): Hit[] {
  const where = scopeSql(scope);
  const wanted = [...new Set(terms.map((t) => t.toLowerCase()).filter(Boolean))];
  if (!where || !wanted.length) return [];
  return withIndex((db) => {
    const out = new Map<number, Hit>();
    const words = wanted.map(asWords).filter(Boolean);
    if (words.length) {
      const rows = db.prepare(`SELECT ${COLS}, -bm25(docs_fts) AS rank FROM docs_fts JOIN docs d ON d.id = docs_fts.rowid WHERE docs_fts MATCH ? AND ${where.sql} ORDER BY bm25(docs_fts) LIMIT ?`)
        .all(words.join(" OR "), ...where.args, limit) as unknown as Hit[];
      for (const r of rows) out.set(r.id, { ...r, partial: false });
    }
    const parts = wanted.filter((t) => chars(t) >= 3).map(quoted);
    if (parts.length) {
      const rows = db.prepare(`SELECT ${COLS}, -bm25(docs_tri) AS rank FROM docs_tri JOIN docs d ON d.id = docs_tri.rowid WHERE docs_tri MATCH ? AND ${where.sql} ORDER BY bm25(docs_tri) LIMIT ?`)
        .all(parts.join(" OR "), ...where.args, limit) as unknown as Hit[];
      for (const r of rows) if (!out.has(r.id)) out.set(r.id, { ...r, rank: 0, partial: true });
    }
    // Two characters are too few for a trigram (a short word in a script written without spaces): looked for directly.
    for (const t of wanted.filter((t) => chars(t) < 3)) {
      const rows = db.prepare(`SELECT ${COLS} FROM docs d WHERE d.text LIKE ? ESCAPE '\\' AND ${where.sql} LIMIT ?`).all(`%${t.replace(/[\\%_]/g, "\\$&")}%`, ...where.args, limit) as unknown as Hit[];
      for (const r of rows) if (!out.has(r.id)) out.set(r.id, { ...r, rank: 0, partial: true });
    }
    return [...out.values()];
  });
}

// What the index was built from, as one string: it's the same exactly while no source file has
// changed, so whoever derives something from the index (the vectors) can tell there's nothing to do.
export function indexStamp(): string {
  return withIndex((db) => (db.prepare("SELECT path, stamp FROM sources ORDER BY path").all() as { path: string; stamp: string }[]).map((s) => `${s.path}=${s.stamp}`).join("\n"));
}

// The pieces whose meaning is kept as well as their words (meaning.service.ts): memory lines, wiki
// stretches, answered runs, and what each session was asked and what it answered. A transcript's
// messages in between aren't among them: there are twenty times as many, mostly tool results.
// Within a scope, or (none given) all of them.
export function meantDocs(scope?: Scope): Doc[] {
  const where = scope ? scopeSql(scope) : { sql: "1", args: [] };
  if (!where) return [];
  return withIndex((db) => db.prepare(`SELECT ${COLS} FROM docs d WHERE (d.kind IN ('memory', 'wiki') OR (d.kind = 'turn' AND d.role = 'turn') OR (d.kind = 'session' AND d.role IN ('asked', 'answered'))) AND ${where.sql} ORDER BY d.id`).all(...where.args) as unknown as Doc[]);
}

// Every piece of one thing, in order: a session's messages (read from its transcript on disk while
// it's kept, falling back to the indexed request/answer once pruned), a conversation's runs, a
// page's stretches.
export function docsOf(kind: DocKind, key: string): Doc[] {
  if (kind !== "session") {
    return withIndex((db) => db.prepare(`SELECT ${COLS} FROM docs d WHERE d.kind = ? AND d.key = ? ORDER BY d.seq, d.id`).all(kind, key) as unknown as Doc[]);
  }
  const stored = withIndex((db) => db.prepare(`SELECT ${COLS}, d.src FROM docs d WHERE d.kind = 'session' AND d.key = ? ORDER BY d.seq, d.id`).all(key) as unknown as (Doc & { src: string })[]);
  if (!stored.length) return [];
  const strip = ({ src: _src, ...d }: Doc & { src: string }): Doc => d;
  if (!safeKey(key)) return stored.map(strip);
  const bySrc = new Map<string, (Doc & { src: string })[]>();
  for (const d of stored) { const list = bySrc.get(d.src) ?? []; list.push(d); bySrc.set(d.src, list); }
  const out: Doc[] = [];
  for (const [src, group] of bySrc) {
    const file = transcriptOf(src, key);
    let full: { task?: unknown; result?: unknown; messages?: unknown } | null = null;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) full = parsed;
    } catch { /* pruned, or not readable */ }
    if (!full) { out.push(...group.map(strip)); continue; }
    const first = group[0];
    const asked = group.find((d) => d.role === "asked");
    const answered = group.find((d) => d.role === "answered");
    const bySeq = new Map(group.map((d) => [d.seq, d.id]));
    for (const r of transcriptRows(src, key, { owner: first.owner, project: first.project, time: first.time }, full, { task: asked?.text ?? "", result: answered?.text ?? "" }, true)) {
      const text = clip(r.text, TEXT_MAX);
      if (!text.trim()) continue;
      const { src: _src, ...rest } = r;
      out.push({ id: bySeq.get(r.seq) ?? 0, ...rest, text });
    }
  }
  return out;
}

// What a session was asked and what it answered, for each of these sessions of one agent.
export function sessionEnds(owner: string, keys: string[]): Doc[] {
  if (!keys.length) return [];
  return withIndex((db) => db.prepare(`SELECT ${COLS} FROM docs d WHERE d.kind = 'session' AND d.owner = ? AND d.role IN ('asked', 'answered') AND d.key IN (SELECT value FROM json_each(?)) ORDER BY d.key, d.seq`).all(owner, JSON.stringify(keys)) as unknown as Doc[]);
}

// Conversations that mention what was typed: one row per conversation. First the ones that hold
// it exactly as typed, anywhere, even inside a word (so it works while you're still typing), the
// newest first; then runs that hold all of its words in any order (the last one as the start of
// a word), the best first by BM25.
export function searchTurns(query: string, limit = 200): { thread: string; task: string; reply: string; time: string; exact: boolean }[] {
  const q = query.trim().toLowerCase();
  if (chars(q) < 2) return [];
  return withIndex((db) => {
    type Found = { thread: string; text: string; extra: string; time: string };
    const rows: (Found & { exact: boolean })[] = [];
    const exact = (found: unknown) => (found as Found[]).map((r) => ({ ...r, exact: true }));
    const pick = "d.key AS thread, d.text AS text, d.extra AS extra, d.time AS time";
    if (chars(q) >= 3) rows.push(...exact(db.prepare(`SELECT ${pick} FROM docs_tri JOIN docs d ON d.id = docs_tri.rowid WHERE docs_tri MATCH ? AND d.kind = 'turn' ORDER BY d.time DESC, d.id DESC LIMIT ?`).all(quoted(q), limit * 4)));
    else rows.push(...exact(db.prepare(`SELECT ${pick} FROM docs d WHERE d.kind = 'turn' AND d.text LIKE ? ESCAPE '\\' ORDER BY d.time DESC, d.id DESC LIMIT ?`).all(`%${q.replace(/[\\%_]/g, "\\$&")}%`, limit * 4)));
    const words = wordsOf(q);
    if (words.length) {
      const match = words.map((w, n) => quoted(w) + (n === words.length - 1 ? "*" : "")).join(" AND ");
      rows.push(...(db.prepare(`SELECT ${pick} FROM docs_fts JOIN docs d ON d.id = docs_fts.rowid WHERE docs_fts MATCH ? AND d.kind = 'turn' ORDER BY bm25(docs_fts), d.time DESC LIMIT ?`).all(match, limit * 4) as unknown as Found[]).map((r) => ({ ...r, exact: false })));
    }
    const seen = new Set<string>();
    return rows.filter((r) => !seen.has(r.thread) && seen.add(r.thread)).slice(0, limit).map((r) => ({ thread: r.thread, ...turnParts(r), time: r.time, exact: r.exact }));
  });
}
