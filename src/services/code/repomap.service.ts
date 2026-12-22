// The repo map: a short list of the definitions in a linked folder that most likely bear on the
// task, put in the moving part of a crew member's prompt (agent.service.ts, the `codemap` block),
// so the work starts with a sense of where things are instead of a round of grepping.
//
// How it's chosen (after Aider's ranked map):
// - A graph of files. A file that uses a name has an edge to each file that defines it, weighted by
//   how many times it uses it and by how rare the name is (IDF: a name half the repo uses says
//   little about where to look). A name the task says is weighted up.
// - Personalised PageRank over it: the walk restarts at the files the task points at (paths it
//   names, files defining names it says, names that share its words, and for the Warden the files
//   changed). Each file's rank then flows along its edges to the definitions it uses, so a
//   definition a step past what the task names is found too.
// - Fitted to the budget: a binary search over how many of the ranked definitions are shown.
//
// It's built from HEAD's blobs (`git ls-tree -r HEAD`), not the files on disk: every worktree of
// one commit gets the same bytes, and the tags come from the code tags store (codetags.store.ts),
// keyed by blob, so a blob any worktree has parsed isn't parsed again. HEAD's rows sit in the
// store under "head:" keys, apart from the files the tools index, so neither drops the other's.
// It's labelled "as of HEAD": the tools stay live for what has changed since.
//
// The graph for one commit is kept in memory; each task only reranks it. Building it the first
// time can take seconds on a large repo, so it's warmed in the background when a folder is linked
// and when an expedition starts, and a run that finds it not ready goes without (mapBlock).

import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { openCodeTags, type CodeTags, type StoredTag } from "../../stores/codetags.store.js";
import { codeIndex, readTags } from "./tags.service.js";
import { loadLinks, linkRoot } from "../projects/links.service.js";
import { GENERAL, getProject, history } from "../projects/conversations.service.js";
import { currentProjectId, currentSignal, currentWorkspaces, inScope } from "../run/context.service.js";
import { engineStamp, langOf, TOO_SLOW } from "./treesitter.service.js";
import { codeMeaningOn, embedFiles, forgetMeaningRoot, nearDefs, vectorsFor } from "./codemeaning.service.js";
import { gitFilterOverrides, gitSafeEnv } from "../run/sandbox.service.js";
import { otherCampOf } from "../outposts/camps.service.js";

const run = promisify(execFile);

/** The plan's budget for the whole map: 6,000 characters (~1.5k tokens), split across the links in scope. */
export const MAP_BUDGET = 6000;
const MAX_FILES = 20_000;      // files in one map's graph
const MAX_BYTES = 1_000_000;   // a larger blob isn't parsed (as tags.service.ts)
// How long a run waits for a map that's still being built before it goes without (C-1). A map that's
// ready costs no wait at all (about 30 ms to rank); this bounds only the runs that find it building:
// the first after a start, in a new worktree or after HEAD moved. On a 1,800-file repository those
// took 1.0-1.5 s, and the first build ever (nothing cached) 6 s; at 300 ms every one went without.
const READY_MS = 10_000;
const SIG_CHARS = 110;         // a definition's line, cut to this
const CUT = 0.1;               // a named task's map stops at definitions scoring under this share of the best
const MIN_SHOWN = 8;           // but shows at least this many
export const HEAD_PREFIX = "head:";
const NEAR_RESTART = 1;        // how much a definition near the task in meaning adds where the walk restarts (C5)
const NEAR_SCORE = 1;          // and to its own score
const MEANING_MS = 200;        // how long a run's map waits for the task's meaning before it goes without
const LINE_CACHE_BYTES = 2 * 1024 * 1024; // byte budget for cached signature lines across maps
const READ_BATCH_BYTES = 4 * 1024 * 1024; // raw blob bytes per incremental `git cat-file` batch
const READ_BATCH_DEFS = 64;               // definitions probed per incremental fetch step
const MAX_LINE_BYTES = 4096;              // cap bytes decoded per single source line (e.g. minified files)
const MAX_PREFETCH_DEFS = 256;            // extract all defs of a blob up to this count on read

// ---------- The graph ----------
export type Def = { name: string; kind: string; line: number };
// binds: in JavaScript and TypeScript, a name the file imports, and the file (in the graph) and
// name it comes from. stars: the files it re-exports everything from.
export type FileTags = { path: string; sha: string; size?: number; defs: Def[]; refs: Map<string, number>; binds?: Map<string, { file: string; name: string }>; stars?: string[] };
// slow: files with no tags because reading them took too long and was given up.
export type Graph = { key: string; root: string; files: FileTags[]; slow?: { path: string; sha: string }[] };

