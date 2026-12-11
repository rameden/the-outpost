// Which saved transcript a run picks up when a crew member had more than one quest in a
// conversation: the one saved for the same work, and never another quest's. (What a restored
// transcript looks like, and how it is written, is in tests/integration/long-runs.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("runstore");
const { RunStore, runsSettled } = await import("./runstore.store.ts");

type Store = InstanceType<typeof RunStore>;
const save = (s: Store, said: string) => s.save({ model: "m", turn: 1, messages: [{ role: "user", content: said }], authorOf: () => undefined, ops: [] });
const saidIn = (s: Store) => s.restored?.messages[0].content ?? null;
// Quests of one crew member that were going side by side (so each has its own file), saved their
// transcripts and broke off.
async function brokeOff(thread: string, ...quests: [run: string, work: { key: string; brief?: string } | undefined, said: string][]) {
  const stores = quests.map(([run, work, said]) => { const s = new RunStore(thread, "artificer", run, undefined, work); save(s, said); return s; });
  for (const s of stores) s.abandon();
  await runsSettled();
}

test("a saved transcript goes back to the quest for the same plan step, whichever quest of that crew member comes first", async () => {
  await brokeOff("t-steps", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"], ["e1:q3:artificer:2", { key: "step:3" }, "step 3's work"]);
  // Step 1 finished before the restart and left nothing: sent again, it starts fresh, and writes over nobody's file.
  const one = new RunStore("t-steps", "artificer", "e2:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(one.restored, null);
  save(one, "step 1, again");
  const three = new RunStore("t-steps", "artificer", "e2:q3:artificer:2", "e1", { key: "step:3" });
  assert.equal(saidIn(three), "step 3's work");
  const two = new RunStore("t-steps", "artificer", "e2:q2:artificer:3", "e1", { key: "step:2" });
  assert.equal(saidIn(two), "step 2's work", "still there after step 1's new quest saved its own");
  assert.equal(new Set([one.path, two.path, three.path]).size, 3);
  for (const s of [one, two, three]) s.finish();
});

test("a helper's transcript isn't handed to the quest that sent it, nor a quest's to the run's lead", async () => {
  await brokeOff("t-kinds", ["e1:q1:artificer:1", { key: "step:1" }, "the quest's"], ["e1:q9:artificer:2", { key: "step:1>helper" }, "its helper's"]);
  const lead = new RunStore("t-kinds", "artificer", "e2:-:artificer:1", "e1", { key: "lead" });
  assert.equal(lead.restored, null);
  const helper = new RunStore("t-kinds", "artificer", "e2:q8:artificer:2", "e1", { key: "step:1>helper" });
  assert.equal(saidIn(helper), "its helper's");
  const quest = new RunStore("t-kinds", "artificer", "e2:q7:artificer:3", "e1", { key: "step:1" });
  assert.equal(saidIn(quest), "the quest's");
  for (const s of [lead, helper, quest]) s.finish();
});

test("two quests sent without a step are told apart by their brief when it is the same word for word", async () => {
  await brokeOff("t-briefs", ["e1:q1:artificer:1", { key: "quest", brief: "aaa" }, "the first brief's"], ["e1:q2:artificer:2", { key: "quest", brief: "bbb" }, "the second brief's"]);
  const second = new RunStore("t-briefs", "artificer", "e2:q1:artificer:1", "e1", { key: "quest", brief: "bbb" });
  assert.equal(saidIn(second), "the second brief's");
  // Worded differently this time: it is still a quest off the plan, and takes what is left for one.
  const reworded = new RunStore("t-briefs", "artificer", "e2:q2:artificer:2", "e1", { key: "quest", brief: "ccc" });
  assert.equal(saidIn(reworded), "the first brief's");
  for (const s of [second, reworded]) s.finish();
});

test("a transcript saved before files said what they were for is picked up as it always was: by the first run of that crew member", async () => {
  await brokeOff("t-old", ["e1:q2:artificer:1", undefined, "saved by the code before"]);
  const first = new RunStore("t-old", "artificer", "e2:q1:artificer:1", "e1", { key: "step:1" });
  assert.equal(saidIn(first), "saved by the code before");
  const next = new RunStore("t-old", "artificer", "e2:q2:artificer:2", "e1", { key: "step:2" });
  assert.equal(next.restored, null);
  for (const s of [first, next]) s.finish();
  // And a run that doesn't say what it is for takes whatever was left, as before.
  await brokeOff("t-old", ["e3:q2:artificer:1", { key: "step:2" }, "saved for step 2"]);
  const plain = new RunStore("t-old", "artificer", "e4:q1:artificer:1", "e3");
  assert.equal(saidIn(plain), "saved for step 2");
  plain.finish();
});

test("a transcript is picked up once, and only by a reply to the run that left it", async () => {
  await brokeOff("t-rule", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"]);
  const taker = new RunStore("t-rule", "artificer", "e2:q2:artificer:1", "e1", { key: "step:2" });
  assert.equal(saidIn(taker), "step 2's work");
  const again = new RunStore("t-rule", "artificer", "e2:q2b:artificer:2", "e1", { key: "step:2" });
  assert.equal(again.restored, null, "a second quest for the same step, beside the first, starts fresh");
  taker.abandon(); again.finish();
  const other = new RunStore("t-rule", "artificer", "e9:q2:artificer:1", "e0", { key: "step:2" });
  assert.equal(other.restored, null, "the same step, in a reply to some other run");
  other.finish();
});

test("a transcript is still found after a run that picked its run up broke off in turn before getting to that work", async () => {
  // e1 broke off with steps 2 and 3 out. e2 picked it up, carried step 3 on in the same file, and
  // broke off before it sent step 2 again: step 2's file still carries e1's id.
  await brokeOff("t-twice", ["e1:q2:artificer:1", { key: "step:2" }, "step 2's work"], ["e1:q3:artificer:2", { key: "step:3" }, "step 3, as e1 left it"]);
  const carried = new RunStore("t-twice", "artificer", "e2:q3:artificer:1", "e1", { key: "step:3" });
  save(carried, "step 3, as e2 left it");
  carried.abandon();
  await runsSettled();
  // A reply to e2 alone (as before runs said what they carried on) finds step 3's and not step 2's.
  const alone = new RunStore("t-twice", "artificer", "e3:q2:artificer:1", "e2", { key: "step:2" });
  assert.equal(alone.restored, null, "the gap: e1's file isn't e2's");
  alone.abandon(); // (it wrote nothing; finished, it would have removed e1's file as one nobody continues)
  // e3 carries on e2 and, through it, e1: both steps get their own back.
  const two = new RunStore("t-twice", "artificer", "e3:q2:artificer:2", ["e2", "e1"], { key: "step:2" });
  assert.equal(saidIn(two), "step 2's work");
  const three = new RunStore("t-twice", "artificer", "e3:q3:artificer:3", ["e2", "e1"], { key: "step:3" });
  assert.equal(saidIn(three), "step 3, as e2 left it", "the nearest run's file");
  for (const s of [two, three]) s.finish();
});
