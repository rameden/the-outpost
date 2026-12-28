// The ghost train: where it can go, the order it goes up and comes down in, the cart's runs and the
// ghost's pops, nothing that flickers, and that it ends itself.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GHOST_TRAIN, GHOST_TRAIN_MS, OUT, POP, RUNS, cartAt, jumped, keys, place, popping, pose, standing } from "./ghosttrain.tsx";
import { HALLOWEEN } from "./pack.ts";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import { yOf } from "../bits.fixtures.ts";

const TUNNEL_END = (28 + 22) * 3; // px along the track

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it's Halloween's, and comes round once in five to ten minutes", () => {
  expect(HALLOWEEN.activities).toContain(GHOST_TRAIN);
  expect(GHOST_TRAIN.every).toEqual([300_000, 600_000]);
});

test("it needs a clear stretch with sweets on it, and the track points at the middle of the window", () => {
  expect(GHOST_TRAIN.can(stageOf(flat(4)))).toBe(true);
  expect(GHOST_TRAIN.can(stageOf(flat(1)))).toBe(false);
  expect(GHOST_TRAIN.can(stageOf(flat(4), () => true))).toBe(false);
  expect(GHOST_TRAIN.can(stageOf((c) => (c % 10) * 2))).toBe(false);
  const left = place(stageOf(flat(4)), () => 0)!, right = place(stageOf(flat(4)), () => 0.99)!;
  expect(left.dir).toBe(1);
  expect(right.dir).toBe(-1);
});

test("it goes up the trestles first, stands through the runs, and comes down the lamp first", () => {
  expect(standing(0)).toMatchObject({ trestles: false, lamp: false });
  expect(standing(800)).toMatchObject({ trestles: true, rails: false });
  const whole = { trestles: true, rails: true, tunnel: true, lamp: true };
  expect(standing(RUNS)).toEqual(whole);
  expect(standing(OUT)).toEqual(whole);
  const down = Array.from({ length: 80 }, (_, i) => standing(OUT + i * 100));
  const goes = (part: keyof typeof whole) => down.findIndex((s) => !s[part]);
  expect(goes("lamp")).toBeGreaterThan(0);
  expect(goes("lamp")).toBeLessThan(goes("tunnel"));
  expect(goes("tunnel")).toBeLessThan(goes("rails"));
  expect(goes("rails")).toBeLessThan(goes("trestles"));
  expect(standing(GHOST_TRAIN_MS)).toEqual({ trestles: false, rails: false, tunnel: false, lamp: false });
});

test("the cart goes through the tunnel and back three times, and the ghost pops out each time as the rider jumps", () => {
  expect(cartAt(RUNS)).toBe(cartAt(0));
  const along = Array.from({ length: 200 }, (_, i) => cartAt(RUNS + i * 100));
  expect(Math.max(...along) - 15).toBeGreaterThan(TUNNEL_END + 30); // it stops at the buffer, well clear of the tunnel's far end
  expect(cartAt(OUT)).toBe(cartAt(0));
  const pops = new Set(Array.from({ length: 400 }, (_, i) => popping(RUNS + i * 50)).filter((r) => r != null));
  expect([...pops]).toEqual([0, 1, 2]);
  expect(popping(RUNS)).toBeNull();
  expect(Math.max(...Array.from({ length: 40 }, (_, i) => jumped(RUNS + POP + i * 25)))).toBeGreaterThan(8);
  expect(jumped(RUNS)).toBe(0);
});

test("each spook's keys run forward in time, and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let e = 0; e < 4; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, GHOST_TRAIN_MS).u).toBe(-300);
    expect(pose(list, -3000).u).toBe(-300);
  }
});

test("nothing in its looks flickers: the only motion is the ghost's one pop", () => {
  const own = readFileSync(join(import.meta.dirname, "../../styles/halloween-ghosttrain.css"), "utf8");
  expect(own.match(/@keyframes/g)).toHaveLength(1);
  expect(own).not.toMatch(/infinite|steps\(1\)|alternate/);
});

test("four spooks march in, lay it, ride it with a fright each time, take it away, and it ends itself without timers left", () => {
  const doing = doingOf(), View = GHOST_TRAIN.View;
  const { container, unmount } = render(<View stage={stageOf(flat(4))} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(4);
  expect(container.querySelector(".gt-tunnel")).toBeNull();
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  const { lead, dir } = place(stageOf(flat(4)), () => 0.4)!;
  act(() => { vi.advanceTimersByTime(lead + RUNS + 100); });
  expect(container.querySelector(".gt-tunnel")).not.toBeNull();
  expect(container.querySelector(".gt-glow")).not.toBeNull();
  expect(container.querySelector(".gt-rider")).not.toBeNull();             // the pumpkin-head's in the cart
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(2);    // and the ghost's in the tunnel
  act(() => { vi.advanceTimersByTime(400 + POP + 300); });
  expect(container.querySelector(".gt-boo")).not.toBeNull();
  expect(doing.dig).toHaveBeenCalledTimes(1);                              // (the stretch levelled as they got there)
  act(() => { vi.advanceTimersByTime(OUT - RUNS); });
  expect(container.querySelector(".gt-rider")).toBeNull();
  // (Half a second after it came out.) The ghost's out, and what it says opens away from the tunnel, off the skull sign over its mouth.
  const said = [...document.querySelectorAll(".scene-bubble")].find((b) => b.textContent === "Got you every time.")!;
  expect(said.classList.contains(dir > 0 ? "right" : "left")).toBe(true);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(GHOST_TRAIN_MS); });
  expect(container.querySelector(".gt-part")).toBeNull();
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = GHOST_TRAIN.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("waiting and watching, they stand a body's width apart", () => {
  const go = place(stageOf(flat(4)), () => 0.4)!;
  const standing = (t: number) => [0, 1, 2, 3].map((e) => pose(keys(e, go), t)).filter((p) => p.act !== "walk").map((p) => p.u).sort((a, b) => a - b);
  for (const t of [900, RUNS, RUNS + 1000]) {
    const us = standing(t);
    expect(us.length).toBeGreaterThan(1);
    for (let i = 1; i < us.length; i++) expect(us[i] - us[i - 1]).toBeGreaterThanOrEqual(27);
  }
});

test("what lands under the track doesn't lift it", () => {
  const View = GHOST_TRAIN.View, stage = stageOf(flat(4)), doing = doingOf();
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(9000); });
  const y = () => yOf(container.querySelector(".gt-run")!), stood = y();
  rerender(<View stage={stageOf(flat(9))} doing={doing} rand={() => 0.4} />);
  expect(y()).toBe(stood);
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = GHOST_TRAIN.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
