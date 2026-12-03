// The party stage's shape: whole and the right size, with its year in bulbs, openings the dwarves can
// look out of, a rocket on top, and where it goes.
import { expect, test } from "vitest";
import { CASTLE_COLUMNS } from "./snowcastle.ts";
import {
  BUILD, FLAG_COLUMN, ROCKET_ROWS, STAGE_COLUMNS, STAGE_ROWS, TOWER_TOP, WINDOWS, WINDOW_TALL, alongPath, chaseOrder, rowSpan, stageOf, stageRoof, wantsStage, workRun,
} from "./newyearstage.ts";

const { shape, bulbs } = stageOf("2027");

test("it's as big as the snow castle, so the castle's helpers place it", () => {
  expect(STAGE_COLUMNS).toBe(CASTLE_COLUMNS);
  expect(shape).toHaveLength(STAGE_ROWS);
  expect(shape.every((row) => row.length === STAGE_COLUMNS)).toBe(true);
  expect(BUILD.rowMs * STAGE_ROWS).toBe(60_000);
});

test("it starts building sooner than Winter's castle does", () => {
  expect(BUILD.quietMs).toBeLessThan(20_000);
  expect(wantsStage(0, 4, 0, 8_000)).toBe(true);
  expect(wantsStage(0, 4, 0, 7_000)).toBe(false);
  expect(wantsStage(0, 4, 1, 9_000)).toBe(false);
  expect(wantsStage(0, 1, 0, 9_000)).toBe(false);
  expect(wantsStage(STAGE_ROWS, 4, 0, 9_000)).toBe(false);
});

test("the year is in bulbs, a digit at a time, and the rocket stands in the middle on top", () => {
  const year = bulbs.filter((b) => b.year);
  expect(year.length).toBeGreaterThan(30);
  const spread = (y: string) => stageOf(y).bulbs.filter((b) => b.year).map((b) => `${b.column},${b.row}`).join(" ");
  expect(spread("2027")).not.toBe(spread("2028"));
  expect(new Set(year.map((b) => b.size))).toEqual(new Set([2]));
  // each bulb is drawn in the shape
  for (const b of bulbs) expect(shape[STAGE_ROWS - 1 - b.row][b.column]).toBe("u");
  const top = shape[0];
  expect(top[FLAG_COLUMN]).toBe("R");
  expect(top.replaceAll(".", "").length).toBe(1);
  expect(stageRoof(shape, STAGE_ROWS, FLAG_COLUMN)).toBe(STAGE_ROWS);
  expect(stageRoof(shape, STAGE_ROWS, 0)).toBe(TOWER_TOP);
  expect(TOWER_TOP + ROCKET_ROWS).toBe(STAGE_ROWS);
});

test("each opening is cut into the shape, and fits a dwarf's head", () => {
  for (const w of WINDOWS) {
    expect(w.wide).toBeGreaterThanOrEqual(9);
    for (let r = w.row; r < w.row + WINDOW_TALL; r++) expect(shape[STAGE_ROWS - 1 - r].slice(w.column, w.column + w.wide)).toBe("o".repeat(w.wide));
  }
});

test("roofRow and the rows' spans follow what's built", () => {
  expect(stageRoof(shape, 10, 5)).toBe(10);
  expect(stageRoof(shape, 0, 5)).toBe(0);
  expect(rowSpan(shape, 3)).toEqual({ from: 0, to: STAGE_COLUMNS - 1 });
  expect(rowSpan(shape, STAGE_ROWS - 1)).toEqual({ from: FLAG_COLUMN, to: FLAG_COLUMN });
  expect(workRun(shape, 3)).toEqual({ from: 0, to: STAGE_COLUMNS - 1 });
});

test("the bulbs light left to right", () => {
  const order = chaseOrder(bulbs);
  expect(order).toHaveLength(bulbs.length);
  expect(order.every((b, i) => i === 0 || b.column >= order[i - 1].column)).toBe(true);
});

test("a spark's place along a fuse", () => {
  const path: [number, number][] = [[0, 0], [0, 10], [10, 10]];
  expect(alongPath(path, 0)).toMatchObject({ x: 0, y: 0, length: 20 });
  expect(alongPath(path, 0.25)).toMatchObject({ x: 0, y: 5, burnt: 5 });
  expect(alongPath(path, 0.75)).toMatchObject({ x: 5, y: 10 });
  expect(alongPath(path, 2)).toMatchObject({ x: 10, y: 10 });
});
