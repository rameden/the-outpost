// The champagne tower: where it can go, the pyramid going up and filling top down, what's on the
// table when, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BARE, CHAMPAGNE_TOWER, CLINK, LIFT, POP, POUR, POURED, TOWER_MS, coupe, fillAt, keys, lines, place, placing, pose, pyramid, saidAt, standing, tableAt } from "./tower.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import { yOf } from "../bits.fixtures.ts";
import type { BuildAt } from "../scene.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const stageAt = (left: number, right: number) => ({ left, right } as BuildAt);

test("it needs a clear, even stretch with confetti on it, and keeps off the stage", () => {
  expect(CHAMPAGNE_TOWER.can(stageOf(flat(4)))).toBe(true);
  expect(CHAMPAGNE_TOWER.can(stageOf(flat(1)))).toBe(false);
  expect(CHAMPAGNE_TOWER.can(stageOf(flat(4), () => true))).toBe(false);
  expect(CHAMPAGNE_TOWER.can(stageOf((c) => (c % 10) * 2))).toBe(false);
  expect(CHAMPAGNE_TOWER.can({ ...stageOf(flat(4)), build: stageAt(150, 450) })).toBe(false);
  expect(CHAMPAGNE_TOWER.onBuild).toBeFalsy();
});

test("it comes round once every five to ten minutes", () => {
  expect(CHAMPAGNE_TOWER.every).toEqual([300_000, 600_000]);
});

test("the ladder's on the side away from the window's middle", () => {
  expect(place({ ...stageOf(flat(4)), build: stageAt(400, 600) })!.dir).toBe(1);
  expect(place({ ...stageOf(flat(4)), build: stageAt(0, 200) })!.dir).toBe(-1);
});

test("the glasses go up a row at a time from the bottom, and fill from the top down", () => {
  expect(tableAt(0).glasses.every((g) => g == null)).toBe(true);
  const stacked = tableAt(POUR - 100).glasses;
  expect(stacked).toHaveLength(10);
  expect(stacked.every((g) => g === 0)).toBe(true);
  // Partway through: the top glass full before the bottom row's begun.
  const mid = POUR + 1500;
  expect(fillAt(3, mid)).toBe(2);
  expect(fillAt(0, mid)).toBe(0);
  for (let level = 0; level < 3; level++) expect(fillAt(level, mid)).toBeLessThanOrEqual(fillAt(level + 1, mid));
  expect(tableAt(POURED).glasses.every((g) => g === 2)).toBe(true);
});

test("each glass is lifted from the stacker's hand to its place, and only then stands there on its own", () => {
  const hand = 44;
  expect(placing(POUR, hand)).toBeNull();
  for (let t = 1000; t < 4000; t += 20) {
    const lifted = placing(t, hand)!;
    expect(lifted).not.toBeNull();
    expect(tableAt(t).glasses[lifted.i]).toBeNull(); // not on the pyramid while it's in the air
  }
  expect(placing(1000, hand)).toMatchObject({ i: 0, u: hand - 13.5, h: 9 }); // starts in the hand
  const top = placing(3999, hand)!;
  expect(top.i).toBe(9);
  expect(top.u).toBeLessThan(5);
  expect(tableAt(4000).glasses[9]).toBe(0);
});

test("a dwarf beside the table says its piece away from the glasses", () => {
  const View = CHAMPAGNE_TOWER.View, stage = stageOf(flat(4));
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  const { lead, dir } = place(stage, () => 0.4)!;
  act(() => { vi.advanceTimersByTime(lead + 5300); }); // "Holding. Mostly.", from beside the ladder
  const bubble = container.querySelector(".scene-bubble")!;
  expect(bubble.textContent).toBe("Holding. Mostly.");
  expect(bubble.classList.contains(dir > 0 ? "right" : "left")).toBe(true); // (its tail's on the side it doesn't open towards)
});

