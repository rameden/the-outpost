// Branches: an outpost run on a feature branch's code instead of this checkout's.
//
// An outpost is its folder (its camp/, skills/ and .env); the code it runs is found from where the
// code lives (src/config/paths.ts). So running one on a branch is running the same folder's server
// from another copy of the code: a git worktree of that branch, kept at ~/Outposts/.branches/<slug>,
// checked out detached at one of the branch's commits (so a branch checked out in a worktree of your
// own can be run too: git won't put one branch in two worktrees). It's never moved on by itself:
// the first run fetches the branch's newest commit, and after that it runs what was last pulled
// until it's pulled again (pullBranch: Pull newest in the star chart, --pull on the command line),
// just as main is brought forward only by an update. Each time it's started its packages are
// brought in (the checkout's own node_modules, linked, while the branch's package-lock.json is the
// same as the checkout's; its own, installed with npm ci, once it isn't), and its page is built
// when it's stale. A launch can name the commit it expects (the one the star chart showed): when
// the worktree is somewhere else, nothing of it is run.
//
// It runs against the outpost's real data: the crew, memory, conversations, keys, jobs and
// triggers are the outpost's own, whatever the code. What a branch writes there stays when the
// outpost goes back to main. A run on a branch is a test: it lasts until the outpost stops, and the
// star chart starts it on this checkout's code after that (scripts/launch.ts).
//
//   npm run outpost -- start Work --branch claude/voice-key-card   (scripts/outpost.ts; --pull for its newest commits)
//   npm run outpost -- branches                                    the branches' worktrees here
//   npm run outpost -- drop claude/voice-key-card                  take one's worktree away
//
// The star chart (scripts/launch.ts) does the same from an outpost's panel: a branch to launch it on.

