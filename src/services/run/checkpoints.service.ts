// Checkpoints: before an agent's file tools change a file, the original is saved under
// camp/checkpoints/<expedition id>/. That gives every expedition a diff of what it changed and an
// Undo that puts the files back. It covers write_file and edit_file (in the camp and in linked
// folders).
//
// Shell commands are covered in linked git repositories: before the first command an expedition
// runs in one, the camp records the whole working tree as a git snapshot (a commit on a private
// ref, refs/outpost/checkpoints/…, that's never pushed or checked out), and again when the
// expedition ends. What changed between the two is the shell's share of the diff, and Undo puts
// those files back too. Files git ignores (node_modules, build output) and secret files are left
// out of snapshots. A crew member's own outputs folder is covered the same way, through a private
// repository the camp keeps for it.
//
// Undo only ever puts back a file that is still as the run left it. For a file the file tools
// changed that is a hash of its bytes, kept in the checkpoint's manifest (`left`): written each
// time a tool writes the file, and again when the run ends. For what commands changed it is the
// snapshot taken when the run ended (`after`). A file that differs from that now has been changed
// by someone since, and is left alone and named in what Undo gives back. So is everything there is
// no such record for: a checkpoint written before `left` was kept, or a snapshot that was never
// sealed. A run the outpost went down under is sealed at the next start, before it's picked up
// (sealCutOff).
//
// It also keeps quests from overwriting each other: if another quest changed a file after this
// one last read it, the write is refused until the file has been read again.

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync, utimesSync } from "node:fs";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { currentExpeditionId, currentRunKey } from "./context.service.js";
import { writeJsonAtomic } from "../../utils/atomic.js";
import { gitEnvFor, gitRepoSettings, gitRepoSettingsSync, gitSafeEnv } from "./sandbox.service.js";
import { gitNeedsOverrides } from "../../utils/gitsafe.js";
import { OUTPOST } from "../../config/outpost.js";
import { archiveDir } from "../../stores/archive.store.js";
import { campDir } from "../../config/paths.js";

export const CHECKPOINTS_DIR = campDir("checkpoints");
const MAX_SNAPSHOT_BYTES = 5_000_000;
const KEEP = 60; // expeditions with checkpoints kept on disk

// gone: the file was in a quest's own worktree, which has been taken down (its changes are in the
// folder itself now, or on the quest's branch): no longer part of what the run changed.
// left: the file as the run left it (stateOf: a hash of its bytes, or ABSENT). None on a checkpoint
// from before this was kept, or when the outpost went down between a tool's write and its record.
type Entry = { path: string; abs: string; existed: boolean; blob?: string; tooBig?: boolean; gone?: boolean; left?: string };
// A git repository the expedition ran shell commands in: its working tree before the first
// command (before), and when the expedition ended (after). Both are commits on private refs.
// shown: how the crew sees the repository's top (links/web).
// gitDir: a folder that isn't a repository of its own (a crew member's outputs folder) is
// recorded in a private repository of the camp's (camp/shell-snapshots/), kept apart from it.
// yours: on a snapshot sealed at the start after the outpost went down under its run (sealCutOff),
// the files changed between the run going quiet and that start. Not the run's, as far as anyone
// can tell, so never put back.
type Snapshot = { root: string; shown: string; before: string; after?: string; gone?: boolean; gitDir?: string; yours?: string[] };
type Manifest = { id: string; started: string; undone?: string; files: Entry[]; snapshots?: Snapshot[] };
export type ChangedFile = { path: string; change: "created" | "modified" | "deleted" };

const SAFE_ID = /^[a-zA-Z0-9-]{1,80}$/;
const dirFor = (id: string) => join(CHECKPOINTS_DIR, id);

// Kept in memory for the expedition's lifetime so every write_file doesn't re-parse manifest.json.
const manifestCache = new Map<string, Manifest>();

function load(id: string): Manifest | null {
  if (!SAFE_ID.test(id)) return null;
  const hit = manifestCache.get(id);
  if (hit) return hit;
  const file = join(dirFor(id), "manifest.json");
  if (!existsSync(file)) return null;
  try {
    const m = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    manifestCache.set(id, m);
    return m;
  } catch { return null; }
}

function save(m: Manifest) {
  mkdirSync(dirFor(m.id), { recursive: true });
  writeJsonAtomic(join(dirFor(m.id), "manifest.json"), m);
  manifestCache.set(m.id, m);
}

