// Search by meaning in code (C5, experimental, off unless CAMP_CODE_MEANING=on or a project's
// settings say `codeMeaning: "on"`): the definitions whose meaning is nearest the task's, for a task
// that describes what it wants without naming it ("lift the cap on media uploads" is
// raiseMediaLimits, "Rate and size limits on media").
//
// Each definition is one line of text: its kind, its name (and the name's words, spaced), its
// signature, and the first line of the comment or docstring that goes with it. Not chunks of code:
// one line says what a definition is for, and a definition is what the repo map shows. The lines
// are embedded by the memory's model, here on this machine (memory/embedder.service.ts), and kept
// in the code cache beside the tags (stores/codevectors.store.ts), under the blob SHA of the file
// they're in, so only a file that changed is embedded again.
//
// The repo map (repomap.service.ts) asks nearDefs for the task's nearest definitions, and takes
// them as one more place its walk restarts from, and a little of their score as their own.

import { resolve } from "node:path";
import type { FileTags } from "./repomap.service.js";
import { embedTexts, MODEL_KEY } from "../memory/embedder.service.js";
import { closeCodeVectors, openCodeVectors, dotKept, type CodeVectors } from "../../stores/codevectors.store.js";
import { getProject } from "../projects/conversations.service.js";
import { currentProjectId } from "../run/context.service.js";

/** Raise it when the line a definition is embedded as changes: every vector is made again. */
const LINE_FORMAT = 1;
const SIG_CHARS = 160, DOC_CHARS = 160;
const NEAR_MOST = 12;   // definitions the task's meaning points at
const NEAR_LEAST = 0.3; // nearest under this: the task means nothing here in particular

/** Whether code is searched by meaning here: CAMP_CODE_MEANING=on (or off), else the project's settings. Off by default. */
export function codeMeaningOn(project = currentProjectId()): boolean {
  const env = process.env.CAMP_CODE_MEANING ?? "";
  if (/^(on|1|true|yes)$/i.test(env)) return true;
  if (/^(off|0|false|no)$/i.test(env)) return false;
  try { return getProject(project)?.settings?.codeMeaning === "on"; } catch { return false; }
}

// ---------- One line per definition ----------
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** An identifier's words: `raiseMediaLimits` → "raise media limits". */
export const spaced = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/[_$]+/g, " ").trim().toLowerCase();

