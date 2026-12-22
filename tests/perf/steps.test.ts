import assert from "node:assert/strict";
import { test } from "node:test";
import { steps } from "./steps.ts";

test("a step that throws or takes an empty number fails by name, and the next one still runs", async () => {
  const said: string[] = [];
  const run = steps((s) => said.push(s.trim()));
  await run.step("view settings", async () => { throw new Error(".settings didn't show within 15s of /settings"); });
  await run.step("typing", async () => { run.empty("dom.input.keyDelay"); });
  run.pass = 2;
  await run.step("scroll", async () => {});
  await run.step("panel", async () => { throw new Error("aside.notes didn't show after /notes"); });
  assert.deepEqual(run.failures, [
    'pass 1: "view settings" failed: .settings didn\'t show within 15s of /settings',
    'pass 1: "typing" failed: nothing was measured for dom.input.keyDelay',
    'pass 2: "panel" failed: aside.notes didn\'t show after /notes',
  ]);
  assert.equal(said[2], "scroll: ok");
});
