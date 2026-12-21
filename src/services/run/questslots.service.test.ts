// Quest slots: a stopped quest leaves the line, a quest waiting on its helpers lends them its slot,
// a raised limit starts the quests that wait, and a quest gives its slot back before its changes land.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("questslots");
const settings = await import("../outposts/settings.service.ts");
const { setQuestLimit } = settings;
const { questSlotsForTests } = await import("./questslots.service.ts");
const slots = questSlotsForTests;

test("a stopped quest leaves the line, so the one behind it gets the next free slot", async () => {
  settings.setQuestLimit(1);
  assert.equal(await slots.take(), true);
  const stopA = new AbortController();
  const a = slots.take(stopA.signal); // waits behind the running quest
  const b = slots.take();             // waits behind a
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(slots.now(), { running: 1, waiting: 2 });
  stopA.abort();
  assert.equal(await a, false, "the stopped one isn't sent");
  assert.deepEqual(slots.now(), { running: 1, waiting: 1 });
  slots.release(); // the running quest finishes
  const got = await Promise.race([b, new Promise((ok) => setTimeout(() => ok("still waiting"), 500))]);
  assert.equal(got, true, "the quest behind it takes the slot instead of waiting forever");
  slots.release();
  assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  settings.setQuestLimit(settings.QUESTS_DEFAULT);
});

