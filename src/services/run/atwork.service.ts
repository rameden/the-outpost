// Which run works in which folder, and on which branch.
//
// A run works in your linked folders for minutes or hours, and you (or another conversation, or a
// terminal) can switch such a folder to another branch meanwhile. What the run did next used to land
// there: its commits on a branch it was never asked to touch. So each run keeps the branch every
// repository was on when it started (or when it first came to one that was linked or cut later), and
// looks again right before it changes anything there: an edit, a command that isn't read-only, a
// quest's changes coming back, the commit at the end. On another branch, nothing is done, the crew
// is told to stop and say so, and you're told once. Put the folder back and the work goes on.
//
// A run may switch branches itself, by git switch or by a script, a release command or an alias that
// does it. So what counts is whose command was running there when the folder moved, not what the
// command says: the branch a command of the run's leaves the folder on is the run's from then on.
// Only when a command of another run was at work there too does its text decide (movesBranch). When
// the text doesn't say it switches, you're told which branch the work goes on, since it may have
// been you in a terminal. An edit, or a quest's changes coming back, never moves a branch.
//
// The branch is read from the repository's HEAD file, without starting a git: this is asked at every
// change. A repository is known by its git folder, so a worktree is one of its own, and two links
// into one checkout are the same one.
//
// What this can't see: a command that reaches a repository by a path it doesn't name (a script that
// cds there), a switch made in the instant a commit is being written, and who made one while a
// command of the crew's was running: that's taken for the command's. A command left running in the
// background counts only while it's being started.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gitSafe } from "../../utils/gitsafe.js";
import { runGitSync } from "../../utils/gitrun.js";
import { inside } from "../../utils/paths.js";
import { canon } from "../../utils/platform.js";
import { linkRoot, loadLinks, type Link } from "../projects/links.service.js";
import { readCommand } from "./command.service.js";
import { currentFolders, inScope, onRunStart, runsGoing, type RunGoing } from "./context.service.js";
import { emit } from "./events.service.js";

// A repository as it is now. branch: "" is no branch (a commit checked out by itself, or a rebase
// under way); null is "couldn't be read", which is never taken for the branch it was on.
type Repo = { key: string; branch: string | null };

