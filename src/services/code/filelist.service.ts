// The files of a folder, listed off the main thread and kept: the language servers look for who
// imports a file on every edit, and a big repository's listing (git's, or a walk) takes a while.
//
// A kept list is used again until something says it may have changed:
// - filesMoved: a crew member's command ran in the folder, or an edit made a file;
// - git's HEAD or index is another than it was (a branch switched to, a file added, by anyone);
// - it's KEEP_MS old: a file made in the folder by something else is known by then.
// Then it's listed again, and a listing that comes back the same gives back the same FileList, so
// what's worked out from it (by who asks, kept by the object) needn't be again.

import { execFile } from "node:child_process";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { CAMP } from "../../config/paths.js";
import { otherCampOf, otherCamps } from "../outposts/camps.service.js";
import { gitSafeEnv } from "../run/sandbox.service.js";

const KEEP_MS = 10_000;
const GIT_MS = 3_000;
const WALK_DEPTH = 8;
const WALK_FILES = 20_000;
const MAX_FOLDERS = 50;

export type FileList = { readonly files: readonly string[] }; // (full paths)
type Kept = { list: FileList; at: number; moves: number; stamp: string };
type Folder = { moves: number; kept?: Kept; going?: { moves: number; stamp: string; done: Promise<FileList> } };
const folders = new Map<string, Folder>();
// How many listings were made and folders read, by git or by the walk (for tests).
export const listed = { lists: 0, folders: 0 };
// The clock a kept list's age goes by, for tests to hold still; the real one again without.
let clock: () => number = Date.now;
export function setFileListClock(now?: () => number): void { clock = now ?? Date.now; }

export async function filesIn(root: string): Promise<FileList> {
  let f = folders.get(root);
  if (!f) {
    folders.set(root, f = { moves: 0 });
    if (folders.size > MAX_FOLDERS) folders.delete(folders.keys().next().value!);
  }
  const stamp = await gitStamp(root);
  if (f.kept && f.kept.moves === f.moves && f.kept.stamp === stamp && clock() - f.kept.at < KEEP_MS) return f.kept.list;
  // One already on its way will do, unless something moved after it began.
  if (f.going?.moves === f.moves && f.going.stamp === stamp) return f.going.done;
  const moves = f.moves;
  const done = (async () => {
    const at = clock();
    const files = await list(root);
    const had = f.kept?.list;
    const same = had && had.files.length === files.length && had.files.every((p, i) => p === files[i]);
    const fresh = same ? had : { files };
    // (A slower listing from before the last move never takes the place of a newer one.)
    if (!f.kept || f.kept.moves <= moves) f.kept = { list: fresh, at, moves, stamp };
    return fresh;
  })();
  const going = { moves, stamp, done };
  f.going = going;
  try { return await done; } finally { if (f.going === going) f.going = undefined; }
}

// Files may have come or gone at `path` (a folder, or a file): the lists it's in, or that are in it,
// are made again when next asked for.
export function filesMoved(path: string): void {
  const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
  for (const [root, f] of folders) if (under(path, root) || under(root, path)) f.moves++;
}

// git's HEAD and index as they are now, by when they were written: another commit or branch checked
// out, or a file added or removed. Empty outside a repository.
async function gitStamp(root: string): Promise<string> {
  for (let dir = root; ; dir = dirname(dir)) {
    const dot = join(dir, ".git");
    const st = await stat(dot).catch(() => null);
    if (st) {
      let git = dot;
      if (st.isFile()) { // a linked worktree or a submodule: a line saying where its own is
        const m = /^gitdir:\s*(.+)$/m.exec(await readFile(dot, "utf8").catch(() => ""));
        if (!m) return "";
        git = resolve(dir, m[1].trim());
      }
      const of = async (name: string) => { const s = await stat(join(git, name)).catch(() => null); return s ? `${s.ino}:${s.mtimeMs}:${s.size}` : ""; };
      return (await Promise.all([of("HEAD"), of("index")])).join("|");
    }
    if (dirname(dir) === dir) return "";
  }
}

// Whether a path is in an outpost's camp/, another's or this one's: a folder linked here can hold
// either, and nothing in one is a project's code. By the path as it stands, so one that may be a
// symlink is asked about by where it leads. Made anew for each listing: outposts come and go.
export function campCheck(): (path: string) => boolean {
  const camps = otherCamps();
  const own = `${join(camps.own, CAMP)}/`.toLowerCase();
  const known = new Map<string, boolean>(); // by folder: asking may read the disk
  return (path) => {
    if (!/\/camp(\/|$)/i.test(path)) return false;
    if (`${path}/`.toLowerCase().startsWith(own)) return true;
    const dir = basename(path).toLowerCase() === CAMP ? path : dirname(path);
    let is = known.get(dir);
    if (is === undefined) known.set(dir, is = !!otherCampOf(dir, camps));
    return is;
  };
}

// What git tracks and would track, or else what a walk finds; nothing of an outpost's camp/.
// (Git's list may name a symlink that leads into one: who reads a file asks where it leads.)
async function list(root: string): Promise<string[]> {
  listed.lists++;
  const out = await new Promise<string | null>((done) => {
    execFile("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: gitSafeEnv(), timeout: GIT_MS },
      (e, stdout) => done(e ? null : stdout));
  });
  const inCamp = campCheck();
  return out === null ? walk(root, inCamp) : out.split("\0").filter(Boolean).map((f) => join(root, f)).filter((f) => !inCamp(f));
}

const PASSED_OVER = new Set(["node_modules", "dist", "build", "venv", "__pycache__"]);
async function walk(root: string, inCamp: (path: string) => boolean): Promise<string[]> {
  const files: string[] = [];
  const into = async (dir: string, depth: number): Promise<void> => {
    if (files.length > WALK_FILES) return;
    listed.folders++;
    const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const n of names) {
      if (n.name.startsWith(".") || PASSED_OVER.has(n.name)) continue;
      const p = join(dir, n.name);
      if ((n.isSymbolicLink() || n.name.toLowerCase() === CAMP) && inCamp(await realpath(p).catch(() => p))) continue;
      const kind = n.isSymbolicLink() ? await stat(p).catch(() => null) : n;
      if (kind?.isDirectory()) { if (depth > 0) await into(p, depth - 1); }
      else if (kind?.isFile()) files.push(p);
    }
  };
  await into(root, WALK_DEPTH);
  return files;
}