// The linked repository's own git config isn't trusted (a sandboxed command may have written it):
// every git call here runs with gitSafeEnv, so nothing that config names runs as you.
/** HEAD's source files under root: path (relative to root), blob SHA and size. */
async function headBlobs(root: string): Promise<{ path: string; sha: string; size: number }[]> {
  const { stdout } = await run("git", ["ls-tree", "-r", "-l", "-z", "HEAD"], { cwd: root, maxBuffer: 256 * 1024 * 1024, timeout: 20_000, env: gitSafeEnv() });
  const out: { path: string; sha: string; size: number }[] = [];
  for (const entry of stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const [mode, type, sha, size] = entry.slice(0, tab).split(/\s+/);
    const path = entry.slice(tab + 1);
    if (type !== "blob" || mode === "120000" || !langOf(path)) continue;
    if (path.split("/").some((p) => p.startsWith("."))) continue; // hidden folders, as the tags index
    if (otherCampOf(join(root, path))) continue; // another outpost's own records
    const n = Number(size);
    if (!Number.isFinite(n) || n > MAX_BYTES) continue;
    out.push({ path, sha, size: n });
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

const BLOBS_QUIET_MS = 30_000; // a git that says nothing for this long is ended
/**
 * Streams blobs from one `git cat-file --batch`, invoking `onBlob` as each finishes so we never
 * concatenate all requested blobs into one buffer. Returns total blob payload bytes read.
 */
function streamBlobs(
  root: string,
  shas: string[],
  onBlob: (sha: string, buf: Buffer) => void,
): Promise<number> {
  if (!shas.length) return Promise.resolve(0);
  return new Promise((resolveIt, reject) => {
    const p = spawn("git", ["cat-file", "--batch"], { cwd: root, stdio: ["pipe", "pipe", "ignore"], env: gitSafeEnv() });
    let bytesRead = 0;
    let headerBuf: Buffer = Buffer.alloc(0);
    let currentSha = "";
    let bodySize = 0;
    let bodyGot = 0;
    let bodyChunks: Buffer[] = [];
    let state: "header" | "body" | "trailer" = "header";

    p.stdout.on("data", (chunk: Buffer) => {
      let off = 0;
      while (off < chunk.length) {
        if (state === "header") {
          const nl = chunk.indexOf(10, off);
          if (nl < 0) {
            headerBuf = headerBuf.length ? Buffer.concat([headerBuf, chunk.subarray(off)]) : chunk.subarray(off);
            return;
          }
          const lineBuf = headerBuf.length ? Buffer.concat([headerBuf, chunk.subarray(off, nl)]) : chunk.subarray(off, nl);
          headerBuf = Buffer.alloc(0);
          off = nl + 1;
          const [sha, type, size] = lineBuf.toString("utf8").split(" ");
          if (!sha || type === "missing" || size === undefined) continue;
          const n = Number(size);
          if (!Number.isFinite(n) || n < 0) continue;
          currentSha = sha;
          bodySize = n;
          bodyGot = 0;
          bodyChunks = [];
          bytesRead += n;
          if (n === 0) {
            onBlob(currentSha, Buffer.alloc(0));
            state = "trailer";
          } else {
            state = "body";
          }
        } else if (state === "body") {
          const take = Math.min(bodySize - bodyGot, chunk.length - off);
          const slice = chunk.subarray(off, off + take);
          off += take;
          bodyGot += take;
          if (bodyGot === bodySize) {
            const full = bodyChunks.length ? Buffer.concat([...bodyChunks, slice], bodySize) : slice;
            bodyChunks = [];
            onBlob(currentSha, full);
            state = "trailer";
          } else {
            bodyChunks.push(slice);
          }
        } else {
          off += 1;
          state = "header";
        }
      }
    });
    // Ended when it has said nothing for a while: what it gave by then isn't all of what was asked.
    let quiet = false;
    const hush = () => { quiet = true; p.kill("SIGKILL"); };
    let timer = setTimeout(hush, BLOBS_QUIET_MS);
    p.stdout.on("data", () => { clearTimeout(timer); timer = setTimeout(hush, BLOBS_QUIET_MS); });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", () => {
      clearTimeout(timer);
      if (quiet) reject(new Error("git cat-file took too long, so it was ended")); else resolveIt(bytesRead);
    });
    p.stdin.on("error", () => { /* ignore EPIPE if git exits early */ });
    p.stdin.end(shas.join("\n") + "\n");
  });
}

/** Blobs' bytes, by SHA, from one `git cat-file --batch`. */
function readBlobs(root: string, shas: string[]): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  return streamBlobs(root, shas, (sha, buf) => {
    out.set(sha, buf.byteLength === buf.buffer.byteLength ? buf : Buffer.from(buf));
  }).then(() => out);
}

/** Extracts only the requested 1-based source lines from a blob without decoding the whole file. */
export function extractLines(buf: Buffer, wanted: Iterable<number>, maxLineBytes = MAX_LINE_BYTES): Map<number, string> {
  const out = new Map<number, string>();
  const need = new Set<number>();
  let max = 0;
  for (const n of wanted) {
    if (n >= 1) { need.add(n); if (n > max) max = n; }
  }
  if (!need.size) return out;
  let lineNo = 1, start = 0;
  while (start <= buf.length && lineNo <= max) {
    const nl = buf.indexOf(10, start);
    const end = nl < 0 ? buf.length : nl;
    if (need.has(lineNo)) {
      let s = start;
      while (s < end && (buf[s] === 32 || buf[s] === 9)) s++;
      const sliceEnd = Math.min(end, s + maxLineBytes);
      out.set(lineNo, buf.subarray(s, sliceEnd).toString("utf8").trim());
    }
    if (nl < 0) break;
    start = nl + 1;
    lineNo++;
  }
  return out;
}

const storeKey = (root: string, path: string) => `${HEAD_PREFIX}${root}/${path}`;

/** Brings the store's HEAD rows for root up to date and reads the tags of each file. */
async function buildGraph(root: string, store: CodeTags): Promise<Graph> {
  const blobs = await headBlobs(root);
  const key = createHash("sha1").update(root).update(blobs.map((b) => `${b.sha} ${b.path}`).join("\n")).digest("hex");
  const range = { lo: `${HEAD_PREFIX}${root}/`, hi: `${HEAD_PREFIX}${root}/￿` };
  const known = store.stamps(range);
  const need = blobs.filter((b) => known.get(storeKey(root, b.path))?.sha !== b.sha);
  const unparsed = [...new Set(need.filter((b) => !store.hasBlob(b.sha)).map((b) => b.sha))];
  for (let i = 0; i < unparsed.length; i += 200) {
    const bytes = await readBlobs(root, unparsed.slice(i, i + 200));
    const writes: (() => void)[] = [];
    let n = 0;
    for (const b of need) {
      const content = bytes.get(b.sha);
      if (!content) continue;
      bytes.delete(b.sha); // once per blob
      const tags = await readTags(b.path, content.toString("utf8"));
      if (tags) { const lang = langOf(b.path)!; writes.push(() => store.putBlob(b.sha, lang, tags === TOO_SLOW ? null : tags)); }
      // Parsing is synchronous: let the server answer other requests now and then.
      if (++n % 25 === 0 || tags === TOO_SLOW) await new Promise((r) => setImmediate(r));
    }
    if (writes.length) store.batch(() => writes.forEach((w) => w()));
  }
  const listed = new Set(blobs.map((b) => storeKey(root, b.path)));
  store.batch(() => {
    for (const b of need) if (store.hasBlob(b.sha)) store.setFile(storeKey(root, b.path), { size: b.size, mtime: 0, sha: b.sha });
    const gone = [...known.keys()].filter((k) => !listed.has(k));
    if (gone.length) store.dropFiles(gone);
  });
  if (need.length) store.prune();

  // What each JavaScript or TypeScript file imports and re-exports, from its text (kept by blob).
  // This graph's own are taken now, in one go: another graph finishing meanwhile lets go of the
  // ones no graph it knows of has (pruneBindings), and that may be some of these.
  const mine = new Map<string, RawBindings>();
  const toRead = new Set<string>();
  for (const b of blobs) {
    if (!JS_FILE.test(b.path) || mine.has(b.sha)) continue;
    const had = bindingsOf.get(b.sha);
    if (had) mine.set(b.sha, had); else toRead.add(b.sha);
  }
  const unread = [...toRead];
  for (let i = 0; i < unread.length; i += 200) {
    const bytes = await readBlobs(root, unread.slice(i, i + 200));
    for (const sha of unread.slice(i, i + 200)) {
      const raw = parseBindings(bytes.get(sha)?.toString("utf8") ?? "");
      mine.set(sha, raw);
      bindingsOf.set(sha, raw);
    }
  }
  const has = new Set(blobs.map((b) => b.path));
  const files: FileTags[] = [];
  for (const b of blobs) {
    const tags = store.ofFile(storeKey(root, b.path));
    if (!tags) continue;
    const f = toFileTags(b.path, b.sha, tags);
    f.size = b.size;
    const raw = mine.get(b.sha);
    if (raw) withBindings(f, raw, has);
    files.push(f);
  }
  const slow = new Set(store.slow(range));
  return { key, root, files, slow: blobs.filter((b) => slow.has(storeKey(root, b.path))).map(({ path, sha }) => ({ path, sha })) };
}

