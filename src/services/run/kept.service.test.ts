// What a run leaves when it is over, and who may take it up: the one rule (kept.service.ts), stated
// here against the four records it covers (the transcripts, the journal, the board, the chain).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("kept");
const { leftBy, LEFT_BY_FAILURE, closeRun, replyingTo, letGoOf, youStopped, stoppedBeforeItClosed, cardLapsed, lapsedRun } = await import("./kept.service.ts");
const { OpJournal, OPS_DIR, JOURNAL_KEEP_DAYS, markCampClosing, pruneJournals, upTime } = await import("./oplog.service.ts");
const { RunStore, RUNS_DIR, runsSettled } = await import("../../stores/runstore.store.ts");
const { saveBoard, boardLeftBy } = await import("../../stores/planboard.store.ts");
const { carryOn, followed, pickUpFrom, stoppedByYou } = await import("../../stores/runchain.store.ts");
after(() => markCampClosing(false));

test("the rule: only a run that was cut off leaves anything, and who cut it off says for whom", () => {
  // It ended on its own terms: nothing of it is continued.
  for (const status of ["done", "out_of_turns", "over_budget", "refused", "cut_off", "error"]) assert.equal(leftBy(status), false, status);
  // You stopped it (and said so: youStopped, as Stop does): kept, for Resume alone.
  const stop = new AbortController();
  youStopped(stop.signal); stop.abort();
  assert.equal(leftBy("stopped", stop.signal), "stopped");
  // The outpost closed under it (which ends a run as stopped too): kept, for whatever replies.
  const closed = new AbortController();
  markCampClosing(); closed.abort();
  assert.equal(leftBy("stopped", closed.signal), "broke-off");
  assert.equal(leftBy("done", closed.signal), false, "a run that finished as the outpost closed still finished");
  markCampClosing(false);
  // It threw part-way: kept, for whatever replies.
  assert.equal(LEFT_BY_FAILURE, "broke-off");
});

test("that it was you is said when Stop is pressed: the outpost closing while the run winds down doesn't make it a break", () => {
  const stop = new AbortController(), other = new AbortController();
  youStopped(stop.signal);
  stop.abort(); other.abort();
  markCampClosing(); // the outpost closes before the stopped run has got to its end
  assert.equal(leftBy("stopped", stop.signal), "stopped", "you stopped it, whatever happened to the outpost after");
  assert.equal(leftBy("stopped", other.signal), "broke-off", "a run the closing itself stopped is still a break");
  assert.equal(leftBy("done", stop.signal), false, "a run that finished as Stop landed finished");
  markCampClosing(false);
});

test("a run whose card lapsed waits on you: it is kept as a break is, for whatever replies, and Stop after it doesn't make it yours", () => {
  // Nobody answered its card in a day (ask.service.ts), so the queue ended it: not you, and not the outpost closing.
  const lapsed = new AbortController();
  cardLapsed(lapsed.signal);
  lapsed.abort();
  assert.equal(lapsedRun(lapsed.signal), true);
  assert.equal(leftBy("stopped", lapsed.signal), "broke-off");
  assert.equal(leftBy("done", lapsed.signal), false, "a run that finished as its card lapsed finished");
  // (Stop on a run that is already winding down does nothing to it: queue.service.ts skips an aborted signal.)
  assert.equal(lapsedRun(new AbortController().signal), false);
  assert.equal(lapsedRun(undefined), false);
});

test("a run whose card lapsed: a reply or Resume picks its records up", async () => {
  const c = new AbortController();
  cardLapsed(c.signal); c.abort();
  assert.equal(leftBy("stopped", c.signal), "broke-off");
  await cutOff("t-lapse", "l1", "broke-off");
  assert.equal(stoppedByYou("t-lapse", "l1"), false);
  assert.deepEqual(replyingTo("t-lapse", "l1"), { picksUp: true, resumed: false }, "a message of yours carries it on");
  assert.deepEqual(replyingTo("t-lapse", "l1", { resume: true }), { picksUp: true, resumed: false }, "and so does Resume");
  assert.deepEqual(found("t-lapse", "l1", pickUpFrom("t-lapse", "l1")), { transcript: true, call: true, board: true });
});

