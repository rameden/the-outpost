// Which of a scene's idle activities comes next: one that can happen now, by its share, and not the
// one just done when there's another.
import { expect, test } from "vitest";
import type { Activity, Stage } from "./scene.ts";
import { buildWait, drawEvery, nextActivity } from "./activities.ts";

const one = (name: string, can = true, share?: number): Activity => ({ name, ms: 1000, share, can: () => can, View: () => null });
const timed = (name: string, can = true): Activity => ({ ...one(name, can), every: [300_000, 600_000] });
const stage = {} as Stage;

test("only one that can happen now, and none when none can", () => {
  expect(nextActivity(stage, null, () => 0, [one("a", false), one("b")])?.name).toBe("b");
  expect(nextActivity(stage, null, () => 0, [one("a", false)])).toBeNull();
});

test("not the one just done, unless it's the only one", () => {
  expect(nextActivity(stage, "a", () => 0, [one("a"), one("b")])?.name).toBe("b");
  expect(nextActivity(stage, "a", () => 0, [one("a")])?.name).toBe("a");
});

test("picked by their shares", () => {
  const all = [one("a", true, 1), one("b", true, 3)];
  expect(nextActivity(stage, null, () => 0.2, all)?.name).toBe("a");
  expect(nextActivity(stage, null, () => 0.3, all)?.name).toBe("b");
});

test("one on a clock waits till it's due, then goes before the rest", () => {
  const all = [one("a"), one("b"), timed("t")];
  const due = new Map([["t", 1000]]);
  expect(nextActivity(stage, null, () => 0.99, all, due, 999)?.name).toBe("b");
  expect(nextActivity(stage, null, () => 0.99, all, due, 1000)?.name).toBe("t");
  expect(nextActivity(stage, null, () => 0, [timed("t")], new Map(), 1e12)).toBeNull(); // (no time for it: not due)
  expect(nextActivity(stage, null, () => 0, [one("a"), timed("t", false)], due, 5000)?.name).toBe("a"); // (due, but it can't)
});

test("of those on a clock that are due, not the one just done if another is", () => {
  const due = new Map([["s", 0], ["t", 0]]);
  expect(nextActivity(stage, "t", () => 0.99, [one("a"), timed("s"), timed("t")], due, 1)?.name).toBe("s");
});

test("a clock's time is drawn between its two", () => {
  expect(drawEvery([300_000, 600_000], () => 0)).toBe(300_000);
  expect(drawEvery([300_000, 600_000], () => 0.5)).toBe(450_000);
});

test("a build's wait: a set time, nothing for none, and one drawn between two that a reload draws the same", () => {
  expect(buildWait(undefined, 5)).toBe(0);
  expect(buildWait(600_000, 5)).toBe(600_000);
  expect(buildWait([300_000, 600_000], -Infinity)).toBe(0);
  const begun = 1_796_600_000_000, w = buildWait([300_000, 600_000], begun);
  expect(w).toBeGreaterThanOrEqual(300_000);
  expect(w).toBeLessThan(600_000);
  expect(buildWait([300_000, 600_000], begun)).toBe(w);
  const many = new Set(Array.from({ length: 20 }, (_, i) => Math.round(buildWait([300_000, 600_000], begun + i * 7919) / 30_000)));
  expect(many.size).toBeGreaterThan(3); // (spread over the range, not all one)
});
