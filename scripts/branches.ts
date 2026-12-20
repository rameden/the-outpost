// Branches: an outpost run on a feature branch's code instead of this checkout's.
//
// An outpost is its folder (its camp/, skills/ and .env); the code it runs is found from where the
// code lives (src/config/paths.ts). So running one on a branch is running the same folder's server
// from another copy of the code: a git worktree of that branch, kept at ~/Outposts/.branches/<slug>,
// checked out detached at the branch's newest commit (so a branch checked out in a worktree of your
// own can be run too: git won't put one branch in two worktrees). Each time it's started it's
// fetched and moved to that commit afresh, its packages are brought in (the checkout's own
// node_modules, linked, while the branch's package-lock.json is the same as the checkout's; its own,
// installed with npm ci, once it isn't), and its page is built when it's stale.
//
// It runs against the outpost's real data: the crew, memory, conversations, keys, jobs and
// triggers are the outpost's own, whatever the code. What a branch writes there stays when the
// outpost goes back to main.
//
//   npm run outpost -- start Work --branch claude/voice-key-card   (scripts/outpost.ts)
//   npm run outpost -- branches                                    the branches' worktrees here
//   npm run outpost -- drop claude/voice-key-card                  take one's worktree away
//
// The star chart (scripts/launch.ts) does the same from an outpost's panel: a branch to launch it on.

import { spawn, spawnSync, type StdioOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { outpostsHome } from "../src/config/outpost.ts";
import { gitSafe } from "../src/utils/gitsafe.ts";

// What an outpost runs: this checkout's code, or a branch's.
export type Code = { branch: string; dir: string; commit: string; subject: string };

// A branch on the list to pick from: its name (without origin/), when its newest commit was made, and that commit's subject.
export type BranchInfo = { name: string; when: number; subject: string };

// Where the branches' worktrees are kept: beside the outposts, outside the checkout, so nothing
// Mae's crew can reach is changed under it, and never taken for an outpost (none has a camp/outpost.json).
export const branchesHome = (home = outpostsHome()) => join(home, ".branches");

// "claude/voice-key-card" → "claude-voice-key-card".
export const branchSlug = (branch: string) => branch.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");

type Ran = { ok: boolean; out: string; err: string };
// A command run without holding up the process (the star chart serves every outpost while a branch
// is got ready): what it printed, kept, or (stdio "inherit") shown as it goes.
function run(cmd: string, args: string[], { cwd = undefined as string | undefined, stdio = "pipe" as "pipe" | "inherit", timeout = 120_000, env = process.env as NodeJS.ProcessEnv } = {}): Promise<Ran> {
  return new Promise((done) => {
    const io: StdioOptions = stdio === "inherit" ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"];
    const child = spawn(cmd, args, { cwd, env, stdio: io });
    let out = "", err = "";
    child.stdout?.on("data", (c: Buffer) => { out += c; });
    child.stderr?.on("data", (c: Buffer) => { err += c; });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeout);
    child.once("error", (e) => { clearTimeout(timer); done({ ok: false, out, err: e.message }); });
    child.once("close", (code) => { clearTimeout(timer); done({ ok: code === 0, out: out.trim(), err: err.trim() }); });
  });
}
const git = (cwd: string, args: string[]) => run("git", ["-C", cwd, ...args], { env: gitSafe(process.env) });
// The quick ones, asked as a name is checked (no network).
const gitNow = (cwd: string, args: string[]): Ran => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: gitSafe(process.env), timeout: 10_000 });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};

