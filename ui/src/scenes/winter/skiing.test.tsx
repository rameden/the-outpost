// Cross-country skiing: when there's snow for it, the way across, the chat, and that the scene ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SKIING, SKIING_MS, course } from "./skiing.tsx";
import { doingOf, flat, stageOf } from "./mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("only when snow covers most of the way across", () => {
  expect(SKIING.can(stageOf(flat(1)))).toBe(false);
  expect(SKIING.can(stageOf((c) => (c < 100 ? 6 : 0)))).toBe(false);
  expect(SKIING.can(stageOf(flat(3)))).toBe(true);
});

test("they go in from one edge and out the other, never too fast or too slow", () => {
  const right = course(600, () => 0.2), left = course(600, () => 0.8);
  expect(right.way).toBe(1);
  expect(right.from).toBeLessThan(0);
  expect(right.to).toBeGreaterThan(600);
  expect(left.way).toBe(-1);
  expect(left.from).toBeGreaterThan(600);
  expect(left.to).toBeLessThan(0);
  expect(right.ms).toBe(19_000);
  expect(course(4000, () => 0.2).ms).toBe(30_000);
  expect(course(4000, () => 0.2).ms).toBeLessThan(SKIING_MS);
});

test("two skiers chat on the way across, and it ends itself once they're out", () => {
  const doing = doingOf();
  const View = SKIING.View;
  const { container, unmount } = render(<View stage={stageOf(flat(4))} doing={doing} rand={() => 0.2} />);
  expect(container.querySelectorAll(".ski-elf")).toHaveLength(2);
  expect(container.querySelectorAll(".ski-pole")).toHaveLength(4);
  expect(container.querySelector(".scene-bubble")).toBeNull();
  act(() => { vi.advanceTimersByTime(2000); });
  expect(container.querySelector(".scene-bubble")?.textContent).toBe("Heard the crew shipped a fix.");
  act(() => { vi.advanceTimersByTime(2700); });
  expect(container.querySelector(".scene-bubble")?.textContent).toBe("The flaky test?");
  act(() => { vi.advanceTimersByTime(19_000); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(doing.dig).not.toHaveBeenCalled();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
