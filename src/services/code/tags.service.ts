// Tags: what a source file defines (functions, classes, methods, types…) and the names it uses
// (calls, types, imports…), found by tree-sitter (treesitter.service.ts) with the tags queries
// vendored beside it, and kept per linked folder in codetags.store.ts.
//
// References are by name, not by type: a call to `save` is a reference to every `save` there
// is, and a call through an alias or a re-export under another name isn't one. The tools that
// show them say so (codetools.tool.ts). Language servers, which follow types, are a later step.
//
// Keeping in step: refresh() looks at the files under the folder asked about. A file whose size
// and time haven't moved isn't read; one that has is read and hashed the way git hashes a blob,
// and parsed only if no file with that content has been parsed before. Files that are gone are
// dropped. A first look at a large folder is held to a time budget: what's left is counted, and
// done on the next call.
//
// The camp's read boundaries aren't known here: the caller passes accept(), which says what may
// be read, and shows only what its agent may see.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { listFiles } from "../projects/search.service.js";
import { codeTagsPath, openCodeTags, type CodeTags, type DefQuery, type Found, type PathRange, type StoredTag } from "../../stores/codetags.store.js";
import { engineStamp, langOf, parseWith, TOO_SLOW } from "./treesitter.service.js";
import { gitSafeEnv } from "../run/sandbox.service.js";

export type Tag = StoredTag;

const MAX_BYTES = 1_000_000;   // a larger file isn't indexed
const MAX_FILES = 25_000;      // files looked at in one folder
const MAX_TAGS = 10_000;       // tags kept from one file (a generated file can have far more)
const BUDGET_MS = 20_000;      // parsing in one call, before it answers with what it has
const SETTLE_MS = 2000;        // a file changed this recently is hashed again next time (its time may not move)

