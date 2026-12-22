// A folder's files, listed once and kept until something moves (filelist.service.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("filelist");
const { filesIn, filesMoved, listed, setFileListClock } = await import("./filelist.service.ts");

let now = 1_000_000;
setFileListClock(() => now); // (a kept list only gets old when a test says so)

const dirs: string[] = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function folder(...files: string[]) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "filelist-")));
  dirs.push(dir);
  for (const f of files) writeFileSync(join(dir, f), "x\n");
  return dir;
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });
const names = async (dir: string) => (await filesIn(dir)).files.map((f) => basename(f)).sort();

test("asked for again and again, and by several at once: listed once, and the same list", async () => {
  const dir = folder("a.ts");
  const from = listed.lists;
  const lists = await Promise.all(Array.from({ length: 5 }, () => filesIn(dir)));
  for (let i = 0; i < 5; i++) lists.push(await filesIn(dir));
  assert.equal(listed.lists - from, 1);
  assert.ok(lists.every((l) => l === lists[0]));
});

test("moved: listed again; nothing changed, so it's the same list and what's worked out from it stands", async () => {
  const dir = folder("a.ts");
  const first = await filesIn(dir);
  filesMoved(dir);
  assert.equal(await filesIn(dir), first);
  writeFileSync(join(dir, "b.ts"), "x\n");
  filesMoved(join(dir, "b.ts")); // (a file in it)
  assert.deepEqual(await names(dir), ["a.ts", "b.ts"]);
  const from = listed.lists;
  filesMoved(dir + "-other");
  await filesIn(dir);
  assert.equal(listed.lists, from);
});

test("a file made by something nobody told of is known once the kept list is old", async () => {
  const dir = folder("a.ts");
  assert.deepEqual(await names(dir), ["a.ts"]);
  writeFileSync(join(dir, "b.ts"), "x\n");
  now += 9_999;
  assert.deepEqual(await names(dir), ["a.ts"]);
  now += 1;
  assert.deepEqual(await names(dir), ["a.ts", "b.ts"]);
});

test("one asked for while an older listing is on its way isn't given that one, if files moved since", async () => {
  const dir = folder("a.ts");
  const from = listed.lists;
  const older = filesIn(dir);
  while (listed.lists === from) await new Promise((r) => setImmediate(r));
  writeFileSync(join(dir, "b.ts"), "x\n");
  filesMoved(dir);
  assert.deepEqual(await names(dir), ["a.ts", "b.ts"]);
  await older;
  assert.deepEqual(await names(dir), ["a.ts", "b.ts"], "nor kept in its place");
});

test("git: another branch checked out, or a file added, by anyone; in a linked worktree too", async () => {
  const dir = folder("a.ts");
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "."); git(dir, "commit", "-q", "-m", "one");
  git(dir, "checkout", "-q", "-b", "other");
  writeFileSync(join(dir, "b.ts"), "x\n");
  git(dir, "add", "."); git(dir, "commit", "-q", "-m", "two");
  assert.deepEqual(await names(dir), ["a.ts", "b.ts"]);
  git(dir, "checkout", "-q", "main");
  assert.deepEqual(await names(dir), ["a.ts"]);
  const tree = join(dir, "..", basename(dir) + "-tree");
  dirs.push(tree);
  git(dir, "worktree", "add", "-q", "--detach", tree, "main");
  assert.deepEqual(await names(tree), ["a.ts"]);
  git(tree, "checkout", "-q", "other");
  assert.deepEqual(await names(tree), ["a.ts", "b.ts"]);
  mkdirSync(join(tree, "sub"));
  writeFileSync(join(tree, "sub", "c.ts"), "x\n");
  assert.deepEqual(await names(join(tree, "sub")), ["c.ts"]);
});

test("an outpost's camp/ in the folder isn't listed, by git or by a walk; a project's own folder called camp is", async () => {
  const lay = (dir: string) => {
    for (const d of ["outpost/camp/agents", "src/camp"]) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ["outpost/camp/providers.json", "outpost/camp/agents/memory.md", "outpost/app.ts", "src/camp/tent.ts"]) writeFileSync(join(dir, f), "x\n");
  };
  const tracked = folder("a.ts"), plain = folder("a.ts");
  lay(tracked); lay(plain);
  git(tracked, "init", "-q");
  git(tracked, "add", "-A");
  symlinkSync(join(tracked, "outpost", "camp"), join(plain, "elsewhere"));
  symlinkSync(join(tracked, "outpost", "camp", "providers.json"), join(plain, "keys.json"));
  for (const dir of [tracked, plain]) assert.deepEqual(await names(dir), ["a.ts", "app.ts", "tent.ts"], dir);
});
