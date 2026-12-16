// A run's plan board on disk: who may restore it, when it goes, and that it is never taken for a transcript.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("planboard-store");
const { saveBoard, boardLeftBy, closeBoard, forgetBoard } = await import("./planboard.store.ts");
const { RunStore, RUNS_DIR, RUN_KEEP_DAYS, liveTranscripts, keptMessages, pruneRuns } = await import("./runstore.store.ts");

const steps = [{ n: 1, text: "Draft it" }, { n: 2, text: "Polish it", after: [1] }];
const done = [{ n: 1, who: "Scribe", report: "Drafted." }];
const file = (thread: string) => `${RUNS_DIR}/${thread}_plan-board.json`;

test("a board is restored only by a reply to the run that left it, and only once that run is no longer going here", () => {
  saveBoard("t-board", "run-a", { steps, done });
  assert.equal(existsSync(file("t-board")), true, "beside the conversation's transcripts, under its id");
  assert.equal(boardLeftBy("t-board", "run-a"), null, "the run is still going in this process: its board is nobody else's");
  closeBoard("t-board", "run-a", true); // it broke off
  const left = boardLeftBy("t-board", "run-a");
  assert.deepEqual(left?.steps, steps);
  assert.deepEqual(left?.done, done);
  assert.equal(boardLeftBy("t-board", "run-b"), null, "a reply to some other run of the conversation gets nothing");
  assert.equal(boardLeftBy("t-other", "run-a"), null, "nor does another conversation");
});

test("a run that ends on its own terms takes its board with it; one that never had a plan leaves what is there alone", () => {
  saveBoard("t-ends", "run-a", { steps, done: [] });
  saveBoard("t-ends", "run-a", { steps, done }); // each save replaces the last
  closeBoard("t-ends", "run-a", false);
  assert.equal(existsSync(file("t-ends")), false);
  assert.equal(boardLeftBy("t-ends", "run-a"), null);
  // Left by a run that broke off; a later run with no plan of its own ends without removing it.
  saveBoard("t-ends", "run-b", { steps, done });
  closeBoard("t-ends", "run-b", true);
  closeBoard("t-ends", "run-c", false);
  assert.deepEqual(boardLeftBy("t-ends", "run-b")?.done, done);
});

test("a file that isn't a board is not restored", () => {
  writeFileSync(file("t-shape"), JSON.stringify({ v: 1, run: "run-a", steps: [{ n: "one" }], done: [] }));
  assert.equal(boardLeftBy("t-shape", "run-a"), null);
  writeFileSync(file("t-shape"), JSON.stringify({ v: 2, run: "run-a", steps, done }));
  assert.equal(boardLeftBy("t-shape", "run-a"), null, "nor one written by a later version of this");
});

test("what review needs of the work is kept with the board; a record of it that doesn't read right is left out, and the steps still count", () => {
  const review = { runs: ["run-0"], full: true, unchecked: [{ link: "web", found: ["npm test"] }], authors: ["claude-sonnet-5-5"] };
  saveBoard("t-review", "run-a", { steps, done, review });
  closeBoard("t-review", "run-a", true);
  assert.deepEqual(boardLeftBy("t-review", "run-a")?.review, review);
  writeFileSync(file("t-review"), JSON.stringify({ v: 1, run: "run-a", steps, done, review: { runs: "run-0" } }));
  const left = boardLeftBy("t-review", "run-a");
  assert.equal(left?.review, undefined, "as if it were saved before this was kept");
  assert.deepEqual(left?.done, done);
});

test("where each step's transcript is and who the user named go with the board; ones that don't read right are left out, and the rest still counts", () => {
  const sessions = [{ n: 1, who: "scribe", file: "/camp/agents/scribe/sessions/2026-12-11.json" }];
  const named = { id: "wizard", name: "Wizard" };
  saveBoard("t-kept", "run-a", { steps, done, sessions, named });
  closeBoard("t-kept", "run-a", true);
  const left = boardLeftBy("t-kept", "run-a");
  assert.deepEqual([left?.sessions, left?.named], [sessions, named]);
  assert.equal(statSync(file("t-kept")).mode & 0o777, 0o600, "the board is the owner's alone");
  assert.equal(statSync(RUNS_DIR).mode & 0o777, 0o700, "and so is its folder");
  // Nothing to keep: neither is written.
  saveBoard("t-kept", "run-b", { steps, done, sessions: [] });
  closeBoard("t-kept", "run-b", true);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file("t-kept"), "utf8"))).sort(), ["done", "run", "savedAt", "steps", "v"]);
  writeFileSync(file("t-kept"), JSON.stringify({ v: 1, run: "run-a", steps, done, sessions: [{ n: "1", who: "scribe" }], named: "Wizard" }));
  const odd = boardLeftBy("t-kept", "run-a");
  assert.equal(odd?.sessions, undefined, "as if it were saved before these were kept");
  assert.equal(odd?.named, undefined);
  assert.deepEqual(odd?.done, done);
});

