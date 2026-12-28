// The pumpkin catapult: where it can go, the order it goes up and comes down in, the arm's swing, the
// pumpkins landing in the heap, and that it ends itself.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CATAPULT, CATAPULT_MS, CHEER, LET_GO, SPLAT, THROWS, armAt, ends, keys, place, pose, standing, throwAt } from "./catapult.tsx";
import { HALLOWEEN } from "./pack.ts";
import { Ground } from "../Ground.tsx";
import { PLAY_NOW } from "../useDrift.ts";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import { yOf } from "../bits.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

test("it's one of Halloween's, and comes round every five to ten minutes", () => {
  expect(HALLOWEEN.activities).toContain(CATAPULT);
  expect(CATAPULT.every).toEqual([300_000, 600_000]);
});

test("it needs a long clear stretch of the heap, and throws towards the middle of the window", () => {
  expect(CATAPULT.can(stageOf(flat(4)))).toBe(true);
  expect(CATAPULT.can(stageOf(flat(1)))).toBe(false);                 // too little heap
  expect(CATAPULT.can(stageOf(flat(4), () => true))).toBe(false);     // something over all of it
  expect(CATAPULT.can(stageOf((c) => (c % 10) * 2))).toBe(false);     // too rough
  expect(place(stageOf(flat(4), (c) => c > 150), () => 0)!.dir).toBe(1);
  expect(place(stageOf(flat(4), (c) => c < 50), () => 0.99)!.dir).toBe(-1);
});

test("it goes up a part at a time, stands through the throws, and comes down the other way round", () => {
  expect(standing(0)).toMatchObject({ base: false, arm: false });
  expect(standing(800)).toMatchObject({ base: true, frame: false });
  const whole = { base: true, frame: true, arm: true, weight: true, basket: true };
  expect(standing(THROWS)).toEqual(whole);
  expect(standing(CHEER + 1000)).toEqual(whole);
  const down = Array.from({ length: 80 }, (_, i) => standing(CHEER + i * 100));
  const goes = (part: keyof typeof whole) => down.findIndex((s) => !s[part]);
  expect(goes("weight")).toBeGreaterThan(0);
  expect(goes("weight")).toBeLessThan(goes("arm"));
  expect(goes("arm")).toBeLessThan(goes("frame"));
  expect(goes("frame")).toBeLessThan(goes("base"));
  expect(standing(CATAPULT_MS)).toMatchObject({ base: false, arm: false, basket: false });
});

test("for each throw the arm's wound down to the ground, let go up and over, and hangs again", () => {
  for (let k = 0; k < 3; k++) {
    const T = throwAt(k);
    expect(armAt(T)).toBe(75);
    expect(ends(armAt(T + LET_GO - 1)).sling.h).toBeLessThan(20);     // the sling's down by the heap to be loaded
    expect(ends(armAt(T + LET_GO + 349)).sling.h).toBeGreaterThan(100);
    expect(armAt(T + LET_GO + 2000)).toBe(75);
  }
});

test("each spook's keys run forward in time, and start and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let e = 0; e < 5; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, -3000).u).toBe(-300);
    expect(pose(list, CATAPULT_MS).u).toBe(-300);
  }
});

