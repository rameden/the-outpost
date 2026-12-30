// Git for linked folders: which linked folders are repositories, the worktrees they already have,
// starting an expedition in its own worktree and branch, and (when you ask) committing that
// branch or opening a pull request for it.
//
// Nothing here runs on an agent's say-so. Worktrees are chosen by you when you send a request;
// commit, push, and pull requests happen only from your own buttons or commands.

import { samePath } from "../../utils/platform.js";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { findLink, loadLinks, type Link } from "./links.service.js";
import { currentSignal, type Workspace } from "../run/context.service.js";
import { beingChanged, runsIn, whileSwitching } from "../run/atwork.service.js";
import { turnOf } from "../../stores/threads.store.js";
import { refuse } from "../../utils/http.js";
import { checkFailed, gh, githubGitEnv } from "../integrations/github.service.js";
import { a as aWord, w, w as word } from "../crew/words.service.js";
import { signFlags, signUnpushed } from "./signing.service.js";
import { gitSafeFor } from "../../utils/gitsafe.js";
import { answered, isGitCut, runGit, type GitHow } from "../../utils/gitrun.js";
import { ignoredFiles, nameFiles } from "../../utils/ignoredfiles.js";
import { later } from "../../utils/later.js";

const codeCache = later(() => import("../code/codecache.service.js"));

// Under gitSafe (utils/gitsafe.ts), so nothing the repository's own config names runs. What you
// ask for yourself (a commit, a push, a branch or worktree to switch to) runs the repository's
// hooks and signs and connects as your own git config says, as it does in your terminal.
const YOURS = new Set(["commit", "push", "switch", "worktree"]);
// Each has a time limit by what it does (GIT_LIMITS in utils/gitrun.ts) and ends with a run's Stop
// when a run asked. Throws when git fails, and a GitCut when it was ended before it had answered.
export async function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env, how: GitHow = {}): Promise<string> {
  const safe = await gitSafeFor(cwd, args, env, YOURS.has(args[0]) ? { hooks: true, signing: true, network: true } : {});
  const ran = answered(args, await runGit(args, { cwd, env: safe, maxBuffer: 20_000_000, signal: currentSignal(), ...how }));
  if (!ran.ok) throw Object.assign(new Error(`git ${args[0]} failed: ${ran.err.trim() || `code ${ran.code}`}`), { stderr: ran.err, code: ran.code });
  return ran.out.trim();
}
// What git says, or "" when it says no or gave no answer: for what's only shown.
export const tryGit = (cwd: string, args: string[]) => git(cwd, args).catch(() => "");
// The same where something is decided on it: "" is git's own no, and no answer throws.
export const askGit = (cwd: string, args: string[], how: GitHow = {}) =>
  git(cwd, args, process.env, how).catch((e) => { if (isGitCut(e)) throw e; return ""; });
export const fail = (e: any) => new Error(String(e?.stderr || e?.message || e).trim().split("\n").slice(-3).join(" "));

export type Worktree = { path: string; branch: string; head: string; main: boolean };
// branches: the repository's local branches, the most recently committed-to first.
export type RepoInfo = { link: string; access: Link["access"]; branch: string; worktrees: Worktree[]; branches: string[] };
const MAX_BRANCHES = 40;

// A git call that failed says nothing about which worktrees there are: this throws it, for a caller
// that has to tell the two apart. listWorktrees takes git's no (not a repository) as none, and
// throws only when git gave no answer.
export const listWorktrees = (repo: string): Promise<Worktree[]> => worktreesOf(repo).catch((e) => { if (isGitCut(e)) throw e; return []; });
export async function worktreesOf(repo: string): Promise<Worktree[]> {
  const out = await git(repo, ["worktree", "list", "--porcelain"]);
  const list: Worktree[] = [];
  for (const block of out.split("\n\n")) {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    if (!path || /^(bare|prunable)/m.test(block)) continue;
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? "(detached)";
    list.push({ path: resolve(path), branch, head: (block.match(/^HEAD (\w+)$/m)?.[1] ?? "").slice(0, 10), main: list.length === 0 });
  }
  return list;
}
// The worktrees git still lists whose folder isn't there (prunable), which worktreesOf leaves out:
// removed by hand without `git worktree prune`, or on a disk that isn't mounted right now. Git has
// each one's branch down as checked out there still, and on a disk that comes back it is.
export async function missingWorktrees(repo: string): Promise<{ path: string; branch: string }[]> {
  const out = await git(repo, ["worktree", "list", "--porcelain"]);
  const list: { path: string; branch: string }[] = [];
  for (const block of out.split("\n\n")) {
    const path = block.match(/^worktree (.+)$/m)?.[1], branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
    if (path && branch && /^prunable/m.test(block)) list.push({ path: resolve(path), branch });
  }
  return list;
}

