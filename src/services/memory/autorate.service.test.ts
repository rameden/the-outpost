// Auto-rate: the plain rules call only the clear-cut runs (and never a thumbs-up); the rest go to the
// model's review, which is read strictly. The cases are shaped like the runs the rules were drawn
// from (autorate.service.ts), with the wording changed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("autorate");
const ar = await import("./autorate.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const rule = (reply: string) => { const c = ar.ruleCall({ reply }); return c && typeof c === "object" ? c.rating : c; };
const long = (s: string) => s + "\n\n" + "- More detail on what it found and where.\n".repeat(6);

test("a run stopped before it answered is skipped", () => {
  assert.equal(rule(" [Stopped by the user.]"), "skip");
  assert.equal(rule("[Stopped by the user.] [Handoff for whoever continues. Files this run changed: none.]"), "skip");
});

test("an answer that only says it's someone else's job gets a thumbs-down, with the reason", () => {
  assert.equal(rule("That's the Navigator's job — send this to them to research it."), "down");
  assert.equal(rule("That's the Engineer's and Commander's job—hand items 1–2 to the **Engineer**, and item 3 to the **Commander**."), "down");
  assert.equal(rule("That’s the Engineer’s job—hand them items 1 and 2, and hold off on the rest."), "down");
  assert.match((ar.ruleCall({ reply: "That's the Scribe's job." }) as { why: string }).why, /someone else's job/);
  // One that says it did send it on, or got something done, is judged on the rest.
  assert.equal(rule(long("That's the Engineer's job, so I sent it to them. **The fix is done** and the tests pass.")), "review");
});

test("when what it relies on failed and nothing got done, it's skipped", () => {
  assert.equal(rule(long("The Design Officer failed twice with the same provider error, so I've stopped retrying. No mockups exist yet.")), "skip");
  assert.equal(rule(long("The Test Pilot couldn't run the pass. Both runs failed with the same error from the provider.")), "skip");
  assert.equal(rule(long("I'll pull up your parts list.\nI can't open that link. The fetch tool was blocked, so I haven't seen your parts.")), "skip");
  assert.equal(rule(long("I'll search for current deals.\nI couldn't get a reliable answer. My search tool hit its usage limit after one round.")), "skip");
  assert.equal(rule(long("I'll try the search again.\nReturns a JSON string; parsing it.\nI only got results for drones. The search limit ran out before the rest finished.")), "skip");
});

test("the rules never give a thumbs-up: a real answer goes to the review, a thin one is left for you", () => {
  assert.equal(rule(long("**Item 1 is done. Item 2 is half done: the baseline is locked, but the benchmark run is blocked.**")), "review");
  assert.equal(rule(long("The PR is open: https://github.com/example/repo/pull/12. It's against main.")), "review");
  assert.equal(rule(long("I'll search for current deals.\nI found no real Black Friday deal on that. Only one model turned up.")), "review");
  assert.equal(rule(""), null);
  assert.equal(rule("Done."), null);
});

test("the lead skips what a run writes before it starts, and drops markdown emphasis", () => {
  assert.equal(ar.leadOf("I'll search for deals.\nResults come back as a JSON string, so I'll parse it.\n**Yes**, three of them."), "Yes, three of them.");
  assert.equal(ar.leadOf("I'll do it."), "I'll do it."); // a preamble with nothing after it is the lead
});

test("the review is sent the request, the turn before it and the answer", () => {
  const p = ar.reviewPrompt({ expedition: "e", task: "go", reply: "Built it.", before: { task: "Plan the map panel", reply: "Here's the plan." } });
  assert.match(p, /## Earlier in the conversation\nAsked: Plan the map panel\nAnswered: Here's the plan\./);
  assert.match(p, /## The request\ngo/);
  // When it was asked, so a sale or a price is judged as of then.
  assert.match(ar.reviewPrompt({ expedition: "e", task: "Any SSD deals?", reply: "Yes.", time: "2026-11-27T17:06:37.623Z" }), /## The request \(asked 2026-11-27\)\nAny SSD deals\?/);
  assert.match(p, /## The answer to rate\nBuilt it\./);
  assert.doesNotMatch(ar.reviewPrompt({ expedition: "e", task: "x", reply: "y" }), /Earlier/);
});

test("the verdict is read strictly: unsure, or anything else, leaves it for you", () => {
  assert.deepEqual(ar.readVerdict("<rating>down</rating>\n<why>It answered a different question.</why>"), { rating: "down", why: "It answered a different question." });
  assert.deepEqual(ar.readVerdict("<rating> UP </rating>"), { rating: "up", why: "Answered what was asked." });
  assert.equal(ar.readVerdict("<rating>unsure</rating><why>Can't tell.</why>"), null);
  assert.equal(ar.readVerdict("Looks good to me!"), null);
});

test("a review is asked once; one that failed is asked again", async () => {
  ar.forgetReviews();
  const run = { expedition: "r1", task: "Fix the login", reply: long("Fixed the login.") };
  let asked = 0, fail = true;
  const ask = async () => { asked++; if (fail) throw new Error("overloaded"); return "<rating>up</rating><why>Fixed it.</why>"; };
  assert.equal(await ar.autoRate(run, ask), null); // failed: left for you
  fail = false;
  assert.deepEqual(await ar.autoRate(run, ask), { rating: "up", why: "Fixed it.", by: "model" });
  assert.deepEqual(await ar.autoRate(run, ask), { rating: "up", why: "Fixed it.", by: "model" });
  assert.equal(asked, 2);
  // The rules' calls never ask the model.
  assert.equal((await ar.autoRate({ expedition: "r2", task: "x", reply: "[Stopped by the user.]" }, ask))?.rating, "skip");
  assert.equal(asked, 2);
});
