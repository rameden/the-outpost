// The scenes' clock: steps, standing still while the page is hidden, and nothing left running.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setClockSource, useSceneBeat, useSceneClock } from "./clock.ts";

let hidden = false;
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const look = (away: boolean) => act(() => { hidden = away; document.dispatchEvent(new Event("visibilitychange")); });

beforeEach(() => { vi.useFakeTimers(); hidden = false; setClockSource({ hidden: () => hidden }); });
afterEach(() => { setClockSource(); vi.useRealTimers(); });

test("it counts in whole steps, each told by its time", () => {
  const { result } = renderHook(() => useSceneClock(80));
  expect(result.current).toBe(0);
  pass(79);
  expect(result.current).toBe(0);
  pass(1);
  expect(result.current).toBe(80);
  pass(81);
  expect(result.current).toBe(160);
  pass(800);
  expect(result.current).toBe(960);
});

test("it asks for a frame only when a step is due, not every frame", () => {
  let frames = 0;
  setClockSource({ hidden: () => hidden, frame: (run) => { frames++; return requestAnimationFrame(() => run()); } });
  renderHook(() => useSceneClock(500));
  pass(2_000);
  expect(frames).toBe(4);
});

test("it stands still while the page is hidden, and goes on from there", () => {
  const { result } = renderHook(() => useSceneClock(100));
  pass(300);
  expect(result.current).toBe(300);
  look(true);
  expect(vi.getTimerCount()).toBe(0);
  pass(60_000);
  expect(result.current).toBe(300);
  look(false);
  pass(100);
  expect(result.current).toBe(400);
});

test("a beat stops while it's off and goes on from where it was", () => {
  const { result, rerender } = renderHook(({ on }) => useSceneBeat(500, on), { initialProps: { on: true } });
  pass(1_000);
  expect(result.current).toBe(2);
  rerender({ on: false });
  pass(5_000);
  expect(result.current).toBe(2);
  rerender({ on: true });
  pass(500);
  expect(result.current).toBe(3);
});

test("two parts keep their own steps, and nothing's left when they're gone", () => {
  const a = renderHook(() => useSceneClock(60)), b = renderHook(() => useSceneClock(500));
  pass(600);
  expect(a.result.current).toBe(600);
  expect(b.result.current).toBe(500);
  a.unmount();
  pass(500);
  expect(b.result.current).toBe(1_000);
  b.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
