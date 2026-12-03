// Snow angels: where they can lie, the dent they leave, and that the scene cleans up.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ANGELS, ANGELS_MS, spots } from "./angels.tsx";
import { doingOf, flat, mound, stageOf } from "./mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("a pair lie side by side in deep flat snow, one alone where there's less room", () => {
  expect(spots(stageOf(flat(10)))?.map((s) => s.side)).toEqual([-1, 1]);
  const narrow = stageOf(flat(10), (c) => c < 70 || c > 110);   // 40 columns (120 px) clear
  expect(spots(narrow)).toHaveLength(1);
});

test("not in shallow snow, uneven snow, or under the Composer", () => {
  expect(ANGELS.can(stageOf(flat(3)))).toBe(false);
  expect(ANGELS.can(stageOf((c) => (c % 2 ? 13 : 8)))).toBe(false);
  expect(ANGELS.can(stageOf(flat(10), () => true))).toBe(false);
  expect(ANGELS.can(stageOf(flat(10)))).toBe(true);
});

test("each elf leaves a dent where it lay, and it ends itself", () => {
  const stage = stageOf(flat(10)), doing = doingOf();
  const View = ANGELS.View;
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(2);
  act(() => { vi.advanceTimersByTime(1800); });
  expect(doing.dig).toHaveBeenCalledTimes(1);
  expect(doing.dig).toHaveBeenCalledWith(expect.any(Number), 16, 6);
  expect(container.querySelector(".angel-arm")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(doing.dig).toHaveBeenCalledTimes(2);
  act(() => { vi.advanceTimersByTime(ANGELS_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(container.querySelectorAll(".angel-print")).toHaveLength(2);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it copes with the snow changing under it", () => {
  const doing = doingOf();
  const View = ANGELS.View;
  const { rerender, container } = render(<View stage={stageOf(flat(10))} doing={doing} rand={() => 0} />);
  act(() => { vi.advanceTimersByTime(3000); });
  rerender(<View stage={stageOf(flat(6))} doing={doing} rand={() => 0} />);
  act(() => { vi.advanceTimersByTime(9000); });
  expect(container.querySelector(".angel-scene")).not.toBeNull();
});