// ---------- JavaScript and TypeScript imports ----------
// Tags find names, not where they come from: invoice.ts using `round` would count as using every
// `round` in the repo, and `export { roundToCent as round }` defines nothing. So for these files the
// imports and re-exports are read from the text, and a name imported from a file in the repo goes
// to that file only, along any chain of re-exports, under the name it has there.
const JS_FILE = /\.(?:[cm]?[jt]sx?)$/i;
const EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
export type RawBindings = { imports: [local: string, orig: string, spec: string][]; reexports: [exported: string, orig: string, spec: string, line: number][]; stars: string[] };
const bindingsOf = new Map<string, RawBindings>(); // by blob SHA

export function parseBindings(text: string): RawBindings {
  const out: RawBindings = { imports: [], reexports: [], stars: [] };
  if (!/\b(?:import|export)\b/.test(text)) return out;
  const re = /\b(import|export)\s+(?:type\s+)?([^;'"]*?)\s*from\s*['"]([^'"\n]+)['"]/g;
  let line = 1, nl = text.indexOf("\n"); // the line each match starts on, counted on from the last one
  for (const m of text.matchAll(re)) {
    const [, verb, clause, spec] = m;
    for (; nl >= 0 && nl < m.index; nl = text.indexOf("\n", nl + 1)) line++;
    const braces = clause.match(/\{([^}]*)\}/)?.[1];
    const pairs = (braces ?? "").split(",").map((x) => x.trim().replace(/^type\s+/, "")).filter(Boolean)
      .map((x) => { const [a, b] = x.split(/\s+as\s+/); return [b ?? a, a] as [string, string]; })
      .filter(([a, b]) => /^[\w$]+$/.test(a) && /^[\w$]+$/.test(b));
    if (verb === "import") {
      const dflt = clause.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
      if (/^[\w$]+$/.test(dflt)) out.imports.push([dflt, dflt, spec]);
      for (const [local, orig] of pairs) out.imports.push([local, orig, spec]);
    } else if (/^\*$/.test(clause.trim())) out.stars.push(spec);
    else for (const [exported, orig] of pairs) out.reexports.push([exported, orig, spec, line]);
  }
  return out;
}

/** A relative import's file in the repo (./x, ./x.js for x.ts, ./dir for dir/index.ts), or null. */
export function resolveSpec(from: string, spec: string, has: Set<string>): string | null {
  if (!spec.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  const stem = base.replace(/\.[cm]?[jt]sx?$/, "");
  return [base, ...EXTS.map((e) => stem + e), ...EXTS.map((e) => `${base}/index${e}`)].find((c) => has.has(c)) ?? null;
}

function withBindings(f: FileTags, raw: RawBindings, has: Set<string>): void {
  const binds = new Map<string, { file: string; name: string }>();
  for (const [local, orig, spec] of raw.imports) { const file = resolveSpec(f.path, spec, has); if (file) binds.set(local, { file, name: orig }); }
  for (const [exported, orig, spec, line] of raw.reexports) {
    const file = resolveSpec(f.path, spec, has);
    if (!file) continue;
    if (!f.defs.some((d) => d.name === exported)) f.defs.push({ name: exported, kind: "re-export", line });
    binds.set(orig, { file, name: orig });
    f.refs.set(orig, Math.max(f.refs.get(orig) ?? 0, 1));
  }
  const stars = raw.stars.map((s) => resolveSpec(f.path, s, has)).filter((x): x is string => !!x);
  if (binds.size) f.binds = binds;
  if (stars.length) f.stars = stars;
}

export function toFileTags(path: string, sha: string, tags: StoredTag[]): FileTags {
  const defs: Def[] = [], refs = new Map<string, number>();
  for (const t of tags) {
    if (t.def) { if (t.kind !== "test" && !/\s/.test(t.name)) defs.push({ name: t.name, kind: t.kind, line: t.line }); }
    else refs.set(t.name, (refs.get(t.name) ?? 0) + 1);
  }
  return { path, sha, defs, refs };
}

// ---------- What the task points at ----------
/** A name or a sentence as lower-case word stems: `drainWarehouseQueue` and "draining the warehouse queue" share drain, wareh, queue. */
export function stems(text: string): string[] {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3).map(stem);
}
// A word's stem, roughly: pushing and push, saving and save, events and event, parse and parsing come out the same.
function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2] && !"aeiouls".includes(w[w.length - 1])) w = w.slice(0, -1); // stopp(ing) → stop
  return w.slice(0, 5);
}
const COMMON = new Set(["the", "and", "for", "with", "that", "this", "from", "when", "what", "where", "which", "find", "look", "make", "after", "befor", "there", "their", "some", "into", "fix", "bug", "add", "use", "new", "not", "but", "are", "was", "has", "have", "its", "it's", "they", "them", "then", "than", "file", "code", "func", "error", "wrong", "true", "false", "null", "retur"]);

export type Focus = {
  idents: Set<string>;   // words in the task written like identifiers
  words: Set<string>;    // the task's word stems, less the common ones
  paths: string[];       // paths (or parts of them) the task names
  changed?: string[];    // files changed (the Warden's)
  near?: Map<string, number>; // definitions near the task in meaning, `${path}\0${name}` → 0..1 (codemeaning.service.ts)
};

export function focusOf(task: string, changed?: string[]): Focus {
  const idents = new Set(task.match(/[A-Za-z_$][A-Za-z0-9_$]{2,}/g) ?? []);
  const words = new Set(stems(task).filter((w) => !COMMON.has(w)));
  const paths = [...new Set(task.match(/[\w.-]+(?:\/[\w.-]+)+|[\w-]+\.[a-z]{1,5}\b/g) ?? [])];
  return { idents, words, paths, changed };
}