test("Stop marks the run in its conversation there and then: a message that arrives while it winds down starts clean, and the mark survives the outpost being killed", async () => {
  // A run that replied to an earlier one, so it is on record as going here.
  carryOn("t-wind", "w2", "w1");
  assert.equal(stoppedByYou("t-wind", "w2"), false);
  const stop = new AbortController();
  youStopped(stop.signal, "t-wind", "w2");
  assert.equal(stoppedByYou("t-wind", "w2"), true, "before the run has closed");
  assert.deepEqual(replyingTo("t-wind", "w2"), { picksUp: false, resumed: false }, "a reply sent meanwhile takes nothing of it up");
  assert.equal(stoppedByYou("t-wind", "w2"), true, "and the run, still going, keeps its mark");
  // Killed here, the next start reads the same file: nothing more has to be written for a new message to start clean.
  assert.match(readFileSync(`${RUNS_DIR}/t-wind_carried-on.json`, "utf8"), /"stopped":\s*true/);
  // It gets to its end after all, as done (Stop landed as it finished): nothing is kept, and no mark is left behind.
  closeRun("t-wind", "w2", leftBy("done", stop.signal));
  assert.equal(stoppedByYou("t-wind", "w2"), false);
  // The same for a run that replied to nothing.
  youStopped(new AbortController().signal, "t-wind2", "w9");
  assert.equal(stoppedByYou("t-wind2", "w9"), true);
  closeRun("t-wind2", "w9", false);
  assert.equal(stoppedByYou("t-wind2", "w9"), false);
});

