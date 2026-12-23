// Spring's pile of petals along the bottom of the window: in the falling petals' colours, deeper as the
// season goes on and never deeper than that, building up as they fall (faster with the crew at work),
// in a lump now and then for less motion, and swept back by the bunnies.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "../Ground.tsx";
import { GroundControls } from "../GroundControls.tsx";
import { PETAL_COLOURS, SPRING, petalDepth } from "./pack.ts";
import { askGround, ground } from "../../stores/ground.store.ts";
import { BUNNIES } from "../../visitors/bunnies.ts";
import { DIG, type Dig } from "../../visitors/Visitors.tsx";
import { planVisit } from "../../visitors/visit.ts";
import { GREENHOUSE_COLUMNS, GREENHOUSE_ROWS, greenhouseSpot } from "../../utils/greenhouse.ts";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

const pile = () => document.querySelector<SVGSVGElement>(".scene-ground")!;
const columns = () => [...pile().querySelector(".scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , t]) => ({ x: +x, rows: +t / 3 }));
const pixels = () => columns().reduce((sum, c) => sum + c.rows, 0);
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ticking = (y: number, m: number, d: number) => { vi.useFakeTimers(); vi.setSystemTime(new Date(y, m - 1, d, 12)); };

test("it's deeper as Spring goes on: 30 px of mound on its first day, 60 on its last, and out of season as on the first", () => {
  expect(petalDepth(new Date(2026, 2, 20))).toBe(0);
  expect(petalDepth(new Date(2026, 3, 30))).toBe(1);
  expect(petalDepth(new Date(2026, 11, 6))).toBeNull();
  ticking(2026, 3, 20);
  const first = render(<Ground pack={SPRING} />);
  expect(pile().dataset.rows).toBe("10");
  first.unmount(); localStorage.clear();
  vi.setSystemTime(new Date(2026, 3, 30, 12));
  render(<Ground pack={SPRING} />);
  expect(pile().dataset.rows).toBe("20");
});

test("it's the falling petals' colours, on a pink of its own, with no cap or forts", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/decorations.css"), "utf8");
  const rule = /:root\[data-season="spring"\] \{([^}]*)\}/.exec(css)![1];
  expect([1, 2, 3, 4].map((n) => new RegExp(`--decor-bit-${n}: (#[0-9a-f]{6})`).exec(rule)?.[1])).toEqual([...PETAL_COLOURS]);
  const own = readFileSync(join(import.meta.dirname, "../../styles/spring.css"), "utf8");
  expect(own).toContain('[data-scene="spring"] { --ground-body: var(--petals-body); --ground-rim: var(--petals-rim); }');
  expect(own).toMatch(/\[data-theme="dark"\] \{ --petals-body: #[0-9a-f]{6}; --petals-rim: #[0-9a-f]{6}; \}/);
  document.body.innerHTML = '<header class="pc-top"></header>';
  ticking(2026, 4, 10);
  render(<Ground pack={SPRING} />);
  expect(pile().dataset.scene).toBe("spring");
  expect(pile().getAttribute("aria-hidden")).toBe("true");
  const fill = [...pile().querySelectorAll("pattern#flecks-spring rect")].map((r) => r.getAttribute("fill"));
  expect(new Set(fill)).toEqual(new Set(PETAL_COLOURS));
  expect(fill).toHaveLength(40);
  expect(document.querySelector(".scene-cap, .scene-fort")).toBeNull();
  expect(ground.get().words).toMatchObject({ what: "petals", clear: "Sweep", away: "Blow" });
});

test("the top bar says Sweep, and with nothing there, that there are no petals to sweep", () => {
  act(() => ground.set({ words: SPRING.words, any: false, doing: null }));
  render(<GroundControls />);
  const sweep = screen.getByRole("button", { name: "Sweep" });
  expect(sweep.title).toBe("No petals to sweep");
  act(() => ground.set({ any: true }));
  expect(sweep.title).toBe(SPRING.words.clearTitle);
  act(() => ground.set({ words: null, any: false }));
});

test("it builds up as the petals fall, faster with the crew at work, and never past its height", () => {
  ticking(2026, 4, 1);
  const idle = render(<Ground pack={SPRING} />);
  const idle0 = pixels();
  pass(20_000);
  const idleGrew = pixels() - idle0;
  idle.unmount(); localStorage.clear();
  render(<Ground pack={SPRING} busy={3} />);
  const busy0 = pixels();
  pass(20_000);
  expect(idleGrew).toBeGreaterThan(0);
  expect(pixels() - busy0).toBeGreaterThan(idleGrew * 3);
  pass(15 * 60_000);
  const rows = +pile().dataset.rows!;
  const full = columns();
  expect(Math.max(...full.map((c) => c.rows))).toBe(rows);
  pass(60_000);
  expect(columns()).toEqual(full);
});

test("for less motion it still piles up, in a lump every half minute rather than a little at a time", () => {
  ticking(2026, 4, 1);
  render(<Ground pack={SPRING} busy={2} still />);
  const was = pixels();
  pass(29_000);
  expect(pixels()).toBe(was);
  pass(1_000);
  expect(pixels()).toBeGreaterThan(was);
});

test("Sweep calls the bunnies out with their brooms, the petals go where one sweeps, and the sweep works the bottom edge", () => {
  ticking(2026, 4, 20);
  localStorage.setItem(SPRING.kept, JSON.stringify({ h: Array(400).fill(30) }));
  const asked: unknown[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener(BUNNIES.event, heard);
  render(<Ground pack={SPRING} visitors />);
  act(() => askGround("clear"));
  window.removeEventListener(BUNNIES.event, heard);
  expect(asked[0]).toMatchObject({ job: "sweep" });
  expect(columns().filter((c) => c.x >= 297 && c.x <= 303).every((c) => c.rows > 0)).toBe(true);
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "sweep", x: 300, to: 300, ms: 0 } })); });
  pass(10);
  expect(columns().filter((c) => c.x >= 297 && c.x <= 303)).toEqual([]);
  const sweep = BUNNIES.jobs.find((j) => j.name === SPRING.clearJob)!;
  expect([sweep.ground, !!sweep.travel]).toEqual([true, true]);
  for (let i = 0; i < 5; i++) expect(planVisit(BUNNIES, 1280, Math.random, new Set(), sweep).rise).toBe(0);
});

