// Running an outpost on a branch (scripts/branches.ts): the worktree it's run from, made from a
// repo of its own here with a remote standing in for GitHub, so nothing touches this checkout.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchSlug, branchWorktrees, bringPackages, checkBranch, dropBranch, listBranches, prepareBranch, pullBranch } from "../../scripts/branches.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// A checkout (root) with an origin; main and a feature branch pushed there, and a branch only here.
function repo() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "branches-")));
  const origin = join(tmp, "origin.git"), root = join(tmp, "root"), home = join(tmp, "Outposts");
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", origin]);
  mkdirSync(root);
  git(root, "init", "--quiet", "-b", "main");
  git(root, "remote", "add", "origin", origin);
  writeFileSync(join(root, "package-lock.json"), "{}\n");
  writeFileSync(join(root, "a.txt"), "main\n");
  git(root, "add", "."); git(root, "commit", "--quiet", "-m", "main");
  git(root, "push", "--quiet", "origin", "main");
  git(root, "switch", "--quiet", "-c", "claude/feature");
  writeFileSync(join(root, "a.txt"), "feature\n");
  git(root, "commit", "--quiet", "-am", "The feature");
  git(root, "push", "--quiet", "origin", "claude/feature");
  git(root, "switch", "--quiet", "-c", "local-only", "main");
  writeFileSync(join(root, "b.txt"), "here\n");
  git(root, "add", "."); git(root, "commit", "--quiet", "-m", "Only here");
  git(root, "switch", "--quiet", "main");
  mkdirSync(join(root, "node_modules"));
  return { tmp, origin, root, home };
}
const noBuild = { packages: async () => {}, script: async () => {} };