test("a run you had stopped that the outpost went down under before it closed is marked at the next start: a new message starts clean, and its journal isn't kept for ever", async () => {
  // As a kill leaves it: the transcript saved, the journal with a call done and the run open, no
  // mark anywhere but the queue's file (queue.service.ts reads that, and calls this).
  await cutOff("t-kill", "k1", "broke-off");
  assert.deepEqual(replyingTo("t-kill", "k1", { aside: true }), { picksUp: true, resumed: false }, "unmarked, it reads as a break");
  const journal = `${OPS_DIR}/t-kill_scribe.jsonl`;
  const old = (Date.now() - (JOURNAL_KEEP_DAYS + 1) * 24 * 3600_000) / 1000;
  utimesSync(journal, old, old);
  pruneJournals();
  assert.equal(existsSync(journal), true, "and its journal waits for a pick-up, however long");

  stoppedBeforeItClosed("t-kill", "k1");
  assert.equal(stoppedByYou("t-kill", "k1"), true);
  assert.deepEqual(replyingTo("t-kill", "k1", { resume: true }), { picksUp: true, resumed: true }, "Resume still carries it on");
  assert.deepEqual(found("t-kill", "k1", pickUpFrom("t-kill", "k1")), { transcript: true, call: true, board: true });
  utimesSync(journal, old, old);
  pruneJournals();
  assert.equal(existsSync(journal), true, "the keeping time is counted on the outpost's own clock, which a file's date doesn't move");
  pruneJournals(Date.now(), upTime() + (JOURNAL_KEEP_DAYS + 1) * 24 * 3600_000);
  assert.equal(existsSync(journal), false, "left alone, the journal goes after the keeping time, as a stopped run's does");

  await cutOff("t-kill2", "k2", "broke-off");
  stoppedBeforeItClosed("t-kill2", "k2");
  assert.deepEqual(replyingTo("t-kill2", "k2"), { picksUp: false, resumed: false }, "a new message starts clean");
  assert.deepEqual(files("t-kill2"), [], "and what the run left is let go");
  assert.deepEqual(openIn("t-kill2"), []);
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

// ---------- What F4's review left (12/16/2026) ----------

test("F4-r6: only a message of yours lets a stopped run's records go: a trigger, a job or a goal's round after it takes nothing up and lets nothing go", async () => {
  await cutOff("t-unasked", "s1", "stopped");
  for (const by of ["trigger:pr-feedback", "job:nightly", "goal"]) {
    assert.deepEqual(replyingTo("t-unasked", "s1", { by }), { picksUp: false, resumed: false }, by);
    assert.equal(files("t-unasked").length, 3, `${by}: the transcript, the board and the chain are still there`);
    assert.deepEqual(openIn("t-unasked"), ["s1:q1:scribe:1"], `${by}: and the journal's run is still open`);
  }
  assert.deepEqual(replyingTo("t-unasked", "s1", { resume: true }), { picksUp: true, resumed: true }, "Resume still carries it on");
  // A run that broke off is picked up by whatever replies, as before.
  await cutOff("t-unasked2", "b1", "broke-off");
  assert.deepEqual(replyingTo("t-unasked2", "b1", { by: "trigger:x" }), { picksUp: true, resumed: false });
});

test("F4-r6: a run that ends stopped with nobody having stopped it (an ACP runner's own cancelled) is a break, not one you stopped", () => {
  const nobody = new AbortController(); // never aborted, never marked
  assert.equal(leftBy("stopped", nobody.signal), "broke-off");
  // (Stop in the terminal or on a headless run says it is you, as the page's does: camp.ts, headless.ts.)
  assert.equal(leftBy("stopped"), "broke-off", "nor is a run with no signal at all");
});

test("F4-r3: a message that arrives while a stopped run winds down lets what that run leaves go once it has closed", async () => {
  carryOn("t-late", "l2", "l1");
  saveBoard("t-late", "l2", { steps, done: [] });
  const stop = new AbortController();
  youStopped(stop.signal, "t-late", "l2");
  stop.abort();
  assert.deepEqual(replyingTo("t-late", "l2"), { picksUp: false, resumed: false }, "a reply sent meanwhile starts clean");
  // The stopped run gets to its end now and leaves what a stopped run leaves.
  closeRun("t-late", "l2", leftBy("stopped", stop.signal));
  assert.equal(stoppedByYou("t-late", "l2"), false, "no mark is left for Resume to find");
  assert.equal(boardLeftBy("t-late", "l2"), null, "and its board went");
  assert.deepEqual(files("t-late"), []);
});

test("F4-r4: a stopped run's journal that outlived the chain's sweep still says it was stopped: a new message starts clean and ends its runs", async () => {
  await cutOff("t-swept", "s1", "stopped");
  // A week on, the runs folder's sweep took the transcript, the board and the chain; an aside kept the journal fresh.
  for (const f of files("t-swept")) rmSync(`${RUNS_DIR}/${f}`);
  assert.deepEqual(openIn("t-swept"), ["s1:q1:scribe:1"]);
  assert.deepEqual(replyingTo("t-swept", "s1", { aside: true }), { picksUp: false, resumed: false }, "an aside takes nothing up");
  assert.deepEqual(openIn("t-swept"), ["s1:q1:scribe:1"], "and lets nothing go");
  assert.deepEqual(replyingTo("t-swept", "s1"), { picksUp: false, resumed: false }, "a new message takes nothing up");
  assert.deepEqual(openIn("t-swept"), [], "and the journal's run is ended");
});

test("F4-r5: a run that replies to another after a run you stopped doesn't take the stopped run's board, and ending lets go of the boards it carried", async () => {
  await cutOff("t-boards", "s1", "stopped");
  // An earlier turn is replied to (or a trigger replies, and picks nothing up): a plan of its own, and it breaks off.
  carryOn("t-boards", "x1", "s0", true);
  saveBoard("t-boards", "x1", { steps: [{ n: 1, text: "Something else" }], done: [] });
  closeRun("t-boards", "x1", "broke-off");
  assert.deepEqual(boardLeftBy("t-boards", "x1")?.steps.map((s) => s.text), ["Something else"]);
  assert.deepEqual(replyingTo("t-boards", "s1", { resume: true }), { picksUp: true, resumed: true });
  assert.deepEqual(boardLeftBy("t-boards", "s1")?.done.map((d) => d.n), [1], "Resume still finds the stopped run's plan with step 1 done");
  // The Resume takes it up and finishes: nothing of either is left.
  carryOn("t-boards", "s2", "s1");
  saveBoard("t-boards", "s2", { steps, done: [{ n: 1, who: "Scribe", report: "Drafted." }, { n: 2, who: "Scribe", report: "Polished." }] });
  closeRun("t-boards", "s2", false);
  assert.equal(boardLeftBy("t-boards", "s1"), null);
  assert.equal(boardLeftBy("t-boards", "s2"), null);
  assert.deepEqual(boardLeftBy("t-boards", "x1")?.steps.map((s) => s.text), ["Something else"], "x1's, which nothing carried, is still there");
  assert.equal(files("t-boards").filter((f) => f.includes("plan-board")).length, 1);
});

// ---------- What the gap review of 12/16/2026 found ----------

// Another run in the conversation sends the Scribe for the same step, makes a save and ends on its
// own terms. beside: it wasn't a message of yours (a job, a trigger, a goal's round, someone stepping in).
async function ranAfter(thread: string, run: string, carries: string[], beside: boolean) {
  const id = `${run}:q1:scribe:1`;
  const journal = new OpJournal(`${thread}:scribe`, id, carries, run, { key: "step:1" }, beside);
  const store = new RunStore(thread, "scribe", id, carries, { key: "step:1" }, beside);
  journal.begin();
  store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "The nightly check" }], authorOf: () => undefined, ops: journal.callCounts() });
  await runsSettled();
  journal.end(); store.finish();
  closeRun(thread, run, false);
}

