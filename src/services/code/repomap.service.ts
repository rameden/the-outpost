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
import { dirname, join, resolve } from "node:path";
import { openCodeTags, type CodeTags, type StoredTag } from "../../stores/codetags.store.js";
import { codeIndex, extractTags } from "./tags.service.js";
import { loadLinks, linkRoot } from "../projects/links.service.js";
import { getProject } from "../projects/conversations.service.js";
import { currentProjectId, currentWorkspaces, inScope } from "../run/context.service.js";
import { engineStamp, langOf } from "./treesitter.service.js";

const run = promisify(execFile);

/** The plan's budget for the whole map: 6,000 characters (~1.5k tokens), split across the links in scope. */
export const MAP_BUDGET = 6000;
const MAX_FILES = 20_000;      // files in one map's graph
const MAX_BYTES = 1_000_000;   // a larger blob isn't parsed (as tags.service.ts)
const READY_MS = 300;          // how long a run waits for the map before it goes without
const SIG_CHARS = 110;         // a definition's line, cut to this
const HEAD_PREFIX = "head:";

// ---------- The graph ----------
export type Def = { name: string; kind: string; line: number };
export type FileTags = { path: string; sha: string; defs: Def[]; refs: Map<string, number> };
export type Graph = { key: string; root: string; files: FileTags[] };

/** HEAD's source files under root: path (relative to root), blob SHA and size. */
async function headBlobs(root: string): Promise<{ path: string; sha: string; size: number }[]> {
  const { stdout } = await run("git", ["ls-tree", "-r", "-l", "-z", "HEAD"], { cwd: root, maxBuffer: 256 * 1024 * 1024, timeout: 20_000 });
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
    const p = spawn("git", ["cat-file", "--batch"], { cwd: root, stdio: ["pipe", "pipe", "ignore"] });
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

  const files: FileTags[] = [];
  for (const b of blobs) {
    const tags = store.ofFile(storeKey(root, b.path));
    if (!tags) continue;
    files.push(toFileTags(b.path, b.sha, tags));
  }
  return { key, root, files };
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
    const ds = definers.get(name)!;
    let mul = Math.max(Math.log((n + 1) / (ds.length + (users.get(name) ?? 0))), 0.05);
    if (said(name)) mul *= 10;
    else if (wordScore.has(name)) mul *= 1 + 4 * wordScore.get(name)!;
    if (name.startsWith("_")) mul *= 0.1;
    if (ds.length > 5) mul *= 0.1; // defined all over: a common method name
    return mul;
  };
  const edges: [number, number][][] = files.map(() => []);
  files.forEach((f, i) => {
    const out = new Map<number, number>();
    for (const [name, count] of f.refs) {
      const ds = definers.get(name);
      if (!ds) continue;
      const w = weight(name) * Math.sqrt(count);
      for (const j of ds) if (j !== i) out.set(j, (out.get(j) ?? 0) + w);
    }
    edges[i] = [...out];
  });

  // Where the walk restarts: what the task points at.
  const personal = new Array<number>(n).fill(0);
  const pathHits = (path: string) => focus.paths.some((p) => path === p || path.endsWith("/" + p) || (p.includes("/") && path.includes(p)));
  const changed = new Set(focus.changed ?? []);
  files.forEach((f, i) => {
    if (pathHits(f.path) || changed.has(f.path)) personal[i] += 1;
    // The file's own path, by its words: "the inventory store" is src/inventory/store.ts.
    const pw = stems(f.path.replace(/\.[a-z0-9]+$/i, ""));
    const pathWords = pw.length && focus.words.size ? pw.filter((w) => focus.words.has(w)).length / pw.length : 0;
    let best = 0;
    for (const d of f.defs) { const ws = wordScore.get(d.name) ?? 0; best = Math.max(best, said(d.name) ? 1 : ws >= 0.5 ? ws * ws : 0); }
    personal[i] += best + 0.5 * pathWords * pathWords;
  });
  const named = personal.some((x) => x >= 0.25);
  const rank = pageRank(n, edges, named ? personal : personal.map(() => 1));

  // Each file's rank flows to the definitions it uses, in proportion to the edge weights.
  const flowed = new Map<string, number>(); // `${file}\0${name}`
  files.forEach((f, i) => {
    const total = edges[i].reduce((a, [, w]) => a + w, 0);
    if (!total) return;
    for (const [name, count] of f.refs) {
      const ds = definers.get(name);
      if (!ds) continue;
      const each = (rank[i] * weight(name) * Math.sqrt(count)) / total;
      for (const j of ds) if (j !== i) { const k = `${j}\0${name}`; flowed.set(k, (flowed.get(k) ?? 0) + each); }
    }
  });
  // A definition's score: what flowed to it (as a share of the most any got), plus how plainly the
  // task names it. Mixed, not multiplied: a definition the task describes in so many words comes
  // ahead even when little uses it, and one a step past it still comes up by the flow alone.
  const base = (i: number, name: string) => (flowed.get(`${i}\0${name}`) ?? 0) + rank[i] * 0.05; // a little of the file's own rank: an unused definition in a file the task is about still counts
  let most = 0;
  files.forEach((f, i) => { for (const d of f.defs) most = Math.max(most, base(i, d.name)); });
  const ranked: Ranked[] = [];
  files.forEach((f, i) => {
    for (const d of f.defs) {
      const ws = wordScore.get(d.name) ?? 0;
      ranked.push({ ...d, path: f.path, rank: (most ? base(i, d.name) / most : 0) + (said(d.name) ? 2 : 0) + ws * ws });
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
  next.catch(() => { if (graphs.get(root) === next) graphs.delete(root); });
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
export async function mapOf(root: string, task: string, budget: number, opts: { store?: CodeTags; changed?: string[] } = {}): Promise<{ text: string; named: boolean }> {
  const g = await graphOf(root, opts.store ?? storeFor(root));
  const { ranked, named } = rankDefs(g, focusOf(task, opts.changed));
  if (!ranked.length) return { text: "", named };
  const top = [...new Set(ranked.slice(0, Math.ceil(budget / 8)).map((d) => d.path))];
  const lineOf = await lineReader(root, g, top);
  return { text: fit(ranked, budget, lineOf), named };
}

// ---------- In the prompt ----------
export type MapPlace = { name: string; root: string };

/** Files changed on this branch (since it left the default one) and not yet committed: the Warden's starting points. */
export async function changedFiles(root: string): Promise<string[]> {
  const git = (...args: string[]) => run("git", args, { cwd: root, timeout: 3000 }).then((r) => r.stdout.split("\n").filter(Boolean)).catch(() => [] as string[]);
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
    return { p, changed, ...(await mapOf(p.root, task, each, { store: (opts.store ?? linkStore)(p), changed })) };
  }));
  let shown = maps;
  if (!maps.some((m) => m.named) && total > 0) {
    // The task names nothing here: a wider look at the folders' shape, up to twice the budget.
    shown = await Promise.all(maps.map(async (m) => ({ ...m, ...(await mapOf(m.p.root, task, each * 2, { store: (opts.store ?? linkStore)(m.p), changed: m.changed })) })));
  }
  const sections = shown.filter((m) => m.text).map((m) => `### links/${m.p.name}/\n${m.text}`);
  if (!sections.length) return "";
  return "## Code map (as of HEAD)\n" +
    "Definitions in the linked folders that likely bear on this task, ranked by how the code uses them and what the task says. " +
    "Paths are under the folder's heading; the line number and the line are as of the last commit. It's a starting point: " +
    "symbols, find_references and read_file show the code as it is now.\n\n" + sections.join("\n\n");
}