export function repoAt(dir: string): Repo | null {
  for (let at = canon(dir); ; at = dirname(at)) {
    const git = join(at, ".git");
    try {
      let key = git;
      if (!statSync(git).isDirectory()) {
        const to = readFileSync(git, "utf8").match(/^gitdir: (.+?)\s*$/m)?.[1];
        if (!to) return { key: git, branch: null };
        key = resolve(at, to);
      }
      key = canon(key);
      return { key, branch: branchIn(readFileSync(join(key, "HEAD"), "utf8").trim(), at) };
    } catch (e) {
      // Nothing there, or a .git that is no repository: git looks further up as well.
      if (!["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")) return { key: canon(git), branch: null };
    }
    if (dirname(at) === at) return null;
  }
}
function branchIn(head: string, dir: string): string | null {
  const ref = head.match(/^ref: (.+)$/)?.[1];
  if (!ref) return /^[0-9a-f]{40,64}$/.test(head) ? "" : null;
  if (ref !== "refs/heads/.invalid") return ref.replace(/^refs\/heads\//, "");
  // A repository that keeps its branches in a table (reftable) says that much in HEAD, and only git can read the rest.
  const r = runGitSync(["symbolic-ref", "-q", "HEAD"], { cwd: dir, env: gitSafe(process.env) });
  return r.ok ? r.out.trim().replace(/^refs\/heads\//, "") : r.code === 1 && !r.cut ? "" : null;
}
const onBranch = (b: string) => (b ? `on ${b}` : "on no branch");

// As a run starts, the branch of every linked folder it may work in.
onRunStart(() => {
  try { for (const l of loadLinks()) if (inScope(l.name)) noted(repoAt(linkRoot(l))); } catch { /* the first look at each is its record then */ }
});
// The branch this run knows a repository by: what it was on when the run first came to it.
function noted(repo: Repo | null): string | undefined {
  const known = currentFolders();
  if (!known || !repo) return undefined;
  if (!known.has(repo.key) && repo.branch !== null) known.set(repo.key, repo.branch);
  return known.get(repo.key);
}

// The run cut a worktree or was given a folder to work in: what it's on now is where it starts.
export const comeTo = (dir: string): void => { noted(repoAt(dir)); };

const busy = new Map<string, number>(); // repositories something of the crew's is changing at this moment
const switching = new Set<string>();     // repositories you're switching from the page at this moment

// Why this run may not change anything in `dir` now, or null when it may.
export function movedUnder(dir: string, shown: string): string | null {
  const repo = repoAt(dir);
  if (!repo || !currentFolders()) return null;
  const was = noted(repo);
  if (switching.has(repo.key)) return `${shown} is being switched to another branch right now.`;
  if (repo.branch === null) return `which branch ${shown} is on couldn't be read, so nothing can be put on the right one.`;
  return was === undefined || was === repo.branch ? null : `${shown} was ${onBranch(was)} when this work started there, and it's ${onBranch(repo.branch)} now.`;
}

const told = new WeakMap<Map<string, string>, Set<string>>(); // what you've been told, a run at a time
// The same, for a call of the crew's: what it gets back instead of running, and a line to you, once.
export function stopIfMoved(places: Place[], who: string): string | null {
  for (const { dir, shown } of places) {
    const why = movedUnder(dir, shown);
    if (!why) continue;
    const said = told.get(currentFolders()!) ?? new Set();
    told.set(currentFolders()!, said);
    if (!said.has(why)) {
      said.add(why);
      emit({ type: "notice", who, emoji: "⚠️", depth: 1, text: `${capital(why)} Nothing more is changed or committed there by this work until it's switched back.` });
    }
    return `Not done: ${why} It was switched while this work was going on, so what you change now would land on the wrong branch. Don't switch it back or work around it: stop here, and say what is done and what is left.`;
  }
  return null;
}
const capital = (s: string) => (s.startsWith("links/") ? s : s.charAt(0).toUpperCase() + s.slice(1)); // (a path keeps its own letters)

export type Place = { dir: string; shown: string };
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The linked folders a command works in: the one it runs in, and those it names, as links/<name> or
// by their own path.
export function placesOf(command: string, dir: string): Place[] {
  const found: Place[] = [];
  const add = (at: string, shown: string) => { if (!found.some((p) => p.dir === at)) found.push({ dir: at, shown }); };
  const text = command.replace(/(^|[\s"'=:(])(?:~|\$HOME|\$\{HOME\})(?=\/)/g, (_, before) => before + homedir());
  const names = (path: string) => new RegExp(`(^|[^\\w./-])${escaped(path)}(?![\\w.-])`).test(text);
  const here = canon(dir);
  for (const l of loadLinks()) {
    const shown = `links/${l.name}`, root = linkRoot(l);
    if (inside(here, canon(root))) { add(root, shown); add(dir, shown); } // (a repository of its own further in, too)
    else if (names(shown) || names(`./${shown}`) || names(root) || names(canon(root))) add(root, shown);
    if (root !== l.path && (names(l.path) || names(canon(l.path)))) add(l.path, shown);
  }
  return found;
}
export const placesNamed = (links: Link[]): Place[] => links.map((l) => ({ dir: linkRoot(l), shown: `links/${l.name}` }));

// Something of the crew's at work in these folders: until it's done, the page won't switch them.
// by: the command that's running and whose it is, when it is one: the branch it leaves a folder on
// is where this run works then. null for an edit or a landing.
export async function atWorkIn<T>(places: Place[], by: { command: string; who: string } | null, fn: () => Promise<T>): Promise<T> {
  const keys = [...new Set(places.map((p) => repoAt(p.dir)?.key).filter((k): k is string => !!k))];
  for (const k of keys) busy.set(k, (busy.get(k) ?? 0) + 1);
  const me: Running | null = by && { run: currentFolders(), keys, shared: new Set() };
  if (me) {
    for (const other of running) if (other.run !== me.run) for (const k of keys) if (other.keys.includes(k)) { other.shared.add(k); me.shared.add(k); }
    running.add(me);
  }
  try {
    return await fn();
  } finally {
    for (const k of keys) { const n = busy.get(k)! - 1; if (n) busy.set(k, n); else busy.delete(k); }
    if (me) { running.delete(me); leftOn(places, by!, me); }
  }
}
// The crew's commands at work now, and in which of their repositories another run's was, meanwhile.
type Running = { run: Map<string, string> | undefined; keys: string[]; shared: Set<string> };
const running = new Set<Running>();
function leftOn(places: Place[], by: { command: string; who: string }, me: Running) {
  if (!me.run) return;
  const says = movesBranch(by.command);
  for (const p of places) {
    const now = repoAt(p.dir), was = now ? me.run.get(now.key) : undefined;
    if (!now || now.branch === null || now.branch === was || (me.shared.has(now.key) && !says)) continue;
    me.run.set(now.key, now.branch);
    if (was !== undefined && !says) emit({ type: "notice", who: by.who, emoji: "⚠️", depth: 1, text: `${capital(p.shown)} went from ${was || "no branch"} to ${now.branch || "no branch"} while a command of this work was running there. What this work commits there from now on is ${onBranch(now.branch)}.` });
  }
}
// Whether a command says that it may leave the folder on another branch than it found it on: what it
// runs, as command.service.ts reads it (a commit whose message has "switch" in it isn't a switch).
// Where that can't tell, the words in it decide, as naming one is what's asked here.
const MOVES = /\b(switch|checkout|co|sw|branch|rebase|bisect|pull|symbolic-ref|worktree|init|clone|stash|flow)\b/;
const MOVERS = /^(gh|hub|jj|gt)$/;
export function movesBranch(command: string): boolean {
  const { runs, unreadable } = readCommand(command);
  if (unreadable || runs.some((r) => r.unknown)) return /\b(gh|hub|jj|gt)\b/.test(command) || (/\bgit\b/.test(command) && MOVES.test(command));
  return runs.some(({ words: [program = "", sub = ""] }) => MOVERS.test(program) || (program === "git" && MOVES.test(sub)));
}

// The runs going that work in this folder: one of their worktrees, a linked folder they may use, or
// a repository they've come to.
export function runsIn(dir: string): RunGoing[] {
  const key = repoAt(dir)?.key;
  if (!key) return [];
  const links = loadLinks();
  const at = (path: string) => repoAt(path)?.key === key;
  return runsGoing().filter((r) => r.folders?.has(key) || Object.values(r.workspaces ?? {}).some((ws) => at(ws.path)) ||
    links.some((l) => (!r.scope || r.scope.includes(l.name)) && at(r.workspaces?.[l.name]?.path ?? l.path)));
}
export const beingChanged = (dir: string): boolean => { const r = repoAt(dir); return !!r && busy.has(r.key); };

// A switch you asked for from the page: nothing of the crew's starts there until it's through.
export async function whileSwitching<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const key = repoAt(dir)?.key;
  if (key) switching.add(key);
  try { return await fn(); }
  finally { if (key) switching.delete(key); }
}
