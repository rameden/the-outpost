// Quest slots: a stopped quest leaves the line, and a quest waiting on its helpers lends them its slot.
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
