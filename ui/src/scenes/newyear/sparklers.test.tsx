// The sparklers: where there's room, the year and the rest written in sparks, each way it goes wrong,
// and that it ends itself and stops its timers.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SPARKLERS, dotsOf, wordOf } from "./sparklers.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";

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
