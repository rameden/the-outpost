// What the camp keeps about code, let go of when a folder goes.
//
// The code tags (codetags.store.ts) keep rows by absolute path, in one file per repository, so a
// quest's worktree adds its own rows beside the checkout's: the files its tools looked at, and
// HEAD's files for its repo map ("head:" rows). In memory the repo map keeps a graph per folder
// (repomap.service.ts), and with code meaning on a store of vectors (codemeaning.service.ts). None
// of it goes by itself when the worktree is removed.
//
// - forgetCodeRoot: one removed worktree, let go of everything at once. Called where worktrees are
//   removed, after git has removed it: a quest's when the quartermaster closes it
//   (quartermaster.service.ts), and one you or housekeeping remove, or a deleted conversation's
//   (removeWorkspace in repos.service.ts).
// - sweepCodeCache: what's left from before (worktrees removed by hand, or while the camp was
//   down, or by another camp): rows of folders that are gone, and files of folders no longer
//   linked. Once a few minutes after the camp starts and once a day after that, off the request
//   path, with a bound on how many folders it looks up on disk. A file with enough free space
//   after that is vacuumed, in a worker thread.
//
// What counts as gone, exactly. A linked folder (in the outpost's links) and the outpost's own
// folder are never let go of, whatever the disk says: a disk that isn't mounted just now doesn't
// unlink anything. Nor is a linked folder's file when its folder can't be found (it's named by the
// folder's repository, which can't be asked), nor any file changed in the last hour. Anything
// else is gone when its folder isn't on disk: a worktree a run is using is there, so it stays. If
// the links can't be read, nothing is swept. It's a cache: a wrong sweep costs a rebuild, not data,
// but the rebuild of a large repository is slow, so it errs on keeping.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { closeCodeTags, codeCacheDir, codeTagsName, codeTagsOnDisk, openCodeTagStores, vacuumFile, type CodeTags, type PathRange } from "../../stores/codetags.store.js";
import { closeCodeVectors } from "../../stores/codevectors.store.js";
import { codeIndex, codeIndexFile, forgetIdentity } from "./tags.service.js";
import { forgetMapRoot, HEAD_PREFIX } from "./repomap.service.js";
import { stopLspServersFor } from "./lsp.service.js";
import { LINKS_PATH, type Link } from "../projects/links.service.js";
import { outpostDir } from "../../config/paths.js";
import { canon } from "../../utils/platform.js";

const GRACE_MS = 60 * 60 * 1000;     // a file changed this recently isn't swept: something may be using it
const MAX_LOOKS = 20_000;            // folders looked up on disk in one sweep; what's left waits for the next
const VACUUM_SHARE = 0.1;            // vacuumed when this share of the file is free pages…
const VACUUM_BYTES = 4 * 1024 * 1024; // …and at least this much
const FIRST_SWEEP_MS = 3 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

const under = (dir: string): PathRange => ({ lo: dir + sep, hi: dir + sep + "￿" });
const within = (p: string, dir: string) => p === dir || p.startsWith(dir + sep);

// The links as saved, or null when the file can't be read (then nothing can be told apart).
function savedLinks(): Link[] | null {
  if (!existsSync(LINKS_PATH)) return [];
  try {
    const links = JSON.parse(readFileSync(LINKS_PATH, "utf8"));
    return Array.isArray(links) ? links.filter((l) => l && typeof l.name === "string" && typeof l.path === "string") : null;
  } catch { return null; }
}

// The folders never let go of: every linked one and the outpost's own, as written and as the
// system names them (rows may be under either).
function keptFolders(links: Link[]): string[] {
  const out = new Set<string>();
  for (const p of [outpostDir(), ...links.map((l) => l.path)]) { out.add(resolve(p)); out.add(canon(p)); }
  return [...out];
}

// Drops the rows (and HEAD's rows) under each folder, and the tags no row has any more.
function dropUnder(store: CodeTags, dirs: Iterable<string>): number {
  try {
    const n = store.batch(() => {
      let k = 0;
      for (const d of dirs) k += store.dropRange(under(d)) + store.dropRange(under(HEAD_PREFIX + d));
      return k;
    });
    if (n) store.prune();
    return n;
  } catch { return 0; } // a damaged file is made again when next used
}

/**
 * A folder that's gone (a worktree just removed): its language servers stop, its rows go from
 * every code cache open here, and its graph, bindings, vectors and repository are forgotten. A
 * linked folder, the outpost's own, or a folder holding one is never let go of. How many rows went.
 */
export async function forgetCodeRoot(root: string): Promise<number> {
  const at = resolve(root);
  const kept = keptFolders(savedLinks() ?? []);
  if (kept.some((k) => within(k, at))) return 0;
  await stopLspServersFor(at).catch(() => 0);
  forgetMapRoot(at);
  forgetIdentity(at);
  let rows = 0;
  for (const store of openCodeTagStores()) rows += dropUnder(store, [at]);
  return rows;
}

