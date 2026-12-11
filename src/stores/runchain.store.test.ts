// Which earlier runs a run carries on: kept through any number of runs that pick up and break off,
// let go when one ends on its own terms, and never carried through a run still going here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("runchain");
const { carryOn, closeCarried, pickUpFrom } = await import("./runchain.store.ts");
const { RUNS_DIR } = await import("./runstore.store.ts");

const fileOf = (thread: string) => `${RUNS_DIR}/${thread}_carried-on.json`;

test("each run that picks up and breaks off carries what the one before it carried", () => {
  // e1 was cut off; e2 picks it up and is cut off too, and so is e3.
  assert.deepEqual(carryOn("t-chain", "e2", "e1"), ["e1"]);
  closeCarried("t-chain", "e2", true);
  assert.deepEqual(carryOn("t-chain", "e3", "e2"), ["e2", "e1"]);
  closeCarried("t-chain", "e3", true);
  assert.deepEqual(pickUpFrom("t-chain", "e3"), ["e3", "e2", "e1"], "a reply to e3 searches all three, nearest first");
  // e4 picks it up and finishes: nothing of the line is carried any more, and the file goes.
  assert.deepEqual(carryOn("t-chain", "e4", "e3"), ["e3", "e2", "e1"]);
  closeCarried("t-chain", "e4", false);
  assert.deepEqual(pickUpFrom("t-chain", "e4"), ["e4"]);
  assert.deepEqual(pickUpFrom("t-chain", "e3"), ["e3"], "nor through a reply to one of those runs again");
  assert.equal(existsSync(fileOf("t-chain")), false);
});

test("a run still going here is never carried through, and isn't let go by a reply that finishes beside it", () => {
  assert.deepEqual(carryOn("t-live", "e2", "e1"), ["e1"]);
  // e2 is still going: a reply to it now gets e2 alone (what e2 carries is still e2's to pick up).
  assert.deepEqual(carryOn("t-live", "e3", "e2"), ["e2"]);
  closeCarried("t-live", "e3", false);
  // e2 then breaks off: what it carried is still there for the run that picks it up.
  closeCarried("t-live", "e2", true);
  assert.deepEqual(pickUpFrom("t-live", "e2"), ["e2", "e1"]);
});

test("with nothing on record (no file yet, or a run from before this was kept), a run picks up from the one it replies to alone", () => {
  assert.deepEqual(pickUpFrom("t-none", "e1"), ["e1"]);
  assert.deepEqual(carryOn("t-none", "e2", "e1"), ["e1"]);
  closeCarried("t-none", "e2", false);
  assert.equal(readdirSync(RUNS_DIR).some((n) => n.startsWith("t-none_")), false);
});

test("a conversation's runs are kept apart from another's", () => {
  carryOn("t-a", "a2", "a1");
  closeCarried("t-a", "a2", true);
  assert.deepEqual(pickUpFrom("t-b", "a2"), ["a2"]);
  assert.deepEqual(pickUpFrom("t-a", "a2"), ["a2", "a1"]);
});