function prune() {
  if (!existsSync(CHECKPOINTS_DIR)) return;
  const dirs = readdirSync(CHECKPOINTS_DIR)
    .map((name) => ({ name, at: statSync(join(CHECKPOINTS_DIR, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const d of dirs.slice(KEEP)) {
    for (const snap of load(d.name)?.snapshots ?? []) dropRefs(snap, d.name);
    // The files as they were before the run go to the archive (camp/archive/checkpoints/<id>/), so an
    // eval can still be made of it later. Its git snapshots are let go (above), and it can't be undone from there.
    archiveDir("checkpoints", join(CHECKPOINTS_DIR, d.name)) ?? rmSync(join(CHECKPOINTS_DIR, d.name), { recursive: true, force: true });
    manifestCache.delete(d.name);
  }
}

// ---------- Snapshots of a git working tree (for what shell commands change) ----------
const SECRET_GLOBS = [".env*", "*.pem", "*.key", "id_rsa*", "id_ed25519*", "id_ecdsa*", ".netrc", ".npmrc", ".pypirc", ".git-credentials", "credentials", "credentials.json", "*.p12", "*.pfx"];
const LEAVE_OUT = SECRET_GLOBS.map((g) => `:(exclude,glob)**/${g}`);
// Who a checkpoint commit is by: the outpost, by the name it has now.
const idEnv = () => ({ GIT_AUTHOR_NAME: OUTPOST.name, GIT_AUTHOR_EMAIL: "outpost@localhost", GIT_COMMITTER_NAME: OUTPOST.name, GIT_COMMITTER_EMAIL: "outpost@localhost" });
// These run in the crew's working folders, whose git config a command of theirs may have
// brought in: gitSafeEnv switches off what a config can make git run by itself (a file-system
// monitor, hooks), and the repository's settings are undone for the commands that read or write
// working files (gitRepoSettings: a filter its own config defines would run on every file added).
// Filters from your own git config (git-lfs) stay on, so those files are recorded as git stores them.
const gitIn = (root: string, args: string[], env: Record<string, string> = {}) => {
  const more = gitNeedsOverrides(args) ? gitRepoSettingsSync(root, { ...gitSafeEnv(), ...env }) : [];
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 50_000_000, stdio: ["ignore", "pipe", "pipe"], env: { ...gitSafeEnv(more), ...env } }).trim();
};

const run = promisify(execFile);
const gitAsync = async (root: string, args: string[], env: Record<string, string> = {}) => {
  const more = gitNeedsOverrides(args) ? await gitRepoSettings(root, { ...gitSafeEnv(), ...env }).catch(() => []) : [];
  return (await run("git", args, { cwd: root, encoding: "utf8", maxBuffer: 50_000_000, env: { ...gitSafeEnv(more), ...env } })).stdout.trim();
};
// Where git finds a snapshot's repository: the folder's own, or the camp's private one for it.
type GitEnv = Record<string, string>;
const envOf = (snap: { root: string; gitDir?: string }): GitEnv => (snap.gitDir ? { GIT_DIR: snap.gitDir, GIT_WORK_TREE: snap.root } : {});
// A private repository's index is the camp's own, so the copy is kept (atomically, with its
// times) and the next snapshot only reads again the files that changed since.
function keepIndex(base: GitEnv, index: string, tmp: string) {
  if (!base.GIT_DIR) return;
  try {
    const next = `${index}.${randomUUID()}`;
    copyFileSync(tmp, next);
    const st = statSync(tmp); utimesSync(next, st.atime, st.mtime);
    renameSync(next, index);
  } catch { /* the next snapshot just reads everything again */ }
}

// The working tree as it is right now, as a git tree (and a commit holding it), without touching
// the repository's own index, HEAD, or branches. Starts from a copy of the real index, so only
// files that changed are read again. The async form is for the snapshots taken while work is
// going (on a large repository they take a fifth of a second, and the camp shouldn't stall);
// the plain one is for View changes and Undo, which you're waiting on anyway.
async function treeNowAsync(root: string, base: GitEnv = {}): Promise<string> {
  const git = gitAsync;
  const tmp = join(tmpdir(), `outpost-index-${randomUUID()}`);
  try {
    const index = resolve(root, await git(root, ["rev-parse", "--git-path", "index"], base));
    if (existsSync(index)) { copyFileSync(index, tmp); const st = statSync(index); utimesSync(tmp, st.atime, st.mtime); }
    const env = { ...base, GIT_INDEX_FILE: tmp };
    await git(root, ["add", "-A", "--", ".", ...LEAVE_OUT], env);
    const tracked = (await git(root, ["ls-files", "-z", "--", ...SECRET_GLOBS.map((g) => `:(glob)**/${g}`)], env)).split("\0").filter(Boolean);
    if (tracked.length) await git(root, ["rm", "-q", "--cached", "--", ...tracked], env);
    const tree = await git(root, ["write-tree"], env);
    keepIndex(base, index, tmp);
    return tree;
  } finally {
    rmSync(tmp, { force: true });
  }
}
async function commitOfAsync(root: string, tree: string, ref: string, base: GitEnv = {}): Promise<string> {
  const commit = await gitAsync(root, ["commit-tree", tree, "-m", `${OUTPOST.name} checkpoint (not a branch; safe to delete)`], { ...base, ...idEnv() });
  await gitAsync(root, ["update-ref", ref, commit], base);
  return commit;
}
function treeNow(root: string, base: GitEnv = {}): string {
  const tmp = join(tmpdir(), `outpost-index-${randomUUID()}`);
  try {
    const index = resolve(root, gitIn(root, ["rev-parse", "--git-path", "index"], base));
    // The copy keeps the index's own times: git trusts a file's cached details only when the file
    // is older than the index, and a copy made now would look newer than a file changed a moment ago.
    if (existsSync(index)) { copyFileSync(index, tmp); const st = statSync(index); utimesSync(tmp, st.atime, st.mtime); }
    const env = { ...base, GIT_INDEX_FILE: tmp };
    gitIn(root, ["add", "-A", "--", ".", ...LEAVE_OUT], env);
    // Secret files the real index already tracks are dropped from the copy too.
    const tracked = gitIn(root, ["ls-files", "-z", "--", ...SECRET_GLOBS.map((g) => `:(glob)**/${g}`)], env).split("\0").filter(Boolean);
    if (tracked.length) gitIn(root, ["rm", "-q", "--cached", "--", ...tracked], env);
    const tree = gitIn(root, ["write-tree"], env);
    keepIndex(base, index, tmp);
    return tree;
  } finally {
    rmSync(tmp, { force: true });
  }
}
function commitOf(root: string, tree: string, ref: string, base: GitEnv = {}): string {
  const commit = gitIn(root, ["commit-tree", tree, "-m", `${OUTPOST.name} checkpoint (not a branch; safe to delete)`], { ...base, ...idEnv() });
  gitIn(root, ["update-ref", ref, commit], base);
  return commit;
}
const refFor = (id: string, n: number, when: "before" | "after") => `refs/outpost/checkpoints/${id}/${n}-${when}`;
// (refs/mae/… and refs/satchel/…: where snapshots were kept under the app's old names. Those are dropped here too.)
function dropRefs(snap: Snapshot, id: string) {
  const env = envOf(snap);
  try {
    for (const ref of gitIn(snap.root, ["for-each-ref", "--format=%(refname)", `refs/outpost/checkpoints/${id}/`, `refs/mae/checkpoints/${id}/`, `refs/satchel/checkpoints/${id}/`], env).split("\n").filter(Boolean)) gitIn(snap.root, ["update-ref", "-d", ref], env);
    if (snap.gitDir) gitIn(snap.root, ["gc", "--auto", "--quiet"], env); // the camp's own: its old snapshots go
  } catch { /* the repository is gone */ }
}

// Before a shell command runs in `dir`: if it's inside a git repository the crew sees as a linked
// folder (`shown` is its top, as the crew sees it), record the working tree once per expedition.
// Two quests starting commands in the same repository at once share one snapshot.
const taking = new Map<string, Promise<void>>();
export function snapshotBeforeShell(dir: string, showTop: (abs: string) => string | undefined): Promise<void> {
  const id = currentExpeditionId();
  if (!id || !SAFE_ID.test(id)) return Promise.resolve();
  const key = `${id}|${dir}`;
  const busy = taking.get(key);
  if (busy) return busy;
  const job = (async () => {
    let root: string;
    try { root = resolve(await gitAsync(dir, ["rev-parse", "--show-toplevel"])); } catch { return; } // not a repository
    const shown = showTop(root);
    if (!shown) return;
    await takeSnapshot(id, root, shown);
  })();
  taking.set(key, job);
  return job.finally(() => taking.delete(key));
}

// Record `root` as it is now, once per expedition (two callers at once share the one snapshot).
async function takeSnapshot(id: string, root: string, shown: string, gitDir?: string): Promise<void> {
  if (load(id)?.snapshots?.some((x) => x.root === root)) return;
  const rootKey = `${id}|root:${root}`;
  const other = taking.get(rootKey);
  if (other) return other; // the same repository, reached from another folder inside it
  const snap = (async () => {
    try {
      const env = envOf({ root, gitDir });
      const n = load(id)?.snapshots?.length ?? 0;
      const before = await commitOfAsync(root, await treeNowAsync(root, env), refFor(id, n, "before"), env);
      // Read the record again: the file tools may have added to it while git was working.
      const m = load(id) ?? { id, started: new Date().toISOString(), files: [] };
      if (!m.files.length && !m.snapshots?.length) prune();
      save({ ...m, snapshots: [...(m.snapshots ?? []), { root, shown, before, ...(gitDir ? { gitDir } : {}) }] });
    } catch { /* an unusual repository: shell changes there just aren't tracked */ }
  })();
  taking.set(rootKey, snap);
  try { await snap; } finally { taking.delete(rootKey); }
}

// A crew member's own outputs folder (`folder`, shown to the crew as `shown`) is where its
// commands make most of what they make: a spike, a script, a generated file. It isn't a
// repository of its own (or is one the camp ignores), so before the expedition's first command
// it's recorded in a private repository of the camp's, and what commands changed there shows up
// in View changes and Undo like the rest. Build output and dependencies are left out.
export const SHELL_SNAPSHOTS_DIR = campDir("shell-snapshots");
const SHADOW_LEAVE_OUT = ["node_modules/", ".venv/", "venv/", "__pycache__/", "dist/", "build/", "out/", "target/", ".vite/", ".cache/", ".parcel-cache/",
  "coverage/", ".next/", ".nuxt/", ".turbo/", ".svelte-kit/", "*.log", "*.zip", "*.tar", "*.tgz", "*.gz", "*.7z", "*.mp4", "*.mov", "*.webm", "*.wasm", ".DS_Store"];
export function snapshotFolderBeforeShell(folder: string, shown: string): Promise<void> {
  const id = currentExpeditionId();
  if (!id || !SAFE_ID.test(id)) return Promise.resolve();
  const root = resolve(folder);
  if (load(id)?.snapshots?.some((x) => x.root === root)) return Promise.resolve();
  const gitDir = resolve(SHELL_SNAPSHOTS_DIR, `${createHash("sha1").update(root).digest("hex").slice(0, 16)}.git`);
  return (async () => {
    try {
      mkdirSync(root, { recursive: true }); // made now, so what the first command puts there counts too
      if (!existsSync(join(gitDir, "HEAD"))) {
        mkdirSync(dirname(gitDir), { recursive: true });
        await gitAsync(root, ["init", "-q"], { GIT_DIR: gitDir });
        mkdirSync(join(gitDir, "info"), { recursive: true });
        writeFileSync(join(gitDir, "info", "exclude"), SHADOW_LEAVE_OUT.join("\n") + "\n");
      }
    } catch { return; }
    await takeSnapshot(id, root, shown, gitDir);
  })();
}

// When an expedition ends: record how it left each file its tools changed, and each repository it
// ran commands in. That is what Undo compares with later, to leave alone what's changed since.
export async function sealSnapshots(id: string): Promise<void> {
  noteLeft(id);
  const first = load(id);
  if (!first?.snapshots?.some((x) => !x.after && !x.gone)) return;
  const after = new Map<string, string>();
  for (const [n, x] of first.snapshots.entries()) {
    if (x.after || x.gone) continue;
    try { after.set(x.root, await commitOfAsync(x.root, await treeNowAsync(x.root, envOf(x)), refFor(id, n, "after"), envOf(x))); } catch { /* left open: shown as it is now */ }
  }
  const m = load(id) ?? first;
  save({ ...m, snapshots: (m.snapshots ?? []).map((x) => (after.has(x.root) ? { ...x, after: after.get(x.root) } : x)) });
}

// At the next start, for a run the outpost went down under (killed, or closed before the run had
// wound down): it never got to record how it left the repositories its commands ran in, so that
// is recorded now, before the run is picked up and before anything else changes them. What its
// file tools changed needs nothing here: each write left its own record (afterWrite).
// quietSince: when the run was last heard from. The outpost may have been down a minute or a
// weekend, and whatever was changed in that time is in the folder as it is now: a file touched
// after the run went quiet is kept as yours, and Undo leaves it alone. (So is what a command of
// the run wrote in its last moments, which errs the safe way.) With no such time, nothing is
// sealed, and Undo leaves the whole of it alone. Says how many repositories it sealed.
export function sealCutOff(id: string, quietSince: number | undefined): number {
  const m = load(id);
  if (quietSince === undefined || !m?.snapshots?.some((x) => !x.after && !x.gone)) return 0;
  let sealed = 0;
  const snapshots = m.snapshots.map((x, n) => {
    if (x.after || x.gone) return x;
    try {
      const env = envOf(x);
      const after = commitOf(x.root, treeNow(x.root, env), refFor(id, n, "after"), env);
      const changed = gitIn(x.root, ["diff", "--name-only", "--no-renames", "-z", x.before, after], env).split("\0").filter(Boolean);
      const yours = changed.filter((rel) => touchedAfter(join(x.root, rel), quietSince));
      sealed++;
      return { ...x, after, ...(yours.length ? { yours } : {}) };
    } catch { return x; } // left open: Undo leaves it alone
  });
  if (sealed) save({ ...m, snapshots });
  return sealed;
}
// (To the millisecond, as an event's time is kept: a file's own time is finer than that.)
const touchedAfter = (abs: string, when: number) => { try { const st = lstatSync(abs); return Math.floor(Math.max(st.mtimeMs, st.ctimeMs)) > when; } catch { return false; } };

// How an expedition left a repository it ran commands in: the commit recorded when it ended
// (nothing, if it ran none there or its checkpoint has since been cleared out). root: the
// repository's top, as git names it.
export function leftAt(id: string, root: string): string | undefined {
  return load(id)?.snapshots?.find((x) => x.root === root)?.after;
}

type ShellChange = { snap: Snapshot; rel: string; abs: string; change: ChangedFile["change"] };
// What changed in each repository between the snapshots (up to now, while it's still running),
// leaving out files the file tools changed (those have their own entry).
// sealedOnly: leave out a repository whose expedition hasn't ended (or ended without getting to
// record how it left things). Working that out means reading the whole working tree, with git,
// while everything else waits: fine for the one run you opened, not for a page that lists many.
// A finished run's answer never changes (both ends are commits), so it's worked out once and kept.
const sealedDiffs = new Map<string, string[]>();
function shellChanges(m: Manifest, sealedOnly = false): ShellChange[] {
  const byTools = new Set(m.files.map((f) => f.abs));
  const out: ShellChange[] = [];
  for (const snap of m.snapshots ?? []) {
    if (snap.gone || (sealedOnly && !snap.after)) continue;
    let lines: string[];
    try {
      const key = snap.after ? `${snap.root}|${snap.before}|${snap.after}` : "";
      const kept = key ? sealedDiffs.get(key) : undefined;
      if (kept) lines = kept;
      else {
        const env = envOf(snap);
        const after = snap.after ?? gitIn(snap.root, ["commit-tree", treeNow(snap.root, env), "-m", "now"], { ...env, ...idEnv() });
        lines = gitIn(snap.root, ["diff", "--name-status", "--no-renames", "-z", snap.before, after], env).split("\0").filter(Boolean);
        if (key) {
          if (sealedDiffs.size >= 300) sealedDiffs.delete(sealedDiffs.keys().next().value!);
          sealedDiffs.set(key, lines);
        }
      }
    } catch { continue; }
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const rel = lines[i + 1], abs = join(snap.root, rel);
      if (byTools.has(abs)) continue;
      out.push({ snap, rel, abs, change: lines[i] === "A" ? "created" : lines[i] === "D" ? "deleted" : "modified" });
    }
  }
  return out;
}
const shownOf = (c: ShellChange) => `${c.snap.shown}/${c.rel.split(sep).join("/")}`;

// ---------- Who last touched a file (so parallel quests don't overwrite each other) ----------
// Order is kept with a counter, not the clock: two quests can touch a file in the same millisecond.
let tick = 0;
const lastWrite = new Map<string, { by: string; at: number; order: number }>();
const lastSeen = new Map<string, number>(); // `${runKey}|${abs}` → the counter when this run last read or wrote it

export function noteRead(abs: string) {
  lastSeen.set(`${currentRunKey()}|${abs}`, ++tick);
}

// Call before changing a file: refuses a stale write, then saves the original once per expedition.
export function beforeWrite(abs: string, shown: string) {
  const me = currentRunKey();
  const w = lastWrite.get(abs);
  if (w && w.by !== me && Date.now() - w.at < 3_600_000 && (lastSeen.get(`${me}|${abs}`) ?? 0) < w.order) {
    throw new Error(`${shown} was just changed by other work going on at the same time. Read it again, then make your change on top of theirs.`);
  }
  const id = currentExpeditionId();
  if (!id || !SAFE_ID.test(id)) return;
  const m = load(id) ?? { id, started: new Date().toISOString(), files: [] };
  if (m.files.some((f) => f.abs === abs)) return; // the first version is the one to go back to
  if (!m.files.length) prune();
  const entry: Entry = { path: shown, abs, existed: existsSync(abs) };
  if (entry.existed) {
    if (statSync(abs).size > MAX_SNAPSHOT_BYTES) entry.tooBig = true;
    else {
      entry.blob = `${m.files.length}.orig`;
      mkdirSync(dirFor(id), { recursive: true });
      copyFileSync(abs, join(dirFor(id), entry.blob));
    }
  }
  m.files.push(entry);
  save(m);
}

// Files this run (a quest, or an expedition's own agent) has written and nobody has since.
export function filesWrittenBy(runKey: string): string[] {
  return [...lastWrite].filter(([, w]) => w.by === runKey).map(([abs]) => abs);
}

// ---------- A quest's own worktree (questtrees.service.ts) ----------
// The working tree of a repository as it is now, as a git tree: what a quest's worktree is cut
// from, and what its changes are merged into when it is back.
export const workingTree = (root: string): Promise<string> => treeNowAsync(root);
// The files that differ between two such trees of `root`, as absolute paths (only those under it):
// what was created, changed or deleted in between, however it was done (a file tool, a command).
export async function treeChanges(root: string, before: string, after: string): Promise<string[]> {
  if (before === after) return [];
  const out = await gitAsync(root, ["diff", "--name-only", "-z", "--no-renames", "--relative", before, after]);
  return out.split("\0").filter(Boolean).map((rel) => join(root, rel));
}
// What git should leave out of a commit made for the camp (secret files), as pathspecs.
export const SECRETS_OUT = LEAVE_OUT;
export const campGitEnv = () => ({ ...gitSafeEnv(), ...idEnv() });
// The same for one command in `dir`, with the repository's own settings undone (gitEnvFor).
export const campGitEnvFor = async (dir: string, args: string[]) => ({ ...(await gitEnvFor(dir, args)), ...idEnv() });

// A quest's worktree was taken down: what the run recorded there (files its tools changed, a
// snapshot taken before a command) is no longer something it changed. The changes themselves are
// in the folder now (recorded there before they landed) or on the quest's branch.
export function forgetFolder(id: string | undefined, dir: string) {
  const under = (abs: string) => abs === dir || abs.startsWith(dir + sep);
  for (const abs of [...lastWrite.keys()]) if (under(abs)) lastWrite.delete(abs);
  for (const key of [...lastSeen.keys()]) if (under(key.slice(key.indexOf("|") + 1))) lastSeen.delete(key);
  if (!id || !SAFE_ID.test(id)) return;
  const m = load(id);
  if (!m || !(m.files.some((f) => !f.gone && under(f.abs)) || m.snapshots?.some((x) => !x.gone && under(x.root)))) return;
  save({ ...m, files: m.files.map((f) => (under(f.abs) ? { ...f, gone: true } : f)), ...(m.snapshots ? { snapshots: m.snapshots.map((x) => (under(x.root) ? { ...x, gone: true } : x)) } : {}) });
}
// A quest's changes landed in these files: whoever read them before reads them again before
// writing over them, as with any change made by other work going on at the same time.
export function noteLanded(files: string[], by: string) {
  for (const abs of files) lastWrite.set(abs, { by, at: Date.now(), order: ++tick });
}

export function afterWrite(abs: string) {
  const order = ++tick;
  lastWrite.set(abs, { by: currentRunKey(), at: Date.now(), order });
  lastSeen.set(`${currentRunKey()}|${abs}`, order);
  const id = currentExpeditionId();
  if (id && SAFE_ID.test(id)) noteLeft(id, abs);
}

// ---------- How a run left a file ----------
// A file as it is now: a hash of its bytes, or ABSENT. Nothing when it can't be read (a folder
// stands there now): that is never taken for a match.
const ABSENT = "absent";
function stateOf(abs: string): string | undefined {
  if (!existsSync(abs)) return ABSENT;
  try { return createHash("sha256").update(readFileSync(abs)).digest("hex"); } catch { return undefined; }
}
// Record the files the run's tools changed as they are now (`only`: just that one). After each
// write, so a run that's cut off has it; and at the run's end, since a command of the run (a
// formatter, a codemod) may have changed the file after the tool did.
function noteLeft(id: string, only?: string) {
  const m = load(id);
  if (!m) return;
  let changed = false;
  const files = m.files.map((f) => {
    if (f.gone || f.tooBig || (only && f.abs !== only)) return f; // (too large: there's no copy to put back anyway)
    const left = stateOf(f.abs);
    if (left === undefined || left === f.left) return f;
    changed = true;
    return { ...f, left };
  });
  if (changed) save({ ...m, files });
}

// ---------- What an expedition changed ----------
function changeOf(dir: string, f: Entry): ChangedFile["change"] | null {
  if (f.gone) return null;
  const now = existsSync(f.abs);
  if (!f.existed) return now ? "created" : null;
  if (!now) return "deleted";
  if (!f.blob) return "modified";
  return readFileSync(join(dir, f.blob)).equals(readFileSync(f.abs)) ? null : "modified";
}

export function changedFiles(id: string, opts: { sealedOnly?: boolean } = {}): ChangedFile[] {
  const m = load(id);
  if (!m) return [];
  if (m.undone) return []; // put back: what's there now isn't this expedition's any more
  return [
    ...m.files.flatMap((f) => {
      const change = changeOf(dirFor(id), f);
      return change ? [{ path: f.path, change }] : [];
    }),
    ...shellChanges(m, opts.sealedOnly).map((c) => ({ path: shownOf(c), change: c.change })),
  ];
}

// A unified diff of everything the expedition changed (uses git's diff; works outside a repo).
export function checkpointDiff(id: string): { files: ChangedFile[]; diff: string; undone: boolean } {
  const m = load(id);
  if (!m) return { files: [], diff: "", undone: false };
  const dir = dirFor(id);
  const parts: string[] = [];
  for (const f of m.files) {
    const change = changeOf(dir, f);
    if (!change) continue;
    if (f.tooBig) { parts.push(`--- ${f.path}\n(too large to keep a copy; no diff or undo for this file)\n`); continue; }
    const before = f.blob ? join(dir, f.blob) : "/dev/null";
    const after = existsSync(f.abs) ? f.abs : "/dev/null";
    let out = "";
    try {
      out = execFileSync("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--", before, after], { encoding: "utf8", maxBuffer: 20_000_000, env: gitSafeEnv() });
    } catch (e: any) {
      out = e?.status === 1 ? String(e.stdout ?? "") : `(couldn't diff ${f.path}: ${e?.message ?? e})\n`; // exit 1 = differences found
    }
    // Show the file's own name instead of the checkpoint copy's path.
    const body = out.split("\n").filter((l) => !/^(diff --git|index |new file mode|deleted file mode)/.test(l))
      .map((l) => (l.startsWith("--- ") ? `--- ${f.existed ? f.path : "/dev/null"}` : l.startsWith("+++ ") ? `+++ ${change === "deleted" ? "/dev/null" : f.path}` : l));
    parts.push(body.join("\n"));
  }
  // What shell commands changed, from the snapshots (only before an undo: after it they're history).
  if (!m.undone) for (const snap of m.snapshots ?? []) {
    const mine = shellChanges({ ...m, snapshots: [snap] });
    if (!mine.length) continue;
    try {
      const env = envOf(snap);
      const after = snap.after ?? gitIn(snap.root, ["commit-tree", treeNow(snap.root, env), "-m", "now"], { ...env, ...idEnv() });
      const out = gitIn(snap.root, ["diff", "--no-color", "--no-ext-diff", "--no-renames", `--src-prefix=${snap.shown}/`, `--dst-prefix=${snap.shown}/`, snap.before, after, "--", ...mine.map((c) => c.rel)], env);
      parts.push(`# Changed by shell commands in ${snap.shown}\n` + out.split("\n").filter((l) => !/^(diff --git|index |new file mode|deleted file mode)/.test(l)).join("\n"));
    } catch { parts.push(`# Changed by shell commands in ${snap.shown}: ${mine.map(shownOf).join(", ")} (couldn't show the diff)`); }
  }
  return { files: changedFiles(id), diff: parts.join("\n").slice(0, 400_000), undone: !!m.undone };
}