test("a job, a trigger or a goal's round that sends the same crew member after a run you stopped leaves its journal and transcript: Resume still carries on from them", async () => {
  for (const by of ["job:nightly", "trigger:pr-feedback", "goal"]) {
    const thread = `t-after-${by.replace(/\W/g, "")}`;
    await cutOff(thread, "s1", "stopped");
    assert.deepEqual(replyingTo(thread, "s1", { by }), { picksUp: false, resumed: false }, by);
    await ranAfter(thread, "j1", carryOn(thread, "j1", "s1", true), true);
    assert.deepEqual(openIn(thread), ["s1:q1:scribe:1"], `${by}: the stopped run is still open in the journal`);
    assert.deepEqual(replyingTo(thread, "s1", { resume: true }), { picksUp: true, resumed: true }, by);
    assert.deepEqual(found(thread, "s1", pickUpFrom(thread, "s1")), { transcript: true, call: true, board: true }, `${by}: Resume gets the transcript and the push that was made`);
  }
});

// The run after a stopped one, as the Quartermaster starts it (quartermaster.service.ts): what it
// takes up is asked, then it is written into the chain (someone stepping in isn't, and carries nothing).
function starts(thread: string, run: string, replyTo: string, o: { resume?: boolean; aside?: boolean; by?: string } = {}): string[] {
  const follows = replyingTo(thread, replyTo, o);
  if (!o.aside) return carryOn(thread, run, replyTo, !follows.picksUp);
  followed(thread, run, replyTo);
  return [];
}

test("you stop a run, a job's turn lands in the conversation, then you send a message: it comes after the stopped run, so it starts clean and lets it go, and Resume on the older turn has nothing to carry on", async () => {
  for (const [how, o] of [["job", { by: "job:nightly" }], ["trigger", { by: "trigger:pr-feedback" }], ["goal", { by: "goal" }], ["aside", { aside: true }]] as const) {
    const thread = `t-then-${how}`;
    await cutOff(thread, "s1", "stopped");
    await ranAfter(thread, "j1", starts(thread, "j1", "s1", o), true);
    assert.deepEqual(found(thread, "s1", pickUpFrom(thread, "s1")), { transcript: true, call: true, board: true }, `${how}: kept through the turn that wasn't yours`);
    // Your message replies to the latest turn, which is the job's, not the one you stopped.
    assert.deepEqual(replyingTo(thread, "j1"), { picksUp: true, resumed: false }, `${how}: (the job's own turn ended, and left nothing)`);
    assert.equal(stoppedByYou(thread, "s1"), false, `${how}: the stopped run is let go of`);
    assert.deepEqual(files(thread), [], `${how}: its transcript, its board and the chain are gone`);
    assert.deepEqual(openIn(thread), [], `${how}: and its journal's run is ended`);
    await ranAfter(thread, "m1", carryOn(thread, "m1", "j1"), false);
    // Resume is still offered on the older turn (any turn that didn't end well has it): it starts over.
    assert.deepEqual(replyingTo(thread, "s1", { resume: true }), { picksUp: true, resumed: false }, how);
    assert.deepEqual(found(thread, "s1", pickUpFrom(thread, "s1")), { transcript: false, call: false, board: false }, how);
  }
});

