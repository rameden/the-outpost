// Which earlier runs a run carries on: kept through any number of runs that pick up and break off,
// let go when one ends on its own terms, and never carried through a run still going here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("runchain");
const { carryOn, closeCarried, followed, forgetCarried, markStopped, pickUpFrom, stoppedBefore, stoppedByYou } = await import("./runchain.store.ts");
const { RUNS_DIR } = await import("./runstore.store.ts");

const fileOf = (thread: string) => `${RUNS_DIR}/${thread}_carried-on.json`;

test("each run that picks up and breaks off carries what the one before it carried", () => {
  // e1 was cut off; e2 picks it up and is cut off too, and so is e3.
  assert.deepEqual(carryOn("t-chain", "e2", "e1"), ["e1"]);
  closeCarried("t-chain", "e2", "broke-off");
  assert.deepEqual(carryOn("t-chain", "e3", "e2"), ["e2", "e1"]);
  closeCarried("t-chain", "e3", "broke-off");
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
  closeCarried("t-live", "e2", "broke-off");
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
  closeCarried("t-a", "a2", "broke-off");
  assert.deepEqual(pickUpFrom("t-b", "a2"), ["a2"]);
  assert.deepEqual(pickUpFrom("t-a", "a2"), ["a2", "a1"]);
});

test("a run you stopped stays, marked as stopped by you, whether or not it replied to anything", () => {
  // s1 is a conversation's first run (it carries nothing, and was never written in); s3 picked s2 up.
  closeCarried("t-stop", "s1", "stopped");
  assert.equal(stoppedByYou("t-stop", "s1"), true);
  assert.deepEqual(pickUpFrom("t-stop", "s1"), ["s1"]);
  carryOn("t-stop", "s3", "s2");
  assert.equal(stoppedByYou("t-stop", "s3"), false, "not while it is going");
  closeCarried("t-stop", "s3", "stopped");
  assert.equal(stoppedByYou("t-stop", "s3"), true);
  assert.deepEqual(pickUpFrom("t-stop", "s3"), ["s3", "s2"], "what it carried is still there for its Resume");
  // One that broke off, or ended, isn't marked.
  carryOn("t-stop", "s5", "s4");
  closeCarried("t-stop", "s5", "broke-off");
  assert.equal(stoppedByYou("t-stop", "s5"), false);
  assert.equal(stoppedByYou("t-stop", "never"), false);
});

test("Resume of a stopped run carries it on, and ending takes the stopped run out with it", () => {
  closeCarried("t-res", "r1", "stopped");
  assert.deepEqual(carryOn("t-res", "r2", "r1"), ["r1"]);
  closeCarried("t-res", "r2", false);
  assert.equal(stoppedByYou("t-res", "r1"), false);
  assert.equal(existsSync(fileOf("t-res")), false);
});

test("a run that starts clean carries nothing, and what the stopped run left is forgotten with what it carried", () => {
  carryOn("t-clean", "c2", "c1");
  closeCarried("t-clean", "c2", "stopped"); // c2 carried c1, and you stopped it
  assert.deepEqual(forgetCarried("t-clean", "c2"), ["c2", "c1"], "the runs whose records go");
  assert.equal(stoppedByYou("t-clean", "c2"), false);
  assert.deepEqual(carryOn("t-clean", "c3", "c2", true), [], "the new message's run carries none of it");
  closeCarried("t-clean", "c3", "broke-off");
  assert.deepEqual(pickUpFrom("t-clean", "c3"), ["c3"], "and a run that picks that one up reaches no further back");
});

test("F4-r4: a conversation with more runs on record than it keeps never drops a run you stopped", async () => {
  markStopped("t-many", "s0");
  await new Promise((r) => setTimeout(r, 5)); // (older than every run after it)
  for (let i = 1; i <= 60; i++) { carryOn("t-many", `b${i}`, `b${i - 1}`); closeCarried("t-many", `b${i}`, "broke-off"); }
  assert.equal(stoppedByYou("t-many", "s0"), true);
});

test("a run stopped while it is going here, having replied to nothing, keeps its mark until it has closed: letting go leaves it out", () => {
  markStopped("t-first", "f1", true); // Stop is pressed on a conversation's first run (kept.service.ts, youStopped)
  assert.deepEqual(forgetCarried("t-first", "f1"), [], "still winding down: its own isn't let go of yet");
  assert.equal(stoppedByYou("t-first", "f1"), true);
  closeCarried("t-first", "f1", "stopped");
  assert.equal(stoppedByYou("t-first", "f1"), true);
  assert.deepEqual(forgetCarried("t-first", "f1"), ["f1"], "closed, it goes");
  assert.equal(existsSync(fileOf("t-first")), false);
  // One marked at the next start (the outpost went down before it closed) isn't going: it goes at once.
  markStopped("t-first2", "f2");
  assert.deepEqual(forgetCarried("t-first2", "f2"), ["f2"]);
});

test("the runs that come after a run you stopped without taking it up are kept with it: a reply to one of them comes after the stopped run", () => {
  markStopped("t-then", "s1");
  // A job's turn replies to it and picks nothing up; someone steps in after that (not written in here); the job runs again.
  carryOn("t-then", "j1", "s1", true); closeCarried("t-then", "j1", false);
  followed("t-then", "a1", "j1");
  carryOn("t-then", "j2", "a1"); closeCarried("t-then", "j2", "broke-off");
  for (const run of ["j1", "a1", "j2"]) assert.deepEqual(stoppedBefore("t-then", run), ["s1"], run);
  assert.deepEqual(stoppedBefore("t-then", "s1"), [], "the stopped run itself is asked about as before (stoppedByYou)");
  assert.deepEqual(stoppedBefore("t-then", "e0"), [], "a turn from before it comes after nothing");
  assert.equal(stoppedByYou("t-then", "s1"), true, "and the mark is as it was");
  // Its Resume carries it on: not a run that came after it without taking it up.
  assert.deepEqual(carryOn("t-then", "r1", "s1"), ["s1"]);
  assert.deepEqual(stoppedBefore("t-then", "r1"), []);
  closeCarried("t-then", "r1", false);
  assert.deepEqual(stoppedBefore("t-then", "j2"), [], "taken up and finished, the stopped run is gone, and so is what followed it");
  // Marked again (Stop, then the close), what followed is still there.
  markStopped("t-then2", "s1");
  carryOn("t-then2", "j1", "s1", true); closeCarried("t-then2", "j1", false);
  markStopped("t-then2", "s1");
  assert.deepEqual(stoppedBefore("t-then2", "j1"), ["s1"]);
  assert.deepEqual(forgetCarried("t-then2", "s1"), ["s1"]);
  assert.deepEqual(stoppedBefore("t-then2", "j1"), []);
});
