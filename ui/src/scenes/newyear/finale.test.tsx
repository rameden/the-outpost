// The fireworks finale: when it can happen, that the stage comes down to nothing in chunks with confetti
// piled where it falls, that the fuse fizzles before the rocket goes, and that it stops its clock when
// it's taken off the page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing, Stage } from "../scene.ts";
import { iglooAt, stageWith } from "../winter/snow.fixtures.ts";
import { FINALE, SAYS } from "./finale.tsx";
import { xOf } from "../bits.fixtures.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

// A page's side of it: what the stage does when it's told how many rows stand.
function doings(stage: Stage) {
  const rows: number[] = [], piles: number[] = [];
  const done = vi.fn();
  const doing: Doing = {
    dig: vi.fn(), pile: (x) => { piles.push(x); }, done,
    build: (n) => { rows.push(n); const c = stage.build; if (!c) return; if (n <= 0) stage.build = null; else { c.built = n; c.done = false; } },
  };
  return { rows, piles, done, doing };
}
const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const text = () => document.body.textContent ?? "";
const stand = () => stageWith(iglooAt({ left: 300, right: 420, built: 60, rows: 60 }));

test("it's the ending: it can go once the stage stands whole, and takes about a minute at most", () => {
  expect(FINALE.can(stageWith(null))).toBe(false);
  expect(FINALE.can(stageWith(iglooAt({ done: false })))).toBe(false);
  expect(FINALE.can(stand())).toBe(true);
  expect(FINALE.ending).toBe(true);
  expect(FINALE.share).toBeGreaterThan(1);
  expect(FINALE.ms).toBeGreaterThan(50_000);
});

test("what's said fits a bubble", () => {
  for (const s of SAYS) expect(s.text.replace("{year}", "2027").length).toBeLessThanOrEqual(38);
});

test("they come on from the window's middle, or round the back if the Composer's right beside it", () => {
  const firstAt = (stage: Stage) => {
    const { doing } = doings(stage);
    const { container, unmount } = render(<div className="scene-play"><FINALE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
    beats(9);
    const xs = [...container.querySelectorAll<HTMLElement>(".ny-guy")].map(xOf);
    unmount();
    return Math.min(...xs);
  };
  expect(firstAt(stand())).toBeGreaterThan(420);
  const boxed = stand();
  boxed.clear = boxed.clear.map((_, i) => i < 142 || i > 400); // the Composer from x 426
  expect(firstAt(boxed)).toBeLessThan(300);
});

test("the fuse is lit and burns up to the rocket, goes out, and nothing comes down until the rocket goes", () => {
  const stage = stand();
  const { rows, doing } = doings(stage);
  const { container } = render(<div className="scene-play"><FINALE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
  beats(4);
  expect(container.querySelector(".ny-fuse")).not.toBeNull();
  expect(container.querySelector(".ny-spark")).toBeNull();
  beats(8);
  expect(container.querySelector(".ny-spark")).not.toBeNull();
  beats(9);   // the fizzle
  expect(container.querySelector(".ny-spark")).toBeNull();
  expect(container.querySelector(".ny-smoke")).not.toBeNull();
  beats(15);  // they creep back and nothing's gone off
  expect(rows).toEqual([]);
  beats(10);  // it takes
  expect(rows.length).toBeGreaterThan(0);
  expect(container.querySelector(".ny-flier") ?? container.querySelector(".ny-burst")).not.toBeNull();
});

test("it takes the stage down in chunks from the top, to nothing, with confetti where it falls, and then ends", () => {
  const stage = stand();
  const { rows, piles, done, doing } = doings(stage);
  const { container } = render(<div className="scene-play"><FINALE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
  beats(2);
  expect(text()).toContain("Fireworks");
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(6);
  beats(60);
  expect(rows[0]).toBeLessThan(60);
  beats(30);
  expect(rows.at(-1)).toBe(0);
  expect(rows.every((n, i) => i === 0 || n < rows[i - 1])).toBe(true);
  expect(rows.length).toBeGreaterThanOrEqual(8);
  expect(piles.length).toBeGreaterThan(8);
  expect(stage.build).toBeNull();
  expect(done).not.toHaveBeenCalled();
  beats(10);
  expect(done).toHaveBeenCalledTimes(1);
});

test("everything goes off at once: fireballs, shells and falling bits, and it ends with them cheering", () => {
  const stage = stand();
  const { doing } = doings(stage);
  const { container } = render(<div className="scene-play"><FINALE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
  const seen = new Set<string>();
  for (let i = 0; i < 80; i++) {
    beats(1);
    for (const k of ["ny-boom", "ny-burst", "ny-plank", "ny-fleck", "ny-flier"]) if (container.querySelector(`.${k}`)) seen.add(k);
  }
  expect(seen).toEqual(new Set(["ny-boom", "ny-burst", "ny-plank", "ny-fleck", "ny-flier"]));
  expect(text()).toContain("Happy");
});

test("nothing stands: it ends at once, and takes nothing down", () => {
  const stage = stageWith(null);
  const { rows, done, doing } = doings(stage);
  const { container } = render(<FINALE.View stage={stage} doing={doing} rand={() => 0.3} />);
  expect(container.innerHTML).toBe("");
  expect(done).toHaveBeenCalledTimes(1);
  expect(rows).toEqual([]);
});

test("cut short, it leaves the stage as damaged as it is, and its clock stops", () => {
  const stage = stand();
  const { rows, done, doing } = doings(stage);
  const { unmount } = render(<FINALE.View stage={stage} doing={doing} rand={() => 0.3} />);
  beats(50);
  unmount();
  const was = rows.length;
  expect(was).toBeGreaterThan(0);
  beats(100);
  expect(rows.length).toBe(was);
  expect(done).not.toHaveBeenCalled();
  expect(stage.build?.built).toBeGreaterThan(0);
});

test.each([["with the window clear", () => true], ["with the Composer over where they'd stand", (i: number) => i < 150 || i > 230]])("they never stand in a heap, %s", (_, clear) => {
  const stage = stand();
  stage.clear = stage.clear.map((_, i) => clear(i));
  const { container } = render(<div className="scene-play"><FINALE.View stage={stage} doing={doings(stage).doing} rand={() => 0.3} /></div>);
  const apart = () => {
    const xs = [...container.querySelectorAll(".ny-guy")].map(xOf).sort((a, b) => a - b);
    expect(xs).toHaveLength(6);
    return Math.min(...xs.slice(1).map((x, i) => x - xs[i]));
  };
  let still = 0, before = "";
  for (let t = 0; t < 99; t++) {
    beats(1);
    const now = [...container.querySelectorAll(".ny-guy")].map(xOf).join();
    if (now === before) { still++; expect(apart()).toBeGreaterThanOrEqual(27); }
    before = now;
  }
  expect(still).toBeGreaterThan(20);
});

test("what one says glides along with it", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/newyear-stage.css"), "utf8");
  expect(css).toMatch(/\.ny-guy, \.scene-play\[data-activity="finale"\] \.scene-say \{ transition: --at-x/);
});
