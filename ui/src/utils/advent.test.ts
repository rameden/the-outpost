// Winter's advent calendar: which day's things are up on a date, and where one goes.
import { expect, test } from "vitest";
import { ADVENT, adventFor, adventToday, dayKey, placeOn } from "./advent.ts";

const on = (month: number, day: number, year = 2026) => new Date(year, month - 1, day, 12);
const days = (d: Date) => adventFor(d).map((a) => a.day);

test("there's one thing for each day from 12/01 to 12/24, each with a place of its own", () => {
  expect(ADVENT.map((a) => a.day)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
  expect(new Set(ADVENT.map((a) => a.id)).size).toBe(24);
  expect(new Set(ADVENT.map((a) => JSON.stringify(a.place))).size).toBe(24);
});

test("in December, every day's thing so far is up, and no more than 24", () => {
  expect(days(on(12, 1))).toEqual([1]);
  expect(days(on(12, 7))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(days(on(12, 24))).toHaveLength(24);
  expect(days(on(12, 31))).toHaveLength(24);
});

test("it goes by the date alone: early and late on the same day give the same things", () => {
  expect(adventFor(new Date(2026, 11, 9, 0, 0, 1))).toEqual(adventFor(new Date(2026, 11, 9, 23, 59, 59)));
});

test("all of them stay to the end of Winter, and none are up the rest of the year", () => {
  expect(days(on(1, 1, 2027))).toHaveLength(24);
  expect(days(on(1, 6, 2027))).toHaveLength(24);
  expect(days(on(1, 7, 2027))).toEqual([]);
  expect(days(on(11, 30))).toEqual([]);
  expect(days(on(7, 4))).toEqual([]);
});

test("today's new thing is the day's own, and there's none before the 1st or after the 24th", () => {
  expect(adventToday(on(12, 1))?.id).toBe("wreath");
  expect(adventToday(on(12, 24))?.day).toBe(24);
  expect(adventToday(on(12, 25))).toBeNull();
  expect(adventToday(on(11, 30))).toBeNull();
  expect(adventToday(on(1, 3, 2027))).toBeNull();
});

test("the day's key goes year, month, day, padded", () => {
  expect(dayKey(on(12, 5))).toBe("2026-12-05");
});

test("a thing goes along a bar's long side, or at a spot on its part moved by its offset", () => {
  const bar = { x: 0, y: 700, width: 1000, height: 30 };
  expect(placeOn(bar, { at: "x", along: 0.25 })).toEqual({ left: 250, top: 715, centred: true });
  const rail = { x: 990, y: 200, width: 30, height: 500 };
  expect(placeOn(rail, { at: "x", along: 0.5 })).toEqual({ left: 1005, top: 450, centred: true });
  const box = { x: 300, y: 600, width: 600, height: 100 };
  expect(placeOn(box, { at: "x", corner: [1, 0], dx: -34, dy: -12 })).toEqual({ left: 866, top: 588, centred: false });
  expect(placeOn(box, { at: "x", corner: [0, 1] })).toEqual({ left: 300, top: 700, centred: false });
});
