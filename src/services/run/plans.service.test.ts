// A small change sent straight out, with no plan drawn up for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("plans");
const { straight, planSteps } = await import("./plans.service.ts");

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

test("a plan with numbered picks above its steps goes out as the steps", () => {
  // MP-910's first plan, 12/23/2026: the five picks became the plan, and its two steps were dropped.
  const plan = "**What done means**\n\n- C1 Drag\n\n**My picks where the design is open (change any when you approve)**\n\n" +
    "1. **File limit:** keep the server's limit.\n2. **Upload turned off:** leave it hidden.\n3. **Out of scope:** deleting a chat.\n\n" +
    "Also: the overlay words.\n\n**Steps**\n\n1. Artificer: build C1 to C4. No push or PR.\n2. (after 1) Warden: review against the Figma.";
  assert.deepEqual(planSteps(plan), [
    { n: 1, text: "Artificer: build C1 to C4. No push or PR." }, { n: 2, text: "Warden: review against the Figma.", after: [1] }]);
  // The heading may carry more ("Steps (about an hour, one PR)"), and a list numbered after the steps doesn't take their place.
  assert.deepEqual(planSteps("Steps (about an hour, one PR)\n1. Build it\n2. Review it\n\nAssumptions:\n1. Expiry is 30 days\n2. No backend"), [
    { n: 1, text: "Build it" }, { n: 2, text: "Review it" }]);
});

test("with no Steps line, the first numbered list is the plan", () => {
  assert.deepEqual(planSteps("1. Build it\n2. Review it\n\nOpen questions:\n1. Which limit?\n2. Which art?"), [
    { n: 1, text: "Build it" }, { n: 2, text: "Review it" }]);
  // A line under a step is still that step's, whatever it begins with.
  assert.deepEqual(planSteps("1. Build it\n   Steps to check: lint and tests\n2. Review it"), [
    { n: 1, text: "Build it Steps to check: lint and tests" }, { n: 2, text: "Review it" }]);
});
