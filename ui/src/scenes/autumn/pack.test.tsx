// Autumn's leaves along the bottom of the window: in the falling leaves' colours, a thin layer as they
// fall (faster with the crew at work, in a lump now and then for less motion) that the critters rake
// into piles, higher as the season goes on; the ground bare where they raked, till more fall.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "../Ground.tsx";
import { GroundControls } from "../GroundControls.tsx";
import { AUTUMN, LEAF_COLOURS, leafDepth } from "./pack.ts";
import { askGround, ground } from "../../stores/ground.store.ts";
import { CRITTERS } from "../../visitors/critters.ts";
import { DIG, type Dig } from "../../visitors/Visitors.tsx";
import { planVisit } from "../../visitors/visit.ts";

afterEach(() => { cleanup(); ground.reset(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

const pile = () => document.querySelector<SVGSVGElement>(".scene-ground")!;
const columns = () => [...pile().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , t]) => ({ x: +x, rows: +t / 3 }));
const pixels = () => columns().reduce((sum, c) => sum + c.rows, 0);
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const keep = (h: number[], p: number[]) => localStorage.setItem("camp-leafpile", JSON.stringify({ h, p }));
const kept = () => JSON.parse(localStorage.getItem("camp-leafpile") ?? "null") as { h: number[]; p: number[] } | null;
const rows = (from: number, to: number) => columns().filter((c) => c.x >= from && c.x <= to).map((c) => c.rows);
// Runs of columns more than a thin layer deep, with lower ground between: the piles.
const heaps = () => columns().reduce((n, c, i, all) => n + (c.rows > 2 && !(i > 0 && all[i - 1].x === c.x - 3 && all[i - 1].rows > 2) ? 1 : 0), 0);
const raking = (x: number, to: number, ms: number) => act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "rake", x, to, ms } })); });
const ticking = (y: number, m: number, d: number) => { vi.useFakeTimers(); vi.setSystemTime(new Date(y, m - 1, d, 12)); };

test("its piles may be higher as Autumn goes on: least on its first day, all they may be on its last, and out of season as on the first", () => {
  expect(leafDepth(new Date(2026, 8, 22))).toBe(0);
  expect(leafDepth(new Date(2026, 9, 23))).toBe(1);
  expect(leafDepth(new Date(2026, 9, 7))).toBeCloseTo(0.5, 1);
  expect(leafDepth(new Date(2026, 11, 6))).toBeNull();
  ticking(2026, 9, 22);
  const first = render(<Ground pack={AUTUMN} />);
  expect(pile().dataset.rows).toBe("10");
  first.unmount(); localStorage.clear();
  vi.setSystemTime(new Date(2026, 9, 23, 12));
  render(<Ground pack={AUTUMN} />);
  expect(pile().dataset.rows).toBe("20");
});

test("it's the falling leaves' colours: flecked with the same four, on a pile of its own, and nobody builds in it", () => {
  // The four the falling leaves take (--decor-bit-1 … 4 for Autumn in decorations.css).
  const css = readFileSync(join(import.meta.dirname, "../../styles/decorations.css"), "utf8");
  const rule = /:root\[data-season="autumn"\] \{([^}]*)\}/.exec(css)![1];
  expect([1, 2, 3, 4].map((n) => new RegExp(`--decor-bit-${n}: (#[0-9a-f]{6})`).exec(rule)?.[1])).toEqual([...LEAF_COLOURS]);
  document.body.innerHTML = '<header class="pc-top"></header>';
  ticking(2026, 10, 10);
  render(<Ground pack={AUTUMN} />);
  expect(pile().dataset.scene).toBe("autumn");
  expect(pile().getAttribute("aria-hidden")).toBe("true");
  const fill = [...pile().querySelectorAll("pattern#flecks-autumn rect")].map((r) => r.getAttribute("fill"));
  expect(new Set(fill)).toEqual(new Set(LEAF_COLOURS));
  expect(fill).toHaveLength(60); // thick with them, more than New Year's confetti
  expect(pile().querySelector(".scene-flecks")?.getAttribute("fill")).toBe("url(#flecks-autumn)");
  expect(document.querySelector(".scene-cap, .scene-fort")).toBeNull();
  expect(ground.get().words).toMatchObject({ what: "leaves", clear: "Rake", away: "Blow" });
});

test("the leaves settle in a thin layer, faster with the crew at work, and never deeper than that: piles are only what's raked", () => {
  ticking(2026, 10, 1);
  const idle = render(<Ground pack={AUTUMN} />);
  const idle0 = pixels();
  expect(Math.max(...columns().map((c) => c.rows))).toBe(1); // a pixel lying, the first time
  pass(20_000);
  const idleGrew = pixels() - idle0;
  idle.unmount(); localStorage.clear();
  render(<Ground pack={AUTUMN} busy={3} />);
  const busy0 = pixels();
  pass(20_000);
  expect(idleGrew).toBeGreaterThan(0);
  expect(pixels() - busy0).toBeGreaterThan(idleGrew * 3);
  // Left a long while with the whole crew at work: an even layer two pixels (6 page px) deep, and no deeper.
  pass(15 * 60_000);
  const full = columns();
  expect(full.every((c) => c.rows === AUTUMN.gathers!.rows)).toBe(true);
  expect(full).toHaveLength(Math.ceil(window.innerWidth / 3));
  pass(60_000);
  expect(columns()).toEqual(full);
  expect(heaps()).toBe(0);
});

