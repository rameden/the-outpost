// The harvest barn's shape: a red barn end on, a gambrel roof, doors and a hayloft; where it goes, what
// it stands on (the ground, whatever leaves are lying), and when the critters build it.
import { expect, test } from "vitest";
import {
  BARN, BARN_COLUMNS, BARN_HOLDS, BARN_ROWS, BUILD, DOOR_LEAF, FLAG_COLUMN, ROOF, WALL_ROWS, WINDOWS, WINDOW_TALL,
  barnBase, barnSpot, roofRow, wantsBarn, workRun,
} from "./barn.ts";

const row = (r: number) => BARN[BARN_ROWS - 1 - r]; // counted up from its foot
const span = (r: number) => row(r).replace(/^\.+|\.+$/g, "").length; // how wide it is there

test("it's a grid of its own letters, as wide all the way up, with the ridge in the middle and nothing on the ground but the barn", () => {
  expect(BARN).toHaveLength(BARN_ROWS);
  expect(BARN.every((l) => l.length === BARN_COLUMNS)).toBe(true);
  expect(new Set(BARN.join(""))).toEqual(new Set([..."RpftrlDos."]));
  // Symmetrical but for the straw.
  expect(BARN.every((l) => l.replace(/s/g, "o") === [...l].reverse().join("").replace(/s/g, "o"))).toBe(true);
  expect(roofRow(BARN_ROWS, FLAG_COLUMN)).toBe(BARN_ROWS);
  // Its footing of stone, either side of the doors.
  expect(row(0)).toMatch(/^\.tf+t+D+t+D+t+f+t\.$/);
});

test("its walls stand straight and its roof is a gambrel: steep low down, shallow over the top, and edged in white", () => {
  for (let r = 0; r < WALL_ROWS; r++) expect(span(r)).toBe(BARN_COLUMNS - 2);
  expect(span(WALL_ROWS)).toBe(BARN_COLUMNS); // the eaves overhang
  const steps = Array.from({ length: BARN_ROWS - WALL_ROWS - 1 }, (_, k) => span(WALL_ROWS + k) - span(WALL_ROWS + k + 1));
  const low = steps.slice(0, 8), high = steps.slice(9);
  expect(Math.max(...low)).toBeLessThanOrEqual(2);
  expect(Math.min(...high)).toBeGreaterThanOrEqual(4);
  expect(row(BARN_ROWS - 1)).toMatch(/^\.+l+\.+$/); // lit along its ridge
  // White trim under the roof's edge all the way round, the corner boards white too.
  for (let r = WALL_ROWS; r < BARN_ROWS - 3; r++) expect(row(r)).toMatch(/^\.*[lr]+t/);
  for (let r = 1; r < WALL_ROWS; r++) expect([row(r)[1], row(r)[BARN_COLUMNS - 2]]).toEqual(["t", "t"]);
});

test("its doors and hayloft are where a critter can look out, and the doors have an X brace", () => {
  const [door, loft] = WINDOWS;
  for (let r = door.row; r < door.row + 12; r++) expect(row(r).slice(door.column, door.column + door.wide)).toMatch(/^[Dt]+$/);
  expect(row(door.row + 12).slice(door.column - 1, door.column + door.wide + 1)).toMatch(/^t+$/); // the frame's top
  for (let r = loft.row; r < loft.row + WINDOW_TALL; r++) expect(row(r).slice(loft.column, loft.column + loft.wide)).toMatch(/^[os]+$/);
  expect(row(loft.row)).toContain("s"); // straw in it
  expect(loft.row).toBeGreaterThan(door.row + 12);
  // A door by itself: as tall as the doorway, white corner to corner both ways.
  expect(DOOR_LEAF).toHaveLength(12);
  expect(DOOR_LEAF.every((l) => l.length === 8)).toBe(true);
  expect([DOOR_LEAF[0][0], DOOR_LEAF[0][7], DOOR_LEAF[11][0], DOOR_LEAF[11][7]]).toEqual(["t", "t", "t", "t"]);
  // The roof by itself: all that's over the walls.
  expect(ROOF).toEqual(BARN.slice(0, BARN_ROWS - WALL_ROWS));
});

test("it stands on the ground, however many leaves are lying or heaped under it, so nothing under it brings it down", () => {
  expect(barnBase([0, 0, 0], 0)).toBe(1);
  expect(barnBase([2, 9, 0, 2], 1)).toBe(1);
  expect(BARN_HOLDS).toBe(0);
  expect(barnBase([], 0)).toBeGreaterThanOrEqual(BARN_HOLDS);
});

test("it goes nearest the window's middle, clear of the Composer, or nowhere when there's no room", () => {
  const clear = Array<boolean>(400).fill(true);
  expect(barnSpot(clear, [])).toBe(Math.floor((400 - BARN_COLUMNS) / 2));
  const composer = clear.map((_, i) => i < 150 || i > 260);
  const at = barnSpot(composer, [])!;
  expect(at + BARN_COLUMNS <= 150 || at > 260).toBe(true);
  expect(barnSpot(Array<boolean>(BARN_COLUMNS - 1).fill(true), [])).toBeNull();
  expect(barnSpot(clear, [{ from: 0, to: 400 }])).toBeNull();
});

test("an idle camp's critters build it, the crew at work stop them; a row goes up every so often, and it comes round every five to ten minutes", () => {
  expect(wantsBarn(0, 0, 0, BUILD.quietMs)).toBe(true); // no leaves needed
  expect(wantsBarn(0, 1, 0, BUILD.quietMs - 1)).toBe(false);
  expect(wantsBarn(5, 1, 1, BUILD.quietMs)).toBe(false);
  expect(wantsBarn(BARN_ROWS, 1, 0, BUILD.quietMs)).toBe(false);
  expect(BUILD.rowMs * BARN_ROWS).toBe(40_000);
  expect(BUILD.everyMs).toEqual([300_000, 600_000]);
});

test("where a critter on it stands, and where the one at work walks on the row it's laying", () => {
  expect(roofRow(0, 10)).toBe(0);
  expect(roofRow(5, 10)).toBe(5);
  expect(roofRow(BARN_ROWS, 0)).toBe(WALL_ROWS + 2); // the eave
  expect(roofRow(BARN_ROWS, FLAG_COLUMN)).toBeGreaterThan(roofRow(BARN_ROWS, 10));
  expect(workRun(0)).toEqual({ from: 1, to: BARN_COLUMNS - 2 });
  const top = workRun(BARN_ROWS - 1);
  expect(top.to - top.from).toBeLessThan(10);
  expect((top.from + top.to) / 2).toBe(FLAG_COLUMN);
});
