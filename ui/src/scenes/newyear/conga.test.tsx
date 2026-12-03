// The conga: it needs a window it can cross and a couple of clear places for stragglers; when it
// runs the line comes in, picks the stragglers up one at a time, follows the drift up and down,
// leaves, and stops its clock when it's taken away.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Stage } from "../scene.ts";
import { CONGA, places } from "./conga.tsx";
import { xOf, yOf } from "../bits.fixtures.ts";

const COLUMNS = 400;
function fakeStage(over: Partial<Stage> = {}): Stage {
  const drift = Array<number>(COLUMNS).fill(4);
  return {
    width: COLUMNS * 3, columns: COLUMNS, drift, caps: drift, clear: Array<boolean>(COLUMNS).fill(true),
    surface: (x) => (drift[Math.round(x / 3)] ?? 0) * 3, build: null, forts: [], rand: () => 0.5, ...over,
  };
}
const doing = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn(), done: vi.fn() });
const lefts = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>(".scene-visitor")].map(xOf);

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("needs a window to cross and a couple of clear places to wait", () => {
  expect(CONGA.can(fakeStage())).toBe(true);
  expect(CONGA.can(fakeStage({ columns: 150, drift: Array<number>(150).fill(4), clear: Array<boolean>(150).fill(true), width: 450 }))).toBe(false);
  expect(CONGA.can(fakeStage({ clear: Array<boolean>(COLUMNS).fill(false) }))).toBe(false);
  // Clear only in one spot: room for just one straggler.
  expect(CONGA.can(fakeStage({ clear: Array.from({ length: COLUMNS }, (_, i) => i > 100 && i < 130) }))).toBe(false);
});

test("stragglers wait on clear confetti, apart, off the barricades, in the order the line gets to them", () => {
  const clear = Array.from({ length: COLUMNS }, (_, i) => i < 150 || i > 250); // the Composer's in the middle
  const forts = [{ left: 100, right: 160, faces: 1 as const, top: 30 }];
  const stage = fakeStage({ clear, forts });
  const right = places(stage, stage.rand, 1), left = places(stage, stage.rand, -1);
  expect(right.length).toBeGreaterThanOrEqual(2);
  expect(right.length).toBeLessThanOrEqual(5);
  for (const x of right) {
    expect(x > 450 - 24 && x < 750 + 24).toBe(false);          // not under the Composer
    expect(x > 100 - 30 && x < 160 + 30).toBe(false);          // not in a barricade
  }
  for (let i = 1; i < right.length; i++) expect(right[i] - right[i - 1]).toBeGreaterThanOrEqual(150);
  expect(left).toEqual([...right].sort((a, b) => b - a));
});

test("comes in, picks stragglers up, rises and falls with the drift, crosses and ends", () => {
  const d = doing();
  const drift = Array.from({ length: COLUMNS }, (_, i) => 4 + (i % 40 < 20 ? 0 : 10));   // mounds
  const stage = fakeStage({ drift, surface: (x) => (drift[Math.round(x / 3)] ?? 0) * 3 });
  const { container, unmount } = render(<CONGA.View stage={stage} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(1500); });
  const early = container.querySelectorAll(".scene-visitor").length;
  expect(early).toBeGreaterThanOrEqual(2);
  // Someone at the back is out of step.
  expect(container.querySelectorAll(".cg-off")).toHaveLength(1);
  // The line goes over the mounds: not all at one height.
  act(() => { vi.advanceTimersByTime(4000); });
  const heights = new Set([...container.querySelectorAll<HTMLElement>(".scene-visitor")].map(yOf));
  expect(heights.size).toBeGreaterThan(1);
  // It never stops: the head's somewhere new every time we look.
  const was = lefts(container);
  act(() => { vi.advanceTimersByTime(500); });
  expect(lefts(container)).not.toEqual(was);
  // And it picks up stragglers on the way (more are in it than came in).
  act(() => { vi.advanceTimersByTime(4000); });
  const members = container.querySelectorAll(".cg-kick").length;
  expect(members).toBeGreaterThan(2);
  expect(d.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(20_000); });
  expect(d.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("taken away early, nothing is left waiting", () => {
  const d = doing();
  const { unmount } = render(<CONGA.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(3000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(40_000); });
  expect(d.done).not.toHaveBeenCalled();
});
