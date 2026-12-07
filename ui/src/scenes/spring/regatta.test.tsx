// The duck-pond regatta: where it can go, the pond filling and the race, the pond dug and filled back in,
// and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GO, LAPS, REGATTA, REGATTA_MS, WON, beeKeys, bunnyKeys, duckKeys, place, pose, sail, water } from "./regatta.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it comes round every 5 to 10 minutes", () => {
  expect(REGATTA.every).toEqual([300_000, 600_000]);
});

test("it needs a clear, even stretch of petals deep enough to dig a pond in", () => {
  expect(REGATTA.can(stageOf(flat(6)))).toBe(true);
  expect(REGATTA.can(stageOf(flat(2)))).toBe(false);
  expect(REGATTA.can(stageOf(flat(6), () => true))).toBe(false);
  expect(REGATTA.can(stageOf((c) => 4 + (c % 10) * 2))).toBe(false); // too rough to dig
  expect(REGATTA.can(stageOf((c) => 7 + Math.round(6 * Math.sin(c / 7))))).toBe(false); // a dip too shallow for water
  expect(REGATTA.can(stageOf((c) => 14 + Math.round(6 * Math.sin(c / 7))))).toBe(true); // deep mounds, late in the season
});

test("the race heads for the middle of the window", () => {
  expect(place(stageOf(flat(6)), () => 0)!.dir).toBe(1);
  expect(place(stageOf(flat(6)), () => 0.99)!.dir).toBe(-1);
});

test("a boat never sails backwards, and gets there on time", () => {
  for (const w of [-0.8, 0, 0.8]) {
    const at = Array.from({ length: 101 }, (_, i) => sail(i / 100, w));
    expect(at.every((p, i) => i === 0 || p >= at[i - 1])).toBe(true);
    expect(at[0]).toBe(0);
    expect(at[100]).toBeCloseTo(1);
  }
});

test("the water comes up a row at a time and is gone once they leave", () => {
  expect(water(0, 4)).toBe(0);
  expect(water(GO, 4)).toBe(4);
  const rising = Array.from({ length: 40 }, (_, i) => water(2600 + i * 50, 4));
  expect(rising.every((r, i) => i === 0 || r >= rising[i - 1] && r - rising[i - 1] <= 1)).toBe(true);
  expect(water(REGATTA_MS, 4)).toBe(0);
});

test("everyone's keys run forward in time and end off the window; the winner crosses first", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  const lists = [bunnyKeys(0, go), bunnyKeys(1, go), beeKeys(go), ...[0, 1, 2].map((d) => duckKeys(d, d, go))];
  for (const list of lists) {
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, -3000).u).toBe(-300);
    expect(pose(list, REGATTA_MS).u).toBe(-300);
  }
  const ducks = [0, 1, 2].map((d) => duckKeys(d, d, go));
  expect(pose(ducks[0], WON).u).toBeGreaterThan(pose(ducks[1], WON, 0.8).u);
  expect(pose(ducks[1], GO + LAPS[1]).u).toBeGreaterThan(pose(ducks[2], GO + LAPS[1], -0.8).u);
});

test("they dig the pond, race three leaf boats across it, name a winner, fill it back in, and it ends itself without timers left", () => {
  const doing = doingOf(), View = REGATTA.View, stage = stageOf(flat(6));
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(6); // two bunnies, three ducklings and the bee
  expect(container.querySelector(".reg-water")).toBeNull();
  expect(container.querySelector("[aria-hidden], button, a")?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stage, () => 0.4)!;
  act(() => { vi.advanceTimersByTime(lead + 2000); });
  expect(doing.dig).toHaveBeenCalledTimes(3); // dug out wider each time
  expect(doing.dig.mock.calls.map(([, reach]) => reach)).toEqual([40, 80, 120]);
  act(() => { vi.advanceTimersByTime(GO - 2000 + 200); }); // (the scenes' clock ticks every 80 ms)
  expect(container.querySelector(".reg-water")).not.toBeNull();
  expect(container.querySelectorAll(".reg-boat")).toHaveLength(3);
  expect(container.querySelectorAll(".reg-ripple").length).toBeGreaterThan(0);
  expect(container.querySelector(".reg-finish")).not.toBeNull();
  expect(container.querySelector(".reg-little-flag")).not.toBeNull();
  expect(document.body.textContent).toContain("Go!");
  act(() => { vi.advanceTimersByTime(WON - GO + 200); });
  expect(document.body.textContent).toMatch(/(Green|Red|Gold) leaf wins!/);
  expect(doing.pile).not.toHaveBeenCalled();
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(6000); });
  expect(container.querySelectorAll(".reg-boat")).toHaveLength(0); // ashore, leaves and all
  const piled = doing.pile.mock.calls.reduce((sum, [, , rows]) => sum + rows, 0);
  expect(piled).toBe(5); // what was dug out, put back
  act(() => { vi.advanceTimersByTime(REGATTA_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it puts back as much as it dug from the deepest of the mounds it went through", () => {
  const stage = stageOf((c) => (c % 20 < 5 ? 9 : 6));
  const at = place(stage, () => 0)!;
  expect(at.level).toBe(6);
  expect(at.most).toBe(9);
});

test("taken off part way, it fills the pond back in as it goes", () => {
  const doing = doingOf(), View = REGATTA.View, stage = stageOf(flat(6));
  const { unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(place(stage, () => 0.4)!.lead + GO); });
  expect(doing.pile).not.toHaveBeenCalled();
  unmount();
  expect(doing.pile).toHaveBeenCalledTimes(5); // all that was dug out, a row at a time
  expect(doing.pile.mock.calls.every(([, , rows]) => rows === 1)).toBe(true);
});

test("taken off before they've dug, it leaves the petals alone", () => {
  const doing = doingOf(), View = REGATTA.View;
  const { unmount } = render(<View stage={stageOf(flat(6))} doing={doing} rand={() => 0.4} />);
  unmount();
  expect(doing.pile).not.toHaveBeenCalled();
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = REGATTA.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});
