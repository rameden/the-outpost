// The crew at the dwarves' party stage: six work at it while it goes up, passing crates and bulbs along;
// when it's done the bulbs light in a chase and they cheer and go; dwarves look out of its windows;
// midnight sets the finale off; with less motion, nothing moves.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MIDNIGHT } from "../../visitors/midnight.ts";
import { STAGE_ROWS, THE_STAGE } from "../../utils/newyearstage.ts";
import { PLAY_NOW } from "../useDrift.ts";
import { CHEERS, SAYS, StageCrew } from "./Stage.tsx";
import { STAGE } from "./build.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const at = { left: 200, bottom: 20, rows: STAGE_ROWS, side: -1 as const, ground: 24, surface: () => 24, rand: () => 0.5 };
const stage = (props: Partial<Parameters<typeof StageCrew>[0]> = {}) =>
  <StageCrew {...at} built={10} building peek={false} still={false} {...props} />;
const dwarves = () => document.querySelectorAll(".ny-stage-life .scene-visitor");
const bubbles = () => [...document.querySelectorAll(".ny-stage-life .scene-bubble")].map((b) => b.textContent);

test("it's a build the engine can run: a minute of rows, started sooner than Winter's", () => {
  expect(STAGE.shape).toBe(THE_STAGE.shape);
  expect(STAGE.rowMs * STAGE.shape.length).toBe(60_000);
  expect(STAGE.wants(0, 4, 0, 8_000)).toBe(true);
  expect(Object.keys(STAGE.cells).sort()).toEqual([...new Set(STAGE.shape.join("").replaceAll(".", ""))].sort());
  expect(STAGE.columns).toBe(STAGE.shape[0].length);
});

test("six dwarves work at it while it goes up, a block moving along them every other beat", () => {
  render(stage());
  expect(dwarves()).toHaveLength(6);
  expect(document.querySelector(".ny-ladder")).not.toBeNull();
  expect(document.querySelector(".ny-boombox")).not.toBeNull();
  expect(document.querySelectorAll(".ny-cube").length).toBeGreaterThan(4);
  const lobs = () => document.querySelectorAll(".scene-lob").length;
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) { seen.push(lobs()); pass(500); }
  expect(seen.every((n) => n === 2 || n === 3)).toBe(true);
  expect(document.querySelector(".ny-lit")).toBeNull(); // not lit till it's done
});

test("crates and boxes of bulbs both go up", () => {
  render(stage({ built: 20 }));
  const kinds = new Set<string>();
  for (let i = 0; i < 12; i++) { document.querySelectorAll(".scene-lob-ball").forEach((b) => kinds.add(b.className.includes("ny-box-lob") ? "box" : "crate")); pass(500); }
  expect(kinds).toEqual(new Set(["box", "crate"]));
});

test("the foreman calls out directions, and the ones on top stand where the row's being laid", () => {
  render(stage({ built: 20 }));
  expect(bubbles()).toHaveLength(1);
  const first = bubbles()[0];
  pass(500 * 6);
  expect(bubbles()[0]).not.toBe(first);
  expect(document.querySelector(".ny-hold")).not.toBeNull(); // the megaphone
});

test("what's said fits a bubble", () => {
  const all = [...Object.values(SAYS).flat(), ...CHEERS];
  for (const line of all) expect(line.replace("{n}", "60").replace("{rows}", "60").replace("{year}", "2027").length).toBeLessThanOrEqual(38);
});

test("once it's done the bulbs light in a chase, then the crew cheer for a few seconds, and go", () => {
  const { rerender } = render(stage());
  expect(dwarves()).toHaveLength(6);
  rerender(stage({ built: STAGE_ROWS, building: false }));
  const lit = document.querySelectorAll(".ny-lit");
  expect(lit.length).toBe(THE_STAGE.bulbs.length);
  expect(document.querySelectorAll(".ny-lit.chasing").length).toBe(lit.length);
  expect(dwarves()).toHaveLength(0);
  pass(3_000);
  expect(document.querySelectorAll(".ny-lit.chasing")).toHaveLength(0);
  expect(dwarves()).toHaveLength(6);
  expect(bubbles()).toHaveLength(1);
  pass(5_100);
  expect(dwarves()).toHaveLength(0);
});

test("a stage that's already standing shines, no chase and no cheer", () => {
  render(stage({ built: STAGE_ROWS, building: false }));
  expect(document.querySelectorAll(".ny-lit").length).toBe(THE_STAGE.bulbs.length);
  expect(document.querySelectorAll(".ny-lit.chasing")).toHaveLength(0);
  expect(dwarves()).toHaveLength(0);
});

test("dwarves look out of the windows now and then, but not while something else is on", () => {
  const { rerender } = render(stage({ built: STAGE_ROWS, building: false, peek: true }));
  pass(700);
  expect(document.querySelectorAll(".ny-head").length).toBeGreaterThan(0);
  expect(document.querySelectorAll(".ny-head").length).toBeLessThanOrEqual(2);
  rerender(stage({ built: STAGE_ROWS, building: false, peek: false }));
  expect(document.querySelectorAll(".ny-head")).toHaveLength(0);
});

test("with less motion nothing moves: no dwarves, no heads, no blinking, the bulbs just shine", () => {
  const { rerender } = render(stage({ still: true }));
  expect(dwarves()).toHaveLength(0);
  rerender(stage({ built: STAGE_ROWS, building: false, peek: true, still: true }));
  pass(10_000);
  expect(dwarves()).toHaveLength(0);
  expect(document.querySelectorAll(".ny-head")).toHaveLength(0);
  expect(document.querySelectorAll(".ny-lit").length).toBeGreaterThan(0);
  expect(document.querySelectorAll(".ny-lit[class*=blink]")).toHaveLength(0);
});

test("at midnight, while it stands, the finale is asked for (and again if something's on); not before it's done", () => {
  const asked = vi.fn();
  const listen = (ev: Event) => asked((ev as CustomEvent<string>).detail);
  window.addEventListener(PLAY_NOW, listen);
  const { rerender } = render(stage());
  window.dispatchEvent(new Event(MIDNIGHT));
  expect(asked).not.toHaveBeenCalled();
  rerender(stage({ built: STAGE_ROWS, building: false, peek: true }));
  window.dispatchEvent(new Event(MIDNIGHT));
  expect(asked).toHaveBeenCalledWith("finale");
  asked.mockClear();
  pass(4_000);
  expect(asked).toHaveBeenCalledTimes(1);
  rerender(stage({ built: STAGE_ROWS, building: false, peek: false })); // it's started
  pass(8_000);
  expect(asked).toHaveBeenCalledTimes(1);
  window.removeEventListener(PLAY_NOW, listen);
});
