// The dance-off: it needs a wide, clear, level stretch with confetti on it; when it runs the floor is
// swept level and lights up, two dwarves dance and a judge holds up inconsistent cards, all on timers
// that stop when it's taken away.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Stage } from "../scene.ts";
import { DANCE_OFF, card } from "./danceoff.tsx";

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

test("needs room, confetti and a clear sky over a level stretch", () => {
  expect(DANCE_OFF.can(fakeStage())).toBe(true);
  expect(DANCE_OFF.can(fakeStage({ drift: Array<number>(COLUMNS).fill(0) }))).toBe(false);
  expect(DANCE_OFF.can(fakeStage({ clear: Array<boolean>(COLUMNS).fill(false) }))).toBe(false);
  expect(DANCE_OFF.can(fakeStage({ drift: Array.from({ length: COLUMNS }, (_, i) => 1 + (i % 2) * 20) }))).toBe(false);
  expect(DANCE_OFF.can(fakeStage({ columns: 50, drift: Array<number>(50).fill(3), clear: Array<boolean>(50).fill(true) }))).toBe(false);
});

test("a score card is as wide as its digits", () => {
  expect(card("9").rows).toHaveLength(7);
  expect(card("9").rows[0].length).toBe(7);
  expect(card("10").rows[0].length).toBe(11);
});

test("sweeps the floor level, lights it up, takes turns, scores wildly, and puts some confetti back", () => {
  const d = doing();
  const { container, unmount } = render(<DANCE_OFF.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  expect(container.querySelector(".dc-floor")).toBeNull();
  act(() => { vi.advanceTimersByTime(300); });
  expect(d.dig).toHaveBeenCalledTimes(1);
  expect(container.querySelectorAll(".dc-tile").length).toBeGreaterThan(5);
  act(() => { vi.advanceTimersByTime(3500); }); // 3.8s: the first dancer shimmies
  expect(container.querySelector(".dc-shimmy")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(4000); }); // 7.8s: a nine
  expect(container.querySelector(".dc-card")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(1500); }); // 9.3s: ...then a ten
  expect(container.textContent).toContain("Ten! The shimmy.");
  act(() => { vi.advanceTimersByTime(3500); }); // 12.8s: the second is on the floor, on its back
  expect(container.querySelector(".dc-worm")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(4000); }); // 16.8s: eleven
  expect(container.textContent).toContain("Eleven. Why not.");
  act(() => { vi.advanceTimersByTime(8000); });
  expect(d.pile).toHaveBeenCalledTimes(1);
  expect(d.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("taken away early, nothing is left waiting", () => {
  const d = doing();
  const { unmount } = render(<DANCE_OFF.View stage={fakeStage()} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(6000); });
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(d.done).not.toHaveBeenCalled();
});

test("confetti landing on the floor doesn't lift it", () => {
  const d = doing(), swept = fakeStage(), deep = Array<number>(COLUMNS).fill(9);
  const { container, rerender } = render(<DANCE_OFF.View stage={swept} doing={d} rand={() => 0.5} />);
  act(() => { vi.advanceTimersByTime(300); });
  const at = () => container.querySelector<HTMLElement>(".dc-floor")!.style.bottom, laid = at();
  expect(parseFloat(laid)).toBe(9);
  rerender(<DANCE_OFF.View stage={fakeStage({ drift: deep, surface: () => 27 })} doing={d} rand={() => 0.5} />);
  expect(at()).toBe(laid);
});
