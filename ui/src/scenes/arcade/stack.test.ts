import { expect, test } from "vitest";
import { textPixels, textWidth } from "./font.ts";
import {
  CELL, DEAD, HIGH, KINDS, MIN_WELL, ROWS, TURNS, WELL, clearRows, empty, fits, fullRows, heights, isEmpty, junk,
  landing, lock, plan, points, slots, tempo, toppedOut,
} from "./stack.ts";

// A steady roll, for the same answer every time.
const seeded = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

test("seven pieces of four blocks each, with only their different turns: one for the O, two for the I, S and Z, four for the rest", () => {
  expect(TURNS).toHaveLength(7);
  for (const turns of TURNS) for (const blocks of turns) expect(blocks).toHaveLength(4);
  const counts = Object.fromEntries(KINDS.map((k, i) => [k, TURNS[i].length]));
  expect(counts).toEqual({ I: 2, O: 1, T: 4, S: 2, Z: 2, J: 4, L: 4 });
});

test("the bottom of the window is cut into wells WELL wide, side by side, and none goes under the Composer", () => {
  // 900px: 100 blocks; the Composer's box over 300 to 600, its bottom 20px up.
  const s = slots(900, [{ left: 300, right: 600, above: 20 }], [], 160);
  expect(s.length).toBeGreaterThan(0);
  for (const w of s) {
    expect(w.width).toBeGreaterThanOrEqual(MIN_WELL);
    const x0 = w.col * CELL, x1 = (w.col + w.width) * CELL;
    expect(x1 <= 300 - CELL || x0 >= 600 + CELL).toBe(true);
  }
  // Side by side within a run: each starts where the one before it ended.
  const left = s.filter((w) => w.col * CELL < 300);
  left.slice(1).forEach((w, i) => expect(w.col).toBe(left[i].col + left[i].width));
  expect(left[0].width).toBe(WELL);
});

test("a box that sits high above the stack is no bar to it, and wells stand on a rail along the bottom", () => {
  const all = slots(450, [{ left: 0, right: 450, above: 400 }], [{ left: 0, right: 200, top: 24 }], 160);
  expect(all.map((w) => w.width).reduce((a, b) => a + b, 0)).toBe(50);
  expect(all[0].floor).toBe(24);
  expect(all[all.length - 1].floor).toBe(0);
});

test("what's left over at the end of a run makes a narrow well of its own, or widens the last one", () => {
  expect(slots(CELL * 25, [], [], 100).map((w) => w.width)).toEqual([10, 10, 5]);
  expect(slots(CELL * 22, [], [], 100).map((w) => w.width)).toEqual([10, 12]);
  expect(slots(CELL * 3, [], [], 100)).toEqual([]);
});

test("a full row goes, and the rows over it come down", () => {
  const g = empty(4);
  g[0] = [1, 1, 1, 1];
  g[1] = [2, 0, 0, 0];
  g[2] = [3, 3, 3, 3];
  g[3] = [0, 4, 0, 0];
  expect(fullRows(g)).toEqual([0, 2]);
  clearRows(g, [0, 2]);
  expect(g[0]).toEqual([2, 0, 0, 0]);
  expect(g[1]).toEqual([0, 4, 0, 0]);
  expect(g).toHaveLength(HIGH);
  expect(heights(g)).toEqual([1, 2, 0, 0]);
});

test("a piece lands on the first thing under it, and can't go through a wall or a block", () => {
  const g = empty(5);
  g[2][1] = 1;
  const I = TURNS[KINDS.indexOf("I")];
  const upright = I.find((b) => b.every(([c]) => c === 0))!;
  expect(landing(g, upright, 1, 10)).toBe(3);
  expect(landing(g, upright, 0, 10)).toBe(0);
  expect(fits(g, I[0], 2, 0)).toBe(false); // four across from column 2 is past the wall
  lock(g, upright, 0, 0, 1);
  expect(heights(g)).toEqual([4, 3, 0, 0, 0]);
});

test("the player takes the clear when there's one to take", () => {
  // A row with one gap at the right: an upright I clears it.
  const g = empty(10);
  for (let c = 0; c < 9; c++) g[0][c] = 2;
  const move = plan(g, KINDS.indexOf("I"), seeded(), 0);
  expect(move?.lines).toBe(1);
  expect(move?.x).toBe(9);
});

test("a well stacked past its rows is game over; junk to start with never fills a row or tops it out", () => {
  const g = empty(6);
  g[ROWS][0] = 1;
  expect(toppedOut(g)).toBe(true);
  const roll = seeded(7);
  for (let i = 0; i < 50; i++) {
    const j = junk(10, 3, roll);
    expect(fullRows(j)).toEqual([]);
    expect(toppedOut(j)).toBe(false);
    expect(isEmpty(j)).toBe(false);
    expect(j.flat().every((v) => v >= 0 && v < DEAD)).toBe(true);
  }
});

test("left to play by itself it keeps going a long while, clearing rows as it goes", () => {
  const g = empty(10), roll = seeded(3);
  let lines = 0, pieces = 0;
  for (; pieces < 400 && !toppedOut(g); pieces++) {
    const kind = Math.floor(roll() * 7);
    const m = plan(g, kind, roll);
    if (!m) break;
    const blocks = TURNS[kind][m.turn];
    lock(g, blocks, m.x, landing(g, blocks, m.x, HIGH - 4), kind + 1);
    const full = fullRows(g);
    lines += full.length;
    clearRows(g, full);
  }
  expect(pieces).toBeGreaterThan(60);
  expect(lines).toBeGreaterThan(20);
});

test("points as the old games count them, more at a higher level; the crew at work turn the level up", () => {
  expect([1, 2, 3, 4].map((n) => points(n, 1))).toEqual([100, 300, 500, 800]);
  expect(points(4, 3)).toBe(2400);
  const idle = tempo(0), busy = tempo(2);
  expect(idle.level).toBe(1);
  expect(busy.level).toBe(3);
  expect(busy.fallMs).toBeLessThan(idle.fallMs);
  expect(busy.most).toBeGreaterThan(idle.most);
  expect(tempo(99)).toEqual(tempo(3));
});

test("the lettering: three pixels a letter and one between, and anything it hasn't got is a space", () => {
  expect(textWidth("GAME OVER")).toBe(9 * 4 - 1);
  expect(textPixels("I")).toHaveLength(3 + 1 + 1 + 1 + 3);
  expect(textPixels("~")).toEqual([]);
  expect(textPixels("a")).toEqual(textPixels("A"));
});
