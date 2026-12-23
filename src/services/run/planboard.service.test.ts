// What a step of a plan that stands waits on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("planboard");
const { waitsOn, boardFrom, boardToKeep, finishedBefore, goesNow, goesPast, takeTurn, cameBack, checksNow, emptyBoard, handOn, standingNote, notFinished, failedInPlace, whereSaid, leftOpen, sentEnough, STEP_SENDS, WHERE_UNKNOWN, HOW_UNREAD } = await import("./planboard.service.ts");
import type { StepWork } from "./planboard.service.ts";
process.env.OUTPOST_STEP_SETTLE_MS = "5";

test("what a step waits on: steps still out, not sent, or back without finishing", () => {
  const steps = [{ n: 1, text: "a" }, { n: 2, text: "b" }, { n: 3, text: "c", after: [1, 2] }, { n: 4, text: "d", after: [3] }];
  const board = { steps, out: new Map<number, number>(), done: new Set<number>(), ended: new Map<number, string>() };
  assert.deepEqual(waitsOn(board, 1), [], "no marker, nothing to wait for");
  assert.deepEqual(waitsOn(board, 3).map((h) => `${h.n}: ${h.state}`), ["1: not sent yet", "2: not sent yet"]);
  board.out.set(1, 1);
  board.done.add(2);
  assert.deepEqual(waitsOn(board, 3).map((h) => `${h.n}: ${h.state}`), ["1: still out"]);
  board.out.set(1, 0);
  board.ended.set(1, "out of turns");
  assert.match(waitsOn(board, 3)[0].state, /came back without finishing: out of turns/);
  board.done.add(1);
  board.out.set(1, 1); // sent again while done: its newest report isn't back
  assert.deepEqual(waitsOn(board, 3).map((h) => h.state), ["still out"]);
  board.out.set(1, 0);
  assert.deepEqual(waitsOn(board, 3), []);
  assert.deepEqual(waitsOn(board, 4).map((h) => `${h.n}: ${h.state}`), ["3: not sent yet"], "step 3 is free to go now, and step 4 waits for it in turn");
  assert.deepEqual(waitsOn(undefined, 3), [], "no plan stands: nothing is held");
});

test("a board left on disk stands again as it was: finished steps are done, the rest unsent, and what is kept reads back the same", () => {
  const steps = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }, { n: 3, text: "c", after: [2] }];
  const none: StepWork = { status: "done", places: [] };
  const left = { steps, done: [{ n: 1, who: "Scout", report: "Found it.", work: none }, { n: 9, who: "Scribe", report: "A step the plan no longer has.", work: none }] };
  const board = boardFrom(left);
  assert.deepEqual([...board.done], [1], "a finished step that isn't in the plan is dropped");
  assert.deepEqual(waitsOn(board, 2), [], "step 2 doesn't wait for a step that finished before the restart");
  assert.deepEqual(waitsOn(board, 3).map((h) => `${h.n}: ${h.state}`), ["2: not sent yet"]);
  assert.equal(goesNow(board, 2), true);
  assert.deepEqual(boardToKeep(board), { steps, done: [{ n: 1, who: "Scout", report: "Found it.", work: none }] }, "nothing that was only out is kept");
  assert.deepEqual(boardToKeep(boardFrom(boardToKeep(board))), boardToKeep(board));
});

