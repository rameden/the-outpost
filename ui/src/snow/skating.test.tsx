// Skating: it needs a low, flat, clear stretch; when it runs the ice forms, the elves fall about, the
// ice breaks and everything's put back, on timers that stop when it's taken away.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Stage } from "./activity.ts";
import { SKATING } from "./skating.tsx";

const COLUMNS = 400;
function fakeStage(over: Partial<Stage> = {}): Stage {
  const drift = Array<number>(COLUMNS).fill(3);
  return {
    width: COLUMNS * 3, columns: COLUMNS, drift, caps: drift, clear: Array<boolean>(COLUMNS).fill(true),
    surface: (x) => (drift[Math.round(x / 3)] ?? 0) * 3, castle: null, forts: [], rand: () => 0.5, ...over,
  };
}
const doing = () => ({ dig: vi.fn(), pile: vi.fn(), castle: vi.fn(), done: vi.fn() });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("needs room, snow and a clear sky over a stretch", () => {
  expect(SKATING.can(fakeStage())).toBe(true);
  expect(SKATING.can(fakeStage({ drift: Array<number>(COLUMNS).fill(0) }))).toBe(false);
  expect(SKATING.can(fakeStage({ clear: Array<boolean>(COLUMNS).fill(false) }))).toBe(false);
  expect(SKATING.can(fakeStage({ drift: Array.from({ length: COLUMNS }, (_, i) => 1 + (i % 2) * 20) }))).toBe(false);
  expect(SKATING.can(fakeStage({ columns: 50, drift: Array<number>(50).fill(3), clear: Array<boolean>(50).fill(true) }))).toBe(false);
});

test("digs a dip, freezes it, falls over, breaks, and puts the snow back", () => {
  const d = doing();
  const { container, unmount } = render(<SKATING.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  expect(container.querySelector(".sk-ice")).toBeNull();
  act(() => { vi.advanceTimersByTime(300); });
  expect(d.dig).toHaveBeenCalledTimes(1);
  expect(container.querySelector(".sk-ice")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(container.textContent).toContain("Watch this!");
  act(() => { vi.advanceTimersByTime(6500); }); // 9.8s: the first falls
  expect(container.querySelector(".sk-elf.fall")).not.toBeNull();
  expect(container.querySelector(".sk-mug")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(4000); }); // 13.8s: the drink flies, the second falls
  expect(container.querySelector(".sk-mug")).toBeNull();
  act(() => { vi.advanceTimersByTime(3200); }); // 17s: cracks
  expect(container.querySelector(".sk-art.sm-pop")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1500); }); // 18.5s: broken
  expect(container.querySelector(".sk-front")).not.toBeNull();
  expect(container.querySelector(".sk-ice")).toBeNull();
  act(() => { vi.advanceTimersByTime(2000); });
  expect(d.pile).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(1500); });
  expect(d.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("taken away early, nothing is left waiting", () => {
  const d = doing();
  const { unmount } = render(<SKATING.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(4000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(d.done).not.toHaveBeenCalled();
  expect(d.pile).not.toHaveBeenCalled();
});

test("stays on its feet if the drift changes under it", () => {
  const d = doing();
  const { container, rerender } = render(<SKATING.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(5000); });
  rerender(<SKATING.View stage={fakeStage({ drift: Array<number>(COLUMNS).fill(5) })} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(6000); });
  expect(container.querySelector(".sk-elf")).not.toBeNull();
});