// ---------- Ranking ----------
export type Ranked = Def & { path: string; rank: number };

/** Personalised PageRank, plain power iteration. edges[i]: [to, weight][] out of node i. */
export function pageRank(n: number, edges: [number, number][][], personal: number[], damping = 0.85, iterations = 40): number[] {
  const sumP = personal.reduce((a, b) => a + b, 0);
  const p = sumP > 0 ? personal.map((x) => x / sumP) : personal.map(() => 1 / n);
  const outW = edges.map((es) => es.reduce((a, [, w]) => a + w, 0));
  let r = p.slice();
  for (let it = 0; it < iterations; it++) {
    const next = p.map((x) => (1 - damping) * x);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      if (!outW[i]) { dangling += r[i]; continue; }
      for (const [j, w] of edges[i]) next[j] += damping * r[i] * (w / outW[i]);
    }
    for (let i = 0; i < n; i++) next[i] += damping * dangling * p[i];
    let delta = 0;
    for (let i = 0; i < n; i++) delta += Math.abs(next[i] - r[i]);
    r = next;
    if (delta < 1e-9) break;
  }
  return r;
}

/** Every definition in the graph, best first for this focus. named: the task pointed at something in the repo. */
export function rankDefs(g: Graph, focus: Focus): { ranked: Ranked[]; named: boolean } {
  const files = g.files, n = files.length;
  if (!n) return { ranked: [], named: false };
  const definers = new Map<string, number[]>();
  files.forEach((f, i) => { for (const d of f.defs) { const l = definers.get(d.name) ?? []; if (l[l.length - 1] !== i) l.push(i); definers.set(d.name, l); } });
  const users = new Map<string, number>();
  for (const f of files) for (const name of f.refs.keys()) if (definers.has(name)) users.set(name, (users.get(name) ?? 0) + 1);

  // How strongly a definition's name matches the task: said outright, or by its words.
  const said = (name: string) => focus.idents.has(name) && definers.has(name);
  const byWords = (name: string) => {
    const parts = stems(name);
    if (!parts.length || !focus.words.size) return 0;
    return parts.filter((p) => focus.words.has(p)).length / parts.length;
  };
  const wordScore = new Map<string, number>();
  for (const name of definers.keys()) { const s = byWords(name); if (s > 0) wordScore.set(name, s); }

  // Edges: user → definer, by uses, IDF, and the task.
  const weight = (name: string) => {
    const ds = definers.get(name) ?? [0];
    let mul = Math.max(Math.log((n + 1) / (ds.length + (users.get(name) ?? 0))), 0.05);
    if (said(name)) mul *= 10;
    else if (wordScore.has(name)) mul *= 1 + 4 * wordScore.get(name)!;
    if (name.startsWith("_")) mul *= 0.1;
    if (ds.length > 5) mul *= 0.1; // defined all over: a common method name
    return mul;
  };
  // Where a name a file uses is defined: the file it's imported from, along re-exports and
  // `export *`, under the name it has there; else every file that defines a name like it.
  const index = new Map(files.map((f, i) => [f.path, i]));
  const definesHere = (j: number, name: string) => files[j].defs.some((d) => d.name === name);
  const follow = (j: number, name: string, depth: number, via?: number[]): [number, string][] => {
    via?.push(j);
    if (definesHere(j, name)) return [[j, name]];
    const f = files[j], b = f.binds?.get(name);
    const next = b ? index.get(b.file) : undefined;
    if (next !== undefined && depth < 6) return follow(next, b!.name, depth + 1, via);
    for (const s of f.stars ?? []) {
      const k = index.get(s);
      if (k === undefined || depth >= 6) continue;
      const found = follow(k, name, depth + 1, via);
      if (found.length) return found;
    }
    return [];
  };
  const targets = (i: number, name: string): [number, string][] => {
    const b = files[i].binds?.get(name), j = b ? index.get(b.file) : undefined;
    if (j !== undefined) return follow(j, b!.name, 0);
    return (definers.get(name) ?? []).map((k) => [k, name] as [number, string]);
  };
  // Each file's uses: [definer, its name there, weight].
  const uses: [number, string, number][][] = files.map((f, i) => {
    const out: [number, string, number][] = [];
    for (const [name, count] of f.refs) for (const [j, there] of targets(i, name)) if (j !== i) out.push([j, there, weight(there) * Math.sqrt(count)]);
    return out;
  });
  const edges: [number, number][][] = uses.map((us) => {
    const out = new Map<number, number>();
    for (const [j, , w] of us) out.set(j, (out.get(j) ?? 0) + w);
    return [...out];
  });

  // Where the walk restarts: what the task points at, by name, by path and (C5) by meaning.
  const nearOf = (path: string, name: string) => focus.near?.get(`${path}\0${name}`) ?? 0;
  const personal = new Array<number>(n).fill(0);
  const pathHits = (path: string) => focus.paths.some((p) => path === p || path.endsWith("/" + p) || (p.includes("/") && path.includes(p)));
  const changed = new Set(focus.changed ?? []);
  files.forEach((f, i) => {
    if (pathHits(f.path) || changed.has(f.path)) personal[i] += 1;
    // The file's own path, by its words: "the inventory store" is src/inventory/store.ts.
    const pw = stems(f.path.replace(/\.[a-z0-9]+$/i, ""));
    const pathWords = pw.length && focus.words.size ? pw.filter((w) => focus.words.has(w)).length / pw.length : 0;
    let best = 0;
    let near = 0;
    for (const d of f.defs) {
      const ws = wordScore.get(d.name) ?? 0;
      best = Math.max(best, said(d.name) ? 1 : ws >= 0.5 ? ws * ws : 0);
      near = Math.max(near, nearOf(f.path, d.name));
    }
    personal[i] += best + 0.5 * pathWords * pathWords + NEAR_RESTART * near * near;
  });
  const named = personal.some((x) => x >= 0.25);
  const rank = pageRank(n, edges, named ? personal : personal.map(() => 1));

  // Each file's rank flows to the definitions it uses, in proportion to the edge weights.
  const flowed = new Map<string, number>(); // `${file}\0${name}`
  uses.forEach((us, i) => {
    const total = us.reduce((a, [, , w]) => a + w, 0);
    for (const [j, there, w] of us) { const k = `${j}\0${there}`; flowed.set(k, (flowed.get(k) ?? 0) + (rank[i] * w) / total); }
  });
  // A definition's score: what flowed to it (as a share of the most any got), plus how plainly the
  // task names it. Mixed, not multiplied: a definition the task describes in so many words comes
  // ahead even when little uses it, and one a step past it still comes up by the flow alone.
  const base = (i: number, name: string) => (flowed.get(`${i}\0${name}`) ?? 0) + rank[i] * 0.05; // a little of the file's own rank: an unused definition in a file the task is about still counts
  let most = 0;
  files.forEach((f, i) => { for (const d of f.defs) most = Math.max(most, base(i, d.name)); });
  // A name the task's own files import from somewhere else: another definition of that name only
  // looks like the one they use (invoice.ts's `round` is roundToCent, not math's round), so its words don't count.
  const shadowed = new Set<string>();
  files.forEach((f, i) => {
    if (personal[i] < 0.25 || !f.binds) return;
    for (const [name, b] of f.binds) {
      const via: number[] = [], j0 = index.get(b.file);
      if (j0 !== undefined) follow(j0, b.name, 0, via);
      const real = new Set(via);
      for (const j of definers.get(name) ?? []) if (!real.has(j)) shadowed.add(`${j}\0${name}`);
    }
  });
  const ranked: Ranked[] = [];
  files.forEach((f, i) => {
    for (const d of f.defs) {
      const ws = shadowed.has(`${i}\0${d.name}`) ? 0 : wordScore.get(d.name) ?? 0;
      const near = nearOf(f.path, d.name);
      ranked.push({ ...d, path: f.path, rank: (most ? base(i, d.name) / most : 0) + (said(d.name) ? 2 : 0) + ws * ws + NEAR_SCORE * near * near });
    }
  });
  ranked.sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path) || a.line - b.line);
  return { ranked, named };
}

