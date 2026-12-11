// What a run leaves when it is over, and who may take it up: the one rule (kept.service.ts), stated
// here against the four records it covers (the transcripts, the journal, the board, the chain).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("kept");
const { leftBy, LEFT_BY_FAILURE, closeRun, replyingTo, letGoOf } = await import("./kept.service.ts");
const { OpJournal, OPS_DIR, markCampClosing } = await import("./oplog.service.ts");
const { RunStore, RUNS_DIR, runsSettled } = await import("../../stores/runstore.store.ts");
const { saveBoard, boardLeftBy } = await import("../../stores/planboard.store.ts");
const { carryOn, pickUpFrom, stoppedByYou } = await import("../../stores/runchain.store.ts");
after(() => markCampClosing(false));

test("the rule: only a run that was cut off leaves anything, and who cut it off says for whom", () => {
  // It ended on its own terms: nothing of it is continued.
  for (const status of ["done", "out_of_turns", "over_budget", "refused", "cut_off", "error"]) assert.equal(leftBy(status), false, status);
  // You stopped it: kept, for Resume alone.
  assert.equal(leftBy("stopped"), "stopped");
  // The outpost closed under it (which ends a run as stopped too): kept, for whatever replies.
  markCampClosing();
  assert.equal(leftBy("stopped"), "broke-off");
  assert.equal(leftBy("done"), false, "a run that finished as the outpost closed still finished");
  markCampClosing(false);
  // It threw part-way: kept, for whatever replies.
  assert.equal(LEFT_BY_FAILURE, "broke-off");
});

// A run of the Scribe's in a conversation that made one change and was then cut off: its
// transcript, its journal, a board with step 1 done, and its place in the chain.
const steps = [{ n: 1, text: "Draft it" }, { n: 2, text: "Polish it", after: [1] }];
async function cutOff(thread: string, run: string, left: "broke-off" | "stopped", replyTo?: string) {
  const carries = replyTo ? carryOn(thread, run, replyTo) : undefined;
  const id = `${run}:q1:scribe:1`;
  const journal = new OpJournal(`${thread}:scribe`, id, carries, run, { key: "step:1" });
  const store = new RunStore(thread, "scribe", id, carries, { key: "step:1" });
  journal.begin();
  const op = journal.opId("bash", { command: "git push" });
  journal.started(op, "bash"); journal.done(op, "bash", "pushed");
  store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "Draft it" }], authorOf: () => undefined, ops: journal.callCounts() });
  saveBoard(thread, run, { steps, done: [{ n: 1, who: "Scribe", report: "Drafted." }], approved: true });
  journal.abandon(left === "stopped"); store.abandon();
  closeRun(thread, run, left);
  await runsSettled();
}
// What a run replying to `replyTo` would find of it: a transcript, a call on record, a board.
function found(thread: string, replyTo: string, carries: string[]) {
  const id = `probe-${Math.random().toString(36).slice(2, 8)}:q1:scribe:1`;
  const store = new RunStore(thread, "scribe", id, carries, { key: "step:1" });
  const journal = new OpJournal(`${thread}:scribe`, id, carries, id.split(":")[0], { key: "step:1" });
  const got = { transcript: !!store.restored, call: !!journal.priorOf(journal.opId("bash", { command: "git push" }))?.done, board: !!boardLeftBy(thread, replyTo) };
  store.abandon(); // (it took nothing over: the file is as it was)
  return got;
}
const files = (thread: string) => readdirSync(RUNS_DIR).filter((n) => n.startsWith(`${thread}_`) && n.endsWith(".json")).sort();
const openIn = (thread: string) => {
  const path = `${OPS_DIR}/${thread}_scribe.jsonl`;
  if (!existsSync(path)) return [];
  const recs = readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ended = new Set(recs.filter((r) => r.kind === "run_end").map((r) => r.run));
  return recs.filter((r) => r.kind === "run_start" && !ended.has(r.run)).map((r) => r.run);
};

test("a run that broke off: whatever replies to it picks its records up, Resume or not", async () => {
  await cutOff("t-broke", "b1", "broke-off");
  assert.equal(stoppedByYou("t-broke", "b1"), false);
  assert.deepEqual(replyingTo("t-broke", "b1"), { picksUp: true, resumed: false });
  assert.deepEqual(replyingTo("t-broke", "b1", { resume: true }), { picksUp: true, resumed: false }, "its plan is shown again either way: it wasn't you who stopped it");
  assert.deepEqual(found("t-broke", "b1", pickUpFrom("t-broke", "b1")), { transcript: true, call: true, board: true });
});

test("a run you stopped: Resume picks its records up, and they are all still there", async () => {
  await cutOff("t-res", "s1", "stopped");
  assert.equal(stoppedByYou("t-res", "s1"), true);
  assert.deepEqual(replyingTo("t-res", "s1", { resume: true }), { picksUp: true, resumed: true });
  assert.deepEqual(found("t-res", "s1", pickUpFrom("t-res", "s1")), { transcript: true, call: true, board: true });
  assert.equal(boardLeftBy("t-res", "s1")?.approved, true, "with the plan as one you approved");
});

test("a run you stopped: a new message picks nothing up, and what was kept is let go", async () => {
  await cutOff("t-new", "s1", "stopped");
  assert.deepEqual(files("t-new"), ["t-new_carried-on.json", "t-new_plan-board.json", "t-new_scribe.json"]);
  assert.deepEqual(openIn("t-new"), ["s1:q1:scribe:1"]);
  assert.deepEqual(replyingTo("t-new", "s1"), { picksUp: false, resumed: false });
  assert.deepEqual(files("t-new"), [], "the transcript, the board and the chain are gone");
  assert.deepEqual(openIn("t-new"), [], "and the journal's run is ended");
  // Even a run that searched for them would find nothing (and Resume, pressed after that, starts over).
  assert.deepEqual(found("t-new", "s1", ["s1"]), { transcript: false, call: false, board: false });
  assert.deepEqual(replyingTo("t-new", "s1", { resume: true }), { picksUp: true, resumed: false });
});

test("someone stepping in for a turn after a run you stopped takes nothing up and lets nothing go: it can still be resumed", async () => {
  await cutOff("t-aside", "s1", "stopped");
  assert.deepEqual(replyingTo("t-aside", "s1", { aside: true }), { picksUp: false, resumed: false });
  assert.equal(files("t-aside").length, 3);
  assert.deepEqual(replyingTo("t-aside", "s1", { resume: true }), { picksUp: true, resumed: true });
});

test("a run you stopped that was carrying a run that broke off: letting go takes what both left", async () => {
  await cutOff("t-two", "b1", "broke-off");
  // s2 picked b1 up (the board became its own) and was stopped before it got to b1's work.
  carryOn("t-two", "s2", "b1");
  saveBoard("t-two", "s2", { steps, done: [] });
  closeRun("t-two", "s2", "stopped");
  assert.deepEqual(pickUpFrom("t-two", "s2"), ["s2", "b1"]);
  letGoOf("t-two", "s2");
  assert.deepEqual(files("t-two"), []);
  assert.deepEqual(openIn("t-two"), []);
});

test("a conversation's records are let go of without touching another's", async () => {
  await cutOff("t-mine", "s1", "stopped");
  await cutOff("t-mine-too", "s1", "stopped"); // (its id starts the same, and so does its run's)
  letGoOf("t-mine", "s1");
  assert.deepEqual(files("t-mine"), []);
  assert.equal(files("t-mine-too").length, 3);
  assert.deepEqual(openIn("t-mine-too"), ["s1:q1:scribe:1"]);
});
