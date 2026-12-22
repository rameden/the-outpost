// The job names here are the ones the installers really use: the shell scripts spell their own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMP_ROLE, CHART_JOB, JOB_PREFIX, keepsRunning } from "./jobnames.ts";
import { CODE_ROOT } from "./paths.ts";
import { MAE_WATCH_LABEL, watchLabel } from "../services/jobs/watcher.service.ts";

const script = (name: string) => readFileSync(join(CODE_ROOT, "scripts", "keep", name), "utf8");

test("the shell scripts put up and take away jobs by these names", () => {
  const keep = script("keep.sh"), outpost = script("outpost.sh");
  assert.equal(keep.match(/^LABEL_CHART=(\S+)/m)?.[1], CHART_JOB);
  assert.ok(keep.includes(`$LABEL_PREFIX.${CAMP_ROLE}`), "keep.sh takes away an outpost's own job from before");
  assert.deepEqual([...outpost.matchAll(/LABEL_PREFIX="([^"]+)"/g)].map((m) => m[1]), [JOB_PREFIX, `${JOB_PREFIX}.$SLUG`]);
});

test("the chart's job and an outpost's own keep something running; a watcher doesn't", () => {
  assert.equal(keepsRunning("app.outpostmae.chart"), "the star chart");
  assert.equal(keepsRunning("app.outpostmae.camp"), "its outpost");
  assert.equal(keepsRunning("app.outpostmae.home-lab.camp"), "its outpost");
  for (const other of [MAE_WATCH_LABEL, watchLabel("/somewhere/chart"), "app.outpostmae", "com.other.outpost.camp", "outpost-panel", ""]) assert.equal(keepsRunning(other), null, other);
});