// ---------- One file ----------
// A name as the code writes it, cut to the part that is the name: Foo<T> → Foo, a.b.C → C, $x → x.
function cleanName(raw: string): string | null {
  let n = raw.trim().replace(/<[\s\S]*$/, "").replace(/\([\s\S]*$/, "");
  n = n.split(/::|\.|\\/).pop()!.replace(/^[$]+/, "");
  if (!n || n.length > 120 || /\s/.test(n)) return null;
  return n;
}
// A test's name is a sentence: kept as written, on one line.
const testName = (raw: string): string | null => raw.replace(/\s+/g, " ").trim().slice(0, 120) || null;

// A minified or generated file has very long lines; its tags would be noise.
// (Lines a thousand characters long on average.)
function looksMinified(text: string): boolean {
  if (text.length < 100_000) return false;
  const enough = text.length / 1000;
  let lines = 0;
  for (let i = text.indexOf("\n"); i >= 0 && lines < enough; i = text.indexOf("\n", i + 1)) lines++;
  return lines < enough;
}

// The definitions and references in one file, in the order they appear. null when there's no
// grammar for it or tree-sitter isn't there; TOO_SLOW when reading it was given up (parseWith),
// which the index remembers, so the file isn't tried again until it changes.
export async function readTags(file: string, text: string): Promise<Tag[] | null | typeof TOO_SLOW> {
  const lang = langOf(file);
  if (!lang) return null;
  if (text.includes("\u0000") || looksMinified(text)) return [];
  return parseWith(lang, text, (_tree, matches) => {
    type Found = Tag & { start: number; end: number; pattern: number };
    const best = new Map<string, Found>();
    for (const m of matches()) {
      let name, role;
      for (const c of m.captures) {
        if (c.name === "name") name = c.node;
        else if (c.name.startsWith("definition.") || c.name.startsWith("reference.")) role = c;
      }
      if (!name || !role) continue;
      const def = role.name.startsWith("definition.");
      const kind = role.name.slice(role.name.indexOf(".") + 1);
      const clean = kind === "test" ? testName(name.text) : cleanName(name.text);
      if (!clean) continue;
      const at = name.startPosition;
      const key = `${def ? "d" : "r"}:${at.row}:${at.column}`;
      const had = best.get(key);
      // Two patterns on one name (a method is also a function): the one written first is the more specific.
      if (had && had.pattern <= m.patternIndex) continue;
      best.set(key, {
        name: clean, kind, def, line: at.row + 1, col: at.column, endLine: role.node.endPosition.row + 1, depth: 0,
        start: role.node.startIndex, end: role.node.endIndex, pattern: m.patternIndex,
      });
    }
    const found = [...best.values()];
    // A definition's own name isn't a use of it.
    const defined = new Set(found.filter((t) => t.def).map((t) => `${t.line}:${t.col}`));
    const kept = found.filter((t) => t.def || !defined.has(`${t.line}:${t.col}`));
    // How deep each definition sits: how many others it's inside.
    const defs = kept.filter((t) => t.def).sort((a, b) => a.start - b.start || b.end - a.end);
    const open: number[] = [];
    for (const d of defs) {
      while (open.length && open[open.length - 1] <= d.start) open.pop();
      d.depth = open.length;
      open.push(d.end);
    }
    return kept
      .sort((a, b) => a.line - b.line || a.col - b.col)
      .slice(0, MAX_TAGS)
      .map(({ start: _s, end: _e, pattern: _p, ...t }) => t);
  });
}

/** The same for a caller that has nothing to say of a file that was given up: null for that too. */
export async function extractTags(file: string, text: string): Promise<Tag[] | null> {
  const tags = await readTags(file, text);
  return tags === TOO_SLOW ? null : tags;
}

// ---------- A folder's index ----------
export type CodeIndex = { link: string; root: string; store: CodeTags };
// What to look at: one file, or everything under a folder.
export type Scope = { abs: string; isFile: boolean };

// Which repository a folder belongs to: its shared .git folder, so all of its worktrees use one
// index. A folder outside git is itself.
const identities = new Map<string, string>();
function repoIdentity(root: string): string {
  let id = identities.get(root);
  if (id) return id;
  try {
    const out = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000, env: gitSafeEnv() }).trim();
    id = realpathSync(resolve(root, out));
  } catch (e) {
    try { id = realpathSync(root); } catch { id = resolve(root); }
    if ((e as NodeJS.ErrnoException).code === "ETIMEDOUT") return id; // git never said: asked again next time
  }
  identities.set(root, id);
  return id;
}

const hashOf = (root: string) => createHash("sha1").update(repoIdentity(root)).digest("hex").slice(0, 10);

// The index for a linked folder (link: its name; "outpost" for the outpost's own folder).
export function codeIndex(link: string, root: string): CodeIndex {
  return { link, root, store: openCodeTags(link, hashOf(root), engineStamp()) };
}
/** Where a linked folder's index is kept, without opening (or making) it. The folder must be there: else it's named by its path, not its repository. */
export const codeIndexFile = (link: string, root: string): string => codeTagsPath(link, hashOf(root));
/** A folder that's gone: which repository it was in is forgotten (a folder made there again is asked again). */
export function forgetIdentity(root: string): void {
  const at = resolve(root);
  for (const key of [...identities.keys()]) if (resolve(key) === at) identities.delete(key);
}

export const rangeOf = (scope: Scope): PathRange =>
  scope.isFile ? { lo: scope.abs, hi: scope.abs } : { lo: scope.abs.replace(/[\\/]+$/, "") + sep, hi: scope.abs.replace(/[\\/]+$/, "") + sep + "￿" };

// git's name for some content: the SHA-1 of "blob <size>\0" and the bytes.
export const gitBlobSha = (bytes: Buffer): string => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

// Hidden folders (.git, .claude and its worktrees, .venv…) and hidden files aren't indexed.
const hidden = (rel: string) => rel.split("/").some((part) => part.startsWith("."));