/** The first line of text in the comment just above a definition (or the docstring just inside it), or "". line: 1-based. */
export function docLine(lines: string[], line: number): string {
  const text = (s: string) => s.replace(/^\s*(\/\*\*?|\*\/|\*|\/\/\/?|#)\s?/, "").replace(/\*\/\s*$/, "").trim();
  let i = line - 2;
  while (i >= 0 && /^\s*@/.test(lines[i])) i--; // decorators
  const above = (lines[i] ?? "").trim();
  if (above.endsWith("*/")) {
    let top = i;
    while (top > 0 && !lines[top].includes("/*")) top--;
    for (let k = top; k <= i; k++) { const t = text(lines[k]); if (t) return cut(t, DOC_CHARS); }
    return "";
  }
  if (/^(\/\/|#(?![!\[]|include|define|if|endif|pragma))/.test(above)) {
    let top = i;
    while (top > 0 && /^\s*(\/\/|#(?![!\[]))/.test(lines[top - 1])) top--;
    for (let k = top; k <= i; k++) { const t = text(lines[k]); if (t) return cut(t, DOC_CHARS); }
    return "";
  }
  // A Python docstring: the first line inside the definition.
  const inside = (lines[line] ?? "").trim();
  const m = /^[rRuU]?("""|''')(.*)$/.exec(inside);
  if (m) {
    const first = m[2].replace(/("""|''')\s*$/, "").trim() || (lines[line + 1] ?? "").trim().replace(/("""|''')\s*$/, "");
    return cut(first, DOC_CHARS);
  }
  return "";
}

/** The line a definition is embedded as: kind, name and its words, signature, first doc line. */
export function defLine(def: { name: string; kind: string; line: number }, lines: string[]): string {
  const words = spaced(def.name);
  const src = (lines[def.line - 1] ?? "").trim();
  const sig = src.includes(def.name) ? cut(src.replace(/\s*\{\s*$/, ""), SIG_CHARS) : "";
  const doc = docLine(lines, def.line);
  return `${def.kind} ${def.name}${words !== def.name.toLowerCase() ? ` (${words})` : ""}${sig ? `: ${sig}` : ""}${doc ? ` — ${doc}` : ""}`;
}

// ---------- Keeping the vectors ----------
/** The vectors for a folder: beside its tags file, or in memory (key) when the tags are. */
export function vectorsFor(tagsFile: string, key: string): CodeVectors {
  return openCodeVectors(key, tagsFile ? tagsFile.replace(/\.db$/, "") + ".meaning.db" : "", `${MODEL_KEY}#${LINE_FORMAT}`);
}

export type ReadBlobs = (shas: string[]) => Promise<Map<string, Buffer>>;
const embedding = new Map<CodeVectors, Promise<number | null>>(); // one embedding run per store at a time
// The folders using each store, and the blobs each one's HEAD has: a repository's worktrees share
// one store (its file), so what's kept is what any of them still has, not only the latest one's.
const users = new Map<CodeVectors, Map<string, Set<string>>>();
const CHUNK_BLOBS = 64;

/**
 * Embeds the definitions of every blob in files that isn't embedded yet, and drops the vectors of
 * blobs that no folder using this store has any more. root: the folder files are from. How many
 * definitions were embedded, or null when there's no model.
 */
export function embedFiles(files: FileTags[], store: CodeVectors, read: ReadBlobs, root = ""): Promise<number | null> {
  const had = embedding.get(store);
  if (had) return had.then(() => embedFiles(files, store, read, root));
  const run = (async () => {
    const byRoot = users.get(store) ?? new Map<string, Set<string>>();
    users.set(store, byRoot);
    byRoot.set(root, new Set(files.map((f) => f.sha)));
    const keep = new Set<string>();
    for (const shas of byRoot.values()) for (const s of shas) keep.add(s);
    store.keepOnly(keep);
    const todo = [...new Map(files.filter((f) => !store.has(f.sha)).map((f) => [f.sha, f])).values()];
    let done = 0;
    for (let i = 0; i < todo.length; i += CHUNK_BLOBS) {
      const part = todo.slice(i, i + CHUNK_BLOBS);
      const bytes = await read(part.map((f) => f.sha));
      const rows: { sha: string; name: string; line: number; text: string }[] = [];
      for (const f of part) {
        const b = bytes.get(f.sha);
        if (!b) continue;
        const lines = b.toString("utf8").split("\n");
        const seen = new Set<string>();
        for (const d of f.defs) {
          if (seen.has(`${d.line}\0${d.name}`)) continue;
          seen.add(`${d.line}\0${d.name}`);
          rows.push({ sha: f.sha, name: d.name, line: d.line, text: defLine(d, lines) });
        }
      }
      const vecs = rows.length ? await embedTexts(rows.map((r) => r.text)) : [];
      if (!vecs) return null;
      const bySha = new Map<string, { name: string; line: number; vec: Float32Array }[]>();
      rows.forEach((r, k) => { const l = bySha.get(r.sha) ?? []; l.push({ name: r.name, line: r.line, vec: vecs[k] }); bySha.set(r.sha, l); });
      for (const f of part) if (bytes.has(f.sha)) store.put(f.sha, bySha.get(f.sha) ?? []);
      done += rows.length;
    }
    return done;
  })();
  embedding.set(store, run);
  run.finally(() => { if (embedding.get(store) === run) embedding.delete(store); }).catch(() => {});
  return run;
}

// ---------- The nearest definitions ----------
/**
 * The definitions nearest the task in meaning, as `${path}\0${name}` → 0..1 (1 the nearest), or
 * undefined when there's no model, nothing embedded yet, or nothing stands out. Only blobs already
 * embedded are looked through: embedFiles fills the rest.
 */
export async function nearDefs(task: string, files: FileTags[], store: CodeVectors): Promise<Map<string, number> | undefined> {
  const q = (await embedTexts([task]))?.[0];
  if (!q) return undefined;
  const sims: { key: string; sim: number }[] = [];
  for (const f of files) {
    const names = new Set(f.defs.map((d) => d.name));
    for (const d of store.of(f.sha)) if (names.has(d.name)) sims.push({ key: `${f.path}\0${d.name}`, sim: dotKept(q, d) });
  }
  if (sims.length < 2) return undefined;
  const mean = sims.reduce((a, s) => a + s.sim, 0) / sims.length;
  sims.sort((a, b) => b.sim - a.sim);
  const top = sims[0].sim;
  if (top < NEAR_LEAST || top - mean < 0.05) return undefined;
  const out = new Map<string, number>();
  for (const s of sims.slice(0, NEAR_MOST)) {
    const score = (s.sim - mean) / (top - mean);
    if (score > 0.5 && !out.has(s.key)) out.set(s.key, score);
  }
  return out.size ? out : undefined;
}

/**
 * A folder that's gone (a worktree removed): it no longer keeps its blobs' vectors, and a store no
 * folder uses any more is closed, its copy in memory let go (the file stays, for the next time).
 */
export function forgetMeaningRoot(root: string): void {
  const at = resolve(root);
  for (const [store, byRoot] of [...users]) {
    const mine = [...byRoot.keys()].filter((k) => k && resolve(k) === at);
    if (!mine.length) continue;
    for (const k of mine) byRoot.delete(k);
    if (byRoot.size) continue;
    users.delete(store);
    embedding.delete(store);
    closeCodeVectors(store);
  }
}

/** For tests: forget runs in flight. */
export function resetCodeMeaning(): void { embedding.clear(); users.clear(); }
