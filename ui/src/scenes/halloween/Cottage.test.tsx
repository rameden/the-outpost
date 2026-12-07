// The crew at the spooks' candy cottage: six work at it while it goes up, passing sweets along, and
// the ghost chews at its bitten corner; they cheer when it's done and go, and spooks look out of its
// door and window; with less motion, nothing moves.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CottageCrew } from "./Cottage.tsx";
import { BITE, COTTAGE_COLUMNS, COTTAGE_ROWS } from "../../utils/cottage.ts";
import { xOf, yOf } from "../bits.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const at = { left: 200, bottom: 20, rows: COTTAGE_ROWS, side: -1 as const, ground: 24, still: false, peek: true, surface: () => 24, rand: () => 0.5 };
const cottage = (props: Partial<Parameters<typeof CottageCrew>[0]> = {}) =>
  <CottageCrew {...at} built={10} building {...props} />;
const spooks = () => [...document.querySelectorAll<HTMLElement>(".cottage-life .scene-visitor")];
const bubbles = () => [...document.querySelectorAll(".cottage-life .scene-bubble")].map((b) => b.textContent);

test("six spooks and the ghost work at it while it goes up, a sweet moving along them every other beat", () => {
  render(cottage());
  expect(spooks()).toHaveLength(7);
  expect(document.querySelector(".cottage-ladder")).not.toBeNull();
  expect(document.querySelector(".cottage-recipe")).not.toBeNull();
  expect(document.querySelectorAll(".cottage-sweet").length).toBeGreaterThan(4); // the heap they take from
  const lobs = () => document.querySelectorAll(".scene-lob").length;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) { seen.push(lobs()); pass(500); }
  expect(seen.every((n) => n === 2 || n === 3)).toBe(true);
}, 15_000);

test("the witch reads out the recipe, two stand on the row being laid, and the ghost hangs by the bitten corner", () => {
  render(cottage({ built: 20 }));
  expect(bubbles()).toHaveLength(1);
  const first = bubbles()[0];
  pass(500 * 6);
  expect(bubbles()[0]).not.toBe(first);
  const ys = spooks().map(yOf);
  expect(ys.filter((h) => h === 20 + 20 * 3)).toHaveLength(2); // two on top of the row up to
  expect(Math.min(...ys)).toBe(24); // the rest on the sweets
  const ghost = spooks().find((s) => xOf(s) === 200 + (BITE.column + 3) * 3)!;
  expect(yOf(ghost)).toBeGreaterThan(20 + BITE.row * 3); // floating, off the corner
});

test("on the side away from the middle, whichever it is", () => {
  const { rerender } = render(cottage({ side: -1 }));
  const xs = () => spooks().filter((s) => yOf(s) < 40).map(xOf); // the ones on the ground
  expect(Math.max(...xs())).toBeLessThan(200 + 180);
  expect(Math.min(...xs())).toBeGreaterThanOrEqual(200);
  rerender(cottage({ side: 1 }));
  expect(Math.max(...xs())).toBeLessThanOrEqual(200 + COTTAGE_COLUMNS * 3);
  expect(Math.min(...xs())).toBeGreaterThan(200 + 20);
});

test("when it's done they cheer for a few seconds and go", () => {
  const { rerender } = render(cottage({ built: COTTAGE_ROWS - 1 }));
  rerender(cottage({ built: COTTAGE_ROWS, building: false }));
  expect(spooks()).toHaveLength(7);
  pass(500);
  expect(bubbles()).toHaveLength(1);
  pass(5_000);
  expect(spooks()).toHaveLength(0);
});

test("spooks look out of its door and window once it's done, unless they're busy elsewhere", () => {
  const { rerender } = render(cottage({ built: COTTAGE_ROWS, building: false }));
  pass(1_000);
  const heads = () => document.querySelectorAll(".cottage-head").length;
  expect(heads()).toBe(1);
  rerender(cottage({ built: COTTAGE_ROWS, building: false, peek: false }));
  expect(heads()).toBe(0);
});

test("a cottage that was already there has no crew, and no cheering", () => {
  render(cottage({ built: COTTAGE_ROWS, building: false }));
  expect(spooks()).toHaveLength(0);
});

test("with less motion there are no spooks, at work or at the windows", () => {
  const { rerender } = render(cottage({ still: true }));
  pass(5_000);
  expect(spooks()).toHaveLength(0);
  rerender(cottage({ built: COTTAGE_ROWS, building: false, still: true }));
  pass(10_000);
  expect(spooks()).toHaveLength(0);
  expect(document.querySelectorAll(".cottage-head")).toHaveLength(0);
});
