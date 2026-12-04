// Avalanche on the page: picked from Whiteout's bar (and Descent picked back), its bar and haze,
// pausing and resuming, the page put back by Reset, pausing, landing and switching, its own best,
// the run-over card after a catch, and the builders' knock-over decision, which needs no canvas.
// The run's rules (laps.ts) run as they are, with a hand on them after each step where a test
// wants a catch; the page under the rider is whatever the test says (jsdom lays nothing out).
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GONE } from "../egg/targets.ts";
import { BEST, KICKER, KNOCKED_LINES, builderBox, knocks } from "./Avalanche.tsx";
import { BEST as DESCENT_BEST } from "./Descent.tsx";
import { CAUGHT_SHOW } from "./draw.ts";
import { HAZE, HIT_FLASH, MARK } from "./games.ts";
import { CAMP } from "./looks.ts";
import { newRun, type LapEvent, type Run } from "./laps.ts";
import { Whiteout } from "./Whiteout.tsx";

// After each real step, `after` (if set) may change the run and add events of its own.
const hand = vi.hoisted(() => ({ after: null as null | ((r: Run) => LapEvent[] | void) }));
vi.mock("./laps.ts", async (real) => {
  const laps = await real<typeof import("./laps.ts")>();
  return {
    ...laps,
    stepRun: (...args: Parameters<typeof laps.stepRun>) => {
      const events = laps.stepRun(...args);
      return [...events, ...(hand.after?.(args[0]) ?? [])];
    },
  };
});

// The page: an icon button (small enough to plough) under every point the rider touches, once
// `onPage` says so; nothing (snow) otherwise.
const sizes = new Map<Element, { w: number; h: number }>();
let under: Element[] = [];
const doc = document as unknown as Record<string, unknown>;
let frames = new Map<number, FrameRequestCallback>(), nextFrame = 0, clock = 0;
beforeEach(() => {
  hand.after = null;
  frames = new Map(); clock = performance.now();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const s = sizes.get(this) ?? { w: 1200, h: 800 };
    return { left: 100, top: 100, right: 100 + s.w, bottom: 100 + s.h, width: s.w, height: s.h, x: 100, y: 100, toJSON: () => ({}) } as DOMRect;
  });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => real(el)); // (jsdom has no ::before to ask about)
  doc.elementsFromPoint = () => under;
  doc.elementFromPoint = () => under[0] ?? null;
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  sizes.clear();
  under = [];
  delete doc.elementsFromPoint;
  delete doc.elementFromPoint;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
// Each call to run() is that many frames, 50 ms apart.
const frameMs = 50;
const run = (n: number) => act(() => {
  for (let i = 0; i < n; i++) {
    const due = [...frames.values()];
    frames.clear();
    clock += frameMs;
    due.forEach((cb) => cb(clock));
  }
});
const press = (key: string, type: "keyDown" | "keyUp" = "keyDown") => fireEvent[type](document.activeElement ?? document.body, { key });
const bar = () => screen.getByRole("region", { name: "Whiteout" });
const stat = (label: string) => within(bar()).getByText(label).nextElementSibling?.textContent;
const status = () => within(bar()).queryByRole("status")?.textContent ?? null;
const pick = (name: "Avalanche" | "Descent") => fireEvent.click(within(bar()).getByRole("button", { name }));

// A page with an icon on it, and the icon under the rider.
const icon = () => {
  const root = document.createElement("div");
  root.id = "root";
  root.innerHTML = `<div id="panel"><button id="icon" style="background-color: rgb(0, 0, 255)"></button></div>`;
  document.body.prepend(root);
  const el = document.getElementById("icon")!;
  sizes.set(el, { w: 28, h: 28 });
  return el;
};
const onPage = (el: Element) => { under = [el]; };
const avalanche = (onClose = () => {}) => { const r = render(<Whiteout onClose={onClose} />); pick("Avalanche"); return r; };

