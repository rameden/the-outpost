// The crew at the elves' snow castle: six work at it while it goes up, passing blocks along; they cheer
// when it's done and go; flags fly, and elves look out of its windows; with less motion, nothing moves.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CastleCrew } from "./Castle.tsx";
import { CASTLE_ROWS, TOWER_FLAGS, WINDOWS } from "../../utils/snowcastle.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const at = { left: 200, bottom: 20, rows: CASTLE_ROWS, side: -1 as const, ground: 24, rand: () => 0.5 };
const castle = (props: Partial<Parameters<typeof CastleCrew>[0]> = {}) =>
  <CastleCrew {...at} built={10} building {...props} />;
const elves = () => document.querySelectorAll(".snow-castle-life .scene-visitor");
const bubbles = () => [...document.querySelectorAll(".snow-castle-life .scene-bubble")].map((b) => b.textContent);

test("six elves work at it while it goes up, a block moving along them every other beat", () => {
  render(castle());
  expect(elves()).toHaveLength(6);
  expect(document.querySelector(".castle-ladder")).not.toBeNull();
  expect(document.querySelector(".castle-plan")).not.toBeNull();
  expect(document.querySelectorAll(".castle-cube").length).toBeGreaterThan(4); // the heap of blocks
  const lobs = () => document.querySelectorAll(".scene-lob").length;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) { seen.push(lobs()); pass(500); }
  expect(seen.every((n) => n === 2 || n === 3)).toBe(true); // blocks in the air, alternate links each beat
});

test("the foreman calls out directions, and the elves on top stand where the row's being laid", () => {
  render(castle({ built: 20 }));
  expect(bubbles()).toHaveLength(1);
  const first = bubbles()[0];
  pass(500 * 6);
  expect(bubbles()[0]).not.toBe(first); // another voice, another line
  const heights = [...elves()].map((e) => parseFloat((e as HTMLElement).style.bottom));
  expect(Math.max(...heights)).toBe(20 + 20 * 3); // two on top of the row up to
  expect(heights.filter((h) => h === 20 + 20 * 3)).toHaveLength(2);
  expect(Math.min(...heights)).toBe(24); // the foreman, cutter and passer on the snow
});

test("on the side away from the middle, whichever it is", () => {
  const { rerender } = render(castle({ side: -1 }));
  const xs = () => [...elves()].map((e) => parseFloat((e as HTMLElement).style.left));
  expect(Math.min(...xs())).toBeGreaterThanOrEqual(200 - 20); // in front of the castle's left end
  rerender(castle({ side: 1 }));
  expect(Math.max(...xs())).toBeLessThanOrEqual(200 + 71 * 3 + 20);
  expect(Math.min(...xs())).toBeGreaterThan(200 + 71 * 3 / 2 - 80);
});

test("it stands on the snow where it can be told how high it is", () => {
  render(castle({ surface: () => 22, ground: 60, built: 3 }));
  const heights = [...elves()].map((e) => parseFloat((e as HTMLElement).style.bottom));
  expect(heights).toContain(22);
  expect(heights).not.toContain(60);
});

test("when it's done they cheer for a few seconds and go, and the flags go up", () => {
  const { rerender } = render(castle({ built: CASTLE_ROWS - 1 }));
  expect(document.querySelector(".castle-flag")).toBeNull();
  rerender(castle({ built: CASTLE_ROWS, building: false }));
  expect(elves()).toHaveLength(6);
  pass(500);
  expect(bubbles()).toHaveLength(1);
  pass(5_000);
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".castle-flag.flying")).toHaveLength(1 + TOWER_FLAGS.length);
});

test("a castle that was already there has no crew, and no cheering", () => {
  render(castle({ built: CASTLE_ROWS, building: false }));
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".castle-flag")).toHaveLength(3);
});

test("elves look out of its windows once it's done, unless they're busy elsewhere", () => {
  const { rerender } = render(castle({ built: CASTLE_ROWS, building: false }));
  pass(1_000);
  const heads = () => document.querySelectorAll(".castle-head").length;
  expect(heads()).toBeGreaterThan(0);
  expect(heads()).toBeLessThanOrEqual(2);
  rerender(castle({ built: CASTLE_ROWS, building: false, peek: false }));
  expect(heads()).toBe(0);
  expect(WINDOWS.length).toBeGreaterThan(2);
});

test("with less motion there are no elves, and the flags hang still", () => {
  const { rerender } = render(castle({ still: true }));
  pass(5_000);
  expect(elves()).toHaveLength(0);
  rerender(castle({ built: CASTLE_ROWS, building: false, still: true }));
  pass(10_000);
  expect(elves()).toHaveLength(0);
  expect(document.querySelectorAll(".castle-flag.flying")).toHaveLength(0);
  expect(document.querySelectorAll(".castle-flag")).toHaveLength(3);
  expect(document.querySelectorAll(".castle-head")).toHaveLength(0);
});