test("a quest waiting on its helpers lends them its slot, and takes one back when they are in", async () => {
  setQuestLimit(1);
  try {
    assert.equal(await questSlotsForTests.take(), true);
    questSlotsForTests.hold("q1");
    let during = -1;
    await questSlotsForTests.whileHelping("q1", async () => {
      assert.equal(await questSlotsForTests.take(), true, "the helper gets the slot its sender sat on");
      during = questSlotsForTests.now().running;
      questSlotsForTests.release();
    });
    assert.equal(during, 1);
    assert.equal(questSlotsForTests.now().running, 1, "the sender holds a slot again");
    questSlotsForTests.drop("q1");
    questSlotsForTests.release();
    assert.deepEqual(questSlotsForTests.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(4);
  }
});

const tick = () => new Promise((ok) => setTimeout(ok, 20));
const soon = <T>(p: Promise<T>): Promise<T | "still waiting"> => Promise.race([p, new Promise<"still waiting">((ok) => setTimeout(() => ok("still waiting"), 500))]);

test("a raised limit starts the quests that wait, as many as it made room for, and a freed slot does the same", async () => {
  const { questLimitChanged } = await import("./questslots.service.ts");
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    const line = [slots.take(), slots.take(), slots.take(), slots.take()];
    await tick();
    assert.deepEqual(slots.now(), { running: 1, waiting: 4 });
    setQuestLimit(3);
    questLimitChanged(); // what the settings route does
    await tick();
    assert.deepEqual(slots.now(), { running: 3, waiting: 2 }, "two more start at once, not one for each quest that ends");
    // Raised by something that didn't say so: the next quest to end lets in everyone there is room for.
    setQuestLimit(5);
    slots.release();
    await tick();
    assert.deepEqual(slots.now(), { running: 4, waiting: 0 });
    assert.deepEqual(await Promise.all(line), [true, true, true, true]);
    // Lowered: nobody is put out, and nobody new gets in until there's room under the new limit.
    setQuestLimit(2);
    questLimitChanged();
    const late = slots.take();
    await tick();
    assert.deepEqual(slots.now(), { running: 4, waiting: 1 });
    slots.release(); slots.release();
    await tick();
    assert.deepEqual(slots.now(), { running: 2, waiting: 1 });
    slots.release();
    assert.equal(await soon(late), true);
    slots.release(); slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("first come, first served: a freed slot is the next in line's, whoever asks meanwhile, and two freed at once go to the first two", async () => {
  setQuestLimit(2);
  try {
    assert.equal(await slots.take(), true);
    assert.equal(await slots.take(), true);
    const got: string[] = [];
    const line = ["a", "b", "c"].map((who) => slots.take().then(() => got.push(who)));
    await tick();
    slots.release(); slots.release(); // two quests end in the same breath
    const late = slots.take().then(() => got.push("late")); // and another asks before those woken have taken theirs
    await tick();
    assert.deepEqual(got, ["a", "b"]);
    assert.deepEqual(slots.now(), { running: 2, waiting: 2 });
    slots.release();
    await tick();
    assert.deepEqual(got, ["a", "b", "c"], "c kept its place ahead of the one who came later");
    slots.release();
    await Promise.all([...line, late]);
    slots.release(); slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("a quest stopped just as a slot comes free for it passes the slot on", async () => {
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    const stop = new AbortController();
    const a = slots.take(stop.signal), b = slots.take();
    await tick();
    slots.release(); // a is woken for it…
    stop.abort();    // …and stopped before it gets to take it
    assert.equal(await a, false);
    assert.equal(await soon(b), true, "the quest behind it gets the slot");
    slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("Stop ends a quest's wait for a slot once its helpers are in: it goes on to its end holding none", async () => {
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    slots.hold("q2");
    const stop = new AbortController();
    // While its helper is out, another quest takes the slot it lent, and keeps it.
    const back = slots.whileHelping("q2", async () => { assert.equal(await slots.take(), true); return "helper's report"; }, stop.signal);
    await tick();
    assert.deepEqual(slots.now(), { running: 1, waiting: 1 }, "the quest waits for a slot again");
    stop.abort();
    assert.equal(await soon(back), "helper's report", "Stop on its own run is enough");
    assert.deepEqual(slots.now(), { running: 1, waiting: 0 });
    slots.drop("q2");
    slots.release(); // the other quest ends
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("Stop on the run a quest is part of is the signal its wait for a slot gets, when none is passed", async () => {
  const { withExpedition } = await import("./context.service.ts");
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    slots.hold("q3");
    const stop = new AbortController();
    const back = withExpedition({ id: "run-q3", signal: stop.signal }, () => slots.whileHelping("q3", async () => { assert.equal(await slots.take(), true); return "in"; }));
    await tick();
    assert.deepEqual(slots.now(), { running: 1, waiting: 1 });
    stop.abort();
    assert.equal(await soon(back), "in");
    slots.drop("q3");
    slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("a quest gives its slot back before its changes land, and takes one again only if it is sent back to work", async () => {
  const { leaveSlot, backInSlot } = await import("./questslots.service.ts");
  setQuestLimit(1);
  try {
    assert.equal(await slots.take(), true);
    slots.hold("q4");
    leaveSlot("q4");
    leaveSlot("q4"); // once: a second landing gives nothing back
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
    assert.equal(await backInSlot("q4"), true);
    assert.equal(await backInSlot("q4"), true); // it has one
    assert.deepEqual(slots.now(), { running: 1, waiting: 0 });
    // Sent back while every slot is taken: it waits its turn, and Stop ends the wait.
    leaveSlot("q4");
    assert.equal(await slots.take(), true);
    const stop = new AbortController();
    const again = backInSlot("q4", stop.signal);
    await tick();
    assert.deepEqual(slots.now(), { running: 1, waiting: 1 });
    stop.abort();
    assert.equal(await soon(again), false);
    slots.drop("q4");
    slots.release();
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
    // Whoever holds no slot (you talking to a crew member yourself) has none to give or take.
    leaveSlot("nobody");
    assert.equal(await backInSlot("nobody"), true);
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 });
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});

test("a quest whose helpers come back one after another, each while it waits for a slot, ends up with one slot, not two", async () => {
  setQuestLimit(2);
  try {
    const gate = () => { let go!: () => void; const p = new Promise<void>((ok) => (go = ok)); return { p, go }; };
    assert.equal(await slots.take(), true); // another quest
    assert.equal(await slots.take(), true);
    slots.hold("q5");
    const one = gate(), two = gate();
    const first = slots.whileHelping("q5", () => one.p); // its slot is lent…
    await tick();
    assert.equal(await slots.take(), true);              // …and a third quest has it
    one.go();
    await tick();
    assert.deepEqual(slots.now(), { running: 2, waiting: 1 }, "the first helper is in, and the quest waits for a slot");
    // A second helper is sent while that wait goes on (a CLI's second call, the first unanswered), and is in before it ends.
    const second = slots.whileHelping("q5", () => two.p);
    await tick();
    two.go();
    await tick();
    assert.deepEqual(slots.now(), { running: 2, waiting: 2 }, "the quest waits twice over");
    slots.release(); slots.release(); // the other two quests end
    await Promise.all([first, second]);
    assert.deepEqual(slots.now(), { running: 1, waiting: 0 }, "it holds one slot");
    slots.drop("q5");
    slots.release(); // the quest ends, and frees the one it has
    assert.deepEqual(slots.now(), { running: 0, waiting: 0 }, "no slot is left taken for good");
  } finally {
    setQuestLimit(settings.QUESTS_DEFAULT);
  }
});
