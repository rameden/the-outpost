// The critters' harvest barn: a crew of five raise it a row at a time, passing boards up a ladder, and
// cheer it when it's done; then a weathervane turns on it, apples are brought to the crate by its door
// and a critter looks out of the hayloft. In Autumn's scene it stands on the ground under the leaves:
// raking round it leaves it standing, and the barn dance (or Blow) is what brings it down.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "../Ground.tsx";
import { PLAY_NOW } from "../useDrift.ts";
import { AUTUMN } from "./pack.ts";
import { BarnCrew, BarnPiece } from "./Barn.tsx";
import { BEATS } from "./barndance.tsx";
import { askGround, ground } from "../../stores/ground.store.ts";
import { BARN_COLUMNS, BARN_ROWS, BUILD, ROOF } from "../../utils/barn.ts";
import { DIG, type Dig } from "../../visitors/Visitors.tsx";

afterEach(() => { cleanup(); ground.reset(); vi.useRealTimers(); localStorage.clear(); document.body.innerHTML = ""; });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const ticking = () => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 20, 12)); };
const crew = () => document.querySelectorAll(".autumn-barn-life .barn-hand").length;
const barn = () => document.querySelector<SVGGElement>(".scene-ground .autumn-barn");
const built = () => +(barn()?.dataset.built ?? 0);
const keep = (over: object = {}) => localStorage.setItem("camp-leafpile", JSON.stringify({ h: Array(342).fill(2), p: Array(342).fill(0), ...over }));
const props = { left: 300, bottom: 0, rows: BARN_ROWS, side: -1 as const, ground: 6, still: false, peek: true, surface: () => 6, rand: () => 0.5 };

test("five critters raise it, passing boards up a ladder, then cheer it and go; a weathervane, a crate of apples and a squirrel bringing more stay", () => {
  vi.useFakeTimers();
  const { rerender } = render(<BarnCrew {...props} built={10} building />);
  expect(crew()).toBe(5);
  expect(document.querySelector(".barn-ladder")).not.toBeNull();
  expect(document.querySelector(".barn-stack")).not.toBeNull();
  pass(1_000);
  expect(document.querySelectorAll(".barn-board-held").length).toBeGreaterThan(0);
  expect(document.querySelector(".barn-vane, .barn-crate")).toBeNull();
  rerender(<BarnCrew {...props} built={BARN_ROWS} building={false} />);
  expect(crew()).toBe(5); // cheering
  expect(document.querySelector(".barn-vane.turning")).not.toBeNull();
  expect(document.querySelector(".barn-crate")).not.toBeNull();
  expect(document.querySelector(".barn-fetch")).toBeNull(); // not while they cheer
  expect(document.querySelector(".barn-head")).toBeNull(); // nor at the hayloft
  pass(5_500);
  expect(crew()).toBe(0);
  expect(document.querySelector(".barn-fetch .barn-apple")).not.toBeNull();
});

test("standing on a reload they don't cheer, and a critter comes to the hayloft now and then; for less motion there are no critters and the weathervane holds still; while something's on, nobody peeks or fetches", () => {
  vi.useFakeTimers();
  const { rerender } = render(<BarnCrew {...props} built={BARN_ROWS} building={false} />);
  expect(crew()).toBe(0);
  expect(document.querySelector(".barn-fetch")).not.toBeNull();
  // A critter comes to the hayloft, and goes again.
  pass(1_000);
  expect(document.querySelectorAll(".barn-head")).toHaveLength(1);
  pass(3_500);
  expect(document.querySelectorAll(".barn-head")).toHaveLength(0);
  rerender(<BarnCrew {...props} built={BARN_ROWS} building={false} peek={false} />);
  pass(3_000);
  expect(document.querySelector(".barn-fetch, .barn-head")).toBeNull();
  cleanup();
  render(<BarnCrew {...props} built={12} building still />);
  pass(2_000);
  expect(crew()).toBe(0);
  cleanup();
  render(<BarnCrew {...props} built={BARN_ROWS} building={false} still />);
  expect(document.querySelector(".barn-vane")).not.toBeNull();
  expect(document.querySelector(".barn-vane.turning, .scene-visitor")).toBeNull();
});

test("a piece of it is drawn as the barn is, in its own classes", () => {
  render(<BarnPiece rows={ROOF} className="piece" />);
  const svg = document.querySelector("svg.piece")!;
  expect(svg.getAttribute("width")).toBe(String(BARN_COLUMNS * 3));
  expect(svg.querySelector("path.barn-roof")!.getAttribute("d")).toMatch(/^M\d+ \d+h3/);
});

test("in Autumn's leaves an idle camp's critters build it on the ground, and raking all round it leaves it standing", () => {
  ticking();
  keep();
  render(<Ground pack={AUTUMN} visitors />);
  pass(21_000);
  expect(crew()).toBe(5);
  pass(BUILD.rowMs * BARN_ROWS + 1_000);
  expect(built()).toBe(BARN_ROWS);
  // Its foot is on the ground, under the leaves lying there.
  const svg = document.querySelector<SVGSVGElement>(".scene-ground")!, tall = +svg.getAttribute("height")!;
  const bottom = Math.max(...[...barn()!.querySelectorAll("path")].flatMap((p) => [...(p.getAttribute("d") ?? "").matchAll(/M\d+ (\d+)/g)].map((m) => +m[1])));
  expect(bottom).toBe(tall - 3);
  // A critter rakes from one side of the window to the other, right past it.
  act(() => { window.dispatchEvent(new CustomEvent<Dig>(DIG, { detail: { job: "rake", x: 1000, to: 20, ms: 3_000 } })); });
  pass(3_500);
  expect(built()).toBe(BARN_ROWS);
  pass(10_000);
  expect(built()).toBe(BARN_ROWS);
});

test("the barn dance brings it down into a heap of leaves where it stood", () => {
  ticking();
  keep({ build: BARN_ROWS });
  render(<Ground pack={AUTUMN} visitors />);
  expect(built()).toBe(BARN_ROWS);
  const left = Math.floor((342 - BARN_COLUMNS) / 2); // its left column: in the middle of the window
  act(() => { window.dispatchEvent(new CustomEvent(PLAY_NOW, { detail: "barndance" })); });
  expect(document.querySelector('.scene-play[data-activity="barndance"]')).not.toBeNull();
  pass(BEATS.GUST * 500 + 100);
  expect(built()).toBeLessThan(BARN_ROWS);
  pass((BEATS.HEAPED - BEATS.GUST) * 500);
  expect(barn()).toBeNull();
  // The heap: leaves deeper than a layer lie across where it stood.
  const columns = [...document.querySelector(".scene-ground .scene-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , t]) => ({ c: +x / 3, rows: +t / 3 }));
  expect(Math.max(...columns.filter((k) => k.c >= left && k.c < left + BARN_COLUMNS).map((k) => k.rows))).toBeGreaterThanOrEqual(5);
  pass((BEATS.END - BEATS.HEAPED) * 500 + 500);
  expect(document.querySelector(".scene-play")).toBeNull();
});

test("Blow takes it down from the top, with the leaves", () => {
  ticking();
  keep({ build: BARN_ROWS });
  render(<Ground pack={AUTUMN} />);
  expect(built()).toBe(BARN_ROWS);
  act(() => askGround("away"));
  pass(400);
  expect(built()).toBeLessThan(BARN_ROWS);
  for (let i = 0; i < 80 && ground.get().doing; i++) pass(250);
  expect(barn()).toBeNull();
});