export type RefreshStats = {
  files: number;      // source files in the scope
  reused: number;     // unchanged since last time: not read
  hashed: number;     // read and hashed
  parsed: number;     // parsed (content not seen before)
  removed: number;    // gone since last time
  pending: number;    // left for the next call (the time budget ran out)
  truncated: boolean; // the folder has more files than are looked at
  slow: string[];     // files in the scope with no tags because reading them was given up
};

// One refresh of an index at a time; a second caller waits for the first and then looks again.
const running = new Map<string, Promise<unknown>>();
function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (running.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
  running.set(key, next);
  return next.finally(() => { if (running.get(key) === next) running.delete(key); });
}

export function refresh(ix: CodeIndex, scope: Scope, opts: { accept: (abs: string) => boolean; budgetMs?: number }): Promise<RefreshStats> {
  return oneAtATime(ix.store.file || `${ix.link}|${ix.root}`, async () => {
    const deadline = Date.now() + (opts.budgetMs ?? BUDGET_MS);
    let listed: string[];
    let truncated = false;
    if (scope.isFile) listed = langOf(scope.abs) ? [scope.abs] : [];
    else {
      const l = await listFiles(scope.abs);
      truncated = l.truncated;
      listed = l.files.filter((f) => langOf(f) && !hidden(f)).map((f) => join(scope.abs, f));
      if (listed.length > MAX_FILES) { listed = listed.slice(0, MAX_FILES); truncated = true; }
    }
    const store = ix.store;
    const known = store.stamps(rangeOf(scope));
    const stats: RefreshStats = { files: listed.length, reused: 0, hashed: 0, parsed: 0, removed: 0, pending: 0, truncated, slow: [] };
    const seen = new Set<string>();
    let writes: (() => void)[] = [];
    const flush = () => { if (writes.length) { const w = writes; writes = []; store.batch(() => w.forEach((f) => f())); } };
    let sinceYield = 0;

    for (const abs of listed) {
      let st;
      try { st = statSync(abs); } catch { continue; }
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      seen.add(abs);
      const was = known.get(abs);
      if (was && was.mtime !== 0 && was.size === st.size && was.mtime === st.mtimeMs) { stats.reused++; continue; }
      if (Date.now() > deadline) { stats.pending++; continue; }
      if (!opts.accept(abs)) continue; // not this agent's to read: left as it was
      let bytes: Buffer;
      try { bytes = readFileSync(abs); } catch { seen.delete(abs); continue; }
      const sha = gitBlobSha(bytes);
      stats.hashed++;
      if (!store.hasBlob(sha)) {
        const tags = await readTags(abs, bytes.toString("utf8"));
        if (!tags) continue; // the grammar didn't load: tried again next time
        const lang = langOf(abs)!;
        writes.push(() => store.putBlob(sha, lang, tags === TOO_SLOW ? null : tags));
        stats.parsed++;
        if (tags === TOO_SLOW) sinceYield = 25; // it held the server up long enough
      }
      const settled = Date.now() - st.mtimeMs > SETTLE_MS;
      const size = st.size, mtime = settled ? st.mtimeMs : 0;
      writes.push(() => store.setFile(abs, { size, mtime, sha }));
      if (writes.length >= 400) flush();
      // Parsing is synchronous: let the server answer other requests now and then.
      if (++sinceYield >= 25) { sinceYield = 0; flush(); await new Promise((r) => setImmediate(r)); }
    }
    flush();
    if (!truncated) {
      const gone = [...known.keys()].filter((p) => !seen.has(p));
      if (gone.length) store.batch(() => store.dropFiles(gone));
      stats.removed = gone.length;
    }
    if (stats.removed || stats.hashed) store.prune(); // a changed file leaves its old content's tags behind
    stats.slow = store.slow(rangeOf(scope)).filter(opts.accept);
    return stats;
  });
}

export const definitions = (ix: CodeIndex, scope: Scope, q: DefQuery): Found => ix.store.defs(rangeOf(scope), q);
export const references = (ix: CodeIndex, scope: Scope, name: string, limit: number): Found => ix.store.refs(rangeOf(scope), name, limit);
