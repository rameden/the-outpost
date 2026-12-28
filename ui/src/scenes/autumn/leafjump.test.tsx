// The leaf-pile jump: where it can go, the pile rising and falling, the platform going up and coming
// down in order, and that it ends itself and leaves the ground as it was.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FINALE, JUMP, JUMPS, LANDED, LEAP_ALL, LEAFJUMP, LEAFJUMP_MS, keys, pileLevel, pileShape, place, pose, standing } from "./leafjump.tsx";
import { AUTUMN } from "./pack.ts";
import { yOf } from "../bits.fixtures.ts";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it's one of Autumn's, and comes round every five to ten minutes", () => {
  expect(AUTUMN.activities).toContain(LEAFJUMP);
  expect(LEAFJUMP.every).toEqual([300_000, 600_000]);
});

test("it needs a clear, flat stretch: bare ground or the thin layer will do, but not over the piles", () => {
  expect(LEAFJUMP.can(stageOf(flat(0)))).toBe(true);
  expect(LEAFJUMP.can(stageOf(flat(2)))).toBe(true);
  expect(LEAFJUMP.can(stageOf(flat(2), () => true))).toBe(false);
  expect(LEAFJUMP.can(stageOf((c) => (c % 20 < 10 ? 9 : 1)))).toBe(false);
});

test("the pile is towards the middle of the window from the platform", () => {
  const left = stageOf((c) => (c > 120 ? 9 : 1)), right = stageOf((c) => (c < 80 ? 9 : 1));
  expect(place(left)!.dir).toBe(1);
  expect(place(right)!.dir).toBe(-1);
});

test("the pile's raked up, knocked down by each jump and raked up again, flatter after the finale, and gone at the end", () => {
  expect(pileLevel(0)).toBe(0);
  expect(pileLevel(JUMPS)).toBe(1);
  const landed = JUMPS + 4200;
  expect(pileLevel(landed)).toBeLessThan(0.7);
  expect(pileLevel(JUMPS + JUMP + 3200)).toBe(1); // raked back up before the next one jumps
  expect(pileLevel(LANDED + 100)).toBeLessThan(pileLevel(LANDED - 100));
  expect(pileLevel(LEAFJUMP_MS)).toBe(0);
  expect(pileShape(0)).toEqual([]);
  expect(pileShape(13)).toHaveLength(13);
  expect(pileShape(13).at(-1)!.includes(".")).toBe(false); // its foot's the whole width
});

test("the platform goes up a part at a time, stands through the finale, and comes down rail first", () => {
  expect(standing(0)).toEqual({ legs: false, deck: false, rail: false });
  expect(standing(800)).toEqual({ legs: true, deck: false, rail: false });
  const whole = { legs: true, deck: true, rail: true };
  expect(standing(JUMPS)).toEqual(whole);
  expect(standing(LANDED + 2000)).toEqual(whole);
  const down = Array.from({ length: 200 }, (_, i) => standing(LANDED + i * 100));
  const goes = (part: keyof typeof whole) => down.findIndex((s) => !s[part]);
  expect(goes("rail")).toBeGreaterThan(0);
  expect(goes("rail")).toBeLessThan(goes("deck"));
  expect(goes("deck")).toBeLessThan(goes("legs"));
  expect(standing(LEAFJUMP_MS)).toEqual({ legs: false, deck: false, rail: false });
});

test("each critter's keys run forward in time, take it up and off the platform twice, and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let e = 0; e < 3; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(list.filter((k) => k.act === "leap")).toHaveLength(2);
    expect(pose(list, LEAFJUMP_MS).u).toBe(-300);
    expect(pose(list, -3000).u).toBe(-300);
  }
  // In the finale, all three are in the air at once.
  const lists = [0, 1, 2].map((e) => keys(e, go));
  expect(lists.map((l) => pose(l, FINALE + 5600).act)).toEqual(["leap", "leap", "leap"]);
});

test("three critters come in, put the platform up, jump and cheer, and it ends itself without touching the ground or leaving timers", () => {
  const doing = doingOf(), View = LEAFJUMP.View;
  const { container, unmount } = render(<View stage={stageOf(flat(1))} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(3);
  expect(container.querySelector(".leafjump-pile")).toBeNull();
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stageOf(flat(1)))!;
  act(() => { vi.advanceTimersByTime(lead + JUMPS); });
  expect(container.querySelectorAll(".leafjump-part")).toHaveLength(3);
  expect(container.querySelector(".leafjump-pile")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(4200); });
  expect(container.querySelectorAll(".leafjump-leaf").length).toBeGreaterThan(0); // the leaves burst out
  act(() => { vi.advanceTimersByTime(LANDED - JUMPS - 4200 + 2200); });
  expect(document.body.textContent).toContain("Again! Again!");
  expect(container.querySelectorAll(".leafjump-part")).toHaveLength(3);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(LEAFJUMP_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(container.querySelector(".leafjump-pile")).toBeNull();
  expect(doing.dig).not.toHaveBeenCalled();
  expect(doing.pile).not.toHaveBeenCalled();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts, and ends itself at once", () => {
  const View = LEAFJUMP.View, doing = doingOf(), stage = stageOf(flat(2), () => true);
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
  rerender(<View stage={{ ...stage }} doing={doing} rand={Math.random} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("a leaf landing under it doesn't move a critter up on the platform", () => {
  const View = LEAFJUMP.View, doing = doingOf(), before = stageOf(flat(1)), after = stageOf(flat(3));
  const go = place(before, () => 0.4)!;
  const { container, rerender } = render(<View stage={before} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(go.lead + LEAP_ALL - 400); });
  const heights = () => [...container.querySelectorAll(".scene-visitor")].map(yOf);
  const was = heights();
  expect(Math.min(...was)).toBeGreaterThan(before.surface(0) + 40); // up there
  rerender(<View stage={after} doing={doing} rand={() => 0.4} />);
  expect(heights()).toEqual(was);
});