// A name git takes for a branch, and not one that would read as a flag or a path out of the folder.
export function checkBranch(root: string, branch: string): string {
  const b = String(branch ?? "").trim().replace(/^origin\//, "");
  if (!b || b.startsWith("-") || !gitNow(root, ["check-ref-format", "--branch", b]).ok) throw new Error(`"${branch}" isn't a branch name.`);
  if (!branchSlug(b)) throw new Error(`"${branch}" isn't a branch name.`);
  return b;
}

// The branches to pick from, newest first: those on GitHub (origin) and those only here, each once,
// main left out (that's the checkout's own code). fetch: ask GitHub for what's there now first.
export async function listBranches(root: string, { fetch = false, count = 40 } = {}): Promise<BranchInfo[]> {
  if (fetch) await git(root, ["fetch", "--quiet", "--prune", "origin"]);
  const r = await git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(committerdate:unix)%09%(subject)", "refs/remotes/origin", "refs/heads"]);
  if (!r.ok) return [];
  const seen = new Set<string>();
  const out: BranchInfo[] = [];
  for (const line of r.out.split("\n")) {
    const [ref, when, ...subject] = line.split("\t");
    if (!ref) continue;
    const name = ref.replace(/^refs\/remotes\/origin\//, "").replace(/^refs\/heads\//, "");
    if (name === "HEAD" || name === "main" || ref === "refs/remotes/origin" || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, when: Number(when) * 1000 || 0, subject: subject.join("\t") });
    if (out.length >= count) break;
  }
  return out;
}

// The commit to run: GitHub's newest for the branch (fetched now), or this machine's own branch when
// it has that and more (commits not pushed yet), or is the only one there is.
async function newestOf(root: string, branch: string): Promise<string> {
  await git(root, ["fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  const at = async (ref: string) => { const r = await git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]); return r.ok ? r.out : ""; };
  const [theirs, ours] = [await at(`refs/remotes/origin/${branch}`), await at(`refs/heads/${branch}`)];
  if (theirs && ours && theirs !== ours) return (await git(root, ["merge-base", "--is-ancestor", theirs, ours])).ok ? ours : theirs;
  if (theirs || ours) return theirs || ours;
  throw new Error(`There's no branch called ${branch}, on GitHub or here.`);
}

const lockOf = (dir: string) => {
  try { return createHash("sha1").update(readFileSync(join(dir, "package-lock.json"))).digest("hex"); } catch { return ""; }
};
const MARK = ".outpost-lock"; // in a worktree's own node_modules: the package-lock.json it was installed from

// Packages for the worktree: the checkout's own, linked, while the lock files agree; else its own,
// installed once for each lock it has. say: what's being done, for whoever's waiting.
export async function bringPackages(root: string, dir: string, say: (s: string) => void = () => {}, install = npmCi): Promise<void> {
  const mods = join(dir, "node_modules");
  const lock = lockOf(dir);
  let linked = false, there = false;
  try { const s = lstatSync(mods); there = true; linked = s.isSymbolicLink(); } catch { /* none yet */ }
  if (lock && lock === lockOf(root) && existsSync(join(root, "node_modules"))) {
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

async function npmCi(dir: string) {
  const r = await run("npm", ["ci", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: dir, stdio: "inherit", timeout: 15 * 60_000 });
  if (!r.ok) throw new Error(`npm ci failed in ${dir}${r.err ? `: ${r.err}` : ""}.`);
}

// A script of the worktree's own (its page build, its server build), run with its own copy of tsx.
export async function runScript(dir: string, script: string, args: string[] = []): Promise<void> {
  const tsx = join(dir, "node_modules", "tsx", "dist", "cli.mjs");
  const r = await run(process.execPath, [tsx, join(dir, "scripts", script), ...args], { cwd: dir, stdio: "inherit", timeout: 15 * 60_000 });
  if (!r.ok) throw new Error(`${script} failed on this branch.`);
}

export type Build = "page" | "server" | "none";

// The worktree for a branch, at its newest commit, with its packages and its build: ready to run.
// build: the page (as an outpost run from src/ serves it), the server and page (--prod), or none
// (--dev: Vite serves the page). Two asks for the same branch at once share the one getting ready.
const getting = new Map<string, Promise<Code>>();
export function prepareBranch(root: string, rawBranch: string, opts: PrepareOptions = {}): Promise<Code> {
  const branch = checkBranch(root, rawBranch);
  const dir = join(branchesHome(opts.home ?? outpostsHome()), branchSlug(branch));
  const already = getting.get(dir);
  if (already) return already;
  const p = getReady(root, branch, dir, opts).finally(() => getting.delete(dir));
  getting.set(dir, p);
  return p;
}
export type PrepareOptions = {
  home?: string; build?: Build; say?: (s: string) => void;
  packages?: (root: string, dir: string, say: (s: string) => void) => Promise<void>;
  script?: (dir: string, script: string, args?: string[]) => Promise<void>;
};
async function getReady(root: string, branch: string, dir: string, { build = "page", say = () => {}, packages = bringPackages, script = runScript }: PrepareOptions): Promise<Code> {
  const commit = await newestOf(root, branch);
  if (!existsSync(join(dir, ".git"))) {
    if (existsSync(dir)) throw new Error(`${dir} is there but isn't a worktree: move it or delete it, then try again.`);
    mkdirSync(dirname(dir), { recursive: true });
    await git(root, ["worktree", "prune"]); // one whose folder was deleted by hand
    say(`Making a worktree for ${branch}…`);
    const made = await git(root, ["worktree", "add", "--quiet", "--detach", dir, commit]);
    if (!made.ok) throw new Error(`Couldn't make a worktree for ${branch}: ${made.err}`);
  } else {
    const moved = await git(dir, ["checkout", "--quiet", "--detach", commit]);
    if (!moved.ok) throw new Error(`Couldn't move ${dir} to ${branch}'s newest commit: ${moved.err}\nIt's a worktree for running branches only: drop it (npm run outpost -- drop ${branch}) and try again.`);
  }
  await packages(root, dir, say);
  if (build === "page" || build === "server") { say(`Building ${branch}'s page (when it's changed)…`); await script(dir, "ui-build.ts", ["--if-stale"]); }
  if (build === "server") { say(`Building ${branch}'s server…`); await script(dir, "server-build.ts"); }
  const subject = (await git(dir, ["log", "-1", "--format=%s"])).out;
  return { branch, dir, commit: commit.slice(0, 12), subject };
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
  try { if (lstatSync(join(dir, "node_modules")).isSymbolicLink()) rmSync(join(dir, "node_modules")); } catch { /* none */ }
  const r = gitNow(root, ["worktree", "remove", "--force", dir]);
  if (!r.ok) { rmSync(dir, { recursive: true, force: true }); gitNow(root, ["worktree", "prune"]); }
  return dir;
}
