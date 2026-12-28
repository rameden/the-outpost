// The popper fight: only between two standing barricades, shots fly and burst, it ends itself and
// stops its timers when it's unmounted.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POPPERS } from "./poppers.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import type { Stage } from "../scene.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const withForts = (n: 0 | 1 | 2): Stage => ({
  ...stageOf(flat(10)),
  forts: [{ left: 30, right: 70, faces: 1, top: 40 }, { left: 530, right: 570, faces: -1, top: 40 }].slice(0, n) as Stage["forts"],
});

test("it needs both barricades standing", () => {
  expect(POPPERS.can(withForts(0))).toBe(false);
  expect(POPPERS.can(withForts(1))).toBe(false);
  expect(POPPERS.can(withForts(2))).toBe(true);
});

test("a dwarf behind each barricade fires, and it's done in about sixteen seconds", () => {
  const doing = doingOf();
  const View = POPPERS.View;
  const { container } = render(<View stage={withForts(2)} doing={doing} rand={() => 0.5} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(2);
  act(() => { vi.advanceTimersByTime(3000); });
  expect(container.querySelectorAll(".scene-lob").length).toBeGreaterThan(1);
  expect(container.querySelectorAll(".pop-burst").length).toBeGreaterThan(1);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(14_000); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(POPPERS.ms).toBeGreaterThanOrEqual(16_000);
});

test("now and then one misfires and says so", () => {
  const doing = doingOf();
  const View = POPPERS.View;
  const { container } = render(<View stage={withForts(2)} doing={doing} rand={() => 0} />);
  act(() => { vi.advanceTimersByTime(700); });
  expect(container.querySelector(".pop-burst.big")).not.toBeNull();
  expect(container.querySelector(".scene-bubble")).not.toBeNull();
});

test("unmounted it stops everything", () => {
  const doing = doingOf();
  const View = POPPERS.View;
  const { unmount } = render(<View stage={withForts(2)} doing={doing} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(2000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(doing.done).not.toHaveBeenCalled();
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = POPPERS.View;
  const { container } = render(<View stage={withForts(1)} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
