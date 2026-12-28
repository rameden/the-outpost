// Apple picking: where the tree can stand, that the first apple lands on the hedgehog's head, the
// picking into the basket, the ladder up and down in its turn, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { APPLES, APPLES_MS, APPLE_PICKING, FALL, HIT, LEAVE, UNDER, fallen, inBasket, keys, ladderUp, onTree, place, pose } from "./apples.tsx";
import { AUTUMN } from "./pack.ts";
import { yOf } from "../bits.fixtures.ts";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import { iglooAt } from "../winter/snow.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
// Where a piece is drawn, from its placed() style: x px from the left, y up from the bottom.
const at = (el: Element | null) => {
  const s = (el as HTMLElement).style;
  return { x: parseFloat(s.getPropertyValue("--at-x")), y: -parseFloat(s.getPropertyValue("--at-y")) };
};

test("it's one of Autumn's, on a five to ten minute clock", () => {
  expect(AUTUMN.activities).toContain(APPLE_PICKING);
  expect(APPLE_PICKING.every).toEqual([300_000, 600_000]);
});

test("the tree needs a clear stretch of ground: no pile, nothing over it, nothing built there", () => {
  expect(APPLE_PICKING.can(stageOf(flat(0)))).toBe(true);
  expect(APPLE_PICKING.can(stageOf(flat(2)))).toBe(true);
  expect(APPLE_PICKING.can(stageOf(flat(2), () => true))).toBe(false);
  expect(APPLE_PICKING.can(stageOf((c) => (c % 10) * 2))).toBe(false); // heaped all along
  expect(APPLE_PICKING.can({ ...stageOf(flat(1)), build: iglooAt({ left: 50, right: 550 }) })).toBe(false);
});

test("the rest of it goes towards the window's middle", () => {
  expect(place({ ...stageOf(flat(1)), build: iglooAt({ left: 250, right: 600 }) })!.dir).toBe(1);
  expect(place({ ...stageOf(flat(1)), build: iglooAt({ left: 0, right: 350 }) })!.dir).toBe(-1);
});

test("the first apple falls straight down on to the hedgehog's head, where it's standing", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  const hedgehog = keys(1, go);
  expect(onTree(FALL - 1)[0]).toBe(true);
  expect(onTree(FALL)[0]).toBe(false);
  for (const t of [FALL - 1500, FALL, HIT, HIT + 1000]) expect(pose(hedgehog, t)).toMatchObject({ u: UNDER, h: 0 });
  expect(fallen(FALL)).toEqual({ u: APPLES[0][0], h: APPLES[0][1] });
  expect(fallen(HIT)).toEqual({ u: UNDER, h: 33 }); // a hedgehog's 33 px tall
  expect(fallen(HIT + 450)).toEqual({ u: UNDER, h: 33 }); // (it sits there half a second)
  const lies = fallen(HIT + 2000)!;
  expect(lies.h).toBe(0);
  expect(lies.u - 3).toBeGreaterThan(UNDER + 13.5); // rolled clear of the hedgehog (27 px wide; the apple 6)
  expect(pose(hedgehog, HIT + 2000)).toMatchObject({ u: UNDER }); // which is still standing where it was hit
  expect(pose(hedgehog, HIT + 200).act).toBe("wobble");
});

test("the ladder's up while they pick, and the apples all end up in the basket", () => {
  expect(ladderUp(0)).toBe(false);
  expect(ladderUp(1000)).toBe(true);
  expect(ladderUp(LEAVE)).toBe(false);
  expect(inBasket(HIT + 1000)).toBe(0);
  expect(inBasket(LEAVE)).toBe(APPLES.length);
  expect(onTree(LEAVE).some(Boolean)).toBe(false);
});

test("each critter's keys run forward in time, and start and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let w = 0; w < 3; w++) {
    const list = keys(w, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, -3000).u).toBe(-300);
    expect(pose(list, APPLES_MS).u).toBe(-300);
  }
});

test("in the scene, the apple lands on the hedgehog's head: bonk, stars, a wobble and a word; then picking, and it ends itself", () => {
  const doing = doingOf(), View = APPLE_PICKING.View, stage = stageOf(flat(1));
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(3);
  expect(container.querySelector(".orch-tree")).not.toBeNull();
  expect(container.querySelectorAll(".orch-apple")).toHaveLength(APPLES.length);
  expect(container.querySelector("[aria-hidden]")?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stage, () => 0.4)!;
  pass(lead + 2000);
  expect(container.querySelector(".orch-ladder")).not.toBeNull();
  pass(HIT - 2000 + 80); // (the clock goes in steps of 80 ms: the apple sits on its head a moment)
  const apple = at(container.querySelector(".orch-fall")), hedgehog = at(container.querySelector(".orch-hedgehog"));
  expect(apple.x + 3).toBe(hedgehog.x); // (the apple's 6 px wide)
  expect(apple.y).toBe(hedgehog.y + 33);
  expect(container.querySelector(".orch-bonk")?.textContent).toBe("Bonk!");
  expect(container.querySelectorAll(".orch-stars i")).toHaveLength(3);
  expect(container.querySelector(".orch-hedgehog")?.classList).toContain("orch-wobble");
  expect(container.querySelectorAll(".orch-apple")).toHaveLength(APPLES.length - 1);
  pass(2420);
  expect(document.body.textContent).toContain("That's one picked, then.");
  pass(LEAVE - HIT - 2500 - 100);
  expect(container.querySelectorAll(".orch-apple")).toHaveLength(0);
  expect(container.querySelector(".orch-ladder")).toBeNull();
  expect(doing.done).not.toHaveBeenCalled();
  pass(APPLES_MS);
  expect(container.querySelector(".orch-tree.going")).not.toBeNull();
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(doing.dig).not.toHaveBeenCalled();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts, and ends itself at once", () => {
  const View = APPLE_PICKING.View, doing = doingOf(), stage = stageOf(flat(1), () => true);
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
  rerender(<View stage={{ ...stage }} doing={doing} rand={Math.random} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("a leaf landing under it doesn't move a critter up on the bough", () => {
  const View = APPLE_PICKING.View, doing = doingOf(), before = stageOf(flat(1)), after = stageOf(flat(3));
  const go = place(before, () => 0.4)!;
  const { container, rerender } = render(<View stage={before} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(go.lead + 12_000); });
  const heights = () => [...container.querySelectorAll(".orch-squirrel")].map(yOf);
  const was = heights();
  expect(Math.min(...was)).toBeGreaterThan(before.surface(0) + 40); // up there
  rerender(<View stage={after} doing={doing} rand={() => 0.4} />);
  expect(heights()).toEqual(was);
});