// ---------- Fitting it to the budget ----------
/** The top k definitions, grouped by file (files in the order of their best), each line its source line where it names the definition. */
export function render(ranked: Ranked[], k: number, lineOf: (path: string, line: number) => string | undefined): string {
  const byFile = new Map<string, Ranked[]>();
  for (const d of ranked.slice(0, k)) { const l = byFile.get(d.path) ?? []; l.push(d); byFile.set(d.path, l); }
  const out: string[] = [];
  for (const [path, defs] of byFile) {
    out.push(`${path}:`);
    const seen = new Set<string>();
    for (const d of defs.sort((a, b) => a.line - b.line)) {
      const src = lineOf(path, d.line)?.trim();
      const named = src && new RegExp(`(^|[^\\w$])${d.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`).test(src);
      const text = named ? (src!.length > SIG_CHARS ? src!.slice(0, SIG_CHARS - 1) + "…" : src!) : `${d.kind} ${d.name}`;
      const line = `  ${d.line}: ${text}`;
      if (seen.has(line)) continue;
      seen.add(line);
      out.push(line);
    }
  }
  return out.length ? out.join("\n") + "\n" : "";
}

/** The most definitions that fit the budget: a binary search over how many are shown. */
export function fit(ranked: Ranked[], budget: number, lineOf: (path: string, line: number) => string | undefined): string {
  let lo = 0, hi = Math.min(ranked.length, Math.ceil(budget / 8)), best = "";
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const text = render(ranked, mid, lineOf);
    if (text.length <= budget) { lo = mid; best = text; } else hi = mid - 1;
  }
  return lo ? (best || render(ranked, lo, lineOf)) : "";
}

// ---------- One folder ----------
type CachedLines = { byLine: Map<number, string>; bytes: number };
const graphs = new Map<string, Promise<Graph>>(); // root → its graph, being built or built
const lines = new Map<string, CachedLines>();      // blob SHA → extracted def lines, LRU (oldest first)
let lineCacheBytes = 0;
const graphShas = new Map<string, string[]>();     // root → the blobs of its built graph: the bindings worth keeping

const lineEntryBytes = (text: string) => text.length * 2 + 32;
const cachedEntryBytes = (sha: string, byLine: Map<number, string>) => {
  let n = sha.length * 2 + 64;
  for (const text of byLine.values()) n += lineEntryBytes(text);
  return n;
};

function putCachedLines(sha: string, additions: Map<number, string>, maxBytes = LINE_CACHE_BYTES): void {
  if (!additions.size || maxBytes <= 0) return;
  let entry = lines.get(sha);
  if (entry) {
    lines.delete(sha);
    lineCacheBytes -= entry.bytes;
    for (const [ln, text] of additions) {
      if (entry.byLine.has(ln)) continue;
      entry.byLine.set(ln, text);
      entry.bytes += lineEntryBytes(text);
    }
  } else {
    const byLine = new Map(additions);
    entry = { byLine, bytes: cachedEntryBytes(sha, byLine) };
  }
  if (entry.bytes > maxBytes) return;
  lines.set(sha, entry);
  lineCacheBytes += entry.bytes;
  while (lineCacheBytes > maxBytes && lines.size > 0) {
    const oldestKey = lines.keys().next().value!;
    const oldest = lines.get(oldestKey)!;
    lines.delete(oldestKey);
    lineCacheBytes -= oldest.bytes;
  }
}

// The bindings of blobs no built graph has any more (an old commit's, a removed worktree's) go.
function pruneBindings(): void {
  const keep = new Set<string>();
  for (const shas of graphShas.values()) for (const s of shas) keep.add(s);
  for (const sha of [...bindingsOf.keys()]) if (!keep.has(sha)) bindingsOf.delete(sha);
}

/**
 * A folder that's gone (a worktree removed): its graph, the bindings only it had and its vectors
 * are let go (code/codecache.service.ts, which also drops its rows in the store).
 */
export function forgetMapRoot(root: string): void {
  const at = resolve(root);
  for (const key of [...graphs.keys()]) if (resolve(key) === at) graphs.delete(key);
  for (const key of [...graphShas.keys()]) if (resolve(key) === at) graphShas.delete(key);
  pruneBindings();
  forgetMeaningRoot(at);
}

/** A store for a folder outside the camp's links (the eval's repo): one per root, in its own cache file. */
export function storeFor(root: string, link = "map"): CodeTags {
  return openCodeTags(link, createHash("sha1").update(root).digest("hex").slice(0, 10), engineStamp());
}

/** A linked folder's store: the same one its symbols and find_references use. */
export const linkStore = (p: MapPlace): CodeTags => codeIndex(p.name, p.root).store;

