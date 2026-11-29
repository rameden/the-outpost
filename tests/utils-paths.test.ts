// The shared path helpers: whether one path is inside another, and a name safe for a file name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { inside, safeName } from "../src/utils/paths.ts";

test("inside is true for the folder itself and anything under it, false for anything else", () => {
  const root = resolve("/tmp/camp");
  assert.equal(inside(root, root), true);
  assert.equal(inside(join(root, "a", "b.txt"), root), true);
  assert.equal(inside(join(root, "..camp", "x"), root), true); // a name that starts with dots is still inside
  assert.equal(inside(resolve("/tmp/camp-other"), root), false); // a neighbour sharing the start of the name
  assert.equal(inside(resolve("/tmp"), root), false);
  assert.equal(inside(join(root, "..", "elsewhere"), root), false);
});

test("safeName turns each run of other characters into one _, cuts, and falls back when empty", () => {
  assert.equal(safeName("Test Pilot / run 3", 40, "tool"), "Test_Pilot_run_3");
  assert.equal(safeName("a-b_c", 40, "tool"), "a-b_c");
  assert.equal(safeName("abcdef", 3, "tool"), "abc");
  assert.equal(safeName("", 40, "tool"), "tool");
  assert.equal(safeName("abc", 0, "run"), "run");
  assert.equal(safeName("...", 40, "run"), "_"); // a run of dots is still one _
});
