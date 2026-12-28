// The sparklers: where there's room, the year and the rest written in sparks, each way it goes wrong,
// and that it ends itself and stops its timers.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SPARKLERS, dotsOf, wordOf } from "./sparklers.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import { yOf } from "../bits.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it needs a clear stretch of the drift to write over", () => {
  expect(SPARKLERS.can(stageOf(flat(6)))).toBe(true);
  expect(SPARKLERS.can(stageOf(flat(6), () => true))).toBe(false);
  expect(SPARKLERS.can(stageOf((c) => (c % 2 ? 20 : 2)))).toBe(false);
});

test("a word is a row of letters, written left to right", () => {
  const year = dotsOf(wordOf("2027"));
  expect(year.length).toBeGreaterThan(30);
  expect(year.map((d) => d.x)).toEqual([...year.map((d) => d.x)].sort((a, b) => a - b));
  expect(Math.max(...year.map((d) => d.x)) - Math.min(...year.map((d) => d.x))).toBeLessThanOrEqual(120);
});

// rand picks the gag: 0 the fizzle, 0.4 the beard, 0.9 the rocket (the spot's picked with it too).
test.each([[0, "Fizzled. Like last year."], [0.4, "Beard. Beard. BEARD."], [0.9, "That wasn't a sparkler."]])("with rand %s it writes, goes wrong and ends", (r, line) => {
  const doing = doingOf();
  const View = SPARKLERS.View;
  const { container, unmount } = render(<View stage={stageOf(flat(6))} doing={doing} rand={() => r} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(1);
  act(() => { vi.advanceTimersByTime(2500); });
  expect(container.querySelectorAll(".spk-dot").length).toBeGreaterThan(5);
  expect(container.querySelector(".spk-tip")).not.toBeNull();
  const seen: string[] = [];
  for (let ms = 2500; ms < 20_000 && !doing.done.mock.calls.length; ms += 100) {
    act(() => { vi.advanceTimersByTime(100); });
    seen.push(document.body.textContent ?? "");
  }
  expect(seen.some((s) => s.includes(line))).toBe(true);
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(SPARKLERS.ms).toBeGreaterThanOrEqual(15_000);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("a spark that's faded is taken away, so they don't pile up", () => {
  const View = SPARKLERS.View;
  const { container } = render(<View stage={stageOf(flat(6))} doing={doingOf()} rand={() => 0.4} />);
  let most = 0;
  for (let ms = 0; ms < 9000; ms += 100) {
    act(() => { vi.advanceTimersByTime(100); });
    most = Math.max(most, container.querySelectorAll(".spk-dot").length);
  }
  expect(most).toBeGreaterThan(20);
  expect(most).toBeLessThanOrEqual(2650 / 50); // one's lit every 50 ms and lasts 2.65 seconds
});

test("confetti coming down under the dwarf lifts it, and leaves the writing where it was", () => {
  const View = SPARKLERS.View, doing = doingOf();
  const { container, rerender } = render(<View stage={stageOf(flat(6))} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(2500); });
  const y = (sel: string) => yOf(container.querySelector(sel)!), feet = y(".scene-visitor"), dot = y(".spk-dot");
  rerender(<View stage={stageOf(flat(8))} doing={doing} rand={() => 0.4} />);
  expect(y(".scene-visitor")).toBe(feet + 6);
  expect(y(".spk-dot")).toBe(dot);
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = SPARKLERS.View;
  const { container } = render(<View stage={stageOf(flat(6), () => true)} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
