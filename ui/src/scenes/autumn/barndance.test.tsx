// The barn dance: only on a finished barn; the doors slide open, a fiddle plays and they dance in and
// out of the doorway, then a gust takes the roof, the walls fold down into a heap of leaves, they
// cheer on it, and it ends itself. It's how the barn comes down.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing } from "../scene.ts";
import { WALL_ROWS } from "../../utils/barn.ts";
import { BARN_DANCE, BEATS, layout, planOf } from "./barndance.tsx";
import { barnAt, stageWith } from "./barn.fixtures.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;
const said = () => document.body.textContent ?? "";
const critters = () => document.querySelectorAll(".scene-visitor").length;

test("it's the barn's ending, and can happen only once the barn's finished", () => {
  expect(BARN_DANCE.ending).toBe(true);
  expect(BARN_DANCE.can(stageWith(null))).toBe(false);
  expect(BARN_DANCE.can(stageWith(barnAt({ done: false })))).toBe(false);
  expect(BARN_DANCE.can(stageWith(barnAt()))).toBe(true);
  expect(BEATS.END * 500).toBeLessThanOrEqual(BARN_DANCE.ms);
});

test("they dance out of the doorway and back in, two and two, and the wind blows out past the barn's outward end", () => {
  const stage = stageWith(barnAt({ side: -1 }));
  const p = planOf(stage)!;
  expect(p.wind).toBe(-1);
  expect(planOf(stageWith(barnAt({ side: 1 })))!.wind).toBe(1);
  const door = p.door.x + p.door.w / 2;
  const dancers = (t: number) => layout(t, p, stage.surface).critters.filter((c) => c.id >= 0);
  expect(dancers(0)).toHaveLength(0); // the doors open first
  // The first two come out, one each way, as far as a little past the doorway, and go back in.
  const out = dancers(BEATS.DANCE + 4);
  expect(out.map((c) => c.id)).toEqual([0, 1]);
  expect(out[0].x).toBeGreaterThan(door + 40);
  expect(out[1].x).toBeLessThan(door - 40);
  expect(dancers(BEATS.DANCE + 9).map((c) => c.id)).toEqual([2, 3]);
  // Somebody's out on every beat once the second two have started.
  for (let t = BEATS.DANCE + 6; t < BEATS.WIND; t++) expect(dancers(t).length).toBeGreaterThan(0);
  // The fiddler stands clear of them, on the side away from the way the wind blows.
  const fiddler = layout(4, p, stage.surface).critters.find((c) => c.id === -1)!;
  expect(fiddler.x).toBeGreaterThan(door + 60);
  // With the wind up, they're all out.
  expect(dancers(BEATS.WIND)).toHaveLength(4);
  expect(layout(BEATS.WIND, p, stage.surface).open).toBe(true);
  expect(layout(BEATS.GUST, p, stage.surface)).toMatchObject({ open: false, roof: false, rows: WALL_ROWS });
});

test("everyone stands on the ground all through it, the fiddler by the barn and the dancers before its door, and on the heap once it's down", () => {
  for (const side of [-1, 1] as const) {
    const stage = stageWith(barnAt({ side }));
    stage.surface = (x) => 6 + (Math.round(x) % 7); // (leaves lying unevenly)
    const p = planOf(stage)!;
    for (let t = 0; t <= BEATS.END; t++) {
      for (const c of layout(t, p, stage.surface).critters) {
        expect(c.y).toBe(stage.surface(c.x));
        expect(Math.abs(c.x - (p.left + p.right) / 2)).toBeLessThan((p.right - p.left) / 2 + 40); // by the barn, not off across the window
      }
    }
  }
});

