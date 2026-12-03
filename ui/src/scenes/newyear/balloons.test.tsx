// The balloon contest: it needs a wide, clear, level stretch with confetti on it, and when it runs
// three animals get twisted, one pops, a judge gives verdicts and it ends, all on timers that stop
// when it's taken away.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Stage } from "../scene.ts";
import { BALLOONS, made } from "./balloons.tsx";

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

test("needs a wide, clear, level stretch with confetti on it", () => {
  expect(BALLOONS.can(fakeStage())).toBe(true);
  expect(BALLOONS.can(fakeStage({ clear: Array<boolean>(COLUMNS).fill(false) }))).toBe(false);
  expect(BALLOONS.can(fakeStage({ drift: Array<number>(COLUMNS).fill(0) }))).toBe(false);
  expect(BALLOONS.can(fakeStage({ drift: Array.from({ length: COLUMNS }, (_, i) => (i % 2) * 16 + 2) }))).toBe(false); // (far too rough)
  expect(BALLOONS.can(fakeStage({ columns: 60, drift: Array<number>(60).fill(4), clear: Array<boolean>(60).fill(true) }))).toBe(false);
});

test("an animal shows only the parts twisted so far", () => {
  const rows = (n: number) => made({ rows: ["ab", "ba"], paint: {}, stages: [["a"], ["b"]], at: 0, scale: 1 }, n);
  expect(rows(0)).toEqual(["..", ".."]);
  expect(rows(1)).toEqual(["a.", ".a"]);
  expect(rows(2)).toEqual(["ab", "ba"]);
});

test("twists three animals, one pops, the judge has a say, and it ends", () => {
  const d = doing();
  const { container, unmount } = render(<BALLOONS.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(container.textContent).toContain("Balloon animals. Go!");
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(4);
  act(() => { vi.advanceTimersByTime(7500); }); // 8.5s: all three standing, the dragon swelling
  expect(container.querySelectorAll(".bl-made")).toHaveLength(3);
  expect(container.querySelector(".bl-shake")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1800); }); // 10.3s: it's gone
  expect(container.querySelector(".bl-burst")).not.toBeNull();
  expect(container.querySelectorAll(".bl-made")).toHaveLength(2);
  act(() => { vi.advanceTimersByTime(4000); }); // 14.3s
  expect(container.textContent).toContain("giraffe");
  act(() => { vi.advanceTimersByTime(12_000); });
  expect(d.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("taken away early, nothing is left waiting", () => {
  const d = doing();
  const { unmount } = render(<BALLOONS.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(5000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(40_000); });
  expect(d.done).not.toHaveBeenCalled();
});

test("runs for less time than it's allowed", () => {
  expect(BALLOONS.ms).toBeGreaterThan(25_700);
});
