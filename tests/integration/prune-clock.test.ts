// The sweeps that clear old records by age (pruneRuns, pruneJournals) against a clock that jumps:
// a wrong clock put right, a machine off for a week, a VM resumed. A run that can still be picked
// up (one that broke off, waiting on any reply; one you stopped, waiting on Resume: kept.service.ts)
// keeps its transcript, journal, board and chain whatever the clock says, so it is never picked up
// without the journal that says what it already did. Age still clears what nothing can pick up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("prune-clock");
const { closeRun, replyingTo } = await import("../../src/services/run/kept.service.ts");
const { OpJournal, OPS_DIR, JOURNAL_KEEP_DAYS, pruneJournals, upTime } = await import("../../src/services/run/oplog.service.ts");
const { RunStore, RUNS_DIR, RUN_KEEP_DAYS, runsSettled, pruneRuns } = await import("../../src/stores/runstore.store.ts");
const { saveBoard, boardLeftBy } = await import("../../src/stores/planboard.store.ts");
const { pickUpFrom } = await import("../../src/stores/runchain.store.ts");

const DAY = 86_400_000;
const JUMP = 30 * DAY; // the clock put a month ahead
const steps = [{ n: 1, text: "Draft it" }, { n: 2, text: "Polish it", after: [1] }];

// A run that pushed, then was cut off (broke off, or stopped by you), as kept.service.test.ts makes one.
async function cutOff(thread: string, run: string, left: "broke-off" | "stopped") {
  const id = `${run}:q1:scribe:1`;
  const journal = new OpJournal(`${thread}:scribe`, id, undefined, run, { key: "step:1" });
  const store = new RunStore(thread, "scribe", id, undefined, { key: "step:1" });
  journal.begin();
  const op = journal.opId("bash", { command: "git push" });
  journal.started(op, "bash"); journal.done(op, "bash", "pushed");
  store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "Draft it" }], authorOf: () => undefined, ops: journal.callCounts() });
  saveBoard(thread, run, { steps, done: [{ n: 1, who: "Scribe", report: "Drafted." }], approved: true });
  journal.abandon(left === "stopped"); store.abandon();
  closeRun(thread, run, left);
  await runsSettled();
}
function found(thread: string, replyTo: string) {
  const carries = pickUpFrom(thread, replyTo);
  const id = `probe-${Math.random().toString(36).slice(2, 8)}:q1:scribe:1`;
  const store = new RunStore(thread, "scribe", id, carries, { key: "step:1" });
  const journal = new OpJournal(`${thread}:scribe`, id, carries, id.split(":")[0], { key: "step:1" });
  const got = { transcript: !!store.restored, call: !!journal.priorOf(journal.opId("bash", { command: "git push" }))?.done, board: !!boardLeftBy(thread, replyTo) };
  store.abandon();
  return got;
}
const files = (thread: string) => readdirSync(RUNS_DIR).filter((n) => n.startsWith(`${thread}_`)).sort();
const journalOf = (thread: string) => `${OPS_DIR}/${thread}_scribe.jsonl`;
const all = { transcript: true, call: true, board: true };

test("a clock a month ahead clears nothing of a run that broke off or that you stopped", async () => {
  await cutOff("t-jb", "jb1", "broke-off");
  await cutOff("t-js", "js1", "stopped");
  const kept = [...files("t-jb"), ...files("t-js")];
  assert.ok(kept.length >= 4, "a transcript and a board or chain each");
  const later = Date.now() + JUMP;
  pruneJournals(later);
  pruneRuns(later);
  pruneJournals(later); pruneRuns(later); // and on the sweeps after it
  assert.deepEqual([...files("t-jb"), ...files("t-js")], kept, "transcripts, boards and chains stay");
  assert.equal(existsSync(journalOf("t-jb")), true, "the journal of the one that broke off stays");
  assert.equal(existsSync(journalOf("t-js")), true, "and of the one you stopped");
  assert.deepEqual(found("t-jb", "jb1"), all, "a reply picks it all up");
  assert.deepEqual(replyingTo("t-js", "js1", { resume: true }), { picksUp: true, resumed: true });
  assert.deepEqual(found("t-js", "js1"), all, "Resume picks it all up");
});

test("the files' own dates set a month back clear nothing of them either", async () => {
  await cutOff("t-old", "o1", "broke-off");
  const old = new Date(Date.now() - (Math.max(RUN_KEEP_DAYS, JOURNAL_KEEP_DAYS) + 30) * DAY);
  for (const n of files("t-old")) utimesSync(`${RUNS_DIR}/${n}`, old, old);
  utimesSync(journalOf("t-old"), old, old);
  const kept = files("t-old");
  pruneRuns(); pruneJournals();
  assert.deepEqual(files("t-old"), kept);
  assert.deepEqual(found("t-old", "o1"), all);
});

test("age still clears what nothing can pick up, whatever the clock", () => {
  mkdirSync(RUNS_DIR, { recursive: true });
  writeFileSync(`${RUNS_DIR}/t-stray_scribe.json`, "not a run"); // nothing reads it
  const ended = new OpJournal("t-done:scribe", "d1:q1:scribe:1", undefined, "d1");
  ended.begin(); ended.end();
  const later = Date.now() + JUMP;
  assert.equal(pruneRuns(later).files >= 1, true);
  assert.equal(existsSync(`${RUNS_DIR}/t-stray_scribe.json`), false);
  assert.equal(pruneJournals(later).files >= 1, true);
  assert.equal(existsSync(journalOf("t-done")), false);
});

test("the outpost's own clock: a jump of the wall clock adds next to nothing to it", () => {
  const now = Date.now();
  const before = upTime(now);
  const after = upTime(now + JUMP);
  assert.ok(after - before < 60_000, `it counted ${after - before} ms`);
  assert.ok(upTime(now - JUMP) >= after, "and a jump back takes nothing away");
});

test("a run you stopped and never resumed goes after a week of the outpost running, with everything it left", async () => {
  await cutOff("t-wk", "wk1", "stopped");
  const later = Date.now() + JUMP;
  pruneJournals(later); pruneRuns(later); // seen, at the outpost's time now
  assert.equal(existsSync(journalOf("t-wk")), true);
  const week = upTime(later) + (JOURNAL_KEEP_DAYS + 1) * DAY; // a week of the outpost being up has passed
  pruneJournals(later, week);
  assert.equal(existsSync(journalOf("t-wk")), false, "its journal goes");
  pruneRuns(later);
  assert.deepEqual(files("t-wk"), [], "and its transcript, board and chain with the next sweep");
});

test("one that broke off part-way through its changes stays however long the outpost runs", async () => {
  await cutOff("t-long", "l1", "broke-off");
  const later = Date.now() + JUMP;
  pruneJournals(later);
  pruneJournals(later, upTime(later) + 400 * DAY);
  pruneRuns(later);
  assert.equal(existsSync(journalOf("t-long")), true);
  assert.deepEqual(found("t-long", "l1"), all);
});