/** The map if it's ready within READY_MS, else nothing (it goes on building, for the next run). Never throws. */
export async function mapBlockInTime(make: () => Promise<string>, ms = READY_MS): Promise<string> {
  const building = make().catch(() => "");
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((r) => { timer = setTimeout(() => r(""), ms); timer.unref?.(); });
  try { return await Promise.race([building, late]); } finally { clearTimeout(timer); }
}

/** Starts building the graphs for these folders, without waiting on it. */
export function warmMaps(places: MapPlace[], store?: (p: MapPlace) => CodeTags): void {
  if (mapsOff()) return;
  // Only inside a git repo: a folder that isn't one has no map, and git started in it for nothing
  // would hold it open (on Windows, so that it can't be removed).
  for (const p of places) if (inGitRepo(p.root)) graphOf(p.root, store?.(p) ?? linkStore(p)).catch(() => { /* not a git repo, or no commit yet */ });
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

/** The codemap block for this run, if it's ready in time (agent.service.ts). changed: start from the files changed (the Warden). */
export async function codeMapForRun(task: string, changed = false): Promise<string> {
  if (!mapsOnHere()) return "";
  const places = placesInScope();
  if (!places.length) return "";
  return mapBlockInTime(() => codeMapBlock(places, task, { changed }));
}

/** Warms the maps of the linked folders in scope, or of the ones named (a folder just linked). */
export function warmLinked(names?: string[], project?: string): void {
  try {
    if (!mapsOnHere(project)) return;
    const links = loadLinks().filter((l) => (names ? names.includes(l.name) : true));
    warmMaps(links.map((l) => ({ name: l.name, root: linkRoot(l) })));
  } catch { /* only a warm-up */ }
}

/** For tests: forget the graphs kept in memory. */
export function resetMaps(): void { graphs.clear(); lines.clear(); }