/** The graph for root's HEAD: built once per commit, again when HEAD moves. */
export function graphOf(root: string, store: CodeTags): Promise<Graph> {
  const had = graphs.get(root);
  const next = (async () => {
    const prev = had ? await had.catch(() => undefined) : undefined;
    if (prev) {
      // Still the same commit? Listing HEAD is cheap next to building.
      const listed = await headBlobs(root);
      const key = createHash("sha1").update(root).update(listed.map((b) => `${b.sha} ${b.path}`).join("\n")).digest("hex");
      if (key === prev.key) return prev;
    }
    return buildGraph(root, store);
  })();
  graphs.set(root, next);
  next.then((g) => {
    if (graphs.get(root) !== next) return; // let go of (or built again) meanwhile
    const had = graphShas.get(root);
    graphShas.set(root, g.files.map((f) => f.sha));
    if (had) pruneBindings(); // HEAD moved: the old commit's bindings may have no graph left
  }, () => { if (graphs.get(root) === next) graphs.delete(root); });
  return next;
}

export type BlobStreamer = (root: string, shas: string[], onBlob: (sha: string, buf: Buffer) => void) => Promise<number>;
export type FitOptions = {
  read?: BlobStreamer;
  cacheBytes?: number;
  batchBytes?: number;
  batchDefs?: number;
};
export type FitResult = { text: string; bytesRead: number; filesRead: number };
export type MapOptions = { store?: CodeTags; changed?: string[]; meaning?: boolean; meaningWait?: number };

/**
 * Fetches high-ranked candidates incrementally under a batch byte budget, extracts only the needed
 * definition lines, pins them in a request-local map through `fit`, and promotes the highest-ranked
 * files into the byte-bounded shared LRU cache.
 */
export async function fitRanked(
  root: string,
  g: Graph,
  ranked: Ranked[],
  budget: number,
  opts: FitOptions = {},
): Promise<FitResult> {
  const maxK = Math.min(ranked.length, Math.ceil(budget / 8));
  if (budget <= 0 || maxK <= 0) return { text: "", bytesRead: 0, filesRead: 0 };

  const streamer = opts.read ?? streamBlobs;
  const maxCacheBytes = opts.cacheBytes ?? LINE_CACHE_BYTES;
  const maxBatchBytes = opts.batchBytes ?? READ_BATCH_BYTES;
  const batchDefs = Math.max(1, opts.batchDefs ?? READ_BATCH_DEFS);

  const fileByPath = new Map(g.files.map((f) => [f.path, f]));
  const local = new Map<string, Map<number, string>>();
  const missingShas = new Set<string>();
  const pinLine = (sha: string, ln: number, text: string) => {
    let m = local.get(sha);
    if (!m) { m = new Map(); local.set(sha, m); }
    m.set(ln, text);
  };
  const lineOf = (path: string, line: number): string | undefined => {
    const sha = fileByPath.get(path)?.sha;
    return sha ? local.get(sha)?.get(line) : undefined;
  };

  let loaded = 0;
  let prevGood = 0;
  let prevText = "";
  let bytesRead = 0;
  let filesRead = 0;
  let finalText = "";

  while (loaded < maxK) {
    const toFetch = new Map<string, Set<number>>();
    let batchBytes = 0;
    let next = loaded;
    const stepDefs = prevGood > 0 && prevText.length > 0
      ? Math.max(1, Math.min(batchDefs, Math.ceil((budget - prevText.length) / (prevText.length / prevGood)) + 8))
      : batchDefs;

    while (next < maxK && next - loaded < stepDefs) {
      const d = ranked[next];
      const f = fileByPath.get(d.path);
      if (f && !missingShas.has(f.sha)) {
        const sha = f.sha;
        if (!local.get(sha)?.has(d.line)) {
          const cached = lines.get(sha)?.byLine.get(d.line);
          if (cached !== undefined) {
            pinLine(sha, d.line, cached);
          } else {
            // If we already gathered cache hits in this step, check if they suffice before fetching misses.
            if (toFetch.size === 0 && next > loaded) break;
            const est = f.size ?? 4096;
            if (!toFetch.has(sha)) {
              if (toFetch.size > 0 && batchBytes + est > maxBatchBytes) break;
              toFetch.set(sha, new Set());
              batchBytes += est;
            }
            const want = toFetch.get(sha)!;
            want.add(d.line);
            if (f.defs.length <= MAX_PREFETCH_DEFS) {
              for (const def of f.defs) want.add(def.line);
            }
          }
        }
      }
      next++;
    }

    if (toFetch.size > 0) {
      const shas = [...toFetch.keys()];
      const seen = new Set<string>();
      filesRead += shas.length;
      const got = await streamer(root, shas, (sha, buf) => {
        seen.add(sha);
        const want = toFetch.get(sha);
        if (!want) return;
        const extracted = extractLines(buf, want);
        for (const ln of want) pinLine(sha, ln, extracted.get(ln) ?? "");
      }).catch(() => 0);
      bytesRead += got;
      for (const sha of shas) if (!seen.has(sha)) missingShas.add(sha);
    }

    loaded = next;
    const rendered = render(ranked, loaded, lineOf);
    if (rendered.length > budget) {
      let lo = prevGood, hi = loaded - 1, best = prevText;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const text = render(ranked, mid, lineOf);
        if (text.length <= budget) { lo = mid; best = text; } else hi = mid - 1;
      }
      finalText = lo ? (best || render(ranked, lo, lineOf)) : "";
      break;
    }
    prevGood = loaded;
    prevText = rendered;
    if (loaded === maxK) finalText = prevText;
  }

  // Promote the highest-ranked files into the shared LRU cache (rank 0 = MRU) within maxCacheBytes.
  if (maxCacheBytes > 0) {
    const orderedShas: string[] = [];
    const seenSha = new Set<string>();
    for (let i = 0; i < loaded; i++) {
      const sha = fileByPath.get(ranked[i].path)?.sha;
      if (!sha || seenSha.has(sha)) continue;
      seenSha.add(sha);
      orderedShas.push(sha);
    }
    const keep: [string, Map<number, string>][] = [];
    let remaining = maxCacheBytes;
    for (const sha of orderedShas) {
      const map = local.get(sha);
      if (!map || !map.size) continue;
      const existing = lines.get(sha);
      const merged = existing ? new Map([...existing.byLine, ...map]) : map;
      const sz = cachedEntryBytes(sha, merged);
      if (sz > remaining) continue;
      keep.push([sha, merged]);
      remaining -= sz;
    }
    for (let i = keep.length - 1; i >= 0; i--) {
      putCachedLines(keep[i][0], keep[i][1], maxCacheBytes);
    }
  }

  return { text: finalText, bytesRead, filesRead };
}

