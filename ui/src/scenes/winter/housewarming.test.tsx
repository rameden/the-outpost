// The housewarming: only on a finished igloo camp; the guests come over from the window's middle and
// squeeze in, the party warms it till the roof caves in, they pop out of the heap and cheer, and it
// ends itself. It's how the igloo comes down.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing } from "../scene.ts";
import { BEATS, HOUSEWARMING, layout, planOf } from "./housewarming.tsx";
import { iglooAt, stageWith } from "./snow.fixtures.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;
const said = () => document.body.textContent ?? "";

test("it's the igloo's ending, and can happen only once the igloo's finished", () => {
  expect(HOUSEWARMING.ending).toBe(true);
  expect(HOUSEWARMING.can(stageWith(null))).toBe(false);
  expect(HOUSEWARMING.can(stageWith(iglooAt({ done: false })))).toBe(false);
  expect(HOUSEWARMING.can(stageWith(iglooAt()))).toBe(true);
  expect(BEATS.END * 500).toBeLessThanOrEqual(HOUSEWARMING.ms);
});

test("the guests come from the side facing the window's middle and go in at the tunnel's door", () => {
  const stage = stageWith(iglooAt({ side: -1 })); // its outward side's its left, so the middle's to its right
  const p = planOf(stage)!;
  expect(p.from).toBe(1);
  expect(p.start).toBeGreaterThan(p.right);
  expect(p.door).toBe(38 + 21 / 2);
  const guests = (t: number) => layout(t, p, stage.surface).elves.filter((e) => e.id >= 0);
  expect(guests(0)).toHaveLength(5);
  expect(guests(0).every((e) => e.x > p.right && e.faces === -1)).toBe(true);
  expect(guests(15)).toHaveLength(0); // all in
  expect(layout(15, p, stage.surface).elves.map((e) => e.id)).toEqual([-1]); // but the host, at the door
  expect(layout(16, p, stage.surface).elves).toHaveLength(0); // and then the host too
  // From the other side when the igloo's on the window's right.
  expect(planOf(stageWith(iglooAt({ side: 1 })))!.from).toBe(-1);
});

test("the party brings the roof down a few rows at a time, leaves a heap, and they come out of it and cheer", () => {
  const doing = doingOf();
  render(<HOUSEWARMING.View stage={stageWith(iglooAt())} doing={doing} rand={() => 0.5} />);
  expect(document.querySelectorAll(".scene-visitor")).toHaveLength(6);
  beats(2);
  expect(said()).toContain("Housewarming! Come in!");
  beats(BEATS.CAVE - 2);
  expect(doing.build).not.toHaveBeenCalled(); // standing all through the party
  expect(document.querySelectorAll(".scene-visitor")).toHaveLength(0);
  beats(BEATS.CAVE_BEATS);
  const rows = doing.build.mock.calls.map(([n]) => n);
  expect(rows.length).toBeGreaterThan(2);
  expect(rows).toEqual([...rows].sort((a, b) => b - a));
  expect(rows.at(-1)).toBe(0);
  expect(doing.pile).toHaveBeenCalledTimes(1);
  beats(BEATS.CHEER - BEATS.CAVE - BEATS.CAVE_BEATS);
  expect(document.querySelectorAll(".scene-visitor")).toHaveLength(6);
  expect(doing.done).not.toHaveBeenCalled();
  beats(BEATS.END - BEATS.CHEER);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("with no finished igloo it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  render(<HOUSEWARMING.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
  cleanup();
  const later = doingOf();
  const { unmount } = render(<HOUSEWARMING.View stage={stageWith(iglooAt())} doing={later} rand={() => 0.5} />);
  unmount();
  beats(BEATS.END + 4);
  expect(later.build).not.toHaveBeenCalled();
  expect(later.done).not.toHaveBeenCalled();
});

test("a note and a drip are there for the whole of their flight, though a beat's shorter", () => {
  const { container } = render(<HOUSEWARMING.View stage={stageWith(iglooAt())} doing={doingOf()} rand={() => 0.5} />);
  const first = (what: string) => {
    for (let i = 0; i < BEATS.CAVE && !container.querySelector(what); i++) beats(1);
    return container.querySelector(what)!;
  };
  const note = first(".hw-note");
  act(() => { vi.advanceTimersByTime(1000); });
  expect(container.contains(note)).toBe(true);   // 1.4 s in the air
  act(() => { vi.advanceTimersByTime(1000); });
  expect(container.contains(note)).toBe(false);
  const drip = first(".hw-drip");
  act(() => { vi.advanceTimersByTime(600); });
  expect(container.contains(drip)).toBe(true);   // 0.7 s
  act(() => { vi.advanceTimersByTime(600); });
  expect(container.contains(drip)).toBe(false);
});
