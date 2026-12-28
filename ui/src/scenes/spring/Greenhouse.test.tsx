// The crew at the bunnies' greenhouse: six raise it while it goes up, passing panes along and the bee
// flying them up; they cheer when it's done and go; then a bunny waters by it and the bee buzzes
// about; with less motion, nobody's there.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GreenhouseCrew, walkOn } from "./Greenhouse.tsx";
import { GREENHOUSE_COLUMNS, GREENHOUSE_ROWS } from "../../utils/greenhouse.ts";
import { xOf, yOf } from "../bits.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const at = { left: 200, bottom: 20, rows: GREENHOUSE_ROWS, side: -1 as const, ground: 24, rand: () => 0.5, surface: () => 24 };
const greenhouse = (props: Partial<Parameters<typeof GreenhouseCrew>[0]> = {}) => <GreenhouseCrew {...at} built={10} building {...props} />;
const crew = () => document.querySelectorAll(".gh-life .gh-hand");
const bubbles = () => [...document.querySelectorAll(".gh-life .scene-bubble")].map((b) => b.textContent);

test("six raise it while it goes up, a pane moving along them every other beat", () => {
  render(greenhouse());
  expect(crew()).toHaveLength(6);
  expect(document.querySelector(".gh-ladder")).not.toBeNull();
  expect(document.querySelector(".gh-plan")).not.toBeNull();
  expect(document.querySelectorAll(".gh-crate .gh-pane")).toHaveLength(3);
  const lobs = () => document.querySelectorAll(".scene-lob .gh-pane").length;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) { seen.push(lobs()); pass(500); }
  expect(seen.every((n) => n === 2)).toBe(true); // panes in the air, alternate links each beat
});

test("the duckling calls out directions; the fitter stands on the row being laid and the bee flies over it", () => {
  render(greenhouse({ built: 12 }));
  expect(bubbles()).toHaveLength(1);
  const first = bubbles()[0];
  pass(500 * 6);
  expect(bubbles()[0]).not.toBe(first);
  const heights = [...crew()].map(yOf).sort((a, b) => a - b);
  expect(heights.at(-1)).toBe(20 + 12 * 3 + 16); // the bee
  expect(heights.at(-2)).toBe(20 + 12 * 3);      // the fitter
  expect(heights.filter((h) => h === 24)).toHaveLength(3); // the duckling, the glazier and the passer on the petals
});

test("they work in front of it from the end away from the window's middle, whichever it is", () => {
  const wide = GREENHOUSE_COLUMNS * 3, middle = 200 + wide / 2;
  render(greenhouse({ side: -1 }));
  const xs = () => [...crew()].map(xOf);
  expect(Math.min(...xs())).toBeGreaterThanOrEqual(200 - 20); // from its left end in
  expect(xs().filter((x) => x < middle).length).toBeGreaterThanOrEqual(4);
  cleanup();
  render(greenhouse({ side: 1 }));
  expect(Math.max(...xs())).toBeLessThanOrEqual(200 + wide + 20);
  expect(xs().filter((x) => x > middle).length).toBeGreaterThanOrEqual(4);
});

test("when it's done they cheer a while and go; then a bunny waters by it and the bee buzzes about over it", () => {
  const { rerender } = render(greenhouse({ built: GREENHOUSE_ROWS - 1 }));
  rerender(greenhouse({ built: GREENHOUSE_ROWS, building: false }));
  expect(crew()).toHaveLength(6);
  expect(document.querySelectorAll(".gh-life .scene-visitor-body.hop").length).toBeGreaterThan(0);
  expect(document.querySelector(".gh-waterer")).toBeNull();
  pass(5_000);
  expect(crew()).toHaveLength(0);
  const waterer = document.querySelector(".gh-waterer")!;
  expect(waterer.querySelectorAll(".gh-can b")).toHaveLength(3); // drops from its spout
  expect(xOf(waterer)).toBeLessThan(200); // at its outward end
  expect(document.querySelector(".gh-bee-about .scene-visitor")).not.toBeNull();
  const x = xOf(waterer);
  pass(3_000);
  expect(xOf(document.querySelector(".gh-waterer")!)).not.toBe(x); // it shuffles along
});

test("standing on a reload there's no cheering; while something else is on there's nobody tending it", () => {
  const { rerender } = render(greenhouse({ built: GREENHOUSE_ROWS, building: false }));
  expect(crew()).toHaveLength(0);
  expect(document.querySelector(".gh-waterer")).not.toBeNull();
  rerender(greenhouse({ built: GREENHOUSE_ROWS, building: false, peek: false }));
  expect(document.querySelector(".gh-waterer, .gh-bee-about")).toBeNull();
});

test("with less motion nobody's about it at all, building or built", () => {
  const { rerender } = render(greenhouse({ still: true }));
  expect(document.querySelector(".gh-life")!.children).toHaveLength(0);
  rerender(greenhouse({ still: true, built: GREENHOUSE_ROWS, building: false }));
  expect(document.querySelector(".gh-life")!.children).toHaveLength(0);
});

test("a row laid doesn't move the fitter along or turn it round, and on a row too short to walk it stays put", () => {
  const { rerender } = render(greenhouse({ built: 4 }));
  const fitter = () => [...crew()].sort((a, b) => yOf(b) - yOf(a))[1]; // (the bee's over it)
  for (let built = 4; built < GREENHOUSE_ROWS - 1; built++) {
    pass(500);
    const was = xOf(fitter());
    rerender(greenhouse({ built: built + 1 }));
    expect(Math.abs(xOf(fitter()) - was), `row ${built + 1}`).toBeLessThanOrEqual(12); // (no further than the new row's end has come in)
  }
  expect(walkOn({ at: 30, way: 1, tick: 0 }, 1, 18, 0, 90)).toEqual({ at: 48, way: 1, tick: 1 });
  expect(walkOn({ at: 80, way: 1, tick: 0 }, 1, 18, 0, 90)).toEqual({ at: 90, way: -1, tick: 1 });
  expect(walkOn({ at: 80, way: 1, tick: 3 }, 3, 18, 0, 60)).toEqual({ at: 60, way: 1, tick: 3 }); // a shorter row
  expect(walkOn({ at: 30, way: 1, tick: 0 }, 5, 18, 30, 30)).toEqual({ at: 30, way: 1, tick: 5 });
});