// Every linked folder that is a git repository, with its worktrees (the linked checkout first).
// One git gives no answer about is left out, and unread is told: whoever picks where work goes by
// this list must not take that folder for one without a repository.
export async function linkedRepos(unread: (link: Link, why: string) => void = () => {}): Promise<RepoInfo[]> {
  const out: RepoInfo[] = [];
  for (const l of loadLinks()) {
    if (!existsSync(l.path)) continue;
    let worktrees: Worktree[];
    try {
      const top = await askGit(l.path, ["rev-parse", "--show-toplevel"]);
      if (!top || !samePath(top, l.path)) continue; // only when the link is the repo itself
      worktrees = await listWorktrees(l.path);
    } catch (e) { unread(l, fail(e).message); continue; }
    const here = worktrees.find((w) => samePath(w.path, l.path));
    const branches = (await tryGit(l.path, ["for-each-ref", "--sort=-committerdate", `--count=${MAX_BRANCHES}`, "--format=%(refname:short)", "refs/heads"])).split("\n").filter(Boolean);
    out.push({ link: l.name, access: l.access, branch: here?.branch ?? "(detached)", worktrees: worktrees.filter((w) => !samePath(w.path, l.path)), branches });
  }
  return out;
}

export const slugify = (s: string, max = 40) =>
  s.toLowerCase().replace(/^@\w+\s+/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "") || "work";

// What you picked for one linked repo when sending a request.
export type WorkspaceChoice = { mode: "new"; branch?: string } | { mode: "existing"; path: string };

