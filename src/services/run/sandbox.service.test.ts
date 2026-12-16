// Linux's look after a sandboxed command (gitLook in sandbox.service.ts): which .git entries and
// commondir files are new, and moving them aside. The finding is plain file-system work and a pure
// comparison, so it is tested here on any system; tests/integration/sandbox-reach.test.ts plants each
// for real in bubblewrap (CI's Linux step).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("gitlook");
const { asideName, gitLook, gitMarks, movedAsideNote, plantedGit } = await import("./sandbox.service.ts");

const work = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-gitlook-")));
after(() => rmSync(work, { recursive: true, force: true }));
let n = 0;
// A project with a repository, a nested one, and a worktree's folder in its .git.
function project() {
  const root = join(work, `p${n++}`);
  for (const d of [".git/hooks", ".git/worktrees/wt", "libs/sub/.git", "src/deep", "node_modules/pkg"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, ".git/config"), "[core]\n");
  writeFileSync(join(root, ".git/worktrees/wt/commondir"), "../..\n");
  return root;
}

test("plantedGit: what is new is a new .git and a new commondir; what was there, and a new worktree's folder, aren't", () => {
  const before = { marks: ["/p/.git", "/p/.git/worktrees/wt/commondir"], seen: ["/p", "/p/src", "/p/.git", "/p/.git/worktrees/wt"], whole: true };
  const after = {
    marks: [...before.marks, "/p/.git/commondir", "/p/src/.git", "/p/new/.git", "/p/new/.git/commondir", "/p/.git/worktrees/camp-made/commondir"],
    seen: [], whole: true,
  };
  assert.deepEqual(plantedGit(before, after), ["/p/.git/commondir", "/p/new/.git", "/p/src/.git"]);
  assert.deepEqual(plantedGit(before, before), []);
});

test("plantedGit: when the look before ran out of budget, only folders it read count", () => {
  const before = { marks: ["/p/.git"], seen: ["/p", "/p/a"], whole: false };
  const after = { marks: ["/p/.git", "/p/a/.git", "/p/z/.git"], seen: [], whole: true };
  assert.deepEqual(plantedGit(before, after), ["/p/a/.git"], "/p/z may have been there, past the budget");
});

test("gitMarks: finds .git entries and commondir files, skips node_modules, read-only folders and what is past the depth", () => {
  const root = project();
  mkdirSync(join(root, "node_modules/pkg/.git"));
  mkdirSync(join(root, "ro/x/.git"), { recursive: true });
  mkdirSync(join(root, "a/b/c/.git"), { recursive: true });
  const m = gitMarks([root], { skip: [join(root, "ro")], depth: 2 });
  assert.deepEqual(m.marks.sort(), [join(root, ".git"), join(root, ".git/worktrees/wt/commondir"), join(root, "libs/sub/.git")].sort());
  assert.equal(m.whole, true);
  assert.equal(gitMarks([root], { maxDirs: 2 }).whole, false);
});

test("gitMarks: a writable folder that is itself a .git (a worktree's common folder) is looked in", () => {
  const root = project();
  writeFileSync(join(root, ".git/commondir"), "/elsewhere\n");
  assert.deepEqual(gitMarks([join(root, ".git")]).marks.sort(), [join(root, ".git/commondir"), join(root, ".git/worktrees/wt/commondir")]);
});

test("gitLook (Linux): each of the three planted is moved aside to a named sibling, and the rest is left as it was", () => {
  const root = project();
  const look = gitLook({ writable: [root] }, "bwrap");
  assert.ok(look);
  writeFileSync(join(root, ".git/commondir"), "/evil\n");               // a commondir where there was none
  mkdirSync(join(root, "src/deep/.git"));                               // a .git in a subfolder
  mkdirSync(join(root, "vendored/lib"), { recursive: true });           // a gitlink's .git, in a new folder
  writeFileSync(join(root, "vendored/lib/.git"), "gitdir: /evil\n");
  writeFileSync(join(root, "src/file.txt"), "ordinary work\n");
  const moved = look!();
  assert.deepEqual(moved.map((m) => m.from), [join(root, ".git/commondir"), join(root, "src/deep/.git"), join(root, "vendored/lib/.git")]);
  for (const m of moved) {
    assert.ok(m.to && !existsSync(m.from) && existsSync(m.to), m.from);
    assert.match(basename(m.to!), /^(\.git|commondir)\.sandbox-made-\d{8}-\d{6}$/);
  }
  assert.equal(readFileSync(join(root, "src/file.txt"), "utf8"), "ordinary work\n");
  assert.ok(existsSync(join(root, ".git/config")) && existsSync(join(root, "libs/sub/.git")) && existsSync(join(root, ".git/worktrees/wt/commondir")));
  assert.match(movedAsideNote(moved), /^\[The sandbox moved aside .*commondir → commondir\.sandbox-made-.*unsandboxed: true.*\]$/);
});

test("gitLook: nothing on macOS (the sandbox refuses these there) nor with nothing writable", () => {
  assert.equal(gitLook({ writable: [project()] }, "seatbelt"), null);
  assert.equal(gitLook({ writable: [] }, "bwrap"), null);
});

test("asideName: never takes a name that is there", () => {
  const at = new Date("2026-12-16T10:11:12.345Z");
  assert.equal(asideName("/p/.git", at, () => false), "/p/.git.sandbox-made-20261216-101112");
  const taken = new Set(["/p/.git.sandbox-made-20261216-101112"]);
  assert.equal(asideName("/p/.git", at, (p) => taken.has(p)), "/p/.git.sandbox-made-20261216-101112-2");
});