test("five spooks build it, fling three pumpkins into the heap, cheer, and it ends itself without timers left", () => {
  const doing = doingOf(), View = CATAPULT.View, stage = stageOf(flat(4));
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5);
  expect(container.querySelector(".cat-arm")).toBeNull();
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stage, () => 0.4)!;
  pass(lead + THROWS);
  expect(container.querySelector(".cat-arm")).not.toBeNull();
  expect(doing.dig).toHaveBeenCalledTimes(1);                       // the stretch levelled as they got there
  pass(LET_GO + 500);
  expect(container.querySelector(".cat-lob .cat-flying")).not.toBeNull(); // a pumpkin in the air
  pass(SPLAT - LET_GO - 500 + 100);
  expect(container.querySelector(".cat-splat")).not.toBeNull();
  expect(doing.pile).toHaveBeenCalledTimes(1);
  pass(throwAt(2) - throwAt(0) + 100);
  expect(doing.pile).toHaveBeenCalledTimes(3);
  pass(CHEER - throwAt(2) - SPLAT + 300);
  expect(document.body.textContent).toContain("Best siege ever.");
  expect(doing.done).not.toHaveBeenCalled();
  pass(CATAPULT_MS);
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("each spook's feet are on the highest of the heap under where it's drawn, at every step of the march in and the build, on a rough heap too", () => {
  // (Where it's drawn is a whole px; between steps a spook is at a part of one. Its feet were worked out
  // from that once, so for half a px of its walk they could be on the column before the one it was drawn
  // over: the scene test below saw the ghost 3 px under the edge of the levelled stretch, about one run
  // in 300. A heap that's a different depth every column shows it at once, with nothing left to chance.)
  const View = CATAPULT.View, stage = stageOf((c) => 4 + ((c * 7) % 5));
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  const { lead } = place(stage, () => 0.4)!;
  let seen = 0;
  for (let t = 0; t < lead + THROWS; t += 80) { // (the scenes' clock steps every 80 ms)
    pass(80);
    for (const spook of container.querySelectorAll<HTMLElement>(".scene-visitor")) {
      const x = parseFloat(spook.style.getPropertyValue("--at-x")), y = -parseFloat(spook.style.getPropertyValue("--at-y"));
      if (x < 6 || x >= stage.width - 6) continue; // (off the window, coming or going)
      const under = Math.max(...[-6, 0, 6].map((dx) => stage.surface(x + dx)));
      expect(y).toBe(under + (spook.classList.contains("cat-ghost") ? 3 : 0)); // (a ghost floats a little over it)
      seen++;
    }
  }
  expect(seen).toBeGreaterThan(500);
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = CATAPULT.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("its splat bursts once and fades: nothing in it repeats or flickers", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/halloween-catapult.css"), "utf8");
  expect(css).not.toMatch(/infinite|alternate/);
});

test("in the scene, the ghost stands on the heap (a little over it) through and after the launches, lumps and all", () => {
  vi.setSystemTime(new Date(2026, 9, 24, 12));
  const was = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 1400, configurable: true });
  localStorage.setItem(HALLOWEEN.kept, JSON.stringify({ h: Array(500).fill(30) })); // as deep as its first day lets it: in mounds
  try {
    render(<Ground pack={HALLOWEEN} visitors />);
    pass(500);
    act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "catapult" })); });
    expect(document.querySelector(".scene-play")?.getAttribute("data-activity")).toBe("catapult");
    const heap = document.querySelector(".scene-ground")!;
    // The heap's top at x (px up), as drawn.
    const top = (x: number) => {
      const tall = +heap.getAttribute("height")!;
      const col = [...heap.querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v\d+/g)].find(([, at]) => +at <= x && x < +at + 3);
      return col ? tall - +col[2] : null;
    };
    let seen = 0;
    for (let t = 0; t < CATAPULT_MS; t += 250) {
      pass(250);
      const ghost = document.querySelector<HTMLElement>(".cat-ghost");
      if (!ghost || t < THROWS + LET_GO) continue; // (from about the first launch, its march in being at most five seconds)
      // (Its feet go on the highest of the heap a few px either side, as the scene puts them: on a
      // mound's slope that's above the column right under it.)
      const x = parseFloat(ghost.style.getPropertyValue("--at-x")), y = -parseFloat(ghost.style.getPropertyValue("--at-y"));
      const tops = [-6, 0, 6].map((dx) => top(x + dx));
      if (tops.some((h) => h == null)) continue; // (off the window, coming or going)
      const under = Math.max(...(tops as number[]));
      expect(y).toBeGreaterThanOrEqual(under);
      expect(y).toBeLessThanOrEqual(under + 12);
      seen++;
    }
    expect(seen).toBeGreaterThan(20);
  } finally {
    Object.defineProperty(window, "innerWidth", { value: was, configurable: true });
    localStorage.clear();
  }
});

test("whoever winds the arm down marches there and back, however far off it waits", () => {
  const go = place(stageOf(flat(4)), () => 0.4)!;
  for (const e of [0, 1, 2]) {
    const ks = keys(e, go), pull = ks.findIndex((k) => k.act === "pull");
    const speed = (i: number) => (Math.abs(ks[i + 1].u - ks[i].u) / (ks[i + 1].t - ks[i].t)) * 1000;
    expect(pull).toBeGreaterThan(0);
    expect(speed(pull - 1)).toBeCloseTo(140, -1);
    expect(speed(pull + 1)).toBeCloseTo(140, -1);
  }
});

test("the weight and the loaded pumpkin hang from the arm itself, so they swing with it", () => {
  const View = CATAPULT.View, stage = stageOf(flat(4));
  const { container } = render(<View stage={stage} doing={doingOf()} rand={() => 0.4} />);
  pass(place(stage, () => 0.4)!.lead + throwAt(0) + LET_GO - 100);
  for (const part of [".cat-weight", ".cat-loaded"]) {
    const hung = container.querySelector(part)!.parentElement!, arm = hung.parentElement!;
    const turn = (el: HTMLElement) => parseFloat(el.style.transform.slice("rotate(".length));
    expect(turn(arm)).toBe(turn(container.querySelector(".cat-arm")!.parentElement!));
    expect(turn(hung) + turn(arm)).toBe(0); // (kept upright)
  }
});

test("what lands under the catapult doesn't lift it", () => {
  const View = CATAPULT.View, stage = stageOf(flat(4)), doing = doingOf();
  const { container, rerender } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  act(() => { vi.advanceTimersByTime(9000); });
  const y = () => yOf(container.querySelector(".cat-rig")!), stood = y();
  rerender(<View stage={stageOf(flat(9))} doing={doing} rand={() => 0.4} />);
  expect(y()).toBe(stood);
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = CATAPULT.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
