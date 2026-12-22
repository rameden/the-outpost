import assert from "node:assert/strict";
import { test } from "node:test";
import { failureLine } from "./stats.ts";
import { steps } from "./steps.ts";

test("a step that throws or takes an empty number fails by name, and the next one still runs", async () => {
  const said: string[] = [];
  const run = steps((s) => said.push(s.trim()));
  await run.step("view settings", async () => { throw new Error(".settings didn't show within 15s of /settings"); });
  await run.step("typing", async () => { run.empty("dom.input.keyDelay"); });
  run.begin(2);
  await run.step("scroll", async () => {});
  await run.step("panel", async () => { throw new Error("aside.notes didn't show after /notes"); });
  assert.deepEqual(run.failures.map(failureLine), [
    'pass 1: "view settings" failed: .settings didn\'t show within 15s of /settings',
    'pass 1: "typing" failed: nothing was measured for dom.input.keyDelay',
    'pass 2: "panel" failed: aside.notes didn\'t show after /notes',
  ]);
  assert.equal(said[2], "scroll: ok");
});

test("a step that threw says which numbers it had already found empty too, and one put between steps isn't lost", async () => {
  const run = steps(() => {});
  await run.step("scroll", async () => { run.empty("dom.scroll.frames"); throw new Error("the wheel did nothing"); });
  run.empty("load.serverStart");
  assert.deepEqual(run.failures, [
    { pass: 1, step: "scroll", why: "the wheel did nothing; nothing was measured for dom.scroll.frames" },
    { pass: 1, step: "load.serverStart", why: "nothing was measured" },
  ]);
});

test("the page is put back after every step, and told whether the step went well", async () => {
  const run = steps(() => {}), told: boolean[] = [];
  const back = async (ok: boolean) => { told.push(ok); };
  await run.step("a", async () => {}, back);
  await run.step("b", async () => { throw new Error("no"); }, back);
  await run.step("c", async () => { run.empty("k"); }, back);
  let ran = false;
  await run.step("d", async () => { ran = true; }, back);
  assert.deepEqual(told, [true, false, false, true]);
  assert.ok(ran, "a step that failed on a page that was put back doesn't hold the next one up");
});

test("a page that can't be put back: no later step of that pass runs or is ok, each is named, and the next pass starts afresh", async () => {
  const said: string[] = [], ran: string[] = [];
  const run = steps((s) => said.push(s.trim()));
  await run.step("view terminal", async () => { ran.push("terminal"); }, async () => { throw new Error("section.pc-term is still open"); });
  await run.step("decoration cpu", async () => { ran.push("decoration"); });
  await run.step("soak", async () => { ran.push("soak"); });
  assert.deepEqual(ran, ["terminal"]);
  assert.deepEqual(run.failures.map((f) => f.step), ["view terminal", "decoration cpu", "soak"]);
  assert.match(run.failures[2].why, /^not run: .*"view terminal" \(section\.pc-term is still open\)/);
  assert.ok(!said.some((s) => s.endsWith(": ok")), said.join("\n"));
  run.begin(2);
  await run.step("scroll", async () => { ran.push("scroll"); });
  assert.deepEqual(ran, ["terminal", "scroll"]);
  assert.equal(run.failures.length, 3);
});
