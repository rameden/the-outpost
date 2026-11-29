// The shared path helpers: whether one path is inside another, and a name safe for a file name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inside, realUnder, safeName } from "./paths.ts";

test("inside is true for the folder itself and anything under it, false for anything else", () => {
  const root = resolve("/tmp/camp");
  assert.equal(inside(root, root), true);
  assert.equal(inside(join(root, "a", "b.txt"), root), true);
  assert.equal(inside(join(root, "..camp", "x"), root), true); // a name that starts with dots is still inside
  assert.equal(inside(resolve("/tmp/camp-other"), root), false); // a neighbour sharing the start of the name
  assert.equal(inside(resolve("/tmp"), root), false);
  assert.equal(inside(join(root, "..", "elsewhere"), root), false);
});

test("realUnder gives where a file really is when that's under the folder, following symlinks on both sides", { skip: process.platform === "win32" && "plain symlinks need special rights on Windows" }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "paths-")));
  const root = join(top, "served"), out = join(top, "outside.txt");
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "sub", "a.txt"), "a");
  writeFileSync(out, "x");
  symlinkSync(join(root, "sub", "a.txt"), join(root, "same.txt"));
  symlinkSync(out, join(root, "out.txt"));
  symlinkSync(top, join(root, "up"));
  symlinkSync(root, join(top, "alias")); // the folder itself reached by another name
  assert.equal(realUnder(join(root, "sub", "a.txt"), root), join(root, "sub", "a.txt"));
  assert.equal(realUnder(join(root, "same.txt"), root), join(root, "sub", "a.txt"));
  assert.equal(realUnder(join(top, "alias", "sub", "a.txt"), root), join(root, "sub", "a.txt"));
  assert.equal(realUnder(join(root, "sub", "a.txt"), join(top, "alias")), join(root, "sub", "a.txt"));
  assert.equal(realUnder(join(root, "out.txt"), root), null);
  assert.equal(realUnder(join(root, "up", "outside.txt"), root), null);
  assert.equal(realUnder(join(root, "..", "outside.txt"), root), null);
  assert.equal(realUnder(join(root, "nothing.txt"), root), null);
  assert.equal(realUnder(root, root), null, "the folder itself is no file in it");
  assert.equal(realUnder(join(root, "sub", "a.txt"), join(top, "no-such-folder")), null);
});

test("safeName turns each run of other characters into one _, cuts, and falls back when empty", () => {
  assert.equal(safeName("Test Pilot / run 3", 40, "tool"), "Test_Pilot_run_3");
  assert.equal(safeName("a-b_c", 40, "tool"), "a-b_c");
  assert.equal(safeName("abcdef", 3, "tool"), "abc");
  assert.equal(safeName("", 40, "tool"), "tool");
  assert.equal(safeName("abc", 0, "run"), "run");
  assert.equal(safeName("...", 40, "run"), "_"); // a run of dots is still one _
});
