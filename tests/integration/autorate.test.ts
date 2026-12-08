// Auto-rate on the Rate page: the clear-cut runs still to rate get a thumb or a skip, marked as
// Auto-rate's, and the rest stay on the list. A preview records nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("autorate");

const { recordTurn } = await import("../../src/stores/threads.store.ts");
const fb = await import("../../src/services/memory/feedback.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close()); // (the terminal prompt that comes with the camp would keep this process open)

const turn = (id: string, reply: string) =>
  recordTurn({ thread: id, expedition: id, agent: "quartermaster", direct: false, task: `Do ${id}`, reply, status: "done" });
const good = "The PR is open: https://github.com/example/repo/pull/12.\n\n" + "- What changed and how it was checked.\n".repeat(6);

test("preview says what it would do and records nothing; then it rates, skips and leaves the rest", () => {
  turn("good", good);
  turn("handoff", "That's the Navigator's job — send this to them.");
  turn("stopped", " [Stopped by the user.]");
  turn("thin", "Done.");

  const preview = fb.autoRateUnrated({ preview: true });
  assert.deepEqual(preview.rated.map((r) => [r.expedition, r.rating]).sort(), [["good", "up"], ["handoff", "down"], ["stopped", "skip"]]);
  assert.equal(preview.left, 1);
  assert.equal(fb.allFeedback().length, 0);
  assert.equal(fb.unratedList().length, 4);

  const done = fb.autoRateUnrated();
  assert.equal(done.rated.length, 3);
  assert.deepEqual(fb.unratedList().map((r) => r.expedition), ["thin"]);
  const up = fb.feedbackFor("good")!;
  assert.equal(up.rating, "up");
  assert.equal(up.auto, true);
  assert.equal(up.note, undefined);
  const down = fb.feedbackFor("handoff")!;
  assert.equal(down.rating, "down");
  assert.match(down.note ?? "", /someone else's job/);
  assert.equal(fb.feedbackFor("stopped"), undefined); // skipped: no thumb either way

  // Run again, it finds nothing new to call.
  assert.deepEqual(fb.autoRateUnrated(), { rated: [], left: 1 });
});

test("a thumb given by hand isn't marked as Auto-rate's", () => {
  turn("by-hand", good);
  assert.equal(fb.giveFeedback("by-hand", { rating: "up" }).auto, undefined);
});