test("a gust takes the roof, the walls fold down a few rows a beat into a heap of leaves, and they cheer on it", () => {
  const doing = doingOf();
  render(<BARN_DANCE.View stage={stageWith(barnAt())} doing={doing} rand={() => 0.5} />);
  expect(critters()).toBe(1); // the fiddler
  beats(1);
  expect(said()).toContain("Barn dance!");
  expect(document.querySelector(".barn-doorway.open")).not.toBeNull();
  expect(document.querySelectorAll(".barn-leaf")).toHaveLength(2);
  beats(3);
  expect(document.querySelectorAll(".barn-note").length).toBeGreaterThan(0); // the fiddle
  beats(BEATS.GUST - 5);
  expect(doing.build).not.toHaveBeenCalled(); // standing all through the dance
  beats(1);
  expect(doing.build).toHaveBeenLastCalledWith(WALL_ROWS); // the roof's gone
  expect(document.querySelector(".barn-roof-off svg path")).not.toBeNull();
  expect(document.querySelector(".barn-doorway")).toBeNull();
  beats(BEATS.HEAPED - BEATS.GUST);
  const rows = doing.build.mock.calls.map(([n]) => n);
  expect(rows.length).toBeGreaterThan(3);
  expect(rows).toEqual([...rows].sort((a, b) => b - a));
  expect(rows.at(-1)).toBe(0);
  expect(doing.pile).toHaveBeenCalledTimes(BEATS.HEAP); // a row at a time
  expect(doing.pile.mock.calls.every(([, , rows]) => rows === 1)).toBe(true);
  beats(BEATS.CHEER - BEATS.HEAPED);
  expect(critters()).toBe(5);
  expect(said()).toContain("Best barn dance ever!");
  expect(doing.done).not.toHaveBeenCalled();
  beats(BEATS.END - BEATS.CHEER);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("with no finished barn it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  render(<BARN_DANCE.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
  cleanup();
  const later = doingOf();
  const { unmount } = render(<BARN_DANCE.View stage={stageWith(barnAt())} doing={later} rand={() => 0.5} />);
  unmount();
  beats(BEATS.END + 4);
  expect(later.build).not.toHaveBeenCalled();
  expect(later.done).not.toHaveBeenCalled();
});

test("a note and a leaf on the wind are each there for the whole of their flight, on the arc they set off on", () => {
  render(<BARN_DANCE.View stage={stageWith(barnAt())} doing={doingOf()} rand={() => 0.5} />);
  const arc = (el: Element) => (el.closest(".scene-lob") as HTMLElement).style.cssText;
  const watch = (what: string) => {
    let el: Element | undefined;
    for (let i = 0; i < 4 && !el; i++) {
      const was = new Set(document.querySelectorAll(what));
      beats(1);
      el = [...document.querySelectorAll(what)].find((e) => !was.has(e));
    }
    const set = arc(el!);
    beats(2); // a second on, it's still in the air
    expect(el!.isConnected, what).toBe(true);
    expect(arc(el!)).toBe(set);
    beats(BEATS.FLIGHT - 2);
    expect(el!.isConnected, what).toBe(false);
  };
  beats(BEATS.DANCE);
  watch(".barn-note");
  beats(BEATS.WIND - BEATS.DANCE - 1 - 5);
  watch(".barn-blown");
});

test("when the wind gets up nobody goes through anybody, and the two still inside come out of the doorway", () => {
  for (const side of [-1, 1] as const) {
    const stage = stageWith(barnAt({ side })), p = planOf(stage)!, door = p.door.x + p.door.w / 2;
    const at = (t: number) => new Map(layout(t, p, stage.surface).critters.filter((c) => c.id >= 0).map((c) => [c.id, c.x]));
    for (const id of [2, 3]) expect(Math.abs(at(BEATS.WIND).get(id)! - door)).toBeLessThan(p.door.w / 2);
    for (let t = BEATS.WIND; t <= BEATS.WIND + 1; t++) {
      const was = at(t - 1), now = at(t);
      for (const [a, xa] of was) for (const [b, xb] of was) if (xa < xb) expect(now.get(a)!, `${a} and ${b} on beat ${t}`).toBeLessThanOrEqual(now.get(b)!);
    }
  }
});
