// Halloween's heap of sweets along the bottom of the window: flecked with candy corn and wrappers,
// deeper as the week goes on and never deeper than that, building up while the crew work, in a lump
// now and then for less motion, swept back by the spooks, and eaten (fading) by Feast; and a candy
// cottage the spooks build on it when the camp's quiet.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "../Ground.tsx";
import { GroundControls } from "../GroundControls.tsx";
import { CANDY_COLOURS, HALLOWEEN, candyDepth } from "./pack.ts";
import { askGround, ground } from "../../stores/ground.store.ts";
import { SPOOKS } from "../../visitors/spooks.ts";
import { BUILD, COTTAGE_ROWS } from "../../utils/cottage.ts";
import { FEAST } from "./feast.tsx";
import { DIG, type Dig } from "../../visitors/Visitors.tsx";
import { planVisit } from "../../visitors/visit.ts";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

const pile = () => document.querySelector<SVGSVGElement>(".scene-ground")!;
const columns = () => [...pile().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , t]) => ({ x: +x, rows: +t / 3 }));
const pixels = () => columns().reduce((sum, c) => sum + c.rows, 0);
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ticking = (y: number, m: number, d: number) => { vi.useFakeTimers(); vi.setSystemTime(new Date(y, m - 1, d, 12)); };

test("it's deeper as Halloween's week goes on: 30 px on its first day, 60 on the 31st, and out of season as on the first", () => {
  expect(candyDepth(new Date(2026, 9, 24))).toBe(0);
  expect(candyDepth(new Date(2026, 9, 31))).toBe(1);
  expect(candyDepth(new Date(2026, 11, 6))).toBeNull();
  ticking(2026, 10, 24);
  const first = render(<Ground pack={HALLOWEEN} />);
  expect(pile().dataset.rows).toBe("10");
  first.unmount(); localStorage.clear();
  vi.setSystemTime(new Date(2026, 9, 31, 12));
  render(<Ground pack={HALLOWEEN} />);
  expect(pile().dataset.rows).toBe("20");
});

test("it's a plum heap flecked with candy corn and wrappers, in a colour of its own for light and dark, still", () => {
  const own = readFileSync(join(import.meta.dirname, "../../styles/halloween.css"), "utf8");
  expect(own).toContain('[data-scene="halloween"] { --ground-body: var(--candy-body); --ground-rim: var(--candy-rim); }');
  expect(own).toMatch(/\[data-theme="dark"\] \{ --candy-body: #[0-9a-f]{6}; --candy-rim: #[0-9a-f]{6}; \}/);
  expect(own).not.toMatch(/animation|@keyframes/); // nothing in it pulses
  expect(own).toContain(".decor-pumpkins .pumpkin:not(.carved) { opacity: 1; }"); // the pumpkins sit solid on it
  document.body.innerHTML = '<header class="pc-top"></header>';
  ticking(2026, 10, 28);
  render(<Ground pack={HALLOWEEN} />);
  expect(pile().dataset.scene).toBe("halloween");
  expect(pile().getAttribute("aria-hidden")).toBe("true");
  const fill = [...pile().querySelectorAll("pattern#flecks-halloween rect")].map((r) => r.getAttribute("fill"));
  expect(new Set(fill)).toEqual(new Set(CANDY_COLOURS));
  expect(document.querySelector(".scene-cap, .scene-fort")).toBeNull();
  expect(ground.get().words).toMatchObject({ what: "sweets", clear: "Sweep", away: "Feast" });
});

test("the top bar says Sweep and Feast, and with nothing there, that there are no sweets to sweep", () => {
  act(() => ground.set({ words: HALLOWEEN.words, any: false, doing: null }));
  render(<GroundControls />);
  expect(screen.getByRole("button", { name: "Sweep" }).title).toBe("No sweets to sweep");
  expect(screen.getByRole("button", { name: "Feast" })).toBeTruthy();
  act(() => ground.set({ words: null }));
});

test("it builds up, faster with the crew at work, and never past its height; for less motion, in a lump every half minute", () => {
  ticking(2026, 10, 26);
  const idle = render(<Ground pack={HALLOWEEN} />);
  const idle0 = pixels();
  pass(20_000);
  const idleGrew = pixels() - idle0;
  idle.unmount(); localStorage.clear();
  const busy = render(<Ground pack={HALLOWEEN} busy={3} />);
  const busy0 = pixels();
  pass(20_000);
  expect(idleGrew).toBeGreaterThan(0);
  expect(pixels() - busy0).toBeGreaterThan(idleGrew * 3);
  pass(15 * 60_000);
  const full = columns();
  expect(Math.max(...full.map((c) => c.rows))).toBe(+pile().dataset.rows!);
  pass(60_000);
  expect(columns()).toEqual(full);
  busy.unmount(); localStorage.clear();
  render(<Ground pack={HALLOWEEN} busy={2} still />);
  const was = pixels();
  pass(29_000);
  expect(pixels()).toBe(was);
  pass(1_000);
  expect(pixels()).toBeGreaterThan(was);
});

test("Sweep calls the spooks out with their brooms, the sweets go where one sweeps, and the sweep works the bottom edge", () => {
  ticking(2026, 10, 30);
  localStorage.setItem(HALLOWEEN.kept, JSON.stringify({ h: Array(400).fill(30) }));
  const asked: unknown[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener(SPOOKS.event, heard);
  render(<Ground pack={HALLOWEEN} visitors />);
  act(() => askGround("clear"));
  window.removeEventListener(SPOOKS.event, heard);
  expect(asked[0]).toMatchObject({ job: "sweep" });
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "sweep", x: 300, to: 300, ms: 0 } })); });
  pass(10);
  expect(columns().filter((c) => c.x >= 297 && c.x <= 303)).toEqual([]);
  const sweep = SPOOKS.jobs.find((j) => j.name === HALLOWEEN.clearJob)!;
  expect([sweep.ground, !!sweep.travel]).toEqual([true, true]);
  for (let i = 0; i < 5; i++) expect(planVisit(SPOOKS, 1280, Math.random, new Set(), sweep).rise).toBe(0);
});

test("when the camp's quiet the spooks build a candy cottage on the heap, a row at a time, every five to ten minutes, and the feast eats it", () => {
  expect(HALLOWEEN.build?.everyMs).toEqual([300_000, 600_000]);
  expect(HALLOWEEN.activities.filter((a) => a.ending)).toEqual([FEAST]);
  const own = readFileSync(join(import.meta.dirname, "../../styles/halloween-cottage.css"), "utf8");
  expect(own).not.toMatch(/animation|@keyframes/); // its window glows steadily: nothing in it flickers
  ticking(2026, 10, 30);
  localStorage.setItem(HALLOWEEN.kept, JSON.stringify({ h: Array(500).fill(30) }));
  render(<Ground pack={HALLOWEEN} visitors />);
  const cottage = () => document.querySelector<SVGGElement>(".scene-ground .candy-cottage");
  pass(BUILD.quietMs + 6_000);
  expect(document.querySelectorAll(".cottage-life .scene-visitor").length).toBeGreaterThan(2); // the crew at work
  const some = +cottage()!.dataset.built!;
  expect(some).toBeGreaterThan(2);
  expect(some).toBeLessThan(COTTAGE_ROWS);
  pass(COTTAGE_ROWS * BUILD.rowMs);
  expect(cottage()!.dataset.built).toBe(String(COTTAGE_ROWS));
  expect(cottage()!.querySelector(".cottage-glow")!.getAttribute("d")).toBeTruthy(); // its lit window
});
