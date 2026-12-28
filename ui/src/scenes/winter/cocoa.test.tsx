// The cocoa break on the igloo: only on a finished igloo, elves with mugs along its roof,
// a few lines said, and it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Doing } from "../scene.ts";
import { COCOA } from "./cocoa.tsx";
import { xOf, yOf } from "../bits.fixtures.ts";
import { domedIgloo, iglooAt, stageWith } from "./snow.fixtures.ts";

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const beats = (n: number) => { for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(500); }); };
const doingOf = () => ({ dig: vi.fn(), pile: vi.fn(), build: vi.fn<Doing["build"]>(), done: vi.fn() }) satisfies Doing;

test("it can happen only while the igloo's finished", () => {
  expect(COCOA.can(stageWith(null))).toBe(false);
  expect(COCOA.can(stageWith(iglooAt({ done: false })))).toBe(false);
  expect(COCOA.can(stageWith(iglooAt()))).toBe(true);
});

test("four elves with mugs on the igloo say their lines, and it's done in about fifteen seconds", () => {
  const doing = doingOf();
  const { container } = render(<COCOA.View stage={stageWith(iglooAt())} doing={doing} rand={() => 0.5} />);
  expect(container.querySelectorAll(".scene-visitor").length).toBe(4);
  expect(container.querySelectorAll(".cocoa-mug").length).toBe(4);
  beats(2);
  expect(document.body.textContent).toContain("Finally, a break.");
  beats(9);
  expect(document.body.textContent).toContain("OW! My tongue!");
  beats(5);
  expect(container.querySelector(".cocoa-drop")).not.toBeNull();
  expect(doing.done).not.toHaveBeenCalled();
  beats(13);
  expect(doing.done).toHaveBeenCalledTimes(1);
  expect(doing.build).not.toHaveBeenCalled();
  expect(COCOA.ms).toBeGreaterThanOrEqual(14_500);
});

test("if the igloo goes it ends at once, and unmounted it stops", () => {
  const doing = doingOf();
  const stage = stageWith(iglooAt());
  const { unmount, container } = render(<COCOA.View stage={stage} doing={doing} rand={() => 0.5} />);
  unmount();
  beats(60);
  expect(doing.done).not.toHaveBeenCalled();
  const gone = render(<COCOA.View stage={stageWith(null)} doing={doing} rand={() => 0.5} />);
  expect(gone.container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
  void container;
});

test("on the igloo's own roof each pair sit near enough level, and nobody's in anybody's lap", () => {
  const { container } = render(<COCOA.View stage={stageWith(domedIgloo())} doing={doingOf()} rand={() => 0.5} />);
  const seats = [...container.querySelectorAll(".scene-visitor")].map((el) => ({ x: xOf(el), y: yOf(el) })).sort((a, b) => a.x - b.x);
  expect(seats).toHaveLength(4);
  for (const [a, b] of [[0, 1], [2, 3]]) expect(Math.abs(seats[a].y - seats[b].y)).toBeLessThanOrEqual(6);   // two drift pixels
  for (let i = 1; i < 4; i++) expect(seats[i].x - seats[i - 1].x).toBeGreaterThanOrEqual(27);
});
