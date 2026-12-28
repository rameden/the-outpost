// The toast on the stage: only on a finished stage, four dwarves say their resolutions, one is late
// to the clink, and it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing } from "../scene.ts";
import { TOAST } from "./toast.tsx";
import { xOf } from "../bits.fixtures.ts";
import { WINDOWS, WINDOW_TALL } from "../../utils/newyearstage.ts";
import { iglooAt, stageWith } from "../winter/snow.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;

test("it can happen only while the stage is finished", () => {
  expect(TOAST.can(stageWith(null))).toBe(false);
  expect(TOAST.can(stageWith(iglooAt({ done: false })))).toBe(false);
  expect(TOAST.can(stageWith(iglooAt()))).toBe(true);
});

test("four dwarves with glasses say their resolutions, the last clinks late, and it ends", () => {
  const doing = doingOf();
  const { container } = render(<TOAST.View stage={stageWith(iglooAt())} doing={doing} rand={() => 0.5} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(4);
  expect(container.querySelectorAll(".toast-glass")).toHaveLength(4);
  beats(5);
  expect(document.body.textContent).toContain("This year: fewer ladders.");
  beats(15);   // the beat they clink on
  expect(container.querySelectorAll(".toast-glass.up")).toHaveLength(3);
  expect(container.querySelectorAll(".toast-ting")).toHaveLength(3);
  beats(2);
  expect(container.querySelectorAll(".toast-glass.up")).toHaveLength(4);
  expect(doing.done).not.toHaveBeenCalled();
  beats(14);
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(doing.build).not.toHaveBeenCalled();
  expect(TOAST.ms).toBeGreaterThanOrEqual(17_000);
});

test("if the stage goes it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  const { unmount } = render(<TOAST.View stage={stageWith(iglooAt())} doing={doing} rand={() => 0.5} />);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  beats(60);
  expect(doing.done).not.toHaveBeenCalled();
  const gone = render(<TOAST.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(gone.container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});

test("no two sit one above the other: one window a tower, the rest along the top", () => {
  const windows = WINDOWS.map((o) => ({ x: 20 + o.column * 3, y: 6 + o.row * 3, w: o.wide * 3, h: WINDOW_TALL * 3 })); // the stage's own
  const { container } = render(<TOAST.View stage={stageWith(iglooAt({ windows }))} doing={doingOf()} rand={() => 0.5} />);
  const xs = [...container.querySelectorAll(".scene-visitor")].map(xOf).sort((a, b) => a - b);
  expect(xs).toHaveLength(4);
  for (let i = 1; i < 4; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(27);
});
