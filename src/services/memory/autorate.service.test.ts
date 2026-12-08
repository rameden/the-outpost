// Auto-rate's rules: the clear-cut runs get a call, the rest are left for you. The cases are shaped
// like the runs the rules were drawn from (autorate.service.ts), with the wording changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoRate, leadOf } from "./autorate.service.ts";

const call = (reply: string, task = "Do the thing") => autoRate({ task, reply })?.rating ?? null;
const long = (s: string) => s + "\n\n" + "- More detail on what it found and where.\n".repeat(6);

test("a run stopped before it answered is skipped", () => {
  assert.equal(call(" [Stopped by the user.]"), "skip");
  assert.equal(call("[Stopped by the user.] [Handoff for whoever continues. Files this run changed: none.]"), "skip");
});

test("an answer that only says it's someone else's job gets a thumbs-down, with the reason", () => {
  assert.equal(call("That's the Navigator's job — send this to them to research it."), "down");
  assert.equal(call("That's the Engineer's and Commander's job—hand items 1–2 to the **Engineer**, and item 3 to the **Commander**."), "down");
  assert.equal(call("That’s the Engineer’s job—hand them items 1 and 2, and hold off on the rest."), "down");
  assert.match(autoRate({ task: "x", reply: "That's the Scribe's job." })!.why, /someone else's job/);
  // A long answer that opens that way did more than hand off: it's judged on the rest.
  assert.equal(call(long("That's the Engineer's job, so I sent it to them. **The fix is done** and the tests pass.")), "up");
});

test("when what it relies on failed and nothing got done, it's skipped", () => {
  assert.equal(call(long("The Design Officer failed twice with the same provider error, so I've stopped retrying. No mockups exist yet.")), "skip");
  assert.equal(call(long("The Test Pilot couldn't run the pass. Both runs failed with the same error from the provider.")), "skip");
  assert.equal(call(long("I'll pull up your parts list.\nI can't open that link. The fetch tool was blocked, so I haven't seen your parts.")), "skip");
  assert.equal(call(long("I'll search for current deals.\nI couldn't get a reliable answer. My search tool hit its usage limit after one round.")), "skip");
  assert.equal(call(long("I'll try the search again.\nReturns a JSON string; parsing it.\nI only got results for drones. The search limit ran out before the rest finished.")), "skip");
});

test("a failure beside work that got done is still a good answer", () => {
  assert.equal(call(long("**Item 1 is done. Item 2 is half done: the baseline is locked, but the benchmark run is blocked.**")), "up");
  assert.equal(call(long("Cleanup is 2 of 3 steps done. About 1.4 GB is freed. The uploads step deleted nothing and I don't know why.")), "up");
  assert.equal(call(long("**All 4 findings are fixed, but the fixes are in a patch that isn't applied yet.** The tester couldn't edit the checkout directly.")), "up");
});

test("an answer that did what was asked is a thumbs-up, even when the news is no", () => {
  assert.equal(call(long("The PR is open: https://github.com/example/repo/pull/12. It's against main.")), "up");
  assert.equal(call(long("I'll search for current deals.\nI found no real Black Friday deal on that. Only one model turned up.")), "up");
  assert.equal(call(long("**No. Fixing #4 would not remove that mode.** It only refuses a remote client.")), "up");
});

test("no answer, or one too short to judge, is left for you", () => {
  assert.equal(autoRate({ task: "x", reply: "" }), null);
  assert.equal(autoRate({ task: "x", reply: "Done." }), null);
});

test("the lead skips what a run writes before it starts, and drops markdown emphasis", () => {
  assert.equal(leadOf("I'll search for deals.\nResults come back as a JSON string, so I'll parse it.\n**Yes**, three of them."), "Yes, three of them.");
  assert.equal(leadOf("I'll do it."), "I'll do it."); // a preamble with nothing after it is the lead
});
