// A small change sent straight out, with no plan drawn up for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("plans");
const { straight } = await import("./plans.service.ts");

test("a small change with nothing standing goes straight out as a plan of one step", () => {
  assert.equal(straight({ small: true, held: false }), "stand");
});

test("anything that isn't a small change needs a plan", () => {
  assert.equal(straight({ small: false, held: false }), null);
  assert.equal(straight({ small: false, follows: 1, board: { steps: 1, picked: true }, held: false }), null);
});

test("what the user has to weigh needs a plan, small or not", () => {
  // They named someone else, or a plan of this conversation is waiting to start.
  assert.equal(straight({ small: true, held: true }), null);
  assert.equal(straight({ small: true, follows: 1, board: { steps: 1, picked: false }, held: true }), null);
});

test("once it has gone, only a fix to it is that step again; more work needs a plan", () => {
  const straightOut = { steps: 1, picked: false };
  assert.equal(straight({ small: true, follows: 1, board: straightOut, held: false }), "on", "a fix to step 1");
  assert.equal(straight({ small: true, board: straightOut, held: false }), null, "a second piece of work");
  assert.equal(straight({ small: true, follows: 2, board: straightOut, held: false }), null);
  assert.equal(straight({ small: true, follows: 1, held: false }), null, "a fix to a step when nothing stands");
});

test("a run picked up from one that broke off sends its plan of one step's step again", () => {
  assert.equal(straight({ small: true, board: { steps: 1, picked: true }, held: false }), "on");
  assert.equal(straight({ small: true, board: { steps: 3, picked: true }, held: false }), null, "a plan of several steps is planned again");
});
