// The shared once-in-a-while check, kept for each camp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { oncePerCamp } from "../src/utils/throttle.ts";

test("oncePerCamp is due the first time, then not until `every` has passed", () => {
  const due = oncePerCamp(1_000);
  assert.equal(due(10_000), true);
  assert.equal(due(10_500), false);
  assert.equal(due(10_999), false);
  assert.equal(due(11_000), true); // exactly `every` later
  assert.equal(due(11_001), false); // counted from the last time it was due
});

test("each camp folder keeps its own time, and each check its own times", (t) => {
  const here = process.cwd();
  const other = mkdtempSync(join(tmpdir(), "throttle-"));
  t.after(() => { process.chdir(here); rmSync(other, { recursive: true, force: true }); });
  const due = oncePerCamp(1_000);
  assert.equal(due(5_000), true);
  process.chdir(other);
  assert.equal(due(5_001), true); // a different folder: due there too
  assert.equal(due(5_002), false);
  process.chdir(here);
  assert.equal(due(5_003), false);
  assert.equal(oncePerCamp(1_000)(5_004), true); // a new check doesn't share the first one's times
});