test("a branch's name is checked, and its folder named from it", () => {
  const { root } = repo();
  assert.equal(checkBranch(root, "origin/claude/feature"), "claude/feature");
  for (const bad of ["", "-x", "a..b", "a b", "--upload-pack=x"]) assert.throws(() => checkBranch(root, bad), /isn't a branch name/, bad);
  assert.equal(branchSlug("claude/Voice key-card"), "claude-voice-key-card");
});

test("the branches to pick from: GitHub's and this machine's, newest first, each once, without main, with what a launch would run", async () => {
  const { root, home } = repo();
  git(root, "fetch", "--quiet", "origin");
  const names = (await listBranches(root, { home })).map((b) => b.name);
  assert.deepEqual([...names].sort(), ["claude/feature", "local-only"]);
  const feature = (await listBranches(root, { home })).find((b) => b.name === "claude/feature")!;
  assert.equal(feature.subject, "The feature");
  assert.equal(feature.commit, git(root, "rev-parse", "origin/claude/feature"));
  assert.equal(feature.pulled, null); // no worktree yet: a launch pulls its newest
  await prepareBranch(root, "claude/feature", { home, ...noBuild });
  assert.deepEqual((await listBranches(root, { home })).find((b) => b.name === "claude/feature")!.pulled, { commit: feature.commit, subject: "The feature" });
});

test("a branch's worktree is made at its newest commit on GitHub, moved on only when it's pulled, and taken away", async () => {
  const { tmp, root, home } = repo();
  const said: string[] = [];
  const builds: string[] = [];
  const code = await prepareBranch(root, "claude/feature", { home, say: (s) => said.push(s), packages: async () => {}, script: async (_d, s) => { builds.push(s); } });
  assert.equal(code.branch, "claude/feature");
  assert.equal(code.dir, join(home, ".branches", "claude-feature"));
  assert.equal(code.subject, "The feature");
  assert.equal(readFileSync(join(code.dir, "a.txt"), "utf8"), "feature\n");
  assert.deepEqual(builds, ["ui-build.ts"]);
  assert.ok(said.some((s) => /Making a worktree/.test(s)));
  // Detached, so the branch itself can still be checked out anywhere.
  assert.equal(git(code.dir, "rev-parse", "--abbrev-ref", "HEAD"), "HEAD");
  git(root, "switch", "--quiet", "claude/feature");

  // Someone pushes to it from elsewhere: the next start still runs what was pulled; a pull brings it in.
  const other = join(tmp, "other");
  execFileSync("git", ["clone", "--quiet", "-b", "claude/feature", join(tmp, "origin.git"), other]);
  writeFileSync(join(other, "a.txt"), "feature, again\n");
  git(other, "commit", "--quiet", "-am", "More of the feature");
  git(other, "push", "--quiet", "origin", "claude/feature");
  const same = await prepareBranch(root, "claude/feature", { home, ...noBuild });
  assert.equal(same.subject, "The feature");
  assert.equal(readFileSync(join(same.dir, "a.txt"), "utf8"), "feature\n");
  assert.equal((await pullBranch(root, "claude/feature", { home })).subject, "More of the feature");
  const again = await prepareBranch(root, "claude/feature", { home, ...noBuild });
  assert.equal(again.subject, "More of the feature");
  assert.equal(readFileSync(join(again.dir, "a.txt"), "utf8"), "feature, again\n");

  // A commit here that isn't pushed yet is pulled too; once GitHub's has moved past it, GitHub's is.
  git(root, "merge", "--quiet", "--ff-only", "origin/claude/feature");
  writeFileSync(join(root, "a.txt"), "not pushed yet\n");
  git(root, "commit", "--quiet", "-am", "Not pushed yet");
  assert.equal((await prepareBranch(root, "claude/feature", { home, pull: true, ...noBuild })).subject, "Not pushed yet");
  git(root, "reset", "--quiet", "--hard", "HEAD~2");
  assert.equal((await prepareBranch(root, "claude/feature", { home, pull: true, ...noBuild })).subject, "More of the feature");

  assert.deepEqual(branchWorktrees(root, home).map((w) => w.dir), [again.dir]);
  dropBranch(root, "claude/feature", home);
  assert.equal(existsSync(again.dir), false);
  assert.ok(!git(root, "worktree", "list").includes(again.dir));
});

test("a branch that's only on this machine runs too; one that's nowhere is said to be", async () => {
  const { root, home } = repo();
  const code = await prepareBranch(root, "local-only", { home, ...noBuild });
  assert.equal(readFileSync(join(code.dir, "b.txt"), "utf8"), "here\n");
  await assert.rejects(prepareBranch(root, "no-such-branch", { home, ...noBuild }), /no branch called no-such-branch/);
});

test("the production build is made for --prod, and nothing for --dev", async () => {
  const { root, home } = repo();
  const builds: string[] = [];
  const script = async (_d: string, s: string) => { builds.push(s); };
  await prepareBranch(root, "claude/feature", { home, build: "server", packages: async () => {}, script });
  assert.deepEqual(builds, ["ui-build.ts", "server-build.ts"]);
  builds.length = 0;
  await prepareBranch(root, "claude/feature", { home, build: "none", packages: async () => {}, script });
  assert.deepEqual(builds, []);
});

test("an install and a build are handed where to print, when whoever asked gave one", async () => {
  const { root, home } = repo();
  const shown: string[] = [];
  const show = (line: string) => { shown.push(line); };
  let got: unknown[] = [];
  // The build is given it as it is; the install through the function packages are brought with (not run here).
  await prepareBranch(root, "claude/feature", { home, build: "server", show, packages: async () => {}, script: async (_d, s, _a, _signal, to) => { got.push(to); to?.(`${s}: built`); } });
  assert.deepEqual(got, [show, show]);
  assert.deepEqual(shown, ["ui-build.ts: built", "server-build.ts: built"]);
  // With none given (npm run outpost -- start --branch, in a terminal), they print as they always have.
  got = [];
  await prepareBranch(root, "claude/feature", { home, packages: async () => {}, script: async (_d, _s, _a, _signal, to) => { got.push(to); } });
  assert.deepEqual(got, [undefined]);
});

test("packages: the checkout's linked while the lock files agree, the branch's own installed once when they don't", async () => {
  const { root, home } = repo();
  const code = await prepareBranch(root, "claude/feature", { home, ...noBuild });
  let installs = 0;
  const install = async (dir: string) => { installs++; mkdirSync(join(dir, "node_modules"), { recursive: true }); };
  await bringPackages(root, code.dir, () => {}, install);
  assert.ok(lstatSync(join(code.dir, "node_modules")).isSymbolicLink());
  assert.equal(installs, 0);

  writeFileSync(join(code.dir, "package-lock.json"), '{"changed":true}\n');
  const said: string[] = [];
  await bringPackages(root, code.dir, (s) => said.push(s), install);
  assert.equal(installs, 1);
  assert.equal(lstatSync(join(code.dir, "node_modules")).isSymbolicLink(), false);
  assert.ok(said.some((s) => /npm ci/.test(s)));
  await bringPackages(root, code.dir, () => {}, install);
  assert.equal(installs, 1, "the same lock isn't installed twice");
  // The lock goes back to main's: back to the checkout's packages.
  writeFileSync(join(code.dir, "package-lock.json"), "{}\n");
  await bringPackages(root, code.dir, () => {}, install);
  assert.ok(lstatSync(join(code.dir, "node_modules")).isSymbolicLink());
});

test("two asks for the same branch at once share the one getting it ready", async () => {
  const { root, home } = repo();
  let packed = 0;
  const opts = { home, packages: async () => { packed++; await new Promise((r) => setTimeout(r, 50)); }, script: async () => {} };
  const [a, b] = await Promise.all([prepareBranch(root, "claude/feature", opts), prepareBranch(root, "claude/feature", opts)]);
  assert.equal(a.dir, b.dir);
  assert.equal(packed, 1);
});

// Packages that take until they're let go or stopped.
function slowPackages() {
  const goes: Array<{ finish: () => void; end: () => void }> = [];
  let stopped = 0;
  const script = async () => {};
  const packages = () => new Promise<void>((ok, no) => { goes.push({ finish: ok, end: () => { stopped++; no(new Error("ended")); } }); });
  return { goes, packages, script, stopped: () => stopped };
}
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
const until = async (is: () => boolean) => { while (!is()) await new Promise((done) => setTimeout(done, 5)); };

test("a branch shared by two asks goes on when one is stopped, and an ask after both are waits for it to end", async () => {
  const { root, home } = repo();
  await prepareBranch(root, "claude/feature", { home, ...noBuild });
  const slow = slowPackages();
  const [one, two] = [new AbortController(), new AbortController()];
  const opts = { home, packages: slow.packages, script: slow.script };
  const a = assert.rejects(prepareBranch(root, "claude/feature", { ...opts, signal: one.signal }));
  const b = assert.rejects(prepareBranch(root, "claude/feature", { ...opts, signal: two.signal }));
  await until(() => slow.goes.length === 1);
  one.abort();
  await a; // it leaves at once, with the other still waiting
  two.abort();
  await flush();
  const c = prepareBranch(root, "claude/feature", opts);
  await flush();
  assert.equal(slow.goes.length, 1, "nothing new until the first has ended");
  slow.goes[0].end();
  await b;
  await until(() => slow.goes.length === 2);
  slow.goes[1].finish();
  assert.equal((await c).branch, "claude/feature");
});

test("a shared branch comes up for the ask that's left", async () => {
  const { root, home } = repo();
  await prepareBranch(root, "claude/feature", { home, ...noBuild });
  const slow = slowPackages();
  const one = new AbortController();
  const opts = { home, packages: slow.packages, script: slow.script };
  const a = assert.rejects(prepareBranch(root, "claude/feature", { ...opts, signal: one.signal }));
  const b = prepareBranch(root, "claude/feature", opts);
  await until(() => slow.goes.length === 1);
  one.abort();
  await a;
  slow.goes[0].finish();
  assert.equal((await b).branch, "claude/feature");
  assert.equal(slow.goes.length, 1);
});

test("a branch isn't linked to the checkout's packages while an update has yet to put them in", async () => {
  const { root, home } = repo();
  const { dir } = await prepareBranch(root, "claude/feature", { home, ...noBuild });
  mkdirSync(join(root, "camp"), { recursive: true });
  const mark = (more: object) => writeFileSync(join(root, "camp", ".update-unfinished.json"), JSON.stringify({ from: "abc", electron: "", why: "npm install failed", ...more }));
  mark({});
  await assert.rejects(bringPackages(root, dir), /stopped before they were in/);
  assert.equal(existsSync(join(dir, "node_modules")), false);
  mark({ packages: "in" });
  await bringPackages(root, dir);
  assert.ok(lstatSync(join(dir, "node_modules")).isSymbolicLink());
  mark({});
  await assert.rejects(bringPackages(root, dir), /finish it first/); // linked already
});

test("a launch that names a commit runs nothing of the branch when the worktree is at another", async () => {
  const { tmp, root, home } = repo();
  const first = await prepareBranch(root, "claude/feature", { home, ...noBuild });
  const at = git(first.dir, "rev-parse", "HEAD");
  // The commit the page showed: the launch goes on.
  assert.equal((await prepareBranch(root, "claude/feature", { home, expect: at.slice(0, 7), ...noBuild })).commit, at.slice(0, 12));
  // Pushed to and pulled since the page looked: said, and nothing installed or built.
  const other = join(tmp, "other");
  execFileSync("git", ["clone", "--quiet", "-b", "claude/feature", join(tmp, "origin.git"), other]);
  writeFileSync(join(other, "a.txt"), "changed under you\n");
  git(other, "commit", "--quiet", "-am", "Changed under you");
  git(other, "push", "--quiet", "origin", "claude/feature");
  await pullBranch(root, "claude/feature", { home });
  let ran = 0;
  const counting = { packages: async () => { ran++; }, script: async () => { ran++; } };
  await assert.rejects(prepareBranch(root, "claude/feature", { home, expect: at, ...counting }), /look at it again before you launch it\. Nothing of it was run/);
  await assert.rejects(prepareBranch(root, "claude/feature", { home, expect: "not-a-commit", ...counting }), /Nothing of it was run/);
  assert.equal(ran, 0);
});