test("for less motion the layer still builds, in a lump every half minute rather than a little at a time, and piles kept show still", () => {
  ticking(2026, 10, 1);
  const piles = Array(342).fill(0);
  [10, 11, 12].forEach((c, k) => { piles[c] = [3, 4, 3][k]; });
  keep(Array(342).fill(0), piles);
  render(<Ground pack={AUTUMN} busy={2} still />);
  expect(rows(30, 36)).toEqual([3, 4, 3]);
  const was = pixels();
  pass(29_000);
  expect(pixels()).toBe(was);
  pass(1_000);
  expect(pixels()).toBeGreaterThan(was);
  expect(rows(33, 33)[0]).toBeGreaterThanOrEqual(4);
});

test("a critter raking along the ground gathers the layer into piles as it goes, the ground bare where it raked; more falls on it in time", () => {
  ticking(2026, 10, 20);
  keep(Array(342).fill(2), Array(342).fill(0));
  render(<Ground pack={AUTUMN} visitors />);
  const before = pixels();
  raking(900, 60, 8_000); // from x 900 back to 60, over eight seconds
  pass(4_000);
  expect(heaps()).toBeGreaterThanOrEqual(1); // a pile left behind it before it's done
  pass(4_500);
  expect(heaps()).toBeGreaterThanOrEqual(4);
  expect(Math.max(...columns().map((c) => c.rows))).toBeGreaterThanOrEqual(7);
  // Hardly a leaf lost: they've only been moved. (A little has fallen meanwhile.)
  expect(pixels()).toBeGreaterThanOrEqual(before * 0.95);
  // Bare where it raked, between the piles; untouched past where it went.
  const raked = columns().filter((c) => c.x > 120 && c.x < 860);
  expect(raked.length).toBeLessThan((860 - 120) / 3 * 0.8);
  expect(rows(960, 1020).every((r) => r >= 2)).toBe(true);
  // Kept with its piles.
  pass(5_000);
  expect(kept()!.p.some((p) => p > 2)).toBe(true);
  // The leaves go on falling, onto the bare ground.
  const bare = 342 - columns().length;
  pass(5 * 60_000);
  expect(342 - columns().length).toBeLessThan(bare / 2);
});

test("Rake calls the critters out with their rakes, and they rake what's lying into piles; with none lying it says there's nothing to rake, and Blow takes the piles", () => {
  ticking(2026, 10, 20);
  keep(Array(342).fill(2), Array(342).fill(0));
  const asked: unknown[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener(CRITTERS.event, heard);
  render(<><Ground pack={AUTUMN} visitors /><GroundControls /></>);
  act(() => screen.getByRole("button", { name: "Rake" }).click());
  window.removeEventListener(CRITTERS.event, heard);
  expect(asked[0]).toMatchObject({ job: "rake", x: 512, to: 10 });
  // The two stretches, each raked by one critter: then nothing's lying, all of it's in piles.
  raking(512, 10, 2_000);
  pass(100);
  act(() => { window.dispatchEvent(new CustomEvent(CRITTERS.event)); });
  pass(4_000);
  raking(512, 1014, 2_000);
  pass(2_500);
  expect(ground.get().doing).toBeNull();
  expect(heaps()).toBeGreaterThanOrEqual(6);
  const rake = screen.getByRole("button", { name: "Rake" }), blow = screen.getByRole("button", { name: "Blow" });
  expect(rake.getAttribute("aria-disabled")).toBe("true");
  expect(rake.title).toBe("No leaves to rake");
  expect(blow.getAttribute("aria-disabled")).toBeNull();
  // Blow: piles and all, off the edge.
  act(() => blow.click());
  expect(ground.get().doing).toBe("away");
  pass(10_000);
  expect(ground.get().doing).toBeNull();
  expect(heaps()).toBe(0); // (and the leaves begin to settle again)
  expect(pixels()).toBeLessThan(342);
  // The rake is a job on the window's bottom edge, never up the window.
  const job = CRITTERS.jobs.find((j) => j.name === AUTUMN.clearJob)!;
  expect([job.ground, !!job.travel]).toEqual([true, true]);
  for (let i = 0; i < 5; i++) expect(planVisit(CRITTERS, 1280, Math.random, new Set(), job).rise).toBe(0);
});

test("a critter raking where it stands heaps the leaves there", () => {
  ticking(2026, 10, 20);
  keep(Array(342).fill(2), Array(342).fill(0));
  render(<Ground pack={AUTUMN} visitors />);
  raking(300, 300, 0);
  pass(10);
  expect(Math.max(...rows(285, 315))).toBeGreaterThanOrEqual(5);
  expect(rows(270, 279).every((r) => r === 0) || rows(270, 279).length < 4).toBe(true);
});

test("with no visitors (ambient), Rake gathers what's lying into piles at once and they stay", () => {
  ticking(2026, 10, 20);
  keep(Array(342).fill(2), Array(342).fill(0));
  render(<><Ground pack={AUTUMN} /><GroundControls /></>);
  act(() => screen.getByRole("button", { name: "Rake" }).click());
  expect(heaps()).toBeGreaterThanOrEqual(4);
  expect(ground.get().loose).toBe(false);
  pass(60_000);
  expect(heaps()).toBeGreaterThanOrEqual(4);
});
