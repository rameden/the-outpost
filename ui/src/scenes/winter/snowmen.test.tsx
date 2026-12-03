// The snowman contest: it needs a flat, clear stretch with snow on it, and when it runs two snowmen
// get built, judged, and one loses its head, all on timers that stop when it's taken away.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Stage } from "../scene.ts";
import { findSpot } from "../script.ts";
import { SNOWMEN } from "./snowmen.tsx";

const COLUMNS = 400;
function fakeStage(over: Partial<Stage> = {}): Stage {
  const drift = Array<number>(COLUMNS).fill(4);
  return {
    width: COLUMNS * 3, columns: COLUMNS, drift, caps: drift, clear: Array<boolean>(COLUMNS).fill(true),
    surface: (x) => (drift[Math.round(x / 3)] ?? 0) * 3, build: null, forts: [], rand: () => 0.5, ...over,
  };
}
const doing = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn(), done: vi.fn() });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("needs a wide, clear, level stretch with snow on it", () => {
  expect(SNOWMEN.can(fakeStage())).toBe(true);
  expect(SNOWMEN.can(fakeStage({ clear: Array<boolean>(COLUMNS).fill(false) }))).toBe(false);
  expect(SNOWMEN.can(fakeStage({ drift: Array<number>(COLUMNS).fill(0) }))).toBe(false);
  expect(SNOWMEN.can(fakeStage({ drift: Array.from({ length: COLUMNS }, (_, i) => (i % 2) * 12 + 2) }))).toBe(false);
  expect(SNOWMEN.can(fakeStage({ columns: 60, drift: Array<number>(60).fill(4), clear: Array<boolean>(60).fill(true) }))).toBe(false);
});

test("keeps clear of the castle", () => {
  const castle = { left: 0, right: COLUMNS * 3, foot: 0, top: 60, built: 4, rows: 4, done: true, age: 0, side: 1, windows: [], roof: () => 0, flag: null } as Stage["build"];
  expect(findSpot(fakeStage({ build: castle }), { span: 360, minDepth: 1, maxRange: 5 })).toBeNull();
});

test("the lowest stretch is picked when a dip is wanted", () => {
  const drift = Array.from({ length: COLUMNS }, (_, i) => (i >= 150 && i <= 260 ? 2 : 6));
  const x = findSpot(fakeStage({ drift }), { span: 240, minDepth: 1, maxRange: 8, lowest: true });
  expect(x).not.toBeNull();
  expect(Math.abs((x as number) - 205 * 3)).toBeLessThan(60);
});

test("builds two snowmen, judges them, drops a head and ends", () => {
  const d = doing();
  const { container, unmount } = render(<SNOWMEN.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(container.textContent).toContain("Ready, steady, snow!");
  act(() => { vi.advanceTimersByTime(1500); });
  expect(container.querySelectorAll(".sm-roll").length).toBe(2);
  act(() => { vi.advanceTimersByTime(10_000); }); // 12.5s: both dressed
  expect(container.querySelectorAll(".sm-head").length).toBe(2);
  expect(d.dig).toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(8000); }); // 20.5s: score cards
  expect(container.textContent).toContain("Nine! And a three.");
  act(() => { vi.advanceTimersByTime(3000); }); // 23.5s: a ribbon, a head off
  expect(container.querySelector(".sm-ribbon")).not.toBeNull();
  expect(container.querySelector(".sm-head.fell")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(2000); }); // 25.5s: the judge is hit
  expect(container.querySelector(".sm-hit")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(d.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("taken away early, nothing is left waiting", () => {
  const d = doing();
  const { unmount } = render(<SNOWMEN.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(5000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(40_000); });
  expect(d.done).not.toHaveBeenCalled();
});

test("goes on if the drift changes under it", () => {
  const d = doing();
  const { container, rerender } = render(<SNOWMEN.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(8000); });
  const deeper = fakeStage({ drift: Array<number>(COLUMNS).fill(6) });
  rerender(<SNOWMEN.View stage={deeper} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(25_000); });
  expect(container.querySelector(".sm-ribbon")).not.toBeNull();
});