import { spawn, spawnSync, type StdioOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { outpostsHome } from "../src/config/outpost.ts";
import { GIT_LIMITS, GitCut, runGit, runGitSync, type GitCutBy } from "../src/utils/gitrun.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { readLines } from "../src/utils/lines.ts";
import { packagesInDoubt } from "../src/services/outposts/update.service.ts";

// What an outpost runs: this checkout's code, or a branch's.
export type Code = { branch: string; dir: string; commit: string; subject: string };

// A branch on the list to pick from: its name (without origin/), when its newest commit was made,
// that commit and its subject, and (pulled) the commit its worktree here is at, which is what a
// launch runs, when it has one.
export type BranchInfo = { name: string; when: number; commit: string; subject: string; pulled?: Pulled | null };
export type Pulled = { commit: string; subject: string };

// Where the branches' worktrees are kept: beside the outposts, outside the checkout, so nothing
// Tosche Station's crew can reach is changed under it, and never taken for an outpost (none has a camp/outpost.json).
export const branchesHome = (home = outpostsHome()) => join(home, ".branches");

// "claude/voice-key-card" → "claude-voice-key-card".
export const branchSlug = (branch: string) => branch.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");

type Ran = { ok: boolean; out: string; err: string; cut?: GitCutBy };
// A command run without holding up the process (the star chart serves every outpost while a branch
// is got ready): what it printed, kept, or (stdio "inherit") shown as it goes. signal: ends it early.
// show: where "shown as it goes" goes, a line at a time, when it isn't this process's own output.
// The star chart gives its log (scripts/launch.ts): its own output is a pipe to the desktop app,
// broken once that app has gone, and a command that inherits a broken pipe fails as soon as it prints.
export type Show = (line: string) => void;
function run(cmd: string, args: string[], { cwd = undefined as string | undefined, stdio = "pipe" as "pipe" | "inherit", timeout = 120_000, env = process.env as NodeJS.ProcessEnv, signal = undefined as AbortSignal | undefined, show = undefined as Show | undefined } = {}): Promise<Ran> {
  return new Promise((done) => {
    if (signal?.aborted) return done({ ok: false, out: "", err: "stopped" });
    const shown = stdio === "inherit" && show;
    const io: StdioOptions = stdio === "inherit" && !shown ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"];
    const child = spawn(cmd, args, { cwd, env, stdio: io });
    let out = "", err = "";
    if (shown) { for (const from of [child.stdout, child.stderr]) if (from) readLines(from, shown); }
    else {
      child.stdout?.on("data", (c: Buffer) => { out += c; });
      child.stderr?.on("data", (c: Buffer) => { err += c; });
    }
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    let hard: NodeJS.Timeout | undefined;
    const end = () => { child.kill("SIGTERM"); hard = setTimeout(() => child.kill("SIGKILL"), 3000); };
    signal?.addEventListener("abort", end, { once: true });
    const over = (ran: Ran) => { clearTimeout(timer); clearTimeout(hard); signal?.removeEventListener("abort", end); done(ran); };
    child.once("error", (e) => over({ ok: false, out, err: e.message }));
    child.once("close", (code) => over({ ok: code === 0, out: out.trim(), err: err.trim() }));
  });
}
// Every git here has a time limit (src/utils/gitrun.ts) and ends with whatever it started. `cut`: it
// never answered, which is never read as a no: asked() then throws.
const git = async (cwd: string, args: string[], limitMs?: number): Promise<Ran> => {
  const r = await runGit(args, { cwd, env: gitSafe(process.env), limitMs });
  return { ...r, out: r.out.trim(), err: r.err.trim() };
};
const answeredBy = (args: string[], r: Ran): Ran => { if (r.cut) throw new GitCut(args[0], r.cut, r.err); return r; };
const asked = async (cwd: string, args: string[], limitMs?: number) => answeredBy(args, await git(cwd, args, limitMs));
const FETCH_MS = 120_000; // a launch or a pull waits on it; the list of branches half as long
// The quick ones, asked as a name is checked (no network).
const gitNow = (cwd: string, args: string[], limitMs?: number): Ran => {
  const r = runGitSync(args, { cwd, env: gitSafe(process.env), limitMs });
  return { ...r, out: r.out.trim(), err: r.err.trim() };
};

// Whether an outpost's server is running from the code in `dir`, however it was started (the star
// chart, a terminal): its command names the file it runs. Throws when that can't be told.
const ENTRIES = ["src/server.ts", "dist/server.js", "scripts/ui-dev.ts"];
export function runsFrom(dir: string): boolean {
  const r = spawnSync("ps", ["-axww", "-o", "command="], { encoding: "utf8", timeout: 10_000, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`Couldn't tell whether an outpost is running from ${dir}, so it was left as it is.`);
  return r.stdout.split("\n").some((line) => ENTRIES.some((entry) => line.includes(join(dir, entry))));
}

// A name git takes for a branch, and not one that would read as a flag or a path out of the folder.
export function checkBranch(root: string, branch: string): string {
  const b = String(branch ?? "").trim().replace(/^origin\//, "");
  if (!b || b.startsWith("-") || !answeredBy(["check-ref-format"], gitNow(root, ["check-ref-format", "--branch", b])).ok) throw new Error(`"${branch}" isn't a branch name.`);
  if (!branchSlug(b)) throw new Error(`"${branch}" isn't a branch name.`);
  return b;
}

// The branches to pick from, newest first: those on GitHub (origin) and those only here, each once,
// main left out (that's the checkout's own code). fetch: ask GitHub for what's there now first.
export async function listBranches(root: string, { fetch = false, count = 40, home = outpostsHome() } = {}): Promise<BranchInfo[]> {
  if (fetch) await git(root, ["fetch", "--quiet", "--prune", "origin"], FETCH_MS / 2); // (when it can't, the ones known from the last time)
  const r = await asked(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(committerdate:unix)%09%(objectname)%09%(subject)", "refs/remotes/origin", "refs/heads"]);
  if (!r.ok) return [];
  const seen = new Set<string>();
  const out: BranchInfo[] = [];
  for (const line of r.out.split("\n")) {
    const [ref, when, commit, ...subject] = line.split("\t");
    if (!ref) continue;
    const name = ref.replace(/^refs\/remotes\/origin\//, "").replace(/^refs\/heads\//, "");
    if (name === "HEAD" || name === "main" || ref === "refs/remotes/origin" || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, when: Number(when) * 1000 || 0, commit: commit ?? "", subject: subject.join("\t"), pulled: pulledAt(join(branchesHome(home), branchSlug(name))) });
    if (out.length >= count) break;
  }
  return out;
}

// The commit to run: GitHub's newest for the branch (fetched now), or this machine's own branch when
// it has that and more (commits not pushed yet), or is the only one there is.
async function newestOf(root: string, branch: string): Promise<string> {
  // (One GitHub hasn't got, or no network: what's here is run. One that hung isn't taken for either.)
  await asked(root, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], FETCH_MS);
  const at = async (ref: string) => { const r = await asked(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]); return r.ok ? r.out : ""; };
  const [theirs, ours] = [await at(`refs/remotes/origin/${branch}`), await at(`refs/heads/${branch}`)];
  if (theirs && ours && theirs !== ours) return (await asked(root, ["merge-base", "--is-ancestor", theirs, ours])).ok ? ours : theirs;
  if (theirs || ours) return theirs || ours;
  throw new Error(`There's no branch called ${branch}, on GitHub or here.`);
}

// The commit a branch's worktree is at, and its subject: what a launch on it runs. null: none here yet.
export function pulledAt(dir: string): Pulled | null {
  if (!existsSync(join(dir, ".git"))) return null;
  const commit = gitNow(dir, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).out;
  return commit ? { commit, subject: gitNow(dir, ["log", "-1", "--format=%s"]).out } : null;
}

// Beside a worktree while git puts a commit's files into it. One still there means git was cut off
// part way (or this was), so the folder may hold some of each commit: nothing is run from it.
const unfinished = (dir: string) => `${dir}.unfinished`;
const halfMoved = (branch: string, dir: string) => `${dir} was left part way through being brought to a commit, so nothing of it is run: drop it (npm run outpost -- drop ${branch}) and try again.`;

// Bring a branch's worktree to its newest commit (made, the first time): fetched from GitHub, as
// newestOf says. Only files: nothing of the branch is installed, built or run here.
async function moveToNewest(root: string, branch: string, dir: string, say: (s: string) => void): Promise<void> {
  if (existsSync(unfinished(dir))) throw new Error(halfMoved(branch, dir));
  const commit = await newestOf(root, branch);
  if (existsSync(join(dir, ".git")) && (await asked(dir, ["rev-parse", "HEAD"])).out === commit) return;
  if (!existsSync(join(dir, ".git"))) {
    if (existsSync(dir)) throw new Error(`${dir} is there but isn't a worktree: move it or delete it, then try again.`);
    mkdirSync(dirname(dir), { recursive: true });
    await git(root, ["worktree", "prune"]); // one whose folder was deleted by hand
    say(`Making a worktree for ${branch}…`);
    writeFileSync(unfinished(dir), "");
    const made = await git(root, ["worktree", "add", "--quiet", "--detach", dir, commit]);
    if (!made.cut) rmSync(unfinished(dir), { force: true });
    if (!made.ok) throw new Error(`Couldn't make a worktree for ${branch}: ${made.err}`);
  } else {
    if (runsFrom(dir)) throw new Error(`An outpost is running ${branch}'s code from ${dir}: stop it first, then pull.`);
    writeFileSync(unfinished(dir), "");
    const moved = await git(dir, ["checkout", "--quiet", "--detach", commit]);
    if (!moved.cut) rmSync(unfinished(dir), { force: true });
    if (!moved.ok) throw new Error(`Couldn't move ${dir} to ${branch}'s newest commit: ${moved.err}\nIt's a worktree for running branches only: drop it (npm run outpost -- drop ${branch}) and try again.`);
  }
}

// Pull a branch: its worktree brought to the branch's newest commit, for the next launch on it.
// What a run on it is at only changes this way (or by the first launch, which makes the worktree).
export async function pullBranch(root: string, rawBranch: string, { home = outpostsHome(), say = (_s: string) => {} } = {}): Promise<Pulled> {
  const branch = checkBranch(root, rawBranch);
  const dir = join(branchesHome(home), branchSlug(branch));
  await getting.get(dir)?.code.catch(() => {}); // not while a launch is getting it ready
  const move = moveToNewest(root, branch, dir, say).finally(() => { if (moving.get(dir) === move) moving.delete(dir); });
  moving.set(dir, move); // and a launch waits on it
  await move;
  const at = pulledAt(dir);
  if (!at) throw new Error(`Git didn't say which commit ${dir} is at now: look at it again before you launch it.`);
  return at;
}
const moving = new Map<string, Promise<void>>();

const lockOf = (dir: string) => {
  try { return createHash("sha1").update(readFileSync(join(dir, "package-lock.json"))).digest("hex"); } catch { return ""; }
};
const MARK = ".outpost-lock"; // in a worktree's own node_modules: the package-lock.json it was installed from

// Packages for the worktree: the checkout's own, linked, while the lock files agree; else its own,
// installed once for each lock it has. (Not linked while an update of the checkout has yet to put
// its packages in: they may be half of each.) say: what's being done, for whoever's waiting.
export async function bringPackages(root: string, dir: string, say: (s: string) => void = () => {}, install = npmCi): Promise<void> {
  const mods = join(dir, "node_modules");
  const lock = lockOf(dir);
  let linked = false, there = false;
  try { const s = lstatSync(mods); there = true; linked = s.isSymbolicLink(); } catch { /* none yet */ }
  if (lock && lock === lockOf(root) && existsSync(join(root, "node_modules"))) {
    const doubt = packagesInDoubt(root);
    if (doubt && !linked && there && readMark(mods) === lock) return; // it has its own
    if (doubt) throw new Error(`This branch runs on the checkout's packages, and an update of Outpost ${doubt === "under way" ? "is under way" : "stopped before they were in: finish it first (Updates, then Update again)"}. Launch it once that's done.`);
    if (linked) return;
    if (there) rmSync(mods, { recursive: true, force: true });
    symlinkSync(join(root, "node_modules"), mods, "dir");
    return;
  }
  if (!linked && there && readMark(mods) === lock) return;
  if (linked) rmSync(mods, { force: true });
  say("Its package-lock.json differs from main's: installing its own packages (npm ci)…");
  await install(dir);
  writeFileSync(join(mods, MARK), lock + "\n");
}
const readMark = (mods: string) => { try { return readFileSync(join(mods, MARK), "utf8").trim(); } catch { return ""; } };

async function npmCi(dir: string, signal?: AbortSignal, show?: Show) {
  const r = await run("npm", ["ci", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir, stdio: "inherit", timeout: 15 * 60_000, signal, show });
  if (!r.ok) throw new Error(`npm ci failed in ${dir}${r.err ? `: ${r.err}` : ""}.`);
}

// A script of the worktree's own (its page build, its server build), run with its own copy of tsx.
export async function runScript(dir: string, script: string, args: string[] = [], signal?: AbortSignal, show?: Show): Promise<void> {
  const tsx = join(dir, "node_modules", "tsx", "dist", "cli.mjs");
  const r = await run(process.execPath, [tsx, join(dir, "scripts", script), ...args], { cwd: dir, stdio: "inherit", timeout: 15 * 60_000, signal, show });
  if (!r.ok) throw new Error(`${script} failed on this branch.`);
}

export type Build = "page" | "server" | "none";

// The worktree for a branch, at the commit last pulled (its newest, the first time, or with pull),
// with its packages and its build: ready to run. expect: the commit the launch was asked for (a
// prefix of it); when the worktree is at another, it's said and nothing is installed, built or run.
// build: the page (as an outpost run from src/ serves it), the server and page (--prod), or none
// (--dev: Vite serves the page). Two asks for the same branch at once share the one getting ready: it's ended
// when each of them has been (signal), and one that ends while another waits just leaves.
const getting = new Map<string, { code: Promise<Code>; askers: number; ending: AbortController }>();
export function prepareBranch(root: string, rawBranch: string, opts: PrepareOptions = {}): Promise<Code> {
  const branch = checkBranch(root, rawBranch);
  const dir = join(branchesHome(opts.home ?? outpostsHome()), branchSlug(branch));
  return share(dir, (signal) => getReady(root, branch, dir, { ...opts, signal }), opts.signal);
}
async function share(dir: string, getReady: (signal: AbortSignal) => Promise<Code>, signal?: AbortSignal): Promise<Code> {
  signal?.throwIfAborted();
  let it = getting.get(dir);
  if (it?.ending.signal.aborted) { // on its way out: this one starts once it has gone
    await it.code.catch(() => {});
    return share(dir, getReady, signal);
  }
  if (!it) {
    const ending = new AbortController();
    it = { ending, askers: 0, code: getReady(ending.signal).finally(() => getting.delete(dir)) };
    getting.set(dir, it);
  }
  const at = it;
  at.askers++;
  let gone = false, leave = () => {};
  // The last one out ends it there and then, so no step of it starts after.
  const left = new Promise<never>((_, fail) => {
    leave = () => { gone = true; if (--at.askers === 0) at.ending.abort(signal!.reason); fail(signal!.reason); };
  });
  signal?.addEventListener("abort", leave, { once: true });
  try { return await Promise.race([at.code, left]); }
  catch (e) {
    if (gone && at.ending.signal.aborted) await at.code.catch(() => {}); // and sees it ended
    throw e;
  } finally { signal?.removeEventListener("abort", leave); if (!gone) at.askers--; }
}
export type PrepareOptions = {
  home?: string; build?: Build; say?: (s: string) => void; pull?: boolean; expect?: string;
  packages?: (root: string, dir: string, say: (s: string) => void, install?: (dir: string) => Promise<void>) => Promise<void>;
  script?: (dir: string, script: string, args?: string[], signal?: AbortSignal, show?: Show) => Promise<void>;
  // Where an install and a build print, a line at a time, in place of this process's own output (see run).
  show?: Show;
  // Ends getting it ready early (the star chart closing, or Stop on the outpost it's for). An install or a build going is stopped,
  // and is done over the next time; git is let finish, since a worktree cut off part way is no use.
  signal?: AbortSignal;
};
async function getReady(root: string, branch: string, dir: string, { build = "page", say = () => {}, pull = false, expect, packages = bringPackages, script = runScript, signal, show }: PrepareOptions): Promise<Code> {
  await moving.get(dir)?.catch(() => {});
  if (pull || !existsSync(join(dir, ".git"))) await moveToNewest(root, branch, dir, say);
  if (existsSync(unfinished(dir))) throw new Error(halfMoved(branch, dir));
  const at = pulledAt(dir);
  if (!at) answeredBy(["rev-parse"], gitNow(dir, ["rev-parse", "HEAD"])); // (a git that didn't answer isn't a folder with no commit)
  if (!at) throw new Error(`${dir} has no commit checked out: drop it (npm run outpost -- drop ${branch}) and try again.`);
  const want = String(expect ?? "").trim().toLowerCase();
  if (want && (!/^[0-9a-f]{7,40}$/.test(want) || !at.commit.startsWith(want))) {
    throw new Error(`${branch} is at ${at.commit.slice(0, 7)} here (${at.subject}), not ${want.slice(0, 7)}: look at it again before you launch it. Nothing of it was run.`);
  }
  signal?.throwIfAborted();
  await packages(root, dir, say, (d) => npmCi(d, signal, show));
  signal?.throwIfAborted();
  if (build === "page" || build === "server") { say(`Building ${branch}'s page (when it's changed)…`); await script(dir, "ui-build.ts", ["--if-stale"], signal, show); }
  signal?.throwIfAborted();
  if (build === "server") { say(`Building ${branch}'s server…`); await script(dir, "server-build.ts", [], signal, show); }
  return { branch, dir, commit: at.commit.slice(0, 12), subject: at.subject };
}

// The branches' worktrees on this machine: which branch each is for and the commit it's at.
export function branchWorktrees(root: string, home = outpostsHome()): Array<{ dir: string; commit: string; branch: string }> {
  const at = branchesHome(home);
  if (!existsSync(at)) return [];
  return readdirSync(at, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => {
    const dir = join(at, d.name);
    const commit = gitNow(dir, ["rev-parse", "--short=12", "HEAD"]).out;
    const branch = branchesAt(root, gitNow(dir, ["rev-parse", "HEAD"]).out)[0] ?? d.name;
    return { dir, commit, branch };
  });
}
const branchesAt = (root: string, commit: string) =>
  commit ? gitNow(root, ["for-each-ref", "--points-at", commit, "--format=%(refname:short)", "refs/remotes/origin", "refs/heads"]).out.split("\n").filter(Boolean).map((b) => b.replace(/^origin\//, "")) : [];

// Take a branch's worktree away (its packages and build with it). The branch itself is left alone.
export function dropBranch(root: string, rawBranch: string, home = outpostsHome()): string {
  const branch = checkBranch(root, rawBranch);
  const dir = join(branchesHome(home), branchSlug(branch));
  if (!existsSync(dir)) throw new Error(`There's no worktree for ${branch} here.`);
  if (runsFrom(dir)) throw new Error(`An outpost is running ${branch}'s code from ${dir}: stop it first, then drop it.`);
  try { if (lstatSync(join(dir, "node_modules")).isSymbolicLink()) rmSync(join(dir, "node_modules")); } catch { /* none */ }
  const r = gitNow(root, ["worktree", "remove", "--force", dir], GIT_LIMITS.change);
  if (r.cut) throw new Error(`Git didn't finish taking ${dir} away (${r.err}), so part of it may be left. Try again.`);
  if (!r.ok) { rmSync(dir, { recursive: true, force: true }); gitNow(root, ["worktree", "prune"]); }
  rmSync(unfinished(dir), { force: true });
  return dir;
}
