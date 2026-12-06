import { test } from "node:test";
import assert from "node:assert/strict";
import { afterGone, GONE_WITHIN, goneLine, KEEPS_GOING, MOST_GONE, NOT_ANSWERING } from "./recover.ts";

test("a page that crashes is reloaded, whatever took it, but a clean exit is left alone", () => {
  for (const reason of ["crashed", "oom", "killed", "abnormal-exit", "memory-eviction", "launch-failed"]) {
    assert.deepEqual(afterGone(reason, [], 1000).does, { act: "reload" }, reason);
  }
  assert.deepEqual(afterGone("clean-exit", [], 1000), { does: { act: "none" }, remember: [] });
});

test("a page that keeps going is reloaded twice in a minute, then the window asks", () => {
  let times: number[] = [];
  const acts: string[] = [];
  for (const now of [0, 5_000, 10_000]) {
    const r = afterGone("crashed", times, now);
    acts.push(r.does.act);
    times = r.remember;
  }
  assert.equal(MOST_GONE, 3);
  assert.deepEqual(acts, ["reload", "reload", "ask"]);
});

test("only the last minute counts: an old crash is forgotten", () => {
  const r = afterGone("crashed", [0, 1_000], GONE_WITHIN + 1_000);
  assert.deepEqual(r.does, { act: "reload" });
  assert.deepEqual(r.remember, [GONE_WITHIN + 1_000]);
});

test("the boxes: the first button is the safe one to press by habit", () => {
  assert.equal(KEEPS_GOING.buttons[0], "Reload");
  assert.equal(NOT_ANSWERING.buttons[0], "Wait");
  assert.match(KEEPS_GOING.detail("oom"), /oom/);
  assert.equal(goneLine("Outpost: Mae", "crashed", 11, { act: "reload" }), `The page in "Outpost: Mae" went (crashed, exit code 11): reloaded it.`);
});