test("a step that finished before the pick-up answers its first dispatch with its record, and goes when asked for again", () => {
  const steps = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }];
  const work: StepWork = { status: "done", places: [{ link: "web", at: "folder", commit: "abc1234567890" }], checks: { web: [{ mark: "✓", command: "npm test" }] } };
  const board = boardFrom({ steps, done: [{ n: 1, who: "Scout", report: "Found it.", work }] });
  assert.equal(finishedBefore(board, 2, false), null, "a step that hadn't finished is sent as usual");
  const record = finishedBefore(board, 1, false) ?? "";
  assert.match(record, /^Not sent: step 1 of the plan finished before this \w+ was picked up again \(Scout\)/);
  assert.match(record, /What it reported then:\nFound it\./);
  assert.match(record, /what it changed in links\/web is in the folder \(committed there as abc1234567\), so it isn't done a second time/, "where its work is, as recorded, not a blanket 'still in place'");
  assert.match(record, /Its checks then: ✓ npm test in links\/web\./);
  assert.match(record, /Only if something more is needed on step 1, dispatch it again/);
  assert.equal(finishedBefore(board, 1, false), null, "asked for again: it goes");
  // A dispatch that says it is a fix to earlier work goes at once, and settles it too.
  const again = boardFrom({ steps, done: [{ n: 1, who: "Scout", report: "Found it.", work }] });
  assert.equal(finishedBefore(again, 1, true), null);
  assert.equal(finishedBefore(again, 1, false), null);
  // A board that never broke off (no restart) holds nothing back.
  const fresh = { ...emptyBoard(steps), done: new Set([1]) };
  assert.equal(finishedBefore(fresh, 1, false), null);
});

// ---------- How a step came back: finished, or not and why (the other audit's findings 16 and 18) ----------
const STEPS = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }, { n: 3, text: "c" }];
const inFolder: StepWork = { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "✓", command: "npm test" }] } };
const failedThere: StepWork = { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "✓", command: "npm run lint" }, { mark: "✗", command: "npm test" }] } };
const onBranch: StepWork = { status: "done", places: [{ link: "web", at: "branch", branch: "outpost/quest-1a2b3c4d", tip: "f00f00f00f00", base: "ba5eba5eba5e", why: "its checks failed" }], checks: { web: [{ mark: "✗", command: "npm test" }] } };
const quiet = () => {};

test("finished means back done, checks not failing, work in the folder: every other way of coming back is not finished, and says why", () => {
  const says = (work: StepWork) => notFinished(work);
  assert.equal(says(inFolder), undefined);
  assert.equal(says({ status: "done", places: [] }), undefined, "nothing to bring in (it only read)");
  assert.equal(says({ status: "done", places: [{ link: "web", at: "nothing" }] }), undefined, "a worktree it changed nothing in");
  assert.equal(says({ status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "⚠", command: "npm test" }, { mark: "⊘", command: "npm run e2e" }] } }), undefined,
    "a check that failed as it did before the work, or that the sandbox stopped, isn't held against the step");
  assert.match(says(failedThere)!, /^its checks still fail \(✗ npm test in links\/web\); what it changed in links\/web is in the folder$/);
  assert.match(says(onBranch)!, /^what it changed in links\/web is NOT in the folder: it is kept on the branch outpost\/quest-1a2b3c4d \(f00f00f00f\) of that repository \(its checks failed\)$/);
  assert.match(says({ status: "done", places: [{ link: "web", at: "lost", branch: "outpost/quest-9", why: "and the commit that kept it is gone too" }] })!, /NOT in the folder as it was kept \(never brought in, or brought in and changed since\), and the branch that kept it \(outpost\/quest-9\) is gone/);
  assert.match(says({ status: "done", places: [{ link: "web", at: "landing", branch: "outpost/quest-9" }] })!, /was being brought into the folder when the \w+ went down, and whether it is there isn't known/);
  assert.match(says({ status: "done", places: [], unknown: WHERE_UNKNOWN })!, /was not on record/);
  assert.match(says({ status: "out_of_turns", places: [{ link: "web", at: "folder" }] })!, /^out of turns \(what it changed in links\/web is in the folder\)$/, "partial work that landed is said to be there");
  assert.equal(says({ status: "refused", places: [] }), "refused");
});