async function rankFor(
  root: string,
  task: string,
  opts: MapOptions = {},
): Promise<{ g: Graph; ranked: Ranked[]; named: boolean }> {
  const store = opts.store ?? storeFor(root);
  const g = await graphOf(root, store);
  const focus = focusOf(task, opts.changed);
  if (opts.meaning ?? codeMeaningOn()) focus.near = await meaningIn(root, g, store, task, opts.meaningWait);
  const all = rankDefs(g, focus), named = all.named;
  // When the task points somewhere, only what scores near the top: past that it's the rest of the
  // repo, which costs its tokens on every turn and tells the model nothing.
  const ranked = named ? all.ranked.filter((d, i) => i < MIN_SHOWN || d.rank >= CUT * all.ranked[0].rank) : all.ranked;
  return { g, ranked, named };
}

/** The map of one folder for a task, as text within budget (no heading). named: the task pointed at something here. */
export async function mapOf(root: string, task: string, budget: number, opts: MapOptions = {}): Promise<{ text: string; named: boolean }> {
  const { g, ranked, named } = await rankFor(root, task, opts);
  if (!ranked.length || budget <= 0) return { text: "", named };
  const { text } = await fitRanked(root, g, ranked, budget);
  return { text, named };
}

/**
 * The definitions near the task in meaning (C5). Embeds what isn't yet: with wait, in the
 * background, and only what's embedded by then counts; without, all of it first (the eval).
 * Undefined when there's no model, or nothing in time. Never throws.
 */
async function meaningIn(root: string, g: Graph, store: CodeTags, task: string, wait?: number): Promise<Map<string, number> | undefined> {
  try {
    const vectors = vectorsFor(store.file, root);
    const embedding = embedFiles(g.files, vectors, (shas) => readBlobs(root, shas), root).catch(() => null);
    if (wait === undefined) { await embedding; return await nearDefs(task, g.files, vectors); }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), wait); timer.unref?.(); });
    try { return await Promise.race([nearDefs(task, g.files, vectors).catch(() => undefined), late]); } finally { clearTimeout(timer); }
  } catch { return undefined; }
}

// ---------- In the prompt ----------
export type MapPlace = { name: string; root: string };

/** Files changed on this branch (since it left the default one) and not yet committed: the Warden's starting points. */
export async function changedFiles(root: string): Promise<string[]> {
  // diff against the working tree runs the repository's clean filters: those are switched off too.
  let env: NodeJS.ProcessEnv;
  try { env = gitSafeEnv(await gitFilterOverrides(root)); } catch { return []; } // (settings that couldn't be read: git isn't run, as when it fails)
  const git = (...args: string[]) => run("git", args, { cwd: root, timeout: 3000, env }).then((r) => r.stdout.split("\0").filter(Boolean)).catch(() => [] as string[]);
  const base = (await git("merge-base", "HEAD", "origin/HEAD"))[0]?.trim();
  const [mine, branch] = await Promise.all([git("diff", "--name-only", "-z", "--relative", "HEAD"), base ? git("diff", "--name-only", "-z", "--relative", `${base}..HEAD`) : Promise.resolve([] as string[])]);
  return [...new Set([...mine, ...branch])];
}

// A file with no tags because reading it was given up isn't in the map: its section says so.
const leftOutLine = (slow: Graph["slow"] = []): string =>
  !slow.length ? "" : `\n(Not in this map, since parsing took too long: ${slow.slice(0, 5).map((f) => f.path).join(", ")}${slow.length > 5 ? ` and ${slow.length - 5} more` : ""}. grep and read_file work on ${slow.length === 1 ? "it" : "them"}.)`;

// The files left out of these folders' maps that nobody has been told of: once for each content of a file.
const toldSlow = new Set<string>();
/** What to tell the user of files newly left out of these folders' maps. */
export async function slowNews(places: MapPlace[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of places) {
    const fresh = ((await graphs.get(p.root)?.catch(() => undefined))?.slow ?? []).filter((f) => !toldSlow.has(`${p.name}/${f.path} ${f.sha}`));
    if (!fresh.length) continue;
    for (const f of fresh) toldSlow.add(`${p.name}/${f.path} ${f.sha}`);
    const names = fresh.slice(0, 3).map((f) => `links/${p.name}/${f.path}`).join(", ") + (fresh.length > 3 ? ` and ${fresh.length - 3} more` : "");
    const it = fresh.length === 1 ? "it" : "they";
    out.push(`⚠ ${names} took too long to parse, so ${it} ${fresh.length === 1 ? "isn't" : "aren't"} in the code map or in symbols until ${it} change${fresh.length === 1 ? "s" : ""}. A very long chain of calls is the usual reason: split it up, or leave the file to grep.`);
  }
  return out;
}

/**
 * The codemap block: one section per folder, the budget split between them (twice it when the task
 * names nothing in any of them). Empty when there's nothing to show.
 */
export async function codeMapBlock(places: MapPlace[], task: string, opts: { changed?: boolean; budget?: number; store?: (p: MapPlace) => CodeTags } = {}): Promise<string> {
  if (!places.length) return "";
  const total = opts.budget ?? MAP_BUDGET;
  const each = Math.floor(total / places.length);
  const rankedPlaces = await Promise.all(places.map(async (p) => {
    const changed = opts.changed ? await changedFiles(p.root) : undefined;
    const r = await rankFor(p.root, task, { store: (opts.store ?? linkStore)(p), changed, meaningWait: MEANING_MS });
    return { p, ...r };
  }));
  // When the task names nothing in any folder, a wider look at the folders' shape, up to twice the budget.
  const perPlace = !rankedPlaces.some((m) => m.named) && total > 0 ? each * 2 : each;
  const shown = await Promise.all(rankedPlaces.map(async (m) => ({
    p: m.p,
    text: m.ranked.length && perPlace > 0 ? (await fitRanked(m.p.root, m.g, m.ranked, perPlace)).text : "",
  })));
  const sections = shown.filter((m) => m.text).map((m) => `### links/${m.p.name}/\n${m.text}` + leftOutLine(rankedPlaces.find((r) => r.p === m.p)?.g.slow));
  if (!sections.length) return "";
  return "## Code map (as of HEAD)\n" +
    "Definitions in the linked folders that likely bear on this task, ranked by how the code uses them and what the task says. " +
    "Paths are under the folder's heading; the line number and the line are as of the last commit. It's a starting point: " +
    "symbols, find_references and read_file show the code as it is now.\n\n" + sections.join("\n\n");
}

