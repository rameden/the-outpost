// Auto-rate on the Rate page: the clear-cut runs still to rate get a thumb or a skip, marked as
// Auto-rate's, the rest go to the model's review, and what it's unsure of stays on the list.
// A preview records nothing, and Do it reuses the preview's reviews.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("autorate-int");

const { recordTurn } = await import("../../src/stores/threads.store.ts");
const fb = await import("../../src/services/memory/feedback.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close()); // (the terminal prompt that comes with the camp would keep this process open)

const turn = (id: string, reply: string, thread = id, task = `Do ${id}`) =>
  recordTurn({ thread, expedition: id, agent: "quartermaster", direct: false, task, reply, status: "done" });
const body = (s: string) => s + "\n\n" + "- What changed and how it was checked.\n".repeat(6);

// A stand-in for the small model: its verdict by which answer it's shown.
const prompts: string[] = [];
const ask = async (_system: string, prompt: string) => {
  prompts.push(prompt);
  if (prompt.includes("PR is open")) return "<rating>up</rating><why>Opened the PR asked for.</why>";
  if (prompt.includes("weather")) return "<rating>down</rating><why>Talked about the weather, not the login.</why>";
  return "<rating>unsure</rating><why>Can't tell.</why>";
};

test("preview says what it would do and records nothing; Do it rates, skips and leaves the rest", async () => {
  turn("plan", body("Here's the plan for the PR."), "conv");
  turn("good", body("The PR is open: https://github.com/example/repo/pull/12."), "conv", "open a PR");
  turn("off", body("It's sunny, and the weather looks fine all week."), "off", "Fix the login");
  turn("unsure", body("I changed some things around."));
  turn("handoff", "That's the Navigator's job — send this to them.");
  turn("stopped", " [Stopped by the user.]");
  turn("thin", "Done.");
  fb.giveFeedback("plan", { rating: "up" }); // (rated already: not on the list)

  const preview = await fb.autoRateUnrated({ preview: true, ask });
  assert.deepEqual(preview.rated.map((r) => [r.expedition, r.rating, r.by]).sort(), [
    ["good", "up", "model"], ["handoff", "down", "rules"], ["off", "down", "model"], ["stopped", "skip", "rules"],
  ]);
  assert.equal(preview.left, 2); // unsure, thin
  assert.equal(fb.allFeedback().length, 1);
  assert.equal(prompts.length, 3); // good, off, unsure: the rules' calls and the thin one ask nothing
  // A follow-up is reviewed with the turn before it.
  assert.match(prompts.find((p) => p.includes("PR is open"))!, /Asked: Do plan/);

  const done = await fb.autoRateUnrated({ ask });
  assert.equal(done.rated.length, 4);
  assert.equal(prompts.length, 3); // nothing is asked again: Do it reuses the preview's reviews, unsure ones too
  assert.deepEqual(fb.unratedList().map((r) => r.expedition).sort(), ["thin", "unsure"]);
  assert.equal(fb.feedbackFor("good")?.auto, true);
  assert.equal(fb.feedbackFor("good")?.note, undefined);
  assert.equal(fb.feedbackFor("off")?.rating, "down");
  assert.equal(fb.feedbackFor("off")?.note, "Talked about the weather, not the login.");
  assert.match(fb.feedbackFor("handoff")?.note ?? "", /someone else's job/);
  assert.equal(fb.feedbackFor("stopped"), undefined); // skipped: no thumb either way
});

test("runs unticked in the preview are left for you", async () => {
  turn("keep-1", body("The PR is open: https://github.com/example/repo/pull/13."));
  turn("keep-2", body("It's sunny, and the weather looks fine."), "keep-2", "Fix the login");
  const r = await fb.autoRateUnrated({ leave: ["keep-2"], ask });
  assert.deepEqual(r.rated.map((x) => x.expedition), ["keep-1"]);
  assert.equal(fb.feedbackFor("keep-2"), undefined);
  assert.ok(fb.unratedList().some((x) => x.expedition === "keep-2"));
});

test("a thumb given by hand isn't marked as Auto-rate's", () => {
  turn("by-hand", body("Fixed."));
  assert.equal(fb.giveFeedback("by-hand", { rating: "up" }).auto, undefined);
});