test("the bar offers Avalanche beside Descent, and switching between them works", () => {
  render(<Whiteout onClose={() => {}} />);
  const haze = document.querySelector<HTMLElement>(".whiteout-haze")!;
  expect(haze.style.opacity).toBe(String(HAZE.descent));
  pick("Avalanche");
  expect(within(bar()).getByRole("button", { name: "Avalanche" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(bar()).getByRole("button", { name: "Descent" }).getAttribute("aria-pressed")).toBe("false");
  expect(haze.style.opacity).toBe(String(HAZE.avalanche));
  expect(HAZE.avalanche).toBeLessThan(HAZE.descent); // the page shows through: it's the slope
  expect([...bar().querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Lap", "Flattened", "Score", "Best"]);
  expect([stat("Lap"), stat("Flattened"), stat("Score"), stat("Best")]).toEqual(["1", "0", "0", "0"]);
  // Snow and air: the same key hints as Descent's.
  expect(bar().querySelector(".game-keys")?.textContent).toContain("snowplough");
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "]) expect(press(key)).toBe(false);
  pick("Descent");
  expect([...bar().querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Metres", "Style", "Score", "Best"]);
  expect(haze.style.opacity).toBe(String(HAZE.descent));
});

test("it skis down the page, ploughing through what's under it, and the bar counts it", () => {
  const el = icon();
  avalanche();
  onPage(el);
  run(3);
  expect(el.hasAttribute(GONE)).toBe(true); // flattened
  expect(stat("Flattened")).toBe("1");
  expect(Number(stat("Score"))).toBeGreaterThan(0);
  expect(document.querySelector(".whiteout-over")).toBeNull();
});

test("the builders turn out once something's down, and put it back", () => {
  const el = icon();
  avalanche();
  onPage(el);
  run(3);
  under = [];
  expect(el.hasAttribute(GONE)).toBe(true);
  run(400); // (one builder, in from an edge, there on foot, and the job done: 20 s is plenty)
  expect(el.hasAttribute(GONE)).toBe(false);
  expect(stat("Flattened")).toBe("1"); // what you flattened still counts
});

test("pausing puts the page back and gives it the keys; resuming takes it apart again and carries on", () => {
  const el = icon();
  const onClose = vi.fn();
  avalanche(onClose);
  onPage(el);
  run(3);
  const score = stat("Score");
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(el.hasAttribute(GONE)).toBe(false); // the page, whole, while you're away
  expect(screen.getByRole("region", { name: "Whiteout, paused" }).textContent).toContain(`Paused · Avalanche · Lap 1 · ${score}`);
  run(10);
  for (const key of ["ArrowDown", " ", "p", "Escape"]) expect(press(key)).toBe(true); // the page's keys
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(el.hasAttribute(GONE)).toBe(true); // as it was
  expect(stat("Score")).toBe(score); // the same run
  expect(press("ArrowDown")).toBe(false);
});

test("Reset puts the page back and starts a new run; the best stays", () => {
  const el = icon();
  avalanche();
  onPage(el);
  run(3);
  expect(el.hasAttribute(GONE)).toBe(true);
  under = [];
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(el.hasAttribute(GONE)).toBe(false);
  expect([stat("Lap"), stat("Flattened"), stat("Score")]).toEqual(["1", "0", "0"]);
  expect(stat("Best")).not.toBe("0");
});

test("landing, and switching to Descent, put the page back", () => {
  const el = icon();
  const onClose = vi.fn();
  const { unmount } = avalanche(onClose);
  onPage(el);
  run(3);
  pick("Descent");
  expect(el.hasAttribute(GONE)).toBe(false);
  pick("Avalanche");
  run(3);
  expect(el.hasAttribute(GONE)).toBe(true);
  expect(press("Escape")).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
  unmount(); // (whoever showed it takes it away)
  expect(el.hasAttribute(GONE)).toBe(false);
  expect(press("ArrowDown")).toBe(true); // and the keys are given back
});

test("the best is kept under its own key, apart from Descent's", () => {
  localStorage.setItem(BEST, "7");
  localStorage.setItem(DESCENT_BEST, "999");
  const el = icon();
  const { unmount } = avalanche();
  expect(stat("Best")).toBe("7");
  onPage(el);
  run(3);
  under = [];
  hand.after = (r) => { hand.after = null; r.style += 40; };
  run(1);
  const score = stat("Score")!;
  expect(Number(score)).toBeGreaterThan(7);
  expect(stat("Best")).toBe(score);
  expect(status()).toBe("New best");
  fireEvent.click(screen.getByRole("button", { name: "Pause" })); // (pausing writes it down)
  expect(localStorage.getItem(BEST)).toBe(score);
  expect(localStorage.getItem(DESCENT_BEST)).toBe("999");
  unmount();
  avalanche();
  expect(stat("Best")).toBe(score);
});

test("caught: the caught scene, then the run-over card; Enter goes again on a fresh run", () => {
  const el = icon();
  avalanche();
  onPage(el);
  run(3);
  under = [];
  hand.after = (r) => { hand.after = null; r.over = true; return [{ type: "caught", x: r.rider.x, y: r.rider.y }]; };
  run(1);
  const score = stat("Score")!;
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
  expect(status()).toBe(CAMP.words.caught);
  expect(localStorage.getItem(BEST)).toBe(score);
  run(Math.ceil((CAUGHT_SHOW * 1000) / frameMs) + 1);
  const card = screen.getByRole("dialog", { name: "Run over" });
  expect(within(card).getByRole("heading").textContent).toBe(CAMP.words.caught);
  expect([...card.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Laps", "Flattened", "Style", "Score", "Best"]);
  expect(within(card).getByText("Flattened").nextElementSibling?.textContent).toBe("1");
  expect(within(card).getByText("Score").nextElementSibling?.textContent).toBe(score);
  expect(bar().querySelector(".game-keys")?.textContent).toContain("go again");
  expect(el.hasAttribute(GONE)).toBe(true); // (the page stays as it was till you go again: the builders may yet mend it)
  expect(press("Enter")).toBe(false);
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
  expect([stat("Lap"), stat("Flattened"), stat("Score")]).toEqual(["1", "0", "0"]);
  expect(el.hasAttribute(GONE)).toBe(false); // going again puts it back, as Reset does
});

test("the run-over card's button goes again too", () => {
  avalanche();
  run(2);
  hand.after = (r) => { hand.after = null; r.over = true; return [{ type: "caught", x: r.rider.x, y: r.rider.y }]; };
  run(Math.ceil((CAUGHT_SHOW * 1000) / frameMs) + 2);
  fireEvent.click(within(screen.getByRole("dialog", { name: "Run over" })).getByRole("button", { name: "Go again" }));
  expect(screen.queryByRole("dialog", { name: "Run over" })).toBeNull();
});

// ---------- Knocking a builder over ----------
test("knocks: skiing into a builder on the snow, but not over it in the air, tumbling, or once it's over", () => {
  const field = { width: 800, height: 600 };
  const fresh = () => { const r = newRun(1, field); Object.assign(r.rider, { x: 300, y: 200 }); return r; };
  const there = { x: 305, y: 210 }, away = { x: 360, y: 200 };
  expect(knocks(fresh(), there)).toBe(true);
  expect(knocks(fresh(), away)).toBe(false);
  const hop = fresh(); hop.rider.hop = 0.2;
  expect(knocks(hop, there)).toBe(false);
  const air = fresh(); air.rider.air = 0.5;
  expect(knocks(air, there)).toBe(false);
  const down = fresh(); down.rider.down = 0.5;
  expect(knocks(down, there)).toBe(false);
  const over = fresh(); over.over = true;
  expect(knocks(over, there)).toBe(false);
  expect(builderBox({ x: 10, y: 20 })).toEqual({ x: 10, y: 20, w: 20, h: 26 });
});

test("a knocked builder's shout is one of theirs, and never says it missed", () => {
  expect(KNOCKED_LINES.length).toBeGreaterThan(2);
  expect(KNOCKED_LINES).not.toContain("Missed me!");
});

// ---------- The marks ----------
// A canvas that writes down what's drawn on it: each call, and the colours it was drawn in.
type Call = { name: string; args: unknown[]; stroke: unknown; fill: unknown };
const drawing = () => {
  const calls: Call[] = [];
  const state: Record<string | symbol, unknown> = {};
  const anything: unknown = new Proxy(function () {}, { get: (_, k) => (k === "width" || k === "height" ? 10 : anything), apply: () => anything });
  const ctx = new Proxy(state, {
    get: (t, k) => (k in t ? t[k] : typeof k === "string" ? (...args: unknown[]) => { calls.push({ name: k, args, stroke: t.strokeStyle, fill: t.fillStyle }); return anything; } : undefined),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  // The last frame's calls, from its clearRect on.
  return () => calls.slice(calls.map((c) => c.name).lastIndexOf("clearRect"));
};
// Lay the page out: each element at the box given, and a point answered with the innermost one there.
const layOut = (boxes: [Element, number, number, number, number][]) => {
  const at = new Map(boxes.map(([el, left, top, w, h]) => [el, { left, top, w, h }]));
  vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
    const b = at.get(this) ?? { left: 0, top: 0, w: 0, h: 0 };
    return { left: b.left, top: b.top, right: b.left + b.w, bottom: b.top + b.h, width: b.w, height: b.h, x: b.left, y: b.top, toJSON: () => ({}) } as DOMRect;
  });
  const under = (x: number, y: number) => boxes.filter(([, l, t, w, h]) => x >= l && x < l + w && y >= t && y < t + h).map(([el]) => el).reverse();
  doc.elementsFromPoint = under;
  doc.elementFromPoint = (x: number, y: number) => under(x, y)[0] ?? null;
};
const page = (html: string) => {
  const root = document.createElement("div");
  root.id = "root";
  root.innerHTML = html;
  document.body.prepend(root);
  return (id: string) => document.getElementById(id)!;
};

test("the bar says what the marks mean", () => {
  avalanche();
  const keys = bar().querySelector(".game-keys")!;
  expect(keys.textContent).toContain("orange: crash");
  expect(keys.textContent).toContain("blue: jump");
  expect(keys.querySelector(".game-legend i.box")).not.toBeNull(); // drawn as the netting is…
  expect(keys.querySelector(".game-legend i.line")).not.toBeNull(); // …and the heading's line
});

test("each solid thing is drawn in orange netting and each heading with a blue line and a kicker, under everything else", () => {
  const frame = drawing();
  const el = page(`<div id="panel"><h2 id="title">Jobs</h2><div id="card" style="border: 1px solid rgb(0, 0, 0)"></div></div>`);
  layOut([[el("root"), 0, 0, 1024, 768], [el("panel"), 0, 0, 1024, 768], [el("title"), 100, 400, 600, 28], [el("card"), 100, 500, 200, 100]]);
  avalanche();
  run(1);
  const calls = frame();
  const at = (name: string, ...args: unknown[]) => calls.findIndex((c) => c.name === name && JSON.stringify(c.args) === JSON.stringify(args));
  const net = at("strokeRect", 101, 501, 198, 98);
  expect(net).toBeGreaterThan(0);
  expect(calls[net].stroke).toBe(MARK.solid);
  expect(calls[at("fillRect", 100, 500, 200, 100)].fill).toBe(MARK.solid); // the faint tint under it
  const line = at("fillRect", 100, 426, 600, 2);
  expect(calls[line].fill).toBe(MARK.ramp);
  expect(at("lineTo", 100 + KICKER.w, 426 - KICKER.h)).toBeGreaterThan(line); // the kicker, at the left end
  // First on the canvas, so the rider and everything else is drawn over them; square corners only.
  expect(calls[1].name).toBe("save");
  const done = calls.findIndex((c) => c.name === "restore");
  expect(net).toBeLessThan(done);
  expect(line).toBeLessThan(done);
  expect(calls.slice(0, done).some((c) => /arc|roundRect|quadratic|bezier/i.test(c.name))).toBe(false);
});

test("a crash into something solid flashes its netting red for a moment", () => {
  const frame = drawing();
  const el = page(`<div id="panel"><div id="card" style="border: 1px solid rgb(0, 0, 0)"></div></div>`);
  layOut([[el("root"), 0, 0, 1024, 768], [el("panel"), 0, 0, 1024, 768], [el("card"), 362, 0, 300, 200]]); // where the rider comes in (the middle of the top)
  avalanche();
  const netting = () => frame().find((c) => c.name === "strokeRect")?.stroke;
  run(1);
  expect(netting()).toBe(MARK.hit);
  run(Math.ceil((HIT_FLASH * 1000) / frameMs) + 1);
  expect(netting()).toBe(MARK.solid);
});