const greenhouse = () => +(document.querySelector(".gh-house")?.getAttribute("data-built") ?? 0);
const playing = () => document.querySelector(".scene-play")?.getAttribute("data-activity") ?? null;

test("when it's quiet the bunnies put up their greenhouse in the petals; it stands a while, then blooms away into more of them", () => {
  ticking(2026, 4, 20);
  localStorage.setItem(SPRING.kept, JSON.stringify({ h: Array(400).fill(4) }));
  render(<Ground pack={SPRING} visitors />);
  const spot = greenhouseSpot(Array<boolean>(Math.ceil(window.innerWidth / 3)).fill(true), [])!;
  const under = () => columns().filter((c) => c.x >= spot * 3 && c.x < (spot + GREENHOUSE_COLUMNS) * 3).reduce((sum, c) => sum + c.rows, 0);
  let crew = 0, s = 0;
  for (; s < 90 && greenhouse() < GREENHOUSE_ROWS; s++) { pass(1_000); crew = Math.max(crew, document.querySelectorAll(".gh-life .scene-visitor").length); }
  expect(greenhouse()).toBe(GREENHOUSE_ROWS);
  expect(crew).toBe(6); // the five raising it, and the duckling with the plan
  const before = under();
  let bloomed = false;
  for (s = 0; s < 60 && (greenhouse() > 0 || playing()); s++) { pass(1_000); bloomed ||= playing() === "bloom"; }
  expect(bloomed).toBe(true);
  expect(greenhouse()).toBe(0);
  expect(under()).toBeGreaterThan(before); // the petals it left
}, 30_000); // (a long stretch of fake time)

test("it stands on the petals, and blown away from under it, it falls", () => {
  ticking(2026, 4, 20);
  localStorage.setItem(SPRING.kept, JSON.stringify({ h: Array(400).fill(5), build: GREENHOUSE_ROWS }));
  render(<Ground pack={SPRING} visitors />);
  expect(greenhouse()).toBe(GREENHOUSE_ROWS);
  act(() => askGround("away"));
  for (let s = 0; s < 30 && greenhouse() > 0; s++) pass(1_000);
  expect(greenhouse()).toBe(0);
});

test("the bloom leaves the petals under the greenhouse no lower than they were", () => {
  ticking(2026, 4, 20);
  localStorage.setItem(SPRING.kept, JSON.stringify({ h: Array(400).fill(5), build: GREENHOUSE_ROWS }));
  render(<Ground pack={SPRING} visitors />);
  const spot = greenhouseSpot(Array<boolean>(Math.ceil(window.innerWidth / 3)).fill(true), [])!;
  const under = () => { const at = new Map(columns().map((c) => [c.x / 3, c.rows])); return Array.from({ length: GREENHOUSE_COLUMNS }, (_, i) => at.get(spot + i) ?? 0); };
  const before = under();
  act(() => { window.dispatchEvent(new CustomEvent("camp:scene-play", { detail: "bloom" })); });
  for (let s = 0; s < 30 && (greenhouse() > 0 || playing()); s++) pass(1_000);
  expect(greenhouse()).toBe(0);
  const after = under();
  after.forEach((rows, i) => expect(rows, `column ${spot + i}`).toBeGreaterThanOrEqual(before[i]));
  expect(after.reduce((a, b) => a + b, 0)).toBeGreaterThan(before.reduce((a, b) => a + b, 0));
});