test("through several turns that weren't yours, the stopped run stays for Resume; the first message of yours after them lets it go", async () => {
  await cutOff("t-then-many", "s1", "stopped");
  await ranAfter("t-then-many", "j1", starts("t-then-many", "j1", "s1", { by: "job:nightly" }), true);
  await ranAfter("t-then-many", "a1", starts("t-then-many", "a1", "j1", { aside: true }), true);
  await ranAfter("t-then-many", "j2", starts("t-then-many", "j2", "a1", { by: "job:nightly" }), true);
  // The outpost picks one of them up by itself after a restart (a Resume of the job's run): not a message of yours either.
  await ranAfter("t-then-many", "j3", starts("t-then-many", "j3", "j2", { by: "job:nightly", resume: true }), true);
  assert.deepEqual(replyingTo("t-then-many", "s1", { resume: true }), { picksUp: true, resumed: true });
  assert.deepEqual(found("t-then-many", "s1", pickUpFrom("t-then-many", "s1")), { transcript: true, call: true, board: true });
  replyingTo("t-then-many", "j3");
  assert.deepEqual(files("t-then-many"), []);
  assert.deepEqual(openIn("t-then-many"), []);
});

test("a message of yours that replies to a turn from before the run you stopped leaves it: Resume carries it on, whatever that message's run saved beside it", async () => {
  await cutOff("t-before", "b0", "broke-off");
  await cutOff("t-before", "s1", "stopped", "b0");
  // You reply to the earlier turn again, and that run sends the Scribe too: a transcript of its own, beside the stopped run's.
  const id = "m1:q1:scribe:1";
  const carries = starts("t-before", "m1", "b0");
  const journal = new OpJournal("t-before:scribe", id, carries, "m1", { key: "step:9" });
  const store = new RunStore("t-before", "scribe", id, carries, { key: "step:9" });
  journal.begin();
  store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "Something else" }], authorOf: () => undefined, ops: journal.callCounts() });
  await runsSettled();
  assert.ok(files("t-before").includes("t-before_scribe.2.json"), "beside the stopped run's, not over it");
  journal.abandon(); store.abandon(); closeRun("t-before", "m1", "broke-off");
  assert.equal(stoppedByYou("t-before", "s1"), true);
  // Resume of the stopped run: its own transcript and its own calls, not the newer run's.
  assert.deepEqual(replyingTo("t-before", "s1", { resume: true }), { picksUp: true, resumed: true });
  const resumed = new RunStore("t-before", "scribe", "r1:q1:scribe:1", pickUpFrom("t-before", "s1"), { key: "step:1" });
  assert.equal(resumed.restored?.run, "s1:q1:scribe:1");
  assert.equal(resumed.restored?.messages[0].content, "Draft it");
  resumed.abandon();
  assert.deepEqual(found("t-before", "s1", pickUpFrom("t-before", "s1")), { transcript: true, call: true, board: true });
});

test("a run that ends stopped is one you stopped only when that was said (youStopped): any other aborted signal leaves a break, which a reply may carry on and nothing deletes", () => {
  const pressed = new AbortController();
  youStopped(pressed.signal); pressed.abort();
  assert.equal(leftBy("stopped", pressed.signal), "stopped");
  // A signal aborted by something that didn't say whose doing it was: never taken for yours.
  const other = new AbortController();
  other.abort();
  assert.equal(leftBy("stopped", other.signal), "broke-off");
  assert.equal(leftBy("stopped", AbortSignal.any([other.signal])), "broke-off", "nor one made from it elsewhere");
  assert.equal(leftBy("stopped", new AbortController().signal), "broke-off");
  assert.equal(leftBy("stopped"), "broke-off", "nor a run with no signal at all, which nobody could have stopped");
  assert.equal(leftBy("done", other.signal), false);
});

test("someone stepping in after a run that broke off, the same crew member as its quest, leaves the journal and transcript for the reply", async () => {
  await cutOff("t-stepin", "b1", "broke-off");
  assert.deepEqual(replyingTo("t-stepin", "b1", { aside: true }), { picksUp: true, resumed: false });
  await ranAfter("t-stepin", "a1", [], true); // (it carries nothing: it isn't written into the chain either)
  assert.deepEqual(replyingTo("t-stepin", "b1"), { picksUp: true, resumed: false });
  assert.deepEqual(found("t-stepin", "b1", pickUpFrom("t-stepin", "b1")), { transcript: true, call: true, board: true });
});

// A quest a CLI's run sent (Claude Code, an ACP runner) stops with the call that asked for it as
// well as with the run: its signal is one made of both (context.service.ts, stopsWithCall).
async function questSignal(run: AbortSignal, call: AbortSignal): Promise<AbortSignal> {
  const { withExpedition, askingFor, stopsWithCall, currentSignal } = await import("./context.service.ts");
  return withExpedition({ id: "x", signal: run }, async () => askingFor(call, () => stopsWithCall(async () => currentSignal()!)));
}

