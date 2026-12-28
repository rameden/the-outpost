// The crew at the elves' igloo camp: six work at it while it goes up, passing blocks along; they cheer
// when it's done and go; a flag flies, smoke rises, and elves look out; with less motion, nothing moves.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { IglooCrew } from "./Igloo.tsx";
import { IGLOO_ROWS, WINDOWS, walkOn, workRun } from "../../utils/igloo.ts";
import { xOf, yOf } from "../bits.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const at = { left: 200, bottom: 20, rows: IGLOO_ROWS, side: -1 as const, ground: 24, rand: () => 0.5 };
const igloo = (props: Partial<Parameters<typeof IglooCrew>[0]> = {}) =>
  <IglooCrew {...at} built={10} building {...props} />;
const elves = () => document.querySelectorAll(".snow-igloo-life .scene-visitor");
const bubbles = () => [...document.querySelectorAll(".snow-igloo-life .scene-bubble")].map((b) => b.textContent);

test("six elves work at it while it goes up, a block moving along them every other beat", () => {
  render(igloo());
  expect(elves()).toHaveLength(6);
  expect(document.querySelector(".igloo-ladder")).not.toBeNull();
  expect(document.querySelector(".igloo-plan")).not.toBeNull();
  expect(document.querySelectorAll(".igloo-cube").length).toBeGreaterThan(4); // the heap of blocks
  const lobs = () => document.querySelectorAll(".scene-lob").length;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) { seen.push(lobs()); pass(500); }
  expect(seen.every((n) => n === 2 || n === 3)).toBe(true); // blocks in the air, alternate links each beat
});

test("the foreman calls out directions, and the elves on top stand where the ring's being laid", () => {
  render(igloo({ built: 20 }));
  expect(bubbles()).toHaveLength(1);
  const first = bubbles()[0];
  pass(500 * 6);
  expect(bubbles()[0]).not.toBe(first); // another voice, another line
  const heights = [...elves()].map(yOf);
  expect(Math.max(...heights)).toBe(20 + 20 * 3); // two on top of the row up to
  expect(heights.filter((h) => h === 20 + 20 * 3)).toHaveLength(2);
  expect(Math.min(...heights)).toBe(24); // the foreman, cutter and passer on the snow
});

test("on the side away from the middle, whichever it is", () => {
  const { rerender } = render(igloo({ side: -1 }));
  const xs = () => [...elves()].map(xOf);
  expect(Math.min(...xs())).toBeGreaterThanOrEqual(200 - 20); // in front of the camp's left end
  rerender(igloo({ side: 1 }));
  expect(Math.max(...xs())).toBeLessThanOrEqual(200 + 71 * 3 + 20);
  expect(Math.min(...xs())).toBeGreaterThan(200 + 71 * 3 / 2 - 80);
});

test("it stands on the snow where it can be told how high it is", () => {
  render(igloo({ surface: () => 22, ground: 60, built: 3 }));
  const heights = [...elves()].map(yOf);
  expect(heights).toContain(22);
  expect(heights).not.toContain(60);
});

test("when it's done they cheer for a few seconds and go, the flag goes up and the stovepipe smokes", () => {
  const { rerender } = render(igloo({ built: IGLOO_ROWS - 1 }));
  expect(document.querySelector(".igloo-flag")).toBeNull();
  rerender(igloo({ built: IGLOO_ROWS, building: false }));
  expect(elves()).toHaveLength(6);
  pass(500);
  expect(bubbles()).toHaveLength(1);
  pass(5_000);
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".igloo-flag.flying")).toHaveLength(1);
  expect(document.querySelector(".igloo-smoke")).not.toBeNull();
});

test("an igloo that was already there has no crew, and no cheering", () => {
  render(igloo({ built: IGLOO_ROWS, building: false }));
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".igloo-flag")).toHaveLength(1);
});

test("elves look out of its doors and window once it's done, unless they're busy elsewhere", () => {
  const { rerender } = render(igloo({ built: IGLOO_ROWS, building: false }));
  pass(1_000);
  const heads = () => document.querySelectorAll(".igloo-head").length;
  expect(heads()).toBeGreaterThan(0);
  expect(heads()).toBeLessThanOrEqual(2);
  rerender(igloo({ built: IGLOO_ROWS, building: false, peek: false }));
  expect(heads()).toBe(0);
  expect(WINDOWS.length).toBeGreaterThan(2);
});

test("with less motion there are no elves and no smoke, and the flag hangs still", () => {
  const { rerender } = render(igloo({ still: true }));
  pass(5_000);
  expect(elves()).toHaveLength(0);
  rerender(igloo({ built: IGLOO_ROWS, building: false, still: true }));
  pass(10_000);
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".igloo-flag.flying")).toHaveLength(0);
  expect(document.querySelectorAll(".igloo-flag")).toHaveLength(1);
  expect(document.querySelector(".igloo-smoke")).toBeNull();
  expect(document.querySelectorAll(".igloo-head")).toHaveLength(0);
});

test("the one patting the roof carries on from where it was when a ring's laid", () => {
  const { rerender } = render(igloo({ built: 1 }));
  const patter = () => xOf(elves()[5]);
  let kept = 0;
  for (let built = 2; built < IGLOO_ROWS; built++) {
    pass(1500);
    const was = patter(), run = workRun(built - 1);
    rerender(igloo({ built }));
    const start = 200 + run.from * 3 + 14 + 30, far = 200 + (run.to + 1) * 3 - 14;
    if (far <= start) continue;
    expect(patter()).toBe(Math.min(far, Math.max(start, was)));   // moved only if the new ring ends short of it
    if (patter() === was) kept++;
  }
  expect(kept).toBeGreaterThan(5);
});

test("a walk along a ring turns back at its ends, and is brought inside one that's shorter", () => {
  expect(walkOn({ x: 10, way: 1 }, 18, 0, 100)).toEqual({ x: 28, way: 1 });
  expect(walkOn({ x: 90, way: 1 }, 18, 0, 100)).toEqual({ x: 92, way: -1 });
  expect(walkOn({ x: 10, way: -1 }, 18, 100, 0)).toEqual({ x: 8, way: 1 });
  expect(walkOn({ x: 90, way: 1 }, 0, 0, 60)).toEqual({ x: 60, way: 1 });
  expect(walkOn({ x: 90, way: 1 }, 18, 40, 40)).toEqual({ x: 40, way: 1 });   // no room
});