export type Swept = {
  rows: number;     // rows of folders that are gone
  files: number;    // cache files of folders no longer linked
  bytes: number;    // what those files took
  vacuumed: number; // files rewritten without their free pages
  more: boolean;    // ran out of looks: the next sweep goes on
};

let sweeping: Promise<Swept> | null = null;

/** The sweep (see the top of this file). Never throws. */
export function sweepCodeCache(opts: { now?: number; maxLooks?: number } = {}): Promise<Swept> {
  sweeping ??= sweep(opts).catch(() => ({ rows: 0, files: 0, bytes: 0, vacuumed: 0, more: false })).finally(() => { sweeping = null; });
  return sweeping;
}

async function sweep({ now = Date.now(), maxLooks = MAX_LOOKS }: { now?: number; maxLooks?: number }): Promise<Swept> {
  const out: Swept = { rows: 0, files: 0, bytes: 0, vacuumed: 0, more: false };
  if (!codeTagsOnDisk()) return out; // in memory: it goes with the process
  const links = savedLinks();
  if (!links) return out;
  const kept = keptFolders(links);

  // Which file each place's index is. A folder that isn't there can't say: its name's files stay.
  const places = [{ name: "outpost", root: outpostDir() }, ...links.map((l) => ({ name: l.name, root: l.path }))];
  const ours = new Map<string, { name: string; root: string }>(); // file name → place
  const unsure = new Set<string>();
  for (const p of places) {
    if (existsSync(p.root)) ours.set(codeIndexFile(p.name, p.root).split(sep).pop()!, p);
    else unsure.add(codeTagsName(p.name));
  }

  // Files of folders no longer linked (or whose repository has changed since: cloned again).
  const dir = codeCacheDir();
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* no cache yet */ }
  const groups = new Map<string, { name: string; files: string[] }>();
  for (const n of names) {
    const m = /^(.+)-([0-9a-f]{10})(?:\.meaning)?\.db(?:-wal|-shm|-journal)?$/.exec(n);
    if (!m) continue;
    const base = `${m[1]}-${m[2]}.db`;
    const g = groups.get(base) ?? { name: m[1], files: [] };
    g.files.push(n);
    groups.set(base, g);
  }
  for (const [base, g] of groups) {
    if (ours.has(base) || unsure.has(g.name)) continue;
    const stats = g.files.map((f) => { try { return statSync(join(dir, f)); } catch { return null; } });
    if (stats.some((s) => s && now - s.mtimeMs < GRACE_MS)) continue;
    closeCodeTags(join(dir, base));
    closeCodeVectors(join(dir, base.replace(/\.db$/, ".meaning.db")));
    for (const [i, f] of g.files.entries()) {
      try { rmSync(join(dir, f), { force: true }); out.bytes += stats[i]?.size ?? 0; } catch { /* in use: next time */ }
    }
    out.files++;
  }

  // Rows of folders that are gone, in each linked folder's file. A folder's state on disk is looked
  // up once, from the top down: below a folder that's gone, nothing more is looked up.
  const memo = new Map<string, string | null>(); // folder → the topmost gone folder it's in, or null: it's there
  let looks = 0;
  const goneAt = (d: string): string | null | undefined => { // undefined: out of looks
    const had = memo.get(d);
    if (had !== undefined) return had;
    const up = dirname(d);
    if (up === d) return null;
    const above = goneAt(up);
    if (above === undefined) return undefined;
    if (above !== null) { memo.set(d, above); return above; }
    if (looks >= maxLooks) return undefined;
    looks++;
    const r = existsSync(d) ? null : d;
    memo.set(d, r);
    return r;
  };
  for (const [base, p] of ours) {
    if (!existsSync(join(dir, base))) continue; // never used: nothing to sweep, and none made
    await new Promise((r) => setImmediate(r));
    let store: CodeTags;
    try { store = codeIndex(p.name, p.root).store; } catch { continue; }
    const gone = new Set<string>();
    try {
      for (const raw of store.paths()) {
        const path = raw.startsWith(HEAD_PREFIX) ? raw.slice(HEAD_PREFIX.length) : raw;
        if (!isAbsolute(path) || kept.some((k) => within(path, k))) continue;
        const g = goneAt(dirname(path));
        if (g === undefined) { out.more = true; break; }
        if (g && !kept.some((k) => within(k, g))) gone.add(g); // (never above a kept folder)
      }
    } catch { continue; }
    out.rows += dropUnder(store, gone);
    try {
      const { bytes, free } = store.pages();
      if (free >= VACUUM_BYTES && free >= VACUUM_SHARE * bytes && (await vacuumFile(store.file))) out.vacuumed++;
    } catch { /* next time */ }
    if (out.more) break;
  }
  return out;
}

/** Sweeps a few minutes after the camp starts, and once a day after that. report: what each sweep let go of. */
export function startCodeCacheSweeps(report?: (s: Swept) => void): void {
  const go = () => void sweepCodeCache().then((s) => { if (s.rows || s.files || s.vacuumed) report?.(s); });
  setTimeout(go, FIRST_SWEEP_MS).unref();
  setInterval(go, DAY).unref();
}