test("the fizz runs down the outside of a full glass while the ones under it fill", () => {
  const top = [0, 0, 0, 0, 0, 0, 0, 0, 0, 2] as const;
  const rows = pyramid(top);
  expect(rows).toHaveLength(16);
  expect(rows[0]).toBe(`.........${coupe(2)[0]}.........`);
  expect(rows[1][8]).toBe("f"); // a drip on its left, going down
  expect(rows[1][14]).toBe("f"); // and its right
  expect(pyramid(Array(10).fill(2)).join("")).not.toMatch(/\.f|f\./); // all full: no drips, only glasses
});

test("a glass each is taken, the rest are cleared, and the table's bare before it's lifted", () => {
  expect(tableAt(CLINK).glasses.filter((g) => g != null)).toHaveLength(5);
  expect(tableAt(CLINK).bottle).toBe(true);
  expect(tableAt(BARE - 1000).set.length).toBe(0); // the five put back are into the crate first
  expect(tableAt(BARE)).toEqual({ glasses: Array(10).fill(null), bottle: false, set: [] });
  expect(standing(BARE)).toMatchObject({ table: true, ladder: false, crate: true });
  expect(standing(LIFT)).toMatchObject({ table: false, ladder: false, crate: false });
});

test("each dwarf's keys run forward in time, the pourer goes up the ladder, and all end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2500 };
  for (let e = 0; e < 5; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, TOWER_MS).u).toBeLessThan(-300);
    expect(pose(list, -3000).u).toBeLessThanOrEqual(-300);
    expect(pose(list, (POUR + POURED) / 2).h).toBe(e === 4 ? 63 : 0);
  }
  expect(pose(keys(4, go), POUR + 500).act).toBe("pour");
  expect(pose(keys(0, go), CLINK + 200).hold).toBe("glass");
});

test("five dwarves carry it in, pour, clink, and it ends itself without timers left", () => {
  const doing = doingOf(), View = CHAMPAGNE_TOWER.View;
  const { container, unmount } = render(<View stage={stageOf(flat(4))} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5);
  expect(container.querySelector(".cht-pyramid")).toBeNull();
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stageOf(flat(4)))!;
  act(() => { vi.advanceTimersByTime(lead + POUR + 2000); });
  expect(container.querySelector(".cht-pyramid")).not.toBeNull();
  expect(container.querySelector(".cht-stream")).not.toBeNull();
  expect(container.querySelectorAll(".cht-fizz").length).toBeGreaterThan(0);
  expect(doing.dig).toHaveBeenCalledTimes(1); // (the stretch levelled as they set up)
  act(() => { vi.advanceTimersByTime(CLINK - POUR - 2000 + 500); });
  expect(container.querySelectorAll(".cht-glass")).toHaveLength(5);
  expect(container.querySelectorAll(".cht-glass.up")).toHaveLength(5);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(TOWER_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = CHAMPAGNE_TOWER.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("the last line begun is the one that's up, each long enough to read, and on time", () => {
  const said = lines("To us!", "Bubbly."), at = (t: number) => saidAt(said, t)?.[2];
  said.forEach(([from, , text], i) => {
    expect(at(from)).toBe(text);
    if (i) expect(from - said[i - 1][0]).toBeGreaterThanOrEqual(900);
  });
  expect(at(POP)).toBe("Pop!");
  expect(at(LIFT - 1)).toBe("Lift on three.");
  expect(at(-1)).toBeUndefined();
  expect(at(said.at(-1)![0] + 1700)).toBeUndefined();
});

test("what lands under the table doesn't lift it", () => {
  const View = CHAMPAGNE_TOWER.View, stage = stageOf(flat(4)), doing = doingOf();
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(9000); });
  const y = () => yOf(container.querySelector(".cht-set")!), stood = y();
  rerender(<View stage={stageOf(flat(9))} doing={doing} rand={() => 0.4} />);
  expect(y()).toBe(stood);
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = CHAMPAGNE_TOWER.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