test("the board is never taken for a transcript, and one nobody came back for is removed with them", () => {
  saveBoard("t-kind", "run-a", { steps, done });
  closeBoard("t-kind", "run-a", true);
  assert.deepEqual(liveTranscripts("t-kind"), []);
  assert.equal(keptMessages("run-a"), 0);
  // A crew member named like the file's ending still gets a transcript of their own.
  const plan = new RunStore("t-kind", "plan", "run-b:-:plan:1", "run-a");
  assert.equal(plan.restored, null);
  assert.notEqual(plan.path, file("t-kind"));
  plan.finish();
  const old = new Date(Date.now() - (RUN_KEEP_DAYS + 1) * 86_400_000);
  utimesSync(file("t-kind"), old, old);
  pruneRuns();
  assert.deepEqual(readdirSync(RUNS_DIR).filter((n) => n.startsWith("t-kind_")), []);
});

test("whether you had approved the plan is kept with the board; a board saved before that was kept reads as not approved", () => {
  saveBoard("t-appr", "run-a", { steps, done, approved: true });
  closeBoard("t-appr", "run-a", true);
  assert.equal(boardLeftBy("t-appr", "run-a")?.approved, true);
  saveBoard("t-appr2", "run-a", { steps, done, approved: false }); // a small change that stood as a plan nobody was asked about
  closeBoard("t-appr2", "run-a", true);
  assert.equal(boardLeftBy("t-appr2", "run-a")?.approved, undefined);
  const older = JSON.parse(readFileSync(file("t-appr"), "utf8"));
  writeFileSync(file("t-appr"), JSON.stringify({ ...older, approved: "yes" }));
  assert.equal(boardLeftBy("t-appr", "run-a")?.approved, undefined, "anything but true isn't an approval");
});

test("F4: a step that finishes after its run is over still reaches the board the run left, and the run isn't taken as going again", () => {
  // A quest that outlives its run: a CLI's dispatch call still going when you pressed Stop, whose
  // crew member had already come back done.
  const later = [...done, { n: 2, who: "Scribe", report: "Scribe: written." }];
  saveBoard("t-late", "late-a", { steps, done, approved: true });
  closeBoard("t-late", "late-a", true);
  saveBoard("t-late", "late-a", { steps, done: later, approved: true });
  const left = boardLeftBy("t-late", "late-a");
  assert.ok(left, "the run that carries it on still finds the board: the run is over, not going");
  assert.deepEqual(left.done.map((d) => d.n), later.map((d) => d.n), "with the step that finished late as done");

  // The run ended on its own terms, so its board went: a late write doesn't bring it back.
  saveBoard("t-late2", "late-b", { steps, done });
  closeBoard("t-late2", "late-b", false);
  saveBoard("t-late2", "late-b", { steps, done: later });
  assert.equal(existsSync(file("t-late2")), false);

  // Its Resume has taken the board up as its own: the late write isn't put over that.
  saveBoard("t-late3", "late-c", { steps, done });
  closeBoard("t-late3", "late-c", true);
  saveBoard("t-late3", "late-d", { steps, done });
  saveBoard("t-late3", "late-c", { steps, done: later });
  assert.equal(JSON.parse(readFileSync(file("t-late3"), "utf8")).run, "late-d");
  assert.deepEqual(JSON.parse(readFileSync(file("t-late3"), "utf8")).done, done);
  closeBoard("t-late3", "late-d", false);

  // What it left was let go of (a new message after the Stop): nothing is written for it.
  saveBoard("t-late4", "late-e", { steps, done });
  closeBoard("t-late4", "late-e", true);
  forgetBoard("t-late4", ["late-e"]);
  saveBoard("t-late4", "late-e", { steps, done: later });
  assert.equal(existsSync(file("t-late4")), false);
});

test("a board is let go with the runs it was left by: not another run's, and not one still going here", () => {
  saveBoard("t-forget", "run-a", { steps, done });
  forgetBoard("t-forget", ["run-a"]);
  assert.equal(existsSync(file("t-forget")), true, "run-a is still going");
  closeBoard("t-forget", "run-a", true);
  forgetBoard("t-forget", ["run-b"]);
  assert.equal(existsSync(file("t-forget")), true, "it isn't run-b's");
  forgetBoard("t-forget", ["run-b", "run-a"]);
  assert.equal(existsSync(file("t-forget")), false);
  forgetBoard("t-forget", ["run-a"]); // nothing there: nothing happens
});

test("F4-r5: another run's board doesn't write over one a run left: each is still found by a reply to its own run, and is let go with it", () => {
  saveBoard("t-two-boards", "run-a", { steps, done, approved: true });
  closeBoard("t-two-boards", "run-a", true); // stopped, kept for Resume
  saveBoard("t-two-boards", "run-b", { steps: [{ n: 1, text: "Other" }], done: [] });
  assert.deepEqual(boardLeftBy("t-two-boards", "run-a")?.done, done, "run-a's board is still run-a's");
  assert.equal(boardLeftBy("t-two-boards", "run-a")?.approved, true);
  closeBoard("t-two-boards", "run-b", true);
  assert.deepEqual(boardLeftBy("t-two-boards", "run-b")?.steps.map((s) => s.text), ["Other"]);
  assert.equal(liveTranscripts("t-two-boards").length + keptMessages("run-a"), 0, "neither is taken for a transcript");
  forgetBoard("t-two-boards", ["run-a"]);
  assert.equal(boardLeftBy("t-two-boards", "run-a"), null);
  assert.deepEqual(boardLeftBy("t-two-boards", "run-b")?.steps.map((s) => s.text), ["Other"], "the other is left alone");
  forgetBoard("t-two-boards", ["run-b"]);
  assert.deepEqual(readdirSync(RUNS_DIR).filter((n) => n.startsWith("t-two-boards_")), []);
});