test("a step whose checks still fail isn't done: a step after it doesn't start by itself, and goes with the failure in its brief only when asked for again", async () => {
  const board = emptyBoard(STEPS);
  board.out.set(1, 1);
  const waiting = takeTurn(board, 2, undefined, quiet); // sent in the same turn as step 1: it waits
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  board.out.set(1, 0);
  for (const wake of [...board.turned]) wake();
  const first = await waiting;
  assert.equal(board.done.has(1), false);
  assert.equal(failedInPlace(board, 1), true);
  assert.ok(!first.go);
  assert.match(first.why, /^Not sent: step 2 of the plan starts after step 1 \(came back without finishing: its checks still fail \(✗ npm test in links\/web\)/);
  assert.match(first.why, /To finish step 1: dispatch it again with follows: 1 and say which check to fix/);
  assert.match(first.why, /Or, if step 2 should go ahead on that work as it is .* dispatch step 2 again by itself: it is sent then, and its brief is told which checks fail/);
  assert.deepEqual(goesPast(board, 2), [1], "what it would go ahead of, for whoever leads to be told");
  // Asked for again: it goes, and what it is told names the failing check and carries the report.
  assert.equal(goesNow(board, 2), true, "the Quartermaster, told why, sent it anyway");
  const note = standingNote(board, 2);
  assert.match(note, /Step 1 \(Artificer\) is NOT finished: its checks still fail \(✗ npm test in links\/web\)/);
  assert.match(note, /A check you run in links\/web may fail because of that work and not yours/);
  assert.match(note, /What it reported:\n  Changed the parser\./);
  // A step the plan doesn't put after it goes as always, and is told too (without the report: it doesn't build on it).
  assert.equal(goesNow(board, 3), true);
  assert.match(standingNote(board, 3), /Step 1 \(Artificer\) is NOT finished/);
  assert.doesNotMatch(standingNote(board, 3), /What it reported/);
  assert.equal(standingNote(board, 1), "", "the step itself, sent again to be fixed, isn't told about itself");
});

test("the fix comes back with the checks passing: the step is finished, and the step after it goes without being asked twice", () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  assert.equal(goesNow(board, 2), false);
  cameBack(board, 1, { who: "Artificer", text: "Fixed the test.", work: inFolder });
  assert.deepEqual([[...board.done], [...board.ended]], [[1], []]);
  assert.equal(goesNow(board, 2), true);
  assert.equal(standingNote(board, 2), "");
  // And the other way round: a fix to a finished step that comes back with a check failing leaves it unfinished.
  cameBack(board, 1, { who: "Artificer", text: "Broke it again.", work: failedThere });
  assert.equal(board.done.has(1), false, "the last time it came back is the one that counts");
});

test("someone else's later work in the folder makes the failing check pass: the step held for it is finished; a check that only stopped being run isn't that", () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  assert.deepEqual(checksNow(board, new Map([["web", [{ mark: "⚠" as const, command: "npm test" }]]])), [], "failing as before the later work isn't passing");
  assert.deepEqual(checksNow(board, new Map([["other", [{ mark: "✓" as const, command: "npm test" }]]])), [], "another folder's checks say nothing of this one");
  assert.deepEqual(checksNow(board, new Map([["web", [{ mark: "✓" as const, command: "npm test" }]]])), [1], "the steps it finished, for the page to be told");
  assert.ok(board.done.has(1) && !board.ended.has(1));
  // Work that isn't in the folder isn't finished by the folder's checks passing.
  const apart = emptyBoard(STEPS);
  cameBack(apart, 1, { who: "Artificer", text: "x", work: onBranch });
  assert.deepEqual(checksNow(apart, new Map([["web", [{ mark: "✓" as const, command: "npm test" }]]])), []);
});

test("a step whose work is kept on its branch holds the steps after it, with no way round: what isn't in the folder can't be built on", async () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: onBranch });
  assert.equal(failedInPlace(board, 1), false);
  const a = await takeTurn(board, 2, undefined, quiet);
  assert.ok(!a.go);
  assert.match(a.why, /came back without finishing: what it changed in links\/web is NOT in the folder: it is kept on the branch outpost\/quest-1a2b3c4d/);
  assert.match(a.why, /To finish step 1: get that work into the folder/);
  assert.doesNotMatch(a.why, /dispatch step 2 again: it is sent then/);
  const b = await takeTurn(board, 2, undefined, quiet);
  assert.ok(!b.go, "asked for again, it still doesn't go");
  assert.match(standingNote(board, 3), /Don't rely on that work being in the folder: look before you build on it\./);
});

