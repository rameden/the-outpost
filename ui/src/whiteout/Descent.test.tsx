// Descent's chase on screen: what the bar says while the chaser's about, the key hints in the air,
// the caught scene giving way to the run-over card and going again from it; and the small drawing
// decisions (the rider's air pose, the warning's pulse) that need no canvas. The slope's rules run
// as they are, with a hand on them after each step to put the chaser (or a catch) where a test wants it.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Game, SlopeEvent } from "./slope.ts";
import { CAMP } from "./looks.ts";
import { newGame, trickNow } from "./slope.ts";
import { BEST, CAUGHT_SHOW, airPose, caughtFrame, chaseStatus, keysFor, offTop, pulseRate, warnPulse } from "./Descent.tsx";
import { Whiteout } from "./Whiteout.tsx";

// After each real step, `after` (if set) may change the game and add events of its own.
const hand = vi.hoisted(() => ({ after: null as null | ((g: Game) => SlopeEvent[] | void) }));
vi.mock("./slope.ts", async (real) => {
  const slope = await real<typeof import("./slope.ts")>();
  return {
    ...slope,
    step: (...args: Parameters<typeof slope.step>) => {
      const events = slope.step(...args);
      return [...events, ...(hand.after?.(args[0]) ?? [])];
    },
  };
});

