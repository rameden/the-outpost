// What a step of a plan that stands waits on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("planboard");
const { waitsOn, boardFrom, boardToKeep, finishedBefore, goesNow } = await import("./planboard.service.ts");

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
  const left = { steps, done: [{ n: 1, who: "Scout", report: "Found it." }, { n: 9, who: "Scribe", report: "A step the plan no longer has." }] };
  const board = boardFrom(left);
  assert.deepEqual([...board.done], [1], "a finished step that isn't in the plan is dropped");
  assert.deepEqual(waitsOn(board, 2), [], "step 2 doesn't wait for a step that finished before the restart");
  assert.deepEqual(waitsOn(board, 3).map((h) => `${h.n}: ${h.state}`), ["2: not sent yet"]);
  assert.equal(goesNow(board, 2), true);
  assert.deepEqual(boardToKeep(board), { steps, done: [{ n: 1, who: "Scout", report: "Found it." }] }, "nothing that was only out is kept");
  assert.deepEqual(boardToKeep(boardFrom(boardToKeep(board))), boardToKeep(board));
});

test("a step that finished before the pick-up answers its first dispatch with its record, and goes when asked for again", () => {
  const steps = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }];
  const board = boardFrom({ steps, done: [{ n: 1, who: "Scout", report: "Found it." }] });
  assert.equal(finishedBefore(board, 2, false), null, "a step that hadn't finished is sent as usual");
  const record = finishedBefore(board, 1, false) ?? "";
  assert.match(record, /^Not sent: step 1 of the plan finished before this \w+ was picked up again \(Scout\)/);
  assert.match(record, /What it reported then:\nFound it\./);
  assert.match(record, /Only if something more is needed on step 1, dispatch it again/);
  assert.equal(finishedBefore(board, 1, false), null, "asked for again: it goes");
  // A dispatch that says it is a fix to earlier work goes at once, and settles it too.
  const again = boardFrom({ steps, done: [{ n: 1, who: "Scout", report: "Found it." }] });
  assert.equal(finishedBefore(again, 1, true), null);
  assert.equal(finishedBefore(again, 1, false), null);
  // A board that never broke off (no restart) holds nothing back.
  const fresh = { steps, out: new Map(), done: new Set([1]), ended: new Map(), waiting: new Map(), unmerged: new Map(), reports: new Map(), turned: new Set<() => void>() };
  assert.equal(finishedBefore(fresh, 1, false), null);
});
