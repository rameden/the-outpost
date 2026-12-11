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
import { codeIndex, extractTags } from "./tags.service.js";
import { loadLinks, linkRoot } from "../projects/links.service.js";
import { GENERAL, getProject, history } from "../projects/conversations.service.js";
import { currentProjectId, currentSignal, currentWorkspaces, inScope } from "../run/context.service.js";
import { engineStamp, langOf } from "./treesitter.service.js";
import { codeMeaningOn, embedFiles, forgetMeaningRoot, nearDefs, vectorsFor } from "./codemeaning.service.js";
import { gitFilterOverrides, gitSafeEnv } from "../run/sandbox.service.js";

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

// ---------- The graph ----------
export type Def = { name: string; kind: string; line: number };
// binds: in JavaScript and TypeScript, a name the file imports, and the file (in the graph) and
// name it comes from. stars: the files it re-exports everything from.
export type FileTags = { path: string; sha: string; defs: Def[]; refs: Map<string, number>; binds?: Map<string, { file: string; name: string }>; stars?: string[] };
export type Graph = { key: string; root: string; files: FileTags[] };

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
    const n = Number(size);
    if (!Number.isFinite(n) || n > MAX_BYTES) continue;
    out.push({ path, sha, size: n });
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

/** Blobs' bytes, by SHA, from one `git cat-file --batch`. */
function readBlobs(root: string, shas: string[]): Promise<Map<string, Buffer>> {
  return new Promise((resolveIt, reject) => {
    const p = spawn("git", ["cat-file", "--batch"], { cwd: root, stdio: ["pipe", "pipe", "ignore"], env: gitSafeEnv() });
    const chunks: Buffer[] = [];
    p.stdout.on("data", (c: Buffer) => chunks.push(c));
    p.on("error", reject);
    p.on("close", () => {
      const all = Buffer.concat(chunks), out = new Map<string, Buffer>();
      let at = 0;
      while (at < all.length) {
        const nl = all.indexOf(10, at);
        if (nl < 0) break;
        const [sha, type, size] = all.subarray(at, nl).toString("utf8").split(" ");
        if (type === "missing" || size === undefined) { at = nl + 1; continue; }
        const n = Number(size);
        out.set(sha, all.subarray(nl + 1, nl + 1 + n));
        at = nl + 1 + n + 1;
      }
      resolveIt(out);
    });
    p.stdin.end(shas.join("\n") + "\n");
  });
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
      const tags = await extractTags(b.path, content.toString("utf8"));
      if (tags) { const lang = langOf(b.path)!; writes.push(() => store.putBlob(b.sha, lang, tags)); }
      // Parsing is synchronous: let the server answer other requests now and then.
      if (++n % 25 === 0) await new Promise((r) => setImmediate(r));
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
    const raw = mine.get(b.sha);
    if (raw) withBindings(f, raw, has);
    files.push(f);
  }
  return { key, root, files };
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
  for (const m of text.matchAll(re)) {
    const [, verb, clause, spec] = m;
    const line = text.slice(0, m.index).split("\n").length;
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
const graphs = new Map<string, Promise<Graph>>(); // root → its graph, being built or built
const lines = new Map<string, string[]>();         // blob SHA → its lines, for the definitions shown (a few hundred kept)
const graphShas = new Map<string, string[]>();     // root → the blobs of its built graph: the bindings worth keeping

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

async function lineReader(root: string, g: Graph, paths: string[]): Promise<(path: string, line: number) => string | undefined> {
  const shaOf = new Map(g.files.map((f) => [f.path, f.sha]));
  const missing = [...new Set(paths.map((p) => shaOf.get(p)).filter((s): s is string => !!s && !lines.has(s)))];
  if (missing.length) {
    const bytes = await readBlobs(root, missing).catch(() => new Map<string, Buffer>());
    for (const [sha, b] of bytes) lines.set(sha, b.toString("utf8").split("\n"));
    while (lines.size > 400) lines.delete(lines.keys().next().value!);
  }
  return (path, line) => { const s = shaOf.get(path); return s ? lines.get(s)?.[line - 1] : undefined; };
}

/** The map of one folder for a task, as text within budget (no heading). named: the task pointed at something here. */
export async function mapOf(root: string, task: string, budget: number, opts: { store?: CodeTags; changed?: string[]; meaning?: boolean; meaningWait?: number } = {}): Promise<{ text: string; named: boolean }> {
  const store = opts.store ?? storeFor(root);
  const g = await graphOf(root, store);
  const focus = focusOf(task, opts.changed);
  if (opts.meaning ?? codeMeaningOn()) focus.near = await meaningIn(root, g, store, task, opts.meaningWait);
  const all = rankDefs(g, focus), named = all.named;
  // When the task points somewhere, only what scores near the top: past that it's the rest of the
  // repo, which costs its tokens on every turn and tells the model nothing.
  const ranked = named ? all.ranked.filter((d, i) => i < MIN_SHOWN || d.rank >= CUT * all.ranked[0].rank) : all.ranked;
  if (!ranked.length) return { text: "", named };
  const top = [...new Set(ranked.slice(0, Math.ceil(budget / 8)).map((d) => d.path))];
  const lineOf = await lineReader(root, g, top);
  return { text: fit(ranked, budget, lineOf), named };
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
  const env = gitSafeEnv(await gitFilterOverrides(root).catch(() => [] as [string, string][]));
  const git = (...args: string[]) => run("git", args, { cwd: root, timeout: 3000, env }).then((r) => r.stdout.split("\n").filter(Boolean)).catch(() => [] as string[]);
  const [base] = await git("merge-base", "HEAD", "origin/HEAD");
  const [mine, branch] = await Promise.all([git("diff", "--name-only", "--relative", "HEAD"), base ? git("diff", "--name-only", "--relative", `${base}..HEAD`) : Promise.resolve([] as string[])]);
  return [...new Set([...mine, ...branch])];
}

/**
 * The codemap block: one section per folder, the budget split between them (twice it when the task
 * names nothing in any of them). Empty when there's nothing to show.
 */
export async function codeMapBlock(places: MapPlace[], task: string, opts: { changed?: boolean; budget?: number; store?: (p: MapPlace) => CodeTags } = {}): Promise<string> {
  if (!places.length) return "";
  const total = opts.budget ?? MAP_BUDGET;
  const each = Math.floor(total / places.length);
  const maps = await Promise.all(places.map(async (p) => {
    const changed = opts.changed ? await changedFiles(p.root) : undefined;
    return { p, changed, ...(await mapOf(p.root, task, each, { store: (opts.store ?? linkStore)(p), changed, meaningWait: MEANING_MS })) };
  }));
  let shown = maps;
  if (!maps.some((m) => m.named) && total > 0) {
    // The task names nothing here: a wider look at the folders' shape, up to twice the budget.
    shown = await Promise.all(maps.map(async (m) => ({ ...m, ...(await mapOf(m.p.root, task, each * 2, { store: (opts.store ?? linkStore)(m.p), changed: m.changed, meaningWait: MEANING_MS })) })));
  }
  const sections = shown.filter((m) => m.text).map((m) => `### links/${m.p.name}/\n${m.text}`);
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

/** The codemap block for this run, waiting for it while it's built (agent.service.ts), and whether it was sent. changed: start from the files changed (the Warden). Never throws. */
export async function codeMapForRun(task: string, changed = false): Promise<{ text: string; note: MapNote }> {
  const started = Date.now();
  const done = (text: string, why?: MapNote["why"], error?: string) => ({ text, note: { sent: !why, ...(why ? { why } : {}), ms: Date.now() - started, ...(error ? { error } : {}) } });
  try {
    if (mapsOff()) return done("", "off");
    if (!mapsOnHere()) return done("", "project");
    // A folder outside git has no map, and would fail the others' with it.
    const places = placesInScope().filter((p) => inGitRepo(p.root));
    if (!places.length) return done("", "none");
    const r = await mapInTime(() => codeMapBlock(places, task, { changed }), READY_MS, currentSignal());
    return done(r.text, r.why ?? (r.text ? undefined : "empty"), r.error);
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
export function resetMaps(): void { graphs.clear(); lines.clear(); bindingsOf.clear(); graphShas.clear(); }
/** For tests: how much is held in memory. */
export const mapsHeld = () => ({ graphs: [...graphs.keys()], bindings: bindingsOf.size });