test("what a step that waited is handed says where each report's work is and how its checks ended, not that everything is in the folder", () => {
  const board = emptyBoard([{ n: 1, text: "a" }, { n: 2, text: "b" }, { n: 3, text: "c", after: [1, 2] }]);
  cameBack(board, 1, { who: "Scout", text: "Read it.", work: { status: "done", places: [] } });
  cameBack(board, 2, { who: "Artificer", text: "Changed it.", work: { status: "done", places: [{ link: "web", at: "folder", commit: "abc1234567890" }, { link: "docs", at: "nothing" }], checks: { web: [{ mark: "⊘", command: "npm test" }] } } });
  const note = handOn(board, [1, 2]);
  assert.match(note, /### Step 1 \(Scout\)\nRead it\./, "a step that worked in no folder has nothing said of where");
  assert.match(note, /### Step 2 \(Artificer\)\n\(Where its work is: what it changed in links\/web is in the folder \(committed there as abc1234567\); it changed nothing in links\/docs\. Its checks: ⊘ npm test \(not run, so not known\) in links\/web\.\)\nChanged it\./);
  assert.doesNotMatch(note, /changes are in the folder now/);
});

test("the board on disk says where each step's work is, and keeps the steps that came back unfinished: picked up, they stand as they were, twice over", () => {
  const board = emptyBoard([...STEPS, { n: 4, text: "d" }, { n: 5, text: "e" }]);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: onBranch });
  cameBack(board, 3, { who: "Scribe", text: "Wrote it up.", work: inFolder });
  cameBack(board, 4, { who: "Artificer", text: "Ran out.", work: { status: "out_of_turns", places: [{ link: "web", at: "folder" }] } });
  cameBack(board, 5, { who: "Artificer", text: "", work: { status: "stopped", places: [{ link: "web", at: "branch", branch: "outpost/quest-5", why: "it was stopped before it finished" }] } });
  const kept = boardToKeep(board);
  assert.deepEqual(kept.done.map((d) => [d.n, d.work]), [[3, inFolder]]);
  assert.deepEqual(kept.unfinished?.map((u) => u.n), [1, 4], "a step that broke off (stopped, failed) isn't among them: its own transcript and worktree are kept for the quest sent again");
  assert.match(kept.unfinished![0].why, /kept on the branch outpost\/quest-1a2b3c4d/);
  const again = boardFrom(JSON.parse(JSON.stringify(kept)));
  assert.deepEqual([...again.done], [3]);
  assert.deepEqual([...again.ended.keys()].sort(), [1, 4]);
  assert.deepEqual(again.work.get(1), onBranch);
  assert.deepEqual([...again.before!].sort(), [1, 3, 4], "each is answered with its record once, not sent as it was");
  assert.deepEqual(waitsOn(again, 2).map((h) => h.n), [1], "the step after the one kept on a branch still waits for it");
  // Resumed twice: what the second pick-up reads is what the first did.
  assert.deepEqual(boardToKeep(boardFrom(JSON.parse(JSON.stringify(boardToKeep(again))))), kept);
  // The record a dispatch for the unfinished step is answered with, once.
  const record = finishedBefore(again, 1, false) ?? "";
  assert.match(record, /^Not sent yet: step 1 of the plan came back before this \w+ was picked up again \(Artificer\), and it is NOT finished: what it changed in links\/web is NOT in the folder/);
  assert.match(record, /Its checks then: ✗ npm test \(FAILED\) in links\/web\./);
  assert.match(record, /To finish step 1: get that work into the folder/);
  assert.equal(finishedBefore(again, 1, false), null, "asked for again, it is sent");
});

