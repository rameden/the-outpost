// The feast: only on a finished candy cottage; the spooks come over from the window's middle, eat it
// a room at a time, a row a bite, till only the sweets heap's left, pat their tummies, and it ends
// itself. It's how the cottage comes down.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { COTTAGE_ROWS, EAVE_ROW } from "../../utils/cottage.ts";
import type { Doing } from "../scene.ts";
import { BEATS, FEAST, layout, planOf, timeline } from "./feast.tsx";
import { cottageAt, stageWith } from "./sweets.fixtures.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const beats = (n: number) => act(() => { vi.advanceTimersByTime(500 * n); });
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;
const said = () => document.body.textContent ?? "";

test("it's the cottage's ending, and can happen only once the cottage's finished", () => {
  expect(FEAST.ending).toBe(true);
  expect(FEAST.can(stageWith(null))).toBe(false);
  expect(FEAST.can(stageWith(cottageAt({ done: false })))).toBe(false);
  expect(FEAST.can(stageWith(cottageAt()))).toBe(true);
  expect(timeline(COTTAGE_ROWS).end * 500).toBeLessThanOrEqual(FEAST.ms);
});

test("it's eaten a row a beat, a room at a time with a breather between, down to nothing", () => {
  const T = timeline(COTTAGE_ROWS);
  expect(T.rows.slice(0, BEATS.EAT)).toEqual(Array(BEATS.EAT).fill(COTTAGE_ROWS)); // not till they're on it
  for (let t = 1; t < T.rows.length; t++) expect(T.rows[t - 1] - T.rows[t]).toBeLessThanOrEqual(1);
  expect(T.rows.at(-1)).toBe(0);
  expect(T.rooms).toHaveLength(3);
  expect(T.rows[T.rooms[0]]).toBe(EAVE_ROW); // the attic: the roof and the chimney
  expect(T.rows.slice(T.rooms[0], T.rooms[0] + BEATS.BREATHER + 1)).toEqual(Array(BEATS.BREATHER + 1).fill(EAVE_ROW));
  expect(T.gone).toBe(T.rooms[2]);
  expect(T.end).toBe(T.gone + BEATS.PATS);
});

test("they come from the side facing the window's middle and eat standing on what's left of it", () => {
  const stage = stageWith(cottageAt({ side: -1 }));
  const p = planOf(stage)!, T = timeline(p.rows);
  expect(p.from).toBe(1);
  expect(p.start).toBeGreaterThan(p.right);
  const first = layout(0, p, T, stage.surface).eaters;
  expect(first).toHaveLength(5);
  expect(first.every((e) => e.x > p.right && e.faces === -1)).toBe(true);
  const on = layout(BEATS.EAT + 1, p, T, stage.surface).eaters;
  expect(on.every((e) => e.x >= p.left && e.x <= p.right && e.y > 6)).toBe(true); // up on it
  const lower = layout(T.rooms[1], p, T, stage.surface).eaters;
  expect(lower.every((e, i) => e.y <= on[i].y)).toBe(true);
  expect(layout(T.gone + 1, p, T, stage.surface).eaters.every((e) => e.full)).toBe(true);
  expect(planOf(stageWith(cottageAt({ side: 1 })))!.from).toBe(-1);
});

test("the cottage comes down a row a bite, leaves a heap of sweets, they pat their tummies, and it ends", () => {
  const doing = doingOf();
  render(<FEAST.View stage={stageWith(cottageAt())} doing={doing} rand={() => 0.5} />);
  expect(document.querySelectorAll(".scene-visitor")).toHaveLength(5);
  beats(2);
  expect(said()).toContain("Supper time!");
  beats(BEATS.EAT - 3);
  expect(doing.build).toHaveBeenCalledTimes(0); // not till they're on it
  const T = timeline(COTTAGE_ROWS);
  beats(T.gone - BEATS.EAT + 1);
  const rows = doing.build.mock.calls.map(([n]) => n);
  expect(rows).toEqual(Array.from({ length: COTTAGE_ROWS }, (_, i) => COTTAGE_ROWS - 1 - i));
  expect(doing.pile).toHaveBeenCalledTimes(1);
  expect(said()).toContain("Every last crumb.");
  beats(1);
  expect(document.querySelectorAll(".feast-full")).toHaveLength(5); // patting their tummies on the heap
  beats(BEATS.PATS - 2);
  expect(doing.done).not.toHaveBeenCalled();
  beats(1);
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("with no finished cottage it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  render(<FEAST.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(doing.done).toHaveBeenCalledTimes(1);
  cleanup();
  const later = doingOf();
  const { unmount } = render(<FEAST.View stage={stageWith(cottageAt())} doing={later} rand={() => 0.5} />);
  unmount();
  beats(80);
  expect(later.build).not.toHaveBeenCalled();
  expect(later.done).not.toHaveBeenCalled();
});

test("a crumb's still there when it lands", () => {
  const stage = stageWith(cottageAt());
  const { container } = render(<FEAST.View stage={stage} doing={doingOf()} rand={() => 0.5} />);
  const crumbs = () => [...container.querySelectorAll(".feast-crumb")];
  for (let i = 0; i < 40 && !crumbs().length; i++) beats(1);
  const first = crumbs()[0];
  expect(first).toBeDefined();
  act(() => { vi.advanceTimersByTime(600); }); // as long as it's in the air
  expect(first.isConnected).toBe(true);
  beats(1);
  expect(first.isConnected).toBe(false);
});

test("what one says glides along with it", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/halloween-cottage.css"), "utf8");
  expect(css).toMatch(/\.feast-guest, \.scene-play\[data-activity="feast"\] \.scene-say \{ transition: --at-x/);
});