test("a quest a CLI's run sent is stopped by you only when you pressed Stop: a CLI that crashed, or a card that lapsed, leaves a break", async () => {
  // The CLI crashed with the quest out: the call is gone, and nobody stopped the run.
  const crashed = new AbortController(), gone = new AbortController();
  const q1 = await questSignal(crashed.signal, gone.signal);
  gone.abort();
  assert.equal(q1.aborted, true);
  assert.equal(leftBy("stopped", q1), "broke-off");
  // A card of the run lapsed.
  const waited = new AbortController();
  const q2 = await questSignal(waited.signal, new AbortController().signal);
  cardLapsed(waited.signal); waited.abort();
  assert.equal(lapsedRun(q2), true, "the quest's own cards come down as lapsed");
  assert.equal(leftBy("stopped", q2), "broke-off");
  // You pressed Stop, and the outpost closed while the quest wound down.
  const pressed = new AbortController();
  const q3 = await questSignal(pressed.signal, new AbortController().signal);
  youStopped(pressed.signal); pressed.abort();
  markCampClosing();
  assert.equal(leftBy("stopped", q3), "stopped");
  markCampClosing(false);
  // The run's signal aborted with nobody saying whose doing it was: a break, for the quest as for the run.
  const plain = new AbortController();
  const q4 = await questSignal(plain.signal, new AbortController().signal);
  plain.abort();
  assert.equal(leftBy("stopped", q4), "broke-off");
});

test("a conversation's first run, on a CLI with a quest out, that fails or whose card lapses is carried on by a plain reply", async () => {
  for (const [thread, how] of [["t-cli-crash", "crash"], ["t-cli-lapse", "lapse"]] as const) {
    const run = new AbortController(), call = new AbortController();
    const quest = await questSignal(run.signal, call.signal);
    if (how === "crash") call.abort(); else { cardLapsed(run.signal); run.abort(); }
    // The quest closes by its own signal (agent.service.ts, close), then the run (the first of its conversation: on no chain).
    const id = "c1:q1:scribe:1";
    const journal = new OpJournal(`${thread}:scribe`, id, undefined, "c1", { key: "step:1" });
    const store = new RunStore(thread, "scribe", id, undefined, { key: "step:1" });
    journal.begin();
    const op = journal.opId("bash", { command: "git push" });
    journal.started(op, "bash"); journal.done(op, "bash", "pushed");
    store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "Draft it" }], authorOf: () => undefined, ops: journal.callCounts() });
    saveBoard(thread, "c1", { steps, done: [], approved: true });
    journal.abandon(leftBy("stopped", quest) === "stopped"); store.abandon();
    closeRun(thread, "c1", how === "crash" ? LEFT_BY_FAILURE : leftBy("stopped", run.signal));
    await runsSettled();
    assert.deepEqual(replyingTo(thread, "c1"), { picksUp: true, resumed: false }, how);
    assert.deepEqual(found(thread, "c1", pickUpFrom(thread, "c1")), { transcript: true, call: true, board: true }, how);
  }
});

test("F4-r3 for a conversation's first run: a message that arrives while it winds down after Stop lets what it leaves go once it has closed", async () => {
  // It replied to nothing, so nothing wrote it into the chain before Stop did.
  saveBoard("t-first", "f1", { steps, done: [] });
  const stop = new AbortController();
  youStopped(stop.signal, "t-first", "f1");
  stop.abort();
  assert.deepEqual(replyingTo("t-first", "f1"), { picksUp: false, resumed: false }, "a reply sent meanwhile starts clean");
  assert.equal(stoppedByYou("t-first", "f1"), true, "and the run, still going, keeps its mark: a second message starts clean too");
  assert.deepEqual(replyingTo("t-first", "f1"), { picksUp: false, resumed: false });
  closeRun("t-first", "f1", leftBy("stopped", stop.signal));
  assert.equal(stoppedByYou("t-first", "f1"), false, "no mark is left for Resume to find");
  assert.equal(boardLeftBy("t-first", "f1"), null, "and its board went");
  assert.deepEqual(files("t-first"), []);
});
