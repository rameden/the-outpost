// Trick or treat: how an answer is picked, the gap between knocks, and a trick undoing itself.
import { afterEach, expect, test, vi } from "vitest";
import { answerId, choose, GAP_MS, line, pieces, playTrick, ready, TRICK_MS, TRICKS, TREATS } from "./tricks.ts";

// A rand that hands out the numbers given, in turn.
const seq = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };

afterEach(() => { vi.useRealTimers(); delete document.documentElement.dataset.trick; });

test("there are six tricks and three treats, none sharing an id", () => {
  expect(TRICKS).toHaveLength(6);
  expect(TREATS).toHaveLength(3);
  const ids = [...TRICKS, ...TREATS].map((x) => x.id);
  expect(new Set(ids).size).toBe(ids.length);
});

test("a low first number is a trick, a high one a treat, and the rest pick who and which", () => {
  const t = choose(seq(0.1, 0, 0));
  expect(t).toMatchObject({ kind: "trick", who: "quartermaster", trick: TRICKS[0] });
  const u = choose(seq(0.9, 0.99, 0.99));
  expect(u).toMatchObject({ kind: "treat", who: "wizard", treat: TREATS[2] });
});

test("it never gives the same answer twice running", () => {
  // The first trick would be picked, but it was the last one, so the next one along is.
  expect(answerId(choose(seq(0.1, 0, 0), TRICKS[0].id))).toBe(TRICKS[1].id);
  expect(answerId(choose(seq(0.9, 0, 0), TREATS[0].id))).toBe(TREATS[1].id);
  for (let i = 0; i < 200; i++) {
    const last = answerId(choose());
    expect(answerId(choose(Math.random, last))).not.toBe(last);
  }
});

test("every trick and treat can come up", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) seen.add(answerId(choose()));
  expect(seen.size).toBe(TRICKS.length + TREATS.length);
});

test("a knock is answered the first time, then not again until the gap has passed", () => {
  expect(ready(1000, 0)).toBe(true);
  expect(ready(1000 + GAP_MS - 1, 1000)).toBe(false);
  expect(ready(1000 + GAP_MS, 1000)).toBe(true);
});

test("a trick puts its mark on the page and takes it off again by itself", () => {
  vi.useFakeTimers();
  const root = document.documentElement;
  playTrick("flip-logo");
  expect(root.dataset.trick).toBe("flip-logo");
  vi.advanceTimersByTime(TRICK_MS - 1);
  expect(root.dataset.trick).toBe("flip-logo");
  vi.advanceTimersByTime(1);
  expect(root.dataset.trick).toBeUndefined();
});

test("undoing a trick early takes its mark off at once, and leaves a later trick alone", () => {
  vi.useFakeTimers();
  const root = document.documentElement;
  const undo = playTrick("crooked");
  undo();
  expect(root.dataset.trick).toBeUndefined();
  const first = playTrick("repaint");
  playTrick("lights-out"); // a second trick before the first has gone
  first();                 // the first's undo (or its timer) doesn't cut the second short
  vi.advanceTimersByTime(TRICK_MS - 10);
  expect(root.dataset.trick).toBe("lights-out");
  vi.advanceTimersByTime(10);
  expect(root.dataset.trick).toBeUndefined();
});

test("a trick only ever touches its own mark on the page", () => {
  vi.useFakeTimers();
  const root = document.documentElement;
  const before = { ...root.dataset };
  const kept = JSON.stringify({ ...localStorage });
  playTrick("backwards-crew");
  vi.advanceTimersByTime(TRICK_MS);
  expect({ ...root.dataset }).toEqual(before);
  expect(JSON.stringify({ ...localStorage })).toBe(kept);
});

test("the line says who answered, and tells anyone who asked for less motion what would have happened", () => {
  const trick = choose(seq(0.1, 0, 0.99));
  expect(line(trick, "Scout")).toBe(`Trick! The Scout ${trick.kind === "trick" && trick.trick.did}. Just for a moment.`);
  expect(line({ kind: "trick", who: "scout", trick: TRICKS[1] }, "Scout", true)).toBe("Trick! The Scout would have written your greeting backwards, just for a moment.");
  expect(line({ kind: "treat", who: "scribe", treat: TREATS[0] }, "Scribe", true)).toBe("Treat! The Scribe handed out wrapped sweets.");
});

test("a treat's pieces fly mostly upwards, in turn through the crew's colours", () => {
  const ps = pieces(12, seq(0.5, 0.5, 0.5));
  expect(ps).toHaveLength(12);
  expect(ps.every((p) => p.dy < 0)).toBe(true);
  expect(ps.map((p) => p.colour).slice(0, 7)).toEqual([0, 1, 2, 3, 4, 5, 0]);
});
