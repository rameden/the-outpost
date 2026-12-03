// The siege and the cocoa break on the castle: when they can happen, that the siege takes the castle
// down to nothing and ends, and that both stop their clocks when they're taken off the page.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing, Stage } from "./activity.ts";
import { castleAt, stageWith } from "./snow.fixtures.ts";
import { SIEGE } from "./siege.tsx";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

// A page's side of it: what the castle does when it's told how many rows stand.
function doings(stage: Stage) {
  const rows: number[] = [];
  const done = vi.fn();
  const doing: Doing = {
    dig: vi.fn(), pile: vi.fn(), done,
    castle: (n) => { rows.push(n); const c = stage.castle; if (!c) return; if (n <= 0) stage.castle = null; else { c.built = n; c.done = false; } },
  };
  return { rows, done, doing };
}
const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const text = () => document.body.textContent ?? "";

test("a siege needs a finished castle that's stood a while", () => {
  expect(SIEGE.can(stageWith(null))).toBe(false);
  expect(SIEGE.can(stageWith(castleAt({ done: false })))).toBe(false);
  expect(SIEGE.can(stageWith(castleAt({ age: 2 })))).toBe(false);
  expect(SIEGE.can(stageWith(castleAt()))).toBe(true);
  expect(SIEGE.share).toBeGreaterThan(1);
});

test("they attack from the window's middle, or round the back if the Composer's right beside it", () => {
  const ramAt = (stage: Stage) => {
    const { doing } = doings(stage);
    const { container, unmount } = render(<div className="snow-play"><SIEGE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
    beats(16);
    const x = parseFloat((container.querySelector(".siege-ram") as HTMLElement).style.left);
    unmount();
    return x;
  };
  const open = stageWith(castleAt({ left: 300, right: 420 }));
  expect(ramAt(open)).toBeGreaterThan(420);
  const boxed = stageWith(castleAt({ left: 300, right: 420 }));
  boxed.clear = boxed.clear.map((_, i) => i < 142 || i > 400);   // the Composer from x 426
  expect(ramAt(boxed)).toBeLessThan(300);
});

test("it takes the castle down in chunks, to nothing, and then ends", () => {
  const stage = stageWith(castleAt());
  const { rows, done, doing } = doings(stage);
  const { container } = render(<div className="snow-play"><SIEGE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
  beats(2);
  expect(text()).toContain("Hold the line!");
  expect(rows).toEqual([]);
  beats(20);
  expect(rows.length).toBeGreaterThan(0);
  expect(container.querySelectorAll(".snow-elf").length).toBeGreaterThanOrEqual(11);
  beats(70);
  expect(rows.at(-1)).toBe(0);
  expect(rows.every((n, i) => i === 0 || n < rows[i - 1])).toBe(true);
  expect(stage.castle).toBeNull();
  expect(done).not.toHaveBeenCalled();
  beats(20);
  expect(done).toHaveBeenCalledTimes(1);
  expect(SIEGE.ms).toBeGreaterThan(50_000);
});

test("defenders surrender before the end and the heap of snowballs shows once it's down", () => {
  const stage = stageWith(castleAt());
  const { doing } = doings(stage);
  const { container } = render(<div><SIEGE.View stage={stage} doing={doing} rand={() => 0.3} /></div>);
  beats(70);
  expect(container.querySelector(".siege-white")).not.toBeNull();
  expect(container.querySelector(".siege-pile")).toBeNull();
  beats(20);
  expect(container.querySelector(".siege-pile")).not.toBeNull();
});

test("nothing stands to besiege: it ends at once, and takes nothing down", () => {
  const stage = stageWith(castleAt());
  const { rows, done, doing } = doings(stage);
  const { unmount } = render(<SIEGE.View stage={stage} doing={doing} rand={() => 0.3} />);
  stage.castle = null;
  beats(60);
  expect(rows.every((n) => n === 0) || rows.length === 0).toBe(true);
  unmount();
  beats(100);
  expect(done).not.toHaveBeenCalled();
});

test("cut short, it leaves the castle as damaged as it is, and its clock stops", () => {
  const stage = stageWith(castleAt());
  const { rows, done, doing } = doings(stage);
  const { unmount } = render(<SIEGE.View stage={stage} doing={doing} rand={() => 0.3} />);
  beats(30);
  unmount();
  const was = rows.length;
  expect(was).toBeGreaterThan(0);
  beats(100);
  expect(rows.length).toBe(was);
  expect(done).not.toHaveBeenCalled();
  expect(stage.castle?.built).toBeGreaterThan(0);
});

test("a stage with no castle: it ends straight away and renders nothing", () => {
  const stage = stageWith(null);
  const { done, doing } = doings(stage);
  const { container } = render(<SIEGE.View stage={stage} doing={doing} rand={() => 0.3} />);
  expect(container.innerHTML).toBe("");
  expect(done).toHaveBeenCalledTimes(1);
});
