// The bloom: only on a finished greenhouse; the bunnies come over from the window's middle and water
// it, everything inside blooms and shoots up through the roof, the panes fall away, the flowers burst
// into petals that stay in the drift, they cheer, and it ends itself. It's how the greenhouse comes down.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BuildAt, Doing, Stage } from "../scene.ts";
import { BEATS, BLOOM, layout, planOf, rowsAt } from "./bloom.tsx";
import { EAVES_ROW, GREENHOUSE_ROWS, POTS } from "../../utils/greenhouse.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;
const said = () => document.body.textContent ?? "";

// A finished greenhouse 153 px wide at 500, on petals 9 px deep.
function greenhouseAt(over: Partial<BuildAt> = {}): BuildAt {
  return {
    left: 500, right: 653, foot: 6, top: 6 + GREENHOUSE_ROWS * 3, built: GREENHOUSE_ROWS, rows: GREENHOUSE_ROWS, done: true, age: 3, side: -1,
    windows: [{ x: 509, y: 27, w: 15, h: 21 }], roof: () => 99, flag: { x: 575, y: 99 }, ...over,
  };
}
const stageWith = (build: BuildAt | null): Stage => ({
  width: 1280, columns: 427, drift: [], caps: [], clear: Array<boolean>(427).fill(true), surface: () => 9, build, forts: [], rand: () => 0.5,
});

test("it's the greenhouse's ending, and can happen only once it's finished", () => {
  expect(BLOOM.ending).toBe(true);
  expect(BLOOM.can(stageWith(null))).toBe(false);
  expect(BLOOM.can(stageWith(greenhouseAt({ done: false })))).toBe(false);
  expect(BLOOM.can(stageWith(greenhouseAt()))).toBe(true);
  expect(BEATS.END * 500).toBeLessThanOrEqual(BLOOM.ms);
});

test("the bunnies come from the side facing the window's middle, and a plant shoots up from every pot, through the roof", () => {
  const stage = stageWith(greenhouseAt({ side: -1 })); // its outward side's its left, so the middle's to its right
  const p = planOf(stage)!;
  expect(p.from).toBe(1);
  expect(p.start).toBeGreaterThan(p.right);
  expect(p.pots).toHaveLength(POTS.length);
  expect(p.pots.every((pot) => pot.x > p.left && pot.x < p.right && pot.y + pot.tall > p.top)).toBe(true);
  const at = (t: number) => layout(t, p, stage.surface);
  expect(at(0).bunnies.filter((b) => b.who !== "bee").every((b) => b.x > p.right && b.faces === -1)).toBe(true);
  expect(at(5).bunnies.find((b) => b.who === "waterer")!.can).toBe(true);
  expect([at(BEATS.OPEN - 1).flowers, at(BEATS.OPEN).flowers]).toEqual([false, true]);
  expect(at(BEATS.OPEN).grown).toBe(0);
  expect(at(BEATS.BURST - 1).grown).toBe(1);
  expect(at(BEATS.BURST).flowers).toBe(false);
  expect(planOf(stageWith(greenhouseAt({ side: 1 })))!.from).toBe(-1);
});

test("it comes down from the roof: pushed off, then the panes down to the pots, then the rest at the burst", () => {
  const p = planOf(stageWith(greenhouseAt()))!;
  expect(rowsAt(BEATS.PUSH - 1, p)).toBe(GREENHOUSE_ROWS);
  expect(rowsAt(BEATS.PUSH + 1, p)).toBe(EAVES_ROW + 1);
  expect(rowsAt(BEATS.FALL + BEATS.FALL_BEATS - 1, p)).toBe(BEATS.LEFT);
  expect(rowsAt(BEATS.BURST - 1, p)).toBe(BEATS.LEFT);
  expect(rowsAt(BEATS.BURST, p)).toBe(0);
  for (let t = 1; t < BEATS.END; t++) expect(rowsAt(t, p)).toBeLessThanOrEqual(rowsAt(t - 1, p));
});

test("it blooms, takes the greenhouse down a few rows at a time, leaves petals, and they cheer", () => {
  const doing = doingOf();
  render(<BLOOM.View stage={stageWith(greenhouseAt())} doing={doing} rand={() => 0.5} />);
  expect(document.querySelectorAll(".scene-visitor")).toHaveLength(5);
  beats(2);
  expect(said()).toContain("Watering time!");
  beats(BEATS.OPEN - 2);
  expect(document.querySelectorAll(".gh-flower")).toHaveLength(POTS.length);
  expect(doing.build).not.toHaveBeenCalled();
  beats(BEATS.BURST - BEATS.OPEN);
  expect(document.querySelectorAll(".gh-flower")).toHaveLength(0);
  expect(document.querySelectorAll(".gh-petal").length).toBeGreaterThan(20);
  const rows = doing.build.mock.calls.map(([n]) => n);
  expect(rows.length).toBeGreaterThan(3);
  expect(rows).toEqual([...rows].sort((a, b) => b - a));
  expect(rows.at(-1)).toBe(0);
  beats(1);
  expect(doing.pile).toHaveBeenCalledTimes(1);
  expect(doing.pile.mock.calls[0][2]).toBe(BEATS.HEAP);
  beats(BEATS.CHEER - BEATS.BURST);
  expect(document.querySelectorAll(".scene-visitor-body.hop").length).toBeGreaterThanOrEqual(4);
  expect(doing.done).not.toHaveBeenCalled();
  beats(BEATS.END - BEATS.CHEER);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("with no finished greenhouse it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  render(<BLOOM.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
  cleanup();
  const later = doingOf();
  const { unmount } = render(<BLOOM.View stage={stageWith(greenhouseAt())} doing={later} rand={() => 0.5} />);
  unmount();
  beats(BEATS.END + 4);
  expect(later.build).not.toHaveBeenCalled();
  expect(later.done).not.toHaveBeenCalled();
});