// Why Undo left a file alone, as the page and the terminal show it after the file's name.
const CHANGED_SINCE = "changed again since";
const NO_RECORD = "no record of how the run left it";

// Put the files the expedition changed back the way they were before it touched them: each one
// that is still as the expedition left it. A file that has been changed since (edited, deleted,
// made again) is someone else's work now and is left as it is, and so is one there's no record
// of how the expedition left. skipped names each file left, with why.
export function undoCheckpoint(id: string): { restored: string[]; skipped: string[] } {
  const m = load(id);
  const restored: string[] = [], skipped: string[] = [];
  if (!m) return { restored, skipped };
  const dir = dirFor(id);
  for (const f of m.files) {
    if (!changeOf(dir, f)) continue;
    if (f.tooBig) { skipped.push(`${f.path} (too large to keep a copy)`); continue; }
    if (f.left === undefined) { skipped.push(`${f.path} (${NO_RECORD})`); continue; }
    if (stateOf(f.abs) !== f.left) { skipped.push(`${f.path} (${CHANGED_SINCE})`); continue; }
    if (!f.existed) rmSync(f.abs, { force: true });
    else {
      mkdirSync(dirname(f.abs), { recursive: true });
      copyFileSync(join(dir, f.blob!), f.abs);
    }
    lastWrite.delete(f.abs);
    restored.push(f.path);
  }
  // Then what shell commands changed: each file goes back to how it was before the first command,
  // unless something else has changed it since the expedition ended (that's someone else's work).
  for (const snap of m.snapshots ?? []) {
    if (snap.gone) continue;
    const mine = shellChanges({ ...m, snapshots: [snap] });
    if (!mine.length) continue;
    // Never sealed (the outpost went down under the run, and nothing sealed it since): what differs
    // from before its first command can't be told apart from what you've done there, so none of it is touched.
    if (!snap.after) { skipped.push(`what commands changed in ${snap.shown} (${NO_RECORD})`); continue; }
    let since: Set<string>;
    const env = envOf(snap);
    try {
      const now = gitIn(snap.root, ["commit-tree", treeNow(snap.root, env), "-m", "now"], { ...env, ...idEnv() });
      since = new Set([...gitIn(snap.root, ["diff", "--name-only", "--no-renames", "-z", snap.after, now], env).split("\0").filter(Boolean), ...(snap.yours ?? [])]);
    } catch { since = new Set(mine.map((c) => c.rel)); }
    for (const c of mine) {
      if (since.has(c.rel)) { skipped.push(`${shownOf(c)} (${CHANGED_SINCE})`); continue; }
      try {
        if (c.change === "created") rmSync(c.abs, { force: true });
        else gitIn(snap.root, ["restore", `--source=${snap.before}`, "--worktree", "--", c.rel], env);
        restored.push(shownOf(c));
      } catch { skipped.push(shownOf(c)); }
    }
  }
  save({ ...m, undone: new Date().toISOString() });
  return { restored, skipped };
}

// The files an expedition's file tools made from nothing that are still there (abs paths). Shell
// commands' new files aren't counted: what they made is mixed in with the rest of the tree.
export function filesCreatedBy(id: string): { path: string; abs: string }[] {
  const m = load(id);
  if (!m || m.undone) return [];
  return m.files.filter((f) => !f.existed && !f.gone && existsSync(f.abs)).map((f) => ({ path: f.path, abs: f.abs }));
}

// An expedition's checkpoint let go entirely: its saved originals and its git snapshots. Nothing
// can be undone from it after this (a conversation being deleted, cleanup.service.ts).
export function forgetCheckpoint(id: string): boolean {
  const m = load(id);
  if (!m) return false;
  for (const snap of m.snapshots ?? []) dropRefs(snap, id);
  rmSync(dirFor(id), { recursive: true, force: true });
  manifestCache.delete(id);
  return true;
}
