// Which ignored files keep a worktree from being removed, and which are left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ignoredFiles, nameFiles } from "./ignoredfiles.ts";

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-ignored-")));
const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
const put = (dir: string, path: string, text = "x\n") => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
function pair(name: string, ignore: string) {
  const repo = join(scratch, name), tree = join(scratch, `${name}-tree`);
  mkdirSync(repo);
  run(repo, "init", "-q", "-b", "main");
  put(repo, ".gitignore", ignore);
  run(repo, "add", "-A");
  run(repo, "-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-qm", "first");
  run(repo, "worktree", "add", "-q", "-b", "work", tree);
  return { repo, tree, held: () => ignoredFiles(tree, repo, async (args) => run(tree, ...args)) };
}

test("files git ignores are named, an ignored folder as one; a new worktree and files git would show have none", async () => {
  const { tree, held } = pair("plain", ".env.local\ndata/\n*.db\nnotes/\n");
  assert.deepEqual(await held(), []);
  put(tree, "not-ignored.txt");
  assert.deepEqual(await held(), [], "git itself speaks up for this one");
  put(tree, ".env.local"); put(tree, "data/a/seed.json"); put(tree, "app/my file é.db");
  mkdirSync(join(tree, "notes")); // empty: nothing in it to lose
  assert.deepEqual((await held()).sort(), [".env.local", "app/my file é.db", "data/"]);
});

test("what an install, a build or a cache put there is left out; a folder whose name could be anything isn't", async () => {
  const { tree, held } = pair("built", "node_modules/\ndist/\ntarget\n__pycache__/\n*.tsbuildinfo\n.DS_Store\n*.log\nout/\ntmp/\n");
  for (const f of ["node_modules/a/index.js", "packages/x/node_modules/b.js", "dist/app.js", "target/debug/app", "py/__pycache__/a.pyc", "tsconfig.tsbuildinfo", ".DS_Store", "npm-debug.log", "tmp/node_modules/c.js"]) put(tree, f);
  assert.deepEqual(await held(), []);
  put(tree, "out/report.txt"); put(tree, "server.log"); put(tree, "tmp/draft.md");
  assert.deepEqual((await held()).sort(), ["out/", "server.log", "tmp/"]);
});

test("a copy of the folder's own file is no loss, nor is a link; the same file changed is", async () => {
  const { repo, tree, held } = pair("copied", ".env\nlinked\ndata/\n");
  for (const d of [repo, tree]) { put(d, ".env", "A=1\n"); put(d, "data/one", "1\n"); }
  symlinkSync(repo, join(tree, "linked"));
  assert.deepEqual(await held(), []);
  put(tree, ".env", "A=2\n"); // as long as the folder's
  put(tree, "data/two", "2\n");
  assert.deepEqual((await held()).sort(), [".env", "data/"]);
});

test("when git can't say, it throws rather than answer none", async () => {
  await assert.rejects(ignoredFiles(scratch, scratch, async () => { throw new Error("not a repository"); }), /not a repository/);
});

test("the names in a sentence: the first few, and how many more", () => {
  assert.equal(nameFiles(["a", "b"]), "a, b");
  assert.equal(nameFiles(["a", "b", "c", "d"], 2), "a, b and 2 more");
});