let frames = new Map<number, FrameRequestCallback>(), nextFrame = 0, clock = 0;
beforeEach(() => {
  hand.after = null;
  frames = new Map(); clock = performance.now();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
// Each call to run() is that many frames, 50 ms apart.
const run = (n: number) => act(() => {
  for (let i = 0; i < n; i++) {
    const due = [...frames.values()];
    frames.clear();
    clock += 50;
    due.forEach((cb) => cb(clock));
  }
});
const press = (key: string, type: "keyDown" | "keyUp" = "keyDown") => fireEvent[type](document.activeElement ?? document.body, { key });
const bar = () => screen.getByRole("region", { name: "Whiteout" });
const stat = (label: string) => within(bar()).getByText(label).nextElementSibling?.textContent;
const status = () => within(bar()).queryByRole("status")?.textContent ?? null;
const keys = () => bar().querySelector(".game-keys")?.textContent ?? "";
const ski = () => { press("ArrowDown"); run(30); press("ArrowDown", "keyUp"); };
const frameMs = 50;

test("caught: the caught scene plays a moment, then the run-over card; Enter goes again on a fresh run", () => {
  render(<Whiteout onClose={() => {}} />);
  ski();
  hand.after = (g) => { hand.after = null; g.over = true; return [{ type: "caught", x: g.rider.x, y: g.rider.y }]; };
  run(1);
  const metres = stat("Metres")!;
  expect(metres).not.toBe("0 m");
  // The scene first: no card yet, but the bar says so, and the best is written down.
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
  expect(status()).toBe(CAMP.words.caught);
  expect(localStorage.getItem(BEST)).toBe(stat("Score"));
  run(Math.ceil((CAUGHT_SHOW * 1000) / frameMs) + 1);
  const card = screen.getByRole("dialog", { name: "Run over" });
  expect(within(card).getByRole("heading").textContent).toBe(CAMP.words.caught);
  expect(within(card).getByText("Metres").nextElementSibling?.textContent).toBe(metres);
  expect(within(card).getByText("Best").nextElementSibling?.textContent).toBe(stat("Score"));
  expect(keys()).toContain("go again");
  // Nothing moves on: the arrows do nothing, and the metres stay put.
  press("ArrowDown"); run(10); press("ArrowDown", "keyUp");
  expect(stat("Metres")).toBe(metres);
  // Enter: a fresh run, the best kept.
  expect(press("Enter")).toBe(false);
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
  expect([stat("Metres"), stat("Style"), stat("Score")]).toEqual(["0 m", "0", "0"]);
  expect(stat("Best")).not.toBe("0");
  expect(keys()).toContain("steer");
  ski();
  expect(stat("Metres")).not.toBe("0 m"); // and it skis
});

test("the run-over card's button goes again too, and a new best says so", () => {
  localStorage.setItem(BEST, "3");
  render(<Whiteout onClose={() => {}} />);
  ski();
  hand.after = (g) => { hand.after = null; g.over = true; return [{ type: "caught", x: g.rider.x, y: g.rider.y }]; };
  run(Math.ceil((CAUGHT_SHOW * 1000) / frameMs) + 2);
  const card = screen.getByRole("dialog", { name: "Run over" });
  expect(within(card).getByText("New best!")).toBeTruthy();
  fireEvent.click(within(card).getByRole("button", { name: "Go again" }));
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
  expect(stat("Metres")).toBe("0 m");
});

test("before the card's up, Enter and Space don't start again; Reset always does", () => {
  render(<Whiteout onClose={() => {}} />);
  ski();
  hand.after = (g) => { hand.after = null; g.over = true; return [{ type: "caught", x: g.rider.x, y: g.rider.y }]; };
  run(2);
  press("Enter"); press(" ");
  expect(stat("Metres")).not.toBe("0 m");
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(stat("Metres")).toBe("0 m");
  expect(status()).toBeNull();
});

test("the bar says what the chaser's up to, in the look's words", () => {
  render(<Whiteout onClose={() => {}} />);
  ski();
  const put = (mode: Game["chaser"]["mode"], lost = false) => {
    hand.after = (g) => { Object.assign(g.chaser, { mode, lost, warn: 2, x: g.rider.x, y: g.rider.y - 5000 }); };
    run(1);
  };
  put("warning");
  expect(status()).toBe("The snow beast is coming!");
  expect(bar().querySelector(".game-status")?.className).toContain("loud");
  put("chasing");
  expect(status()).toBe("The snow beast is after you!");
  put("chasing", true);
  expect(status()).toBe("The snow beast has lost you");
  expect(bar().querySelector(".game-status")?.className).not.toContain("loud");
  put("leaving");
  expect(status()).toBe("The snow beast gives up");
  // In at a hut's door: safe, for a moment.
  hand.after = (g) => { hand.after = null; g.chaser.mode = "leaving"; return [{ type: "hut", id: 1, x: g.rider.x, y: g.rider.y }]; };
  run(1);
  expect(status()).toBe("Safe in the log cabin");
  hand.after = (g) => { g.chaser.mode = "away"; };
  run(50);
  expect(status()).not.toBe("Safe in the log cabin");
});

test("off a ramp the key hints are the tricks, and back on the snow they're the steering", () => {
  render(<Whiteout onClose={() => {}} />);
  expect(keys()).toContain("steer");
  expect(keys()).toContain("hop");
  hand.after = (g) => { g.rider.air = 0.5; g.rider.airLasts = 1; };
  run(1);
  for (const does of ["spin", "flip", "grab"]) expect(keys()).toContain(does);
  expect(keys()).not.toContain("tuck");
  hand.after = (g) => { g.rider.air = 0; };
  run(1);
  expect(keys()).toContain("tuck");
});

// ---------- The drawing's decisions ----------
test("chaseStatus: nothing while it's away; warning and chasing are loud; caught is the look's words", () => {
  const g = newGame(1, { width: 800, height: 600 });
  expect(chaseStatus(g, CAMP, false)).toBeNull();
  g.chaser.mode = "warning";
  expect(chaseStatus(g, CAMP, false)).toEqual({ text: "The snow beast is coming!", loud: true });
  expect(chaseStatus(g, CAMP, true)).toEqual({ text: "Safe in the log cabin" }); // the hut wins
  g.over = true;
  expect(chaseStatus(g, CAMP, true)).toEqual({ text: CAMP.words.caught, loud: true });
  const other = { ...CAMP, words: { chaser: "the yeti", hut: "the igloo", caught: "Yeti'd!" } };
  g.over = false; g.chaser.mode = "chasing";
  expect(chaseStatus(g, other, false)?.text).toBe("The yeti is after you!");
});

test("keysFor: steering on the snow, tricks in the air, going again once it's over", () => {
  expect(keysFor("snow").map(([, d]) => d)).toEqual(["steer", "tuck", "snowplough", "hop", "pause", "land"]);
  expect(keysFor("air")).toEqual([["← →", "spin"], ["↑", "flip"], ["↓", "grab"], ["P", "pause"], ["Esc", "land"]]);
  expect(keysFor("over")[0]).toEqual(["Enter", "go again"]);
});

test("airPose: the air pose with no trick, a spin's frames, a flip turned round, the grab", () => {
  const { air, grab, back } = CAMP.poses;
  expect(airPose(CAMP, 0, null)).toEqual({ drawing: air, mirrored: false, turn: 0 });
  expect(airPose(CAMP, -2, null)).toEqual({ drawing: air, mirrored: true, turn: 0 });
  expect(airPose(CAMP, 1, { trick: "grab", dir: 1, progress: 0.4 })).toEqual({ drawing: grab, mirrored: false, turn: 0 });
  expect(airPose(CAMP, 0, { trick: "spin", dir: 1, progress: 0.5 }).drawing).toBe(back);
  expect(airPose(CAMP, 0, { trick: "spin", dir: -1, progress: 0.25 })).toEqual({ drawing: CAMP.rider.across, mirrored: true, turn: 0 });
  const flip = airPose(CAMP, 0, { trick: "flip", dir: 1, progress: 0.5 });
  expect(flip.drawing).toBe(air);
  expect(flip.turn).toBeCloseTo(Math.PI);
  expect(airPose(CAMP, -1, { trick: "flip", dir: 1, progress: 0.25 }).turn).toBeCloseTo(-Math.PI / 2); // the other way round, facing left
  // and it reads the rules' own trick
  const g = newGame(1, { width: 800, height: 600 });
  Object.assign(g.rider, { air: 0.5, airLasts: 1, trick: "grab", trickDir: 1, trickLeft: 0.1 });
  expect(airPose(CAMP, 0, trickNow(g)).drawing).toBe(grab);
});

test("the warning pulses faster as it runs out, a beat at each whole pulse", () => {
  expect(pulseRate(0)).toBeLessThan(pulseRate(0.5));
  expect(pulseRate(0.5)).toBeLessThan(pulseRate(1));
  expect(pulseRate(2)).toBe(pulseRate(1));
  expect(warnPulse(0)).toBe(1);
  expect(warnPulse(3)).toBeCloseTo(1);
  expect(warnPulse(0.5)).toBeCloseTo(0);
  for (let p = 0; p < 2; p += 0.1) { expect(warnPulse(p)).toBeGreaterThanOrEqual(0); expect(warnPulse(p)).toBeLessThanOrEqual(1); }
});

test("the chaser shows at the top edge once it's mostly above the window; the caught scene loops", () => {
  expect(offTop(-10, 40)).toBe(true);
  expect(offTop(15, 40)).toBe(true);
  expect(offTop(30, 40)).toBe(false);
  const seen = new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map((s) => caughtFrame(CAMP, s)));
  expect([...seen].every((d) => CAMP.caught.includes(d))).toBe(true);
  expect(seen.size).toBe(CAMP.caught.length);
});
