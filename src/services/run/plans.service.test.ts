// A small change sent straight out, with no plan drawn up for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("plans");
const { straight, planSteps, oneStep } = await import("./plans.service.ts");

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

test("numbered steps set in under a step are that step's own, and start no list", () => {
  // The first list used to end at the step's own "1.", so a plan of three steps stood as a plan of one.
  const plan = "1. Artificer: update the login page\n   1. Change the form\n   2. Delete the old route\n2. Warden: review it\n3. (after 2) Scribe: write it up";
  assert.deepEqual(planSteps(plan), [
    { n: 1, text: "Artificer: update the login page 1. Change the form 2. Delete the old route" }, { n: 2, text: "Warden: review it" }, { n: 3, text: "Scribe: write it up", after: [2] }]);
  // Under a Steps line too, where they used to take the steps' place; a tab sets them in as spaces do, and a blank line before them changes nothing.
  assert.deepEqual(planSteps("**Steps**\n\n1. Build it\n\t1) The form\n\t2) The route\n2. Review it"), [
    { n: 1, text: "Build it 1) The form 2) The route" }, { n: 2, text: "Review it" }]);
  assert.deepEqual(planSteps("1. Build it\n\n   1. The form\n   2. The route\n\n2. Review it"), [
    { n: 1, text: "Build it 1. The form 2. The route" }, { n: 2, text: "Review it" }]);
  // A whole list set in is still a list: only what's further in than its own steps is theirs.
  assert.deepEqual(planSteps("  1. Build it\n  2. Review it"), [{ n: 1, text: "Build it" }, { n: 2, text: "Review it" }]);
  // And once a heading has come between, what's numbered under it is a list of its own, however it's set in.
  assert.deepEqual(planSteps("1. Keep the limit\n2. Leave it hidden\n\nSteps:\n  1. Build it\n  2. Review it"), [{ n: 1, text: "Build it" }, { n: 2, text: "Review it" }]);
});

test("a plan is one step only with one numbered line in all of it, so anything more waits for the user", () => {
  assert.equal(oneStep("1. Artificer: change the colour"), true);
  assert.equal(oneStep("1. Artificer: change the colour\n   in the header only"), true);
  assert.equal(oneStep("Artificer changes the colour."), true);
  // A step with steps of its own under it, set in or not.
  assert.equal(oneStep("1. Artificer: update the login page\n   1. Change the form\n   2. Delete the old route"), false);
  assert.equal(oneStep("1. Artificer: update the login page\n1. Change the form\n2. Delete the old route"), false);
  // One step with a second numbered list beside it: open questions after it, or picks before it.
  assert.equal(oneStep("1. Artificer: change the colour\n\nOpen questions:\n1. Which blue?\n2. Dark mode too?"), false);
  assert.equal(oneStep("Picks:\n1. Keep the limit\n2. Leave it hidden\n\nSteps:\n1. Artificer: build it"), false);
  assert.equal(oneStep("1. One\n2. Two"), false);
});
