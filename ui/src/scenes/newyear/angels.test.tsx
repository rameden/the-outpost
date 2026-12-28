// Confetti angels: where they can lie, the dent they leave, and that the scene cleans up.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CONFETTI_ANGELS, ANGELS_MS, spots } from "./angels.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("a pair lie side by side in deep flat confetti, one alone where there's less room", () => {
  expect(spots(stageOf(flat(10)))?.map((s) => s.side)).toEqual([-1, 1]);
  expect(spots(stageOf(flat(10), (c) => c < 70 || c > 110))).toHaveLength(1);
});

test("not in shallow or uneven confetti, or under the Composer", () => {
  expect(CONFETTI_ANGELS.can(stageOf(flat(3)))).toBe(false);
  expect(CONFETTI_ANGELS.can(stageOf((c) => (c % 2 ? 13 : 8)))).toBe(false);
  expect(CONFETTI_ANGELS.can(stageOf(flat(10), () => true))).toBe(false);
  expect(CONFETTI_ANGELS.can(stageOf(flat(10)))).toBe(true);
});

test("each dwarf leaves a dent where it lay, and it ends itself", () => {
  const doing = doingOf();
  const View = CONFETTI_ANGELS.View;
  const { container, unmount } = render(<View stage={stageOf(flat(10))} doing={doing} rand={() => 0} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(2);
  act(() => { vi.advanceTimersByTime(1800); });
  expect(doing.dig).toHaveBeenCalledTimes(1);
  expect(doing.dig).toHaveBeenCalledWith(expect.any(Number), 16, 6);
  expect(container.querySelector(".ca-arm")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(doing.dig).toHaveBeenCalledTimes(2);
  act(() => { vi.advanceTimersByTime(ANGELS_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(container.querySelectorAll(".ca-print")).toHaveLength(2);
  expect(document.body.textContent).toContain("It's a moth");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = CONFETTI_ANGELS.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