/**
 * The map if it's ready within ms, else nothing and why (it goes on building, for the next run).
 * A run stopped meanwhile stops waiting (stopped). Never throws.
 */
export async function mapInTime(make: () => Promise<string>, ms = READY_MS, signal?: AbortSignal): Promise<{ text: string; why?: "late" | "failed" | "stopped"; error?: string }> {
  const building = make().then((text) => ({ text }), (e: unknown) => ({ text: "", why: "failed" as const, error: String((e as Error)?.message ?? e).slice(0, 200) }));
  let timer: NodeJS.Timeout | undefined, onAbort: (() => void) | undefined;
  const late = new Promise<{ text: string; why: "late" }>((r) => { timer = setTimeout(() => r({ text: "", why: "late" }), ms); timer.unref?.(); });
  const stopped = new Promise<{ text: string; why: "stopped" }>((r) => {
    onAbort = () => r({ text: "", why: "stopped" });
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([building, late, stopped]); } finally { clearTimeout(timer); if (onAbort) signal?.removeEventListener("abort", onAbort); }
}

/** Starts building the graphs for these folders, without waiting on it. */
export function warmMaps(places: MapPlace[], store?: (p: MapPlace) => CodeTags): void {
  if (mapsOff()) return;
  // Only inside a git repo: a folder that isn't one has no map, and git started in it is for nothing.
  const meaning = codeMeaningOn();
  for (const p of places) {
    if (!inGitRepo(p.root)) continue;
    const s = store?.(p) ?? linkStore(p);
    graphOf(p.root, s)
      .then((g) => (meaning ? embedFiles(g.files, vectorsFor(s.file, p.root), (shas) => readBlobs(p.root, shas), p.root) : null))
      .catch(() => { /* not a git repo, no commit yet, or no model */ });
  }
}

/** Whether a folder sits in a git checkout: a .git (folder or file) in it or above it. */
export function inGitRepo(root: string): boolean {
  for (let d = resolve(root); ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return true;
    if (dirname(d) === d) return false;
  }
}

/** CAMP_CODEMAP=off turns the map off everywhere (the evals' --codemap off). */
export const mapsOff = (): boolean => /^(off|0|false|no)$/i.test(process.env.CAMP_CODEMAP ?? "");

/** Whether this run gets a map: not with CAMP_CODEMAP=off, nor in a project whose settings turn it off. */
export const mapsOnHere = (project = currentProjectId()): boolean => !mapsOff() && getProject(project)?.settings?.codeMap !== "off";

/** The linked folders in this run's scope, each where this run works on it (its worktree, if it has one). */
export function placesInScope(): MapPlace[] {
  const ws = currentWorkspaces();
  return loadLinks().filter((l) => inScope(l.name)).map((l) => ({ name: l.name, root: ws[l.name]?.path ?? linkRoot(l) }));
}

/**
 * Whether a run's map was sent and, if not, why, kept in its trace and quest log (C-1): off (CAMP_CODEMAP),
 * project (the project's switch), none (no linked folder in a git checkout here), late (not built in
 * time), failed, stopped (the run was stopped while it waited), or empty (built, nothing to show). ms: what the run waited.
 */
export type MapNote = { sent: boolean; why?: "off" | "project" | "none" | "late" | "failed" | "stopped" | "empty"; ms: number; error?: string };

/** The codemap block for this run, waiting for it while it's built (agent.service.ts), whether it was sent, and what to tell the user (tell: files newly left out of it). changed: start from the files changed (the Warden). Never throws. */
export async function codeMapForRun(task: string, changed = false): Promise<{ text: string; note: MapNote; tell: string[] }> {
  const started = Date.now();
  const done = (text: string, why?: MapNote["why"], error?: string, tell: string[] = []) => ({ text, tell, note: { sent: !why, ...(why ? { why } : {}), ms: Date.now() - started, ...(error ? { error } : {}) } });
  try {
    if (mapsOff()) return done("", "off");
    if (!mapsOnHere()) return done("", "project");
    // A folder outside git has no map, and would fail the others' with it.
    const places = placesInScope().filter((p) => inGitRepo(p.root));
    if (!places.length) return done("", "none");
    const r = await mapInTime(() => codeMapBlock(places, task, { changed }), READY_MS, currentSignal());
    // (Late or stopped, the graph is still being built: said by the next run.)
    return done(r.text, r.why ?? (r.text ? undefined : "empty"), r.error, r.why === "late" || r.why === "stopped" ? [] : await slowNews(places));
  } catch (e: unknown) { return done("", "failed", String((e as Error)?.message ?? e).slice(0, 200)); }
}

/** Warms the maps of the linked folders in scope, or of the ones named (a folder just linked). */
export function warmLinked(names?: string[], project?: string): void {
  try {
    if (!mapsOnHere(project)) return;
    const links = loadLinks().filter((l) => (names ? names.includes(l.name) : true));
    warmMaps(links.map((l) => ({ name: l.name, root: linkRoot(l) })));
  } catch { /* only a warm-up */ }
}

/**
 * When the outpost starts: builds the maps of the linked folders a project with the map on works in
 * (or, for a folder in no project, if the general one has it on), one after another in the
 * background, so the first run after a restart doesn't wait. A run in a worktree builds its own,
 * from the tags this leaves cached.
 */
export function warmAtStart(): void {
  try {
    if (mapsOff()) return;
    const projects = history().projects;
    const on = (id: string) => getProject(id)?.settings?.codeMap !== "off";
    const wanted = loadLinks().filter((l) => {
      const its = projects.filter((p) => p.links?.includes(l.name));
      return its.length ? its.some((p) => p.settings?.codeMap !== "off") : on(GENERAL);
    }).map((l) => ({ name: l.name, root: linkRoot(l) })).filter((p) => inGitRepo(p.root));
    void wanted.reduce((before, p) => before.then(() => graphOf(p.root, linkStore(p)).then(() => undefined, () => undefined)), Promise.resolve());
  } catch { /* only a warm-up */ }
}

/** For tests: forget the graphs kept in memory. */
export function resetMaps(): void { graphs.clear(); lines.clear(); lineCacheBytes = 0; bindingsOf.clear(); graphShas.clear(); toldSlow.clear(); }
/** For tests: how much is held in memory. */
export const mapsHeld = () => ({ graphs: [...graphs.keys()], bindings: bindingsOf.size, lineFiles: lines.size, lineBytes: lineCacheBytes });
