// Sledding: where a run can be, how the scene goes, and that it cleans up.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SLEDDING, SLEDDING_MS, course, where } from "./sledding.tsx";
import { doingOf, flat, mound, stageOf } from "./mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("a run is down a tall slope with room to land, and none on flat snow or under the Composer", () => {
  const run = course(stageOf(mound));
  expect(run).not.toBeNull();
  expect(Math.abs(run!.foot - run!.top)).toBeGreaterThan(5);
  expect(run!.land).toBeCloseTo(run!.foot + run!.dir * 66);
  expect(SLEDDING.can(stageOf(mound))).toBe(true);
  expect(SLEDDING.can(stageOf(flat(8)))).toBe(false);
  expect(SLEDDING.can(stageOf(mound, () => true))).toBe(false);
});

test("the scene goes through its phases in turn, twice", () => {
  expect(where(0).phase).toBe("climb");
  const seen = new Set<string>();
  for (let t = 0; t < SLEDDING_MS; t += 100) seen.add(`${where(t).run}${where(t).phase}`);
  for (const run of [0, 1]) for (const phase of ["climb", "board", "ride", "air", "stuck", "pop", "back"]) expect(seen).toContain(`${run}${phase}`);
});

test("it draws the elf and the sled, and the judge, ends itself, and leaves no timers", () => {
  const stage = stageOf(mound), doing = doingOf();
  const View = SLEDDING.View;
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(1500); });
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(2);
  expect(container.querySelector(".sled-rig")).not.toBeNull();
  expect(container.querySelector(".pointer-events, button, a")).toBeNull();
  act(() => { vi.advanceTimersByTime(SLEDDING_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("the elf sticks head first in the drift after the first launch", () => {
  const View = SLEDDING.View;
  const { container } = render(<View stage={stageOf(mound)} doing={doingOf()} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(700 + 2800 + 600 + 1500 + 1000 + 600); });
  expect(container.querySelector(".mound-buried .sled-kick")).not.toBeNull();
});

test("it shows nothing if the slope's gone by the time it starts", () => {
  const View = SLEDDING.View;
  const { container } = render(<View stage={stageOf(flat(2))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("thrown off, the elf tumbles about its own middle", () => {
  const View = SLEDDING.View;
  const { container } = render(<View stage={stageOf(mound)} doing={doingOf()} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(5600 + 400); });
  const turning = [...container.querySelectorAll<HTMLElement>(".scene-visitor, .scene-visitor *")].map((el) => el.style.transform).filter((t) => t.includes("rotate"));
  expect(turning).toHaveLength(1);
  expect(turning[0]).toMatch(/^translateY\(-16px\) rotate\(-?\d+deg\) translateY\(16px\)$/);   // up to its middle, 16 px over its feet
});