test("a board saved before any of this was kept: a finished step is not taken as in the folder", () => {
  const old = { steps: STEPS, done: [{ n: 1, who: "Artificer", report: "Changed the parser." }] };
  const board = boardFrom(old);
  assert.equal(board.done.has(1), false, "never read as landed");
  assert.match(board.ended.get(1)!, /where its work is was not on record when it finished/);
  assert.equal(goesNow(board, 2), false, "the step after it doesn't start on work nobody knows to be there");
  assert.match(finishedBefore(board, 1, false) ?? "", /^Not sent yet: step 1 .* it is NOT finished: where its work is was not on record/);
  assert.match(whereSaid(board.work.get(1)), /was not on record/);
});

test("what a plan has open: the steps back and not finished, and every step that never started because of one, however far down the line", () => {
  const steps = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }, { n: 3, text: "c", after: [2] }, { n: 4, text: "d" }, { n: 5, text: "e", after: [4] }, { n: 6, text: "f", after: [1, 4] }];
  const board = emptyBoard(steps);
  assert.deepEqual(leftOpen(board), { back: [], held: [] }, "nothing back: nothing is held");
  cameBack(board, 1, { who: "Artificer", text: "Did it.", work: { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "✗", command: "npm test" }] } } });
  cameBack(board, 4, { who: "Scribe", text: "Wrote it.", work: { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "✓", command: "npm test" }] } } });
  const open = leftOpen(board);
  assert.deepEqual(open.back.map((s) => s.n), [1]);
  assert.deepEqual(open.held.map((h) => [h.step.n, h.after]), [[2, [1]], [3, [2]], [6, [1]]], "step 3 waits on a step that itself never started; step 5 waits on nothing unfinished");
  // A step that is out, or that came back itself, is not one that never started.
  board.out.set(2, 1);
  assert.deepEqual(leftOpen(board).held.map((h) => h.step.n), [6], "step 3 comes after a step that is out: it may yet start");
});

// ---------- A step sent again (the review of #907) ----------
const nothingNew: StepWork = { status: "done", places: [] };

test("a step sent again that comes back done having changed nothing is not finished by that: the check that failed still fails until the same command passes there", () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  // Sent again: it looks, writes nothing (so no checks run), and reports.
  cameBack(board, 1, { who: "Artificer", text: "I looked. Not mine to fix.", work: nothingNew });
  assert.equal(board.done.has(1), false, "coming back done is not what finishes a step");
  assert.match(board.ended.get(1)!, /^its checks still fail \(✗ npm test in links\/web\); what it changed in links\/web is in the folder$/);
  assert.equal(goesNow(board, 2), false, "the step after it doesn't start");
  assert.match(board.reports.get(1)!.text, /I looked/, "its newest report is the one handed on");
  // Nor by a check that fails "as before" (before, for the quest sent again, is this step's own failing work), or one that wasn't run.
  for (const mark of ["⚠", "⊘"] as const) {
    cameBack(board, 1, { who: "Artificer", text: "Tried.", work: { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark, command: "npm test" }] } } });
    assert.equal(board.done.has(1), false, `${mark} is not the check passing`);
    assert.deepEqual(board.work.get(1)!.checks!.web, [{ mark: "✗", command: "npm test" }]);
  }
  // Another command passing there says nothing of the one that failed.
  cameBack(board, 1, { who: "Artificer", text: "Lint is clean.", work: { status: "done", places: [{ link: "web", at: "folder" }], checks: { web: [{ mark: "✓", command: "npm run lint" }] } } });
  assert.equal(board.done.has(1), false);
  // The same command, run in that folder, passes: finished.
  cameBack(board, 1, { who: "Artificer", text: "Fixed the test.", work: inFolder });
  assert.deepEqual([[...board.done], [...board.ended]], [[1], []]);
  assert.deepEqual(board.work.get(1)!.checks!.web.filter((c) => c.mark === "✗"), []);
});

