// The arcade's stack as it runs: pieces come in and are drawn, an expedition finishing drops one
// into every well, a TETRIS! flashes the lights, and stopping it leaves nothing behind.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RUN_DONE } from "../../services/bus.service.ts";
import { FLASH_ATTR, startStack } from "./Stack.tsx";
import { CELL } from "./stack.ts";

const drawn = { fillRect: 0 };
const ctx = { setTransform() {}, clearRect() {}, fillRect() { drawn.fillRect++; }, globalAlpha: 1, fillStyle: "", imageSmoothingEnabled: true };
let frames: FrameRequestCallback[] = [];
let now = 0;
// Run frame after frame for `ms`, thirty a second.
const play = (ms: number) => { for (const end = now + ms; now < end;) { now += 34; const next = frames; frames = []; next.forEach((f) => f(now)); } };

beforeEach(() => {
  drawn.fillRect = 0; frames = []; now = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { frames.push(f); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  document.body.innerHTML = "<canvas></canvas>";
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

test("laid out along the window, it sizes its canvas, keeps out from under the Composer, and plays by itself", () => {
  const canvas = document.querySelector("canvas")!;
  const game = startStack(canvas);
  game.place(CELL * 60, [{ left: CELL * 20, right: CELL * 40, above: 10 }], []);
  expect(canvas.style.width).toBe(`${CELL * 60}px`);
  expect(parseInt(canvas.style.height)).toBeGreaterThan(CELL * 10);
  expect(frames.length).toBe(1);
  const before = drawn.fillRect;
  play(30_000);
  expect(drawn.fillRect).toBeGreaterThan(before);
  game.stop();
  expect(frames).toEqual([]);
});

test("nowhere to put a well (the Composer right across): nothing runs", () => {
  const game = startStack(document.querySelector("canvas")!);
  game.place(CELL * 30, [{ left: 0, right: CELL * 30, above: 0 }], []);
  expect(frames).toEqual([]);
  game.stop();
});

test("an expedition finishing drops a piece into every well; stopping it takes its flash off the page", () => {
  const game = startStack(document.querySelector("canvas")!);
  game.place(CELL * 40, [], []);
  play(2_000);
  window.dispatchEvent(new Event(RUN_DONE));
  play(100);
  document.documentElement.dataset[FLASH_ATTR] = "";
  game.stop();
  expect(document.documentElement.dataset[FLASH_ATTR]).toBeUndefined();
  window.dispatchEvent(new Event(RUN_DONE)); // (stopped: nothing more happens)
  expect(frames).toEqual([]);
});

test("the best score is kept in this browser as it's beaten", () => {
  const game = startStack(document.querySelector("canvas")!);
  game.place(CELL * 80, [], []);
  play(120_000);
  game.stop();
  expect(Number(localStorage.getItem("camp-arcade-hi"))).toBeGreaterThan(0);
});
