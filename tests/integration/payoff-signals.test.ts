// "Is it paying off" counts who was sent back to the work from what's on record (signals.store.ts),
// and from how the next request is worded only for runs from before anything was recorded.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("payoff-signals");

const { copyTurns } = await import("../../src/stores/threads.store.ts");
const conv = await import("../../src/services/projects/conversations.service.ts");
const { projectPayoff } = await import("../../src/services/reports/reports.service.ts");
const { ASIDE_BRIEFS } = await import("../../src/config/review.ts");
const { QUEST_LOG_PATH } = await import("../../src/stores/questlog.store.ts");
const { recordSignal, signalsBegan } = await import("../../src/stores/signals.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close()); // (the terminal prompt that comes with the camp would keep this process open)

const DAY = 86_400_000;
const now = Date.now();
const ago = (days: number) => now - days * DAY;
const project = conv.addProject({ name: "Web app" });
const other = conv.addProject({ name: "Somewhere else" });

// A turn written with its own time, as a fork's copies are, so the record can be from the past.
const turn = (thread: string, expedition: string, daysAgo: number, task: string, reply: string, more: object = {}) =>
  copyTurns([{ thread, expedition, agent: "quartermaster", direct: false, task, reply, status: "done", time: new Date(ago(daysAgo)).toISOString(), ...more }]);
const found = "I read the diff.\n\n```findings\n" + JSON.stringify([{ severity: "should", title: "No test" }]) + "\n```";
const review = (thread: string, expedition: string, daysAgo: number) => turn(thread, expedition, daysAgo, ASIDE_BRIEFS.review, found, { agent: "scout", direct: true, aside: true });
const FIX = "Fix these review findings. Where you think one is wrong, say why instead of changing the code.";
const CHECKS = "The camp ran the project's own checks after your changes, and at least one failed.";
mkdirSync("camp", { recursive: true });
const quest = (daysAgo: number, task: string, where = project.id) =>
  appendFileSync(QUEST_LOG_PATH, JSON.stringify({ time: new Date(ago(daysAgo)).toISOString(), kind: "quest", character: "Artificer", project: where, task, result: "", status: "done", model: "m", turns: 1, seconds: 1, usage: { input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 1 }) + "\n");

// Five days ago, before anything was recorded: a review whose findings went back, and one whose
// findings didn't; and a fix-up after a failed check.
for (const id of ["old-sent", "old-kept", "new-worded", "new-sent", "new-early"]) conv.fileConversation(id, project.id);
turn("old-sent", "old-sent", 5.2, "Add the open button", "Added.");
review("old-sent", "old-sent-review", 5.1);
turn("old-sent", "old-sent-fix", 5, FIX, "Fixed.");
turn("old-kept", "old-kept", 5.2, "Add the close button", "Added.");
review("old-kept", "old-kept-review", 5.1);
turn("old-kept", "old-kept-next", 5, "Now make it blue", "Blue.");
quest(5, CHECKS);

test("with nothing on record, it's told from how the next request is worded, as it always was", () => {
  assert.equal(signalsBegan(), null);
  const p = projectPayoff(project.id, 30, now)!;
  assert.deepEqual(p.reviews, { asked: 2, findings: 2, blockers: 0, sentBack: 1, clean: 0 });
  assert.equal(p.fixups, 1);
});

test("once it's recorded, what's on record is what's counted; runs from before then keep the old way", () => {
  // Recording began two days ago (with something that has nothing to do with this).
  recordSignal("stopped", { label: "expedition" }, { expedition: "something-else", project: project.id }, ago(2));
  assert.equal(signalsBegan(), ago(2));

  // A day ago, three reviews. One's next request is worded like the Fix button's, but nothing
  // was recorded: not counted. One's findings were sent back, on record: counted. One has a
  // send-back on record from before the review, which was about something earlier: not counted.
  turn("new-worded", "new-worded", 1.3, "Add the menu", "Added.");
  review("new-worded", "new-worded-review", 1.2);
  turn("new-worded", "new-worded-fix", 1.1, FIX, "Fixed.");
  turn("new-sent", "new-sent", 1.3, "Add the footer", "Added.");
  review("new-sent", "new-sent-review", 1.2);
  turn("new-sent", "new-sent-next", 1.1, "Sort out what the review found", "Sorted.");
  recordSignal("sent_back", { why: "review", previous: "new-sent" }, { expedition: "new-sent", thread: "new-sent", project: project.id, agent: "quartermaster" }, ago(1.1));
  turn("new-early", "new-early", 1.5, "Add the header", "Added.");
  recordSignal("sent_back", { why: "review", previous: "new-early" }, { expedition: "new-early", thread: "new-early", project: project.id, agent: "quartermaster" }, ago(1.4));
  review("new-early", "new-early-review", 1.2);

  // Fix-ups after a failed check: twice on record here (and once elsewhere, and once for a merge
  // that didn't go in, which is something else). The quest log has one from since recording began
  // too: it's the same fix-up as one on record, so it isn't counted again.
  recordSignal("sent_back", { why: "checks", attempt: 1 }, { expedition: "new-sent", thread: "new-sent", project: project.id, agent: "artificer" }, ago(1));
  recordSignal("sent_back", { why: "checks", attempt: 2 }, { expedition: "new-sent", thread: "new-sent", project: project.id, agent: "artificer" }, ago(1));
  recordSignal("sent_back", { why: "checks", attempt: 1 }, { expedition: "elsewhere", thread: "elsewhere", project: other.id, agent: "artificer" }, ago(1));
  recordSignal("sent_back", { why: "conflict", link: "web" }, { expedition: "new-sent", thread: "new-sent", project: project.id, agent: "artificer" }, ago(1));
  quest(1, CHECKS);

  const p = projectPayoff(project.id, 30, now)!;
  assert.deepEqual(p.reviews, { asked: 5, findings: 5, blockers: 0, sentBack: 2, clean: 0 }, "the old one by its wording, the new one by what's on record");
  assert.equal(p.fixups, 3, "one from before recording, two on record");
  assert.deepEqual(p.usage.fixup, { runs: 2, cost: 2, guessed: 0 }, "what they used is still the quest log's");

  // Only what's in the window: looked at over half a day, none of it is.
  const today = projectPayoff(project.id, 0.5, now)!;
  assert.equal(today.fixups, 0);
  assert.equal(today.reviews.sentBack, 0);
  assert.equal(projectPayoff(other.id, 30, now)!.fixups, 1);
});