test("a step kept on a branch and sent again keeps that place until its work lands: done with nothing brought in leaves it where it was", () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: onBranch });
  cameBack(board, 1, { who: "Artificer", text: "Looks fine to me.", work: nothingNew });
  assert.equal(board.done.has(1), false);
  assert.match(board.ended.get(1)!, /NOT in the folder: it is kept on the branch outpost\/quest-1a2b3c4d/);
  assert.equal(board.work.get(1)!.places[0].earlier, true, "on record as from the time before");
  // A worktree of its own that it left unchanged says nothing either.
  cameBack(board, 1, { who: "Artificer", text: "Nothing to do.", work: { status: "done", places: [{ link: "web", at: "nothing" }] } });
  assert.match(board.ended.get(1)!, /kept on the branch outpost\/quest-1a2b3c4d/);
  // It ran out of turns with something in the folder: not landed, and the branch is still on record beside it.
  cameBack(board, 1, { who: "Artificer", text: "Ran out.", work: { status: "out_of_turns", places: [{ link: "web", at: "folder" }] } });
  assert.deepEqual(board.work.get(1)!.places.map((p) => p.at), ["folder", "branch"]);
  // Kept apart again, on another branch: both are where its work is.
  const other: StepWork = { status: "done", places: [{ link: "web", at: "branch", branch: "outpost/quest-99999999", tip: "abcabcabcabc", base: "ba5eba5eba5e", why: "its checks failed" }], checks: { web: [{ mark: "✗", command: "npm test" }] } };
  cameBack(board, 1, { who: "Artificer", text: "Tried again.", work: other });
  assert.deepEqual(board.work.get(1)!.places.map((p) => p.branch), ["outpost/quest-99999999", "outpost/quest-1a2b3c4d"]);
  // Back done with work in that folder and the check passing: landed, and finished.
  cameBack(board, 1, { who: "Artificer", text: "Redid it in the folder.", work: inFolder });
  assert.deepEqual([[...board.done], board.work.get(1)!.places], [[1], [{ link: "web", at: "folder" }]]);
});

