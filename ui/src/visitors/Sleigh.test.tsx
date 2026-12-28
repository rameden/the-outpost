import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Sleigh } from "./Sleigh.tsx";
import { FADE_MS, FLY_MS, REST_MS, SLEIGH } from "./sleigh.ts";

// jsdom has no canvas: a stand-in that counts how often the whole of it is painted again. Frames
// are handed out by hand, so a tab can go hidden (no frames for a while) in the middle of a flight.
let paints = 0, now = 0, due: FrameRequestCallback | null = null;
const context = new Proxy({}, {
  get: (_, key) => (key === "clearRect" ? () => { paints++; } : () => {}),
  set: () => true,
}) as unknown as CanvasRenderingContext2D;

beforeEach(() => {
  paints = 0; now = 1_000; due = null;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as never);
  vi.stubGlobal("requestAnimationFrame", (tick: FrameRequestCallback) => { due = tick; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { due = null; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const frame = (ms: number) => { now += ms; const tick = due; due = null; act(() => tick?.(now)); };
const run = (ms: number) => { for (let t = 0; t < ms && due; t += 40) frame(40); };
const send = () => act(() => { window.dispatchEvent(new Event(SLEIGH)); });
const sleigh = () => document.querySelector(".sleigh");
const over = FLY_MS[1] + 5_000 + REST_MS + FADE_MS; // crossed, its presents down, sat and gone

test("a flight the tab was hidden in the middle of carries on and ends, and another can come", () => {
  render(<Sleigh rand={() => 0.5} />);
  send();
  run(1_000);
  frame(10 * 60_000);
  expect(sleigh()).not.toBeNull();
  run(over);
  expect(sleigh()).toBeNull();
  send();
  expect(sleigh()).not.toBeNull();
});

test("it's painted while something moves, and left alone while a present only sits there", () => {
  render(<Sleigh rand={() => 0.5} />);
  send();
  run(1_000);
  expect(paints).toBeGreaterThan(20);
  run(FLY_MS[1] + 4_000);
  const sitting = paints;
  run(10_000);
  expect(sleigh()).not.toBeNull();
  expect(paints).toBe(sitting);
  // Going, it fades: painted again.
  run(REST_MS);
  expect(paints).toBeGreaterThan(sitting);
  expect(sleigh()).toBeNull();
});
