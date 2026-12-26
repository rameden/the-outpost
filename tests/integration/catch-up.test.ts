// Catching main up (catchup.service.ts) against real git: a bare repository stands for GitHub, one
// clone for the checkout, and another for whoever merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catchUp } from "../../src/services/outposts/catchup.service.ts";
import { runIn, type Run } from "../../src/services/outposts/update.service.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ident = ["-c", "user.name=T", "-c", "user.email=t@example.invalid"];

function world() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "outpost-catchup-")));
  const origin = join(top, "origin.git");
  git(top, "init", "--quiet", "--bare", "-b", "main", origin);
  const merger = join(top, "merger");
  git(top, "clone", "--quiet", origin, merger);
  const commit = (file: string, text: string) => {
    writeFileSync(join(merger, file), text);
    git(merger, "add", file);
    git(merger, ...ident, "commit", "--quiet", "-m", `Adds ${file}`);
    git(merger, "push", "--quiet", "origin", "HEAD:main");
  };
  commit("README.md", "one\n");
  const checkout = join(top, "checkout");
  git(top, "clone", "--quiet", origin, checkout);
  // git for real; npm and node (the builds) only written down.
  const ran: string[] = [];
  const runner = (dir: string): Run => (cmd, args, ms) => {
    if (cmd === "git") return runIn(dir)(cmd, args, ms);
    ran.push([cmd === process.execPath ? "node" : cmd, ...args].join(" "));
    return Promise.resolve({ ok: true, out: "" });
  };
  const go = (root: string, o: { switch?: boolean; dryRun?: boolean } = {}) => catchUp({ root, runIn: runner, work: () => [], ...o });
  return { top, origin, checkout, commit, ran, go };
}

test("from another branch, a dry run moves nothing and the real one moves only main's ref", async () => {
  const w = world();
  git(w.checkout, "checkout", "--quiet", "-b", "feature");
  writeFileSync(join(w.checkout, "mine.txt"), "mine\n");
  git(w.checkout, "add", "mine.txt");
  git(w.checkout, ...ident, "commit", "--quiet", "-m", "Mine");
  const was = git(w.checkout, "rev-parse", "main");
  w.commit("a.txt", "a\n");
  w.commit("b.txt", "b\n");

  const dry = await w.go(w.checkout, { dryRun: true });
  assert.deepEqual([dry.ok, dry.dryRun, dry.branch, dry.behind, dry.moved, dry.changed], [true, true, "feature", 2, 2, "ref"]);
  assert.equal(git(w.checkout, "rev-parse", "main"), was, "nothing moved");

  const r = await w.go(w.checkout);
  assert.deepEqual([r.ok, r.behind, r.moved, r.changed, r.merged, r.switched], [true, 2, 2, "ref", false, false]);
  assert.equal(git(w.checkout, "rev-parse", "main"), git(w.checkout, "rev-parse", "origin/main"));
  assert.equal(git(w.checkout, "symbolic-ref", "--short", "HEAD"), "feature");
  assert.equal(existsSync(join(w.checkout, "b.txt")), false, "no file here changed");
  assert.equal(git(w.checkout, "status", "--porcelain"), "");

  const again = await w.go(w.checkout);
  assert.deepEqual([again.ok, again.moved, again.changed], [true, 0, "nothing"]);
  assert.deepEqual(w.ran, []);
});

test("main with commits of its own is never moved from another branch", async () => {
  const w = world();
  writeFileSync(join(w.checkout, "own.txt"), "own\n");
  git(w.checkout, "add", "own.txt");
  git(w.checkout, ...ident, "commit", "--quiet", "-m", "Own");
  const was = git(w.checkout, "rev-parse", "main");
  git(w.checkout, "checkout", "--quiet", "-b", "feature");
  w.commit("a.txt", "a\n");
  const r = await w.go(w.checkout);
  assert.deepEqual([r.ok, r.refused?.reason, r.ahead, r.behind], [false, "diverged", 1, 1]);
  assert.equal(git(w.checkout, "rev-parse", "main"), was);
});

test("main checked out in another worktree is moved forward there, and not while it has edits", async () => {
  const w = world();
  const linked = join(w.top, "linked");
  git(w.checkout, "worktree", "add", "--quiet", "-b", "feature", linked);
  w.commit("a.txt", "a\n");

  writeFileSync(join(w.checkout, "README.md"), "edited\n");
  const held = await w.go(linked);
  assert.deepEqual([held.ok, held.refused?.reason], [false, "not-clean"]);
  assert.equal(existsSync(join(w.checkout, "a.txt")), false);
  git(w.checkout, "checkout", "--quiet", "README.md");

  const dry = await w.go(linked, { dryRun: true });
  assert.deepEqual([dry.ok, dry.moved, dry.changed, dry.worktree], [true, 1, "files", w.checkout]);
  assert.equal(existsSync(join(w.checkout, "a.txt")), false);

  const r = await w.go(linked);
  assert.deepEqual([r.ok, r.moved, r.changed, r.worktree, r.branch], [true, 1, "files", w.checkout, "feature"]);
  assert.equal(existsSync(join(w.checkout, "a.txt")), true, "the worktree on main has the new file");
  assert.equal(existsSync(join(linked, "a.txt")), false, "this one is where it was");
  assert.equal(git(linked, "rev-parse", "main"), git(linked, "rev-parse", "origin/main"));
});

test("a worktree on main whose folder was deleted doesn't hold main back", async () => {
  const w = world();
  git(w.checkout, "checkout", "--quiet", "-b", "feature");
  const linked = join(w.top, "linked");
  git(w.checkout, "worktree", "add", "--quiet", linked, "main");
  rmSync(linked, { recursive: true });
  w.commit("a.txt", "a\n");
  const r = await w.go(w.checkout);
  assert.deepEqual([r.ok, r.refused?.why, r.moved, r.changed], [true, undefined, 1, "ref"]);
  assert.equal(git(w.checkout, "rev-parse", "main"), git(w.checkout, "rev-parse", "origin/main"));
});

test("--switch puts a clean checkout on the new main, and installs when packages changed on the way", async () => {
  const w = world();
  git(w.checkout, "checkout", "--quiet", "-b", "feature");
  w.commit("package.json", "{}\n");
  const r = await w.go(w.checkout, { switch: true });
  assert.deepEqual([r.ok, r.switched, r.moved, r.changed], [true, true, 1, "files"]);
  assert.equal(git(w.checkout, "symbolic-ref", "--short", "HEAD"), "main");
  assert.equal(git(w.checkout, "rev-parse", "HEAD"), git(w.checkout, "rev-parse", "origin/main"));
  assert.deepEqual(w.ran, ["npm install --no-audit --no-fund"]);
  assert.equal(existsSync(join(w.checkout, "camp", ".update-unfinished.json")), false);
});