// Turn your choices into workspaces: create a new worktree and branch, or check that the one you
// picked really is a worktree of that repo. New worktrees sit beside the repo, in
// <repo>-camp/<branch>, on a branch named camp/<task>, starting from the repo's current commit.
export async function prepareWorkspaces(choices: Record<string, WorkspaceChoice> | undefined, task: string, id: string): Promise<Record<string, Workspace>> {
  const out: Record<string, Workspace> = {};
  for (const [name, choice] of Object.entries(choices ?? {})) {
    const link = findLink(name);
    if (!link) throw new Error(`No linked folder named "${name}".`);
    const worktrees = await listWorktrees(link.path);
    if (!worktrees.length) throw new Error(`links/${name} isn't a git repository, so it can't have a worktree.`);
    if (choice.mode === "existing") {
      const w = worktrees.find((x) => samePath(x.path, String(choice.path)));
      if (!w) throw new Error(`${choice.path} isn't a worktree of links/${name}.`);
      if (samePath(w.path, link.path)) continue; // the linked checkout itself: nothing to redirect
      out[name] = { link: name, path: w.path, branch: w.branch, base: await askGit(w.path, ["rev-parse", "HEAD"]) };
      continue;
    }
    if (link.access !== "write") throw new Error(`links/${name} is linked read-only, so the ${w("crew")} couldn't change a new worktree. Re-link it with edit access.`);
    const wanted = (choice.branch ?? "").trim().replace(/[^A-Za-z0-9._/-]+/g, "-").replace(/^[-/.]+|[-/.]+$/g, "");
    let branch = wanted || `camp/${slugify(task)}-${id.slice(0, 4)}`;
    const taken = new Set((await askGit(link.path, ["branch", "--format=%(refname:short)"])).split("\n"));
    for (let i = 2; taken.has(branch); i++) branch = `${wanted || `camp/${slugify(task)}-${id.slice(0, 4)}`}-${i}`;
    const dir = join(dirname(link.path), `${basename(link.path)}-camp`, branch.replace(/\//g, "-"));
    if (existsSync(dir)) throw new Error(`${dir} already exists.`);
    mkdirSync(dirname(dir), { recursive: true });
    const base = await askGit(link.path, ["rev-parse", "HEAD"]);
    try { await git(link.path, ["worktree", "add", "-b", branch, dir, "HEAD"]); }
    catch (e) {
      if (isGitCut(e)) { await halfMade(link.path, dir); if (base && !existsSync(dir)) await askGit(link.path, ["update-ref", "-d", `refs/heads/${branch}`, base], { saving: true }).catch(() => ""); }
      throw fail(e);
    }
    out[name] = { link: name, path: dir, branch, base, created: true };
  }
  return out;
}

// A worktree git was ended in the middle of making holds nothing of anyone's yet: it goes, so it
// isn't taken for a whole one (or for a folder in the way) the next time.
const halfMade = (repo: string, dir: string) =>
  existsSync(dir) ? git(repo, ["worktree", "remove", "--force", "--force", dir], process.env, { saving: true }).catch(() => "") : Promise.resolve("");

// A reply carries on in its conversation's worktrees, but one may have been removed since (by
// housekeeping, or by hand). Working on in the linked checkout would be on whatever branch that's
// on, so first: a worktree of the same branch, made again where it was (then it's new, and its
// setup runs again); or the worktree that branch is checked out in now. Only when the branch is
// gone does the folder go back to the linked checkout, and the note says which branch that's on.
// notes: one line for each folder that changed, for the feed and the crew's prompt.
// back: the folders that are the linked checkout from here on. The run's turn keeps them, so the
// next reply doesn't take the worktree up again from an older turn and say all this a second time
// (which is also what lets go of a worktree recorded on another machine, at a path this one never had).
export async function restoreWorkspaces(workspaces: Record<string, Workspace> | undefined): Promise<{ workspaces: Record<string, Workspace> | undefined; notes: string[]; back: string[] }> {
  if (!workspaces || Object.values(workspaces).every((w) => existsSync(w.path))) return { workspaces, notes: [], back: [] };
  const out: Record<string, Workspace> = {};
  const notes: string[] = [];
  const back: string[] = [];
  for (const [name, w] of Object.entries(workspaces)) {
    if (existsSync(w.path)) { out[name] = w; continue; }
    const link = findLink(name);
    if (!link || !existsSync(link.path)) { out[name] = w; continue; } // nothing to go back to: the folder tools say it's missing
    let why = "";
    const own = async () => {
      const on = (await tryGit(link.path, ["rev-parse", "--abbrev-ref", "HEAD"])) || "an unknown branch";
      return `links/${name}/ had a worktree on branch ${w.branch} at ${w.path}, which was removed${why ? ` (${why})` : ""}. ` +
        `It's the linked checkout now, on branch ${on}: the work on ${w.branch} isn't in these files.`;
    };
    // Git gave no answer: the folder stays the one that's gone, which the folder tools refuse to work
    // in. The linked checkout is on some other branch, and nothing says yet that this one is lost.
    const unsaid = (e: unknown) => {
      out[name] = w;
      notes.push(`links/${name}/ had a worktree on branch ${w.branch} at ${w.path}, which was removed, and it couldn't be made again (${fail(e).message}). Nothing can work in links/${name}/ until it is: reply again to retry.`);
    };
    let elsewhere: Worktree | undefined, there = "";
    try {
      await askGit(link.path, ["worktree", "prune"]); // forget the removed one, so its branch can be checked out again
      const known = !!w.branch && w.branch !== "(detached)";
      elsewhere = known ? (await listWorktrees(link.path)).find((x) => x.branch === w.branch) : undefined;
      if (known && !elsewhere) there = await askGit(link.path, ["rev-parse", "--verify", "--quiet", `refs/heads/${w.branch}`]);
    } catch (e) { unsaid(e); continue; }
    if (elsewhere && samePath(elsewhere.path, link.path)) {
      notes.push(`links/${name}/ had a worktree on branch ${w.branch} at ${w.path}, which was removed. The linked checkout is on that branch now, so the work goes on there.`);
      back.push(name);
      continue; // no entry: links/<name> is the linked checkout
    }
    if (elsewhere) {
      out[name] = { ...w, path: elsewhere.path, created: false };
      notes.push(`links/${name}/ had a worktree on branch ${w.branch} at ${w.path}, which was removed. That branch is checked out in ${elsewhere.path} now, so the work goes on there.`);
      continue;
    }
    if (!there) {
      why = "its branch is gone too";
      notes.push(await own());
      back.push(name);
      continue;
    }
    try {
      mkdirSync(dirname(w.path), { recursive: true });
      await git(link.path, ["worktree", "add", w.path, w.branch]);
      out[name] = { ...w, created: true, ready: false };
      notes.push(`links/${name}/ had its worktree removed since it was last worked in. It was made again from branch ${w.branch}, at the same place; what was installed or built in it went with the old one.`);
    } catch (e) {
      if (isGitCut(e)) { await halfMade(link.path, w.path); unsaid(e); continue; }
      why = `making it again failed: ${fail(e).message}`;
      notes.push(await own());
      back.push(name);
    }
  }
  return { workspaces: out, notes, back };
}

// ahead: commits on the branch that aren't on its upstream yet (0 when it has no upstream: it was never pushed).
export type WorkspaceStatus = Workspace & { changed: number; commits: number; exists: boolean; ahead: number };

// Where a workspace stands: uncommitted files, and commits made since the expedition started.
// Throws when git gave no answer: "no changes" is what someone removes a worktree on.
export async function workspaceStatus(w: Workspace): Promise<WorkspaceStatus> {
  if (!existsSync(w.path)) return { ...w, changed: 0, commits: 0, exists: false, ahead: 0 };
  const dirty = await askGit(w.path, ["status", "--porcelain"]);
  const commits = w.base ? Number(await askGit(w.path, ["rev-list", "--count", `${w.base}..HEAD`])) || 0 : 0;
  const branch = (await askGit(w.path, ["rev-parse", "--abbrev-ref", "HEAD"])) || w.branch;
  const ahead = Number(await askGit(w.path, ["rev-list", "--count", "@{u}..HEAD"])) || 0;
  return { ...w, branch, changed: dirty ? dirty.split("\n").length : 0, commits, exists: true, ahead };
}

// A workspace must be a real worktree of a linked repo before anything below touches it.
export async function checked(w: Pick<Workspace, "link" | "path">): Promise<string> {
  const link = findLink(w.link);
  if (!link) throw new Error(`No linked folder named "${w.link}".`);
  const hit = (await listWorktrees(link.path)).find((x) => samePath(x.path, w.path));
  if (!hit) throw new Error(`${w.path} isn't a worktree of links/${w.link}.`);
  return hit.path;
}

// A path the page picked to commit: from the top of the worktree, and inside it. Taken literally,
// so a name with * or [ ] in it is that file and no other.
function pickedPath(p: string): string {
  if (!p || p.includes("\0") || p.startsWith("/") || p.split("/").includes("..")) throw new Error(`Can't commit "${p}": a path has to be inside the worktree.`);
  return `:(literal)${p}`;
}

// Commit everything in the workspace (your own git hooks run as usual). Signed when this computer
// has a signing key (signing.service.ts). paths: only these files (or new folders, ending in /),
// as the files view ticks them; everything else is left uncommitted, staged or not, as it was.
export async function commitWorkspace(w: Pick<Workspace, "link" | "path">, message: string, paths?: string[]): Promise<string> {
  const dir = await checked(w);
  if (!message.trim()) throw new Error("A commit needs a message.");
  const only = paths?.length ? paths.map(pickedPath) : null;
  const was = await askGit(dir, ["rev-parse", "-q", "--verify", "HEAD"]);
  try {
    if (only) {
      await git(dir, ["add", "-A", "--", ...only]);
      await git(dir, ["commit", ...(await signFlags(dir)), "-m", message.trim(), "--", ...only]);
      return await git(dir, ["log", "-1", "--format=%h %s"]);
    }
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", ...(await signFlags(dir)), "-m", message.trim()]);
    return await git(dir, ["log", "-1", "--format=%h %s"]);
  } catch (e) {
    // Ended while a hook after the commit ran: the commit is there, and saying it failed would have it made twice.
    if (isGitCut(e)) {
      const now = await tryGit(dir, ["rev-parse", "-q", "--verify", "HEAD"]);
      if (now && now !== was) return `${await tryGit(dir, ["log", "-1", "--format=%h %s"])} (a hook after it was ended: ${fail(e).message})`;
    }
    throw fail(e);
  }
}

// The environment a push runs in: as this outpost's GitHub account (github.service.ts), which is asked
// for before anything is pushed. If that account is signed out the push is refused here, so it
// never goes out as another one. (A push to somewhere other than GitHub is refused with it: the
// outpost can't tell which account your own git would have used.)
async function pushEnv(): Promise<NodeJS.ProcessEnv> {
  try { return await githubGitEnv(); }
  catch (e: any) {
    if (e?.code === "ENOENT") throw new Error("This outpost pushes as the GitHub account you chose for it, and the GitHub CLI (gh), which holds that sign-in, isn't installed. Nothing was pushed.");
    throw fail(e);
  }
}

// The branches the outpost never pushes: whatever origin/HEAD points at (the remote's default
// branch, as this checkout last heard of it), and main and master whatever it says. Work goes out
// on a branch of its own and comes in through a pull request.
export async function defaultBranches(dir: string): Promise<Set<string>> {
  const head = await askGit(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const out = new Set(["main", "master"]);
  if (head.startsWith("origin/")) out.add(head.slice("origin/".length));
  return out;
}

// Refuses, in words the page can show, when `branch` (or the upstream it pushes to) is a default branch.
async function refuseDefault(dir: string, branch: string, upstream = ""): Promise<void> {
  if (!branch || branch === "HEAD") throw new Error("This worktree isn't on a branch (its HEAD is detached), so there's nothing to push. Switch to a branch first. Nothing was pushed.");
  const defaults = await defaultBranches(dir);
  const target = upstream.includes("/") ? upstream.slice(upstream.indexOf("/") + 1) : "";
  const hit = defaults.has(branch) ? branch : defaults.has(target) ? target : "";
  if (hit) throw new Error(`${hit} is the repository's default branch, and the outpost never pushes to it. Put the work on a branch of its own and open a pull request from that. Nothing was pushed.`);
}

// A push that was ended may have arrived all the same, and that's said rather than "it failed".
const pushFailed = (e: unknown) => (isGitCut(e) ? new Error(`${fail(e).message}. It may have reached the remote all the same: look there before you push again.`) : fail(e));

// Push new commits to where the branch already goes (its upstream): what you do after
// answering a pull request's feedback. A branch that was never pushed has nowhere to go yet;
// opening its pull request is what pushes it the first time.
export async function pushWorkspace(w: Pick<Workspace, "link" | "path">): Promise<string> {
  const dir = await checked(w);
  const upstream = await askGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  await refuseDefault(dir, await askGit(dir, ["rev-parse", "--abbrev-ref", "HEAD"]), upstream);
  if (!upstream) throw new Error("This branch hasn't been pushed before. Open its pull request first: that pushes it.");
  const env = await pushEnv();
  await signUnpushed(dir); // what's about to go out is signed first
  try { await git(dir, ["push"], env); } catch (e) { throw pushFailed(e); }
  return `${await git(dir, ["log", "-1", "--format=%h"])} to ${upstream}`;
}

// Push the branch and open a pull request with the GitHub CLI. Returns the PR's address. Commits
// on the branch that were made without a signature (the crew's, in the shell) are signed before
// they're pushed, so the pull request's commits show as Verified. { draft: true } opens it as a
// draft. The default branch is never pushed (refuseDefault).
export async function openPullRequest(w: Pick<Workspace, "link" | "path">, title: string, body: string, opts: { draft?: boolean } = {}): Promise<string> {
  const dir = await checked(w);
  const branch = await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  await refuseDefault(dir, branch);
  if (await askGit(dir, ["status", "--porcelain"])) throw new Error("There are uncommitted changes. Commit them first.");
  const env = await pushEnv();
  await signUnpushed(dir); // every commit the pull request will show is signed first
  try { await git(dir, ["push", "-u", "origin", branch], env); } catch (e) { throw pushFailed(e); }
  try {
    const stdout = await gh(["pr", "create", "--head", branch, "--title", title.trim() || branch, "--body", body, ...(opts.draft ? ["--draft"] : [])], { cwd: dir, timeout: 120_000 });
    return stdout.trim().split("\n").pop() ?? "";
  } catch (e: any) {
    if (e?.code === "ENOENT") throw new Error("Pushed the branch, but the GitHub CLI (gh) isn't installed, so open the pull request yourself.");
    throw fail(e);
  }
}

// The runs at work in a folder, named in a sentence: null when there are none.
function atWork(dir: string): string | null {
  const runs = runsIn(dir);
  if (!runs.length) return null;
  const task = (runs[0].id ? turnOf(runs[0].id)?.task ?? "" : "").replace(/\s+/g, " ").trim();
  return `${runs.length > 1 ? `${runs.length} ${word("expedition")}s are` : `${aWord("expedition")} is`} working there${task ? ` ("${task.length > 80 ? `${task.slice(0, 79)}…` : task}"${runs.length > 1 ? " and more" : ""})` : ""}`;
}

// Your own checkout of a linked repository, switched to another branch, or to a new one made
// from where it stands. This is `git switch`, so it never throws work away: git refuses if
// uncommitted changes would be overwritten (and says which files), or if the branch is checked
// out in a worktree. Only ever done when you ask from the page; no agent has a tool for it.
// While a run may be working in the folder it asks first (a 409: the page asks, and sends the same
// again with `anyway`), and while something of the crew's is changing it, it's refused (a 423).
// A run that was working there does nothing more in it until it's back (atwork.service.ts).
export async function switchBranch(linkName: string, name: string, create: boolean, anyway = false): Promise<string> {
  const link = findLink(linkName);
  if (!link) throw new Error(`No linked folder named "${linkName}".`);
  const top = await askGit(link.path, ["rev-parse", "--show-toplevel"]);
  if (!top || !samePath(top, link.path)) throw new Error(`links/${linkName} isn't a git repository of its own.`);
  const branch = name.trim();
  if (!branch || branch.startsWith("-")) throw new Error("Give the branch a name.");
  try { await git(link.path, ["check-ref-format", "--branch", branch]); }
  catch (e) { if (isGitCut(e)) throw fail(e); throw new Error(`"${branch}" isn't a name git allows for a branch (no spaces, "..", or ~ ^ : ? * [ \\).`); }
  // Already on it: there's nothing to switch, and nothing to ask.
  if (!create && (await askGit(link.path, ["symbolic-ref", "-q", "--short", "HEAD"])) === branch) return branch;
  const working = atWork(link.path);
  if (working && !anyway) throw refuse(409, `${capital(working)}. If you switch links/${linkName} to ${branch} now, nothing more is changed or committed there by that work until you switch it back.`);
  if (beingChanged(link.path)) throw refuse(423, `links/${linkName} is being changed right now, so it can't be switched. Try again in a moment, or stop the ${word("expedition")} first.`);
  try { await whileSwitching(link.path, () => git(link.path, create ? ["switch", "-c", branch] : ["switch", branch])); }
  catch (e) {
    if (!isGitCut(e)) throw fail(e);
    // Ended part-way: a hook after the switch may have been all that was left, or files may have changed without it.
    if ((await tryGit(link.path, ["symbolic-ref", "-q", "--short", "HEAD"])) === branch) return branch;
    throw new Error(`${fail(e).message}. The folder is still on the branch it was on, but some of its files may be ${branch}'s already: look at its changes.`);
  }
  return branch;
}

// What reviewers and the checks have said on the pull request for a worktree's branch: failing
// checks, reviews, comments on lines, and comments on the pull request. Returned as text that the
// page sends to the crew when you click Bring in feedback, framed as reviewers' comments rather
// than instructions, since anyone who can comment on the pull request wrote it. url: read that pull
// request instead of the branch's (the watch's followedUrl). With it, a worktree that's gone is no
// matter: the linked folder is asked from.
export type PrFeedback = { url: string; number: number; title: string; failing: number; comments: number; text: string };
export async function pullRequestFeedback(w: Pick<Workspace, "link" | "path">, url?: string): Promise<PrFeedback> {
  const link = findLink(w.link);
  // Said here: a command run in a folder that's missing fails as if the program were.
  if (link && !existsSync(link.path)) throw new Error(`The folder links/${w.link} points to isn't there any more (${link.path}), so the pull request can't be read from it.`);
  const dir = url && link && !existsSync(w.path) ? link.path : await checked(w);
  const read = async (args: string[]) => {
    try { return await gh(args, { cwd: dir }); }
    catch (e: any) {
      if (e?.code === "ENOENT") throw new Error("The GitHub CLI (gh) isn't installed, so the pull request can't be read from here.");
      throw fail(e);
    }
  };
  let pr: any;
  try { pr = JSON.parse(await read(["pr", "view", ...(url ? [url] : []), "--json", "number,url,title,reviews,comments,statusCheckRollup"])); }
  catch (e: any) { throw new Error(/no pull requests? found/i.test(e.message) ? "There's no pull request for this branch yet." : e.message); }
  let inline: any[] = [];
  try { inline = JSON.parse(await read(["api", `repos/{owner}/{repo}/pulls/${pr.number}/comments`, "--paginate"])); } catch { /* reviews and checks still say a lot */ }
  const clip = (s: unknown, n = 1500) => { const t = String(s ?? "").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
  const failing = (pr.statusCheckRollup ?? []).filter(checkFailed);
  const reviews = (pr.reviews ?? []).filter((r: any) => String(r.body ?? "").trim() || r.state === "CHANGES_REQUESTED");
  const general = (pr.comments ?? []).filter((c: any) => String(c.body ?? "").trim());
  const parts: string[] = [];
  if (failing.length) parts.push("Failing checks:\n" + failing.map((c: any) => `- ${c.name ?? c.context ?? "check"} (${String(c.conclusion ?? c.state).toLowerCase()})${c.detailsUrl || c.targetUrl ? ` ${c.detailsUrl ?? c.targetUrl}` : ""}`).join("\n"));
  if (reviews.length) parts.push("Reviews:\n" + reviews.map((r: any) => `- ${r.author?.login ?? "someone"} (${String(r.state ?? "").toLowerCase().replace(/_/g, " ")}): ${clip(r.body) || "(no comment)"}`).join("\n"));
  if (inline.length) parts.push("Comments on lines:\n" + inline.map((c: any) => `- ${c.path}${c.line ?? c.original_line ? `:${c.line ?? c.original_line}` : ""} — ${c.user?.login ?? "someone"}: ${clip(c.body)}`).join("\n"));
  if (general.length) parts.push("Comments on the pull request:\n" + general.map((c: any) => `- ${c.author?.login ?? "someone"}: ${clip(c.body)}`).join("\n"));
  return { url: pr.url, number: pr.number, title: pr.title, failing: failing.length, comments: reviews.length + inline.length + general.length, text: parts.join("\n\n") };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Remove a worktree the camp made. Refused while a run works in it. Git refuses if it has
// uncommitted changes; that's left alone.
export async function removeWorkspace(w: Pick<Workspace, "link" | "path">): Promise<void> {
  const dir = await checked(w);
  const link = findLink(w.link)!;
  if (samePath(dir, link.path)) throw new Error("That's the linked folder itself, not a worktree.");
  const unused = () => { const working = atWork(dir); if (working) throw refuse(409, `The worktree can't be removed: ${working}. Stop it, or wait for it to end.`); };
  unused();
  // Git refuses one with uncommitted or untracked files, but deletes the files it ignores without a word.
  const held = await ignoredFiles(dir, link.path, (cwd, args) => git(cwd, args)).catch((e) => { throw fail(e); });
  if (held.length) throw new Error(`The worktree at ${dir} holds files git doesn't keep, which would be deleted with it: ${nameFiles(held)}. Move or delete them, then remove the worktree.`);
  unused(); // (looking took a while: one may have started since)
  try { await git(link.path, ["worktree", "remove", dir]); }
  catch (e) { throw isGitCut(e) && existsSync(dir) ? new Error(`${fail(e).message}. Part of ${dir} may be gone already. What was committed is safe on its branch.`) : fail(e); }
  // What the camp keeps about its code goes with it (code/codecache.service.ts; loaded when
  // needed, since the code services import this folder's modules).
  await codeCache().then((m) => m.forgetCodeRoot(dir)).catch(() => 0);
}