test("a quest that broke off leaves its own branch for the next one to take up, and what was wrong before it is kept through the break and on disk", () => {
  const board = emptyBoard(STEPS);
  const stopped: StepWork = { status: "stopped", places: [{ link: "web", at: "branch", branch: "outpost/quest-aaaa0000", tip: "111111111111", base: "ba5eba5eba5e", why: "it was stopped before it finished" }] };
  cameBack(board, 1, { who: "Artificer", text: "", work: stopped });
  assert.equal(boardToKeep(board).unfinished, undefined, "a plain break is not kept: the quest sent again takes its worktree up");
  // Taken up, and merged: the branch it left is not where the work is any more.
  cameBack(board, 1, { who: "Artificer", text: "Finished it.", work: inFolder });
  assert.ok(board.done.has(1));
  // A step whose check failed, sent again, and that quest is stopped: the failing check is still on record, and kept.
  const again = emptyBoard(STEPS);
  cameBack(again, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  cameBack(again, 1, { who: "Artificer", text: "", work: { status: "stopped", places: [] } });
  const kept = boardToKeep(again);
  assert.deepEqual(kept.unfinished?.map((u) => [u.n, u.work?.status, u.work?.checks?.web.some((c) => c.mark === "✗")]), [[1, "stopped", true]]);
  const picked = boardFrom(JSON.parse(JSON.stringify(kept)));
  assert.equal(picked.before!.has(1), false, "it is sent again as it was, not answered with a record");
  cameBack(picked, 1, { who: "Artificer", text: "Done, I think.", work: nothingNew });
  assert.equal(picked.done.has(1), false, "the run that picks it up still knows the check failed");
});

test("a pass to go ahead of an unfinished step is for that step as it stood: it comes back unfinished again, and the step after it is refused again", async () => {
  const board = emptyBoard(STEPS);
  cameBack(board, 1, { who: "Artificer", text: "Changed the parser.", work: failedThere });
  const first = await takeTurn(board, 2, undefined, quiet);
  assert.ok(!first.go && board.anyway!.has(2));
  // The next turn: the fix for step 1 goes out with step 2 beside it, which waits.
  board.out.set(1, 1);
  const waiting = takeTurn(board, 2, undefined, quiet);
  cameBack(board, 1, { who: "Artificer", text: "Tried, it still fails.", work: failedThere });
  board.out.set(1, 0);
  for (const wake of [...board.turned]) wake();
  const second = await waiting;
  assert.ok(!second.go, "it doesn't start by itself on a step that came back unfinished again");
  assert.match(second.why, /^Not sent: step 2 of the plan starts after step 1 \(came back without finishing/);
  assert.match(second.why, /Sent in the same turn as step 1, it waits instead, and is refused again if that comes back unfinished/);
  // Asked for by itself: it goes, the pass is spent, and what it went ahead of is known.
  assert.deepEqual(goesPast(board, 2), [1]);
  assert.equal(goesNow(board, 2), true);
  assert.equal(board.anyway!.has(2), false);
  assert.deepEqual(goesPast(board, 2), []);
});

test("a step that keeps coming back unfinished isn't sent for ever: after a few times whoever leads is told to stop and say so", async () => {
  const board = emptyBoard(STEPS);
  for (let i = 1; i <= STEP_SENDS; i++) {
    assert.equal(sentEnough(board, 1), null, `time ${i} goes`);
    cameBack(board, 1, { who: "Artificer", text: `Try ${i}.`, work: failedThere });
  }
  assert.equal(board.tries!.get(1), STEP_SENDS);
  assert.match(sentEnough(board, 1)!, new RegExp(`^Not sent: step 1 of the plan has come back unfinished ${STEP_SENDS} times in this \\w+ \\(its checks still fail .*\\), and it isn't sent again here\\. Stop sending it\\. Tell the user plainly that step 1 is not finished`));
  // What the step after it is refused with no longer offers the re-send.
  const held = await takeTurn(board, 2, undefined, quiet);
  assert.ok(!held.go);
  assert.match(held.why, new RegExp(`Step 1 has come back unfinished ${STEP_SENDS} times in this \\w+ and isn't sent again here`));
  assert.doesNotMatch(held.why, /To finish step 1: dispatch it again/);
  // A come-back that is only the record of a landing isn't one of them, and a finished step is never refused.
  const other = emptyBoard(STEPS);
  cameBack(other, 1, { who: "Artificer", text: "x", work: failedThere }, { landing: true });
  assert.equal(other.tries, undefined);
  cameBack(board, 1, { who: "Artificer", text: "Fixed.", work: inFolder });
  assert.equal(sentEnough(board, 1), null);
});

test("what git didn't answer is never kept as an answer, and an unfinished step whose record can't be read is still one", () => {
  const board = emptyBoard(STEPS);
  const landed: StepWork = { status: "done", places: [{ link: "web", at: "folder", commit: "abc1234567890" }] };
  cameBack(board, 1, { who: "Artificer", text: "Changed it.", work: landed });
  // (As stepwork.service.ts leaves it when git gives no answer.)
  board.work.set(1, { ...landed, unasked: "git gave no answer in links/web" }); board.done.delete(1); board.ended.set(1, notFinished(board.work.get(1))!);
  assert.equal(goesNow(board, 2), false, "not taken as finished in this run");
  const kept = boardToKeep(board);
  assert.deepEqual([kept.done.map((d) => [d.n, d.work]), kept.unfinished], [[[1, landed]], undefined], "kept as it stood before the asking");
  // A board that somehow holds one reads without it.
  assert.equal(boardFrom({ steps: STEPS, done: [{ n: 1, who: "Artificer", report: "x", work: { ...landed, unasked: "git gave no answer" } as StepWork }] }).done.has(1), true);
  // An unfinished step whose work didn't read right (the store hands it on without): not known, and kept as that.
  const unread = boardFrom({ steps: STEPS, done: [], unfinished: [{ n: 1, who: "Artificer", report: "Changed it.", why: "its checks still fail" }] });
  assert.equal(unread.work.get(1)!.unknown, HOW_UNREAD);
  assert.equal(unread.done.has(1), false);
  assert.deepEqual(boardToKeep(unread).unfinished?.map((u) => u.n), [1], "a later restart doesn't send it cold");
  assert.match(finishedBefore(unread, 1, false) ?? "", /it is NOT finished: how it came back couldn't be read from the plan that was saved/);
});
