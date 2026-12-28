// The critters' harvest barn: a crew of five raise it a row at a time, passing boards up a ladder, and
// cheer it when it's done; then a weathervane turns on it, apples are brought to the crate by its door
// and a critter looks out of the hayloft. In Autumn's scene it stands on the ground under the leaves:
// raking round it leaves it standing, and the barn dance (or Blow) is what brings it down.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Ground } from "../Ground.tsx";
import { PLAY_NOW } from "../useDrift.ts";
import { AUTUMN } from "./pack.ts";
import { BarnCrew, BarnPiece, walkOn } from "./Barn.tsx";
import { BEATS } from "./barndance.tsx";
import { askGround, ground } from "../../stores/ground.store.ts";
import { BARN_COLUMNS, BARN_ROWS, BUILD, ROOF, roofRow } from "../../utils/barn.ts";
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

test("the crew on the ground work from past the barn's end, the ladder's foot is on the ground and it reaches no further than the wall it leans on, and the one on top stands on the barn", () => {
  vi.useFakeTimers();
  const at = (el: Element) => { const s = (el as HTMLElement).style; return { x: parseInt(s.getPropertyValue("--at-x")), y: -parseInt(s.getPropertyValue("--at-y")) }; };
  for (const side of [-1, 1] as const) for (const built of [4, 16, 18, 22, 27, 31]) {
    const edge = side < 0 ? props.left : props.left + BARN_COLUMNS * 3;
    render(<BarnCrew {...props} side={side} built={built} building />);
    pass(500);
    const hands = [...document.querySelectorAll(".barn-hand")].map(at);
    // The foreman, the sawyer and the passer: on the leaves, out past the end.
    for (const h of hands.slice(0, 3)) { expect(h.y).toBe(6); expect((h.x - edge) * side).toBeGreaterThan(14); }
    // The one on top: on the top of what's built.
    expect(hands[4].y).toBe(built * 3);
    // The ladder: its foot on the leaves outside the end wall; its top just over the wall there, never up into the sky.
    const ladder = document.querySelector<HTMLElement>(".barn-ladder")!, l = at(ladder);
    expect(l.y).toBe(6);
    expect((l.x - edge) * side).toBeGreaterThan(0);
    expect(l.y + parseInt(ladder.style.height)).toBeLessThanOrEqual(Math.max(33, roofRow(built, side < 0 ? 1 : BARN_COLUMNS - 2) * 3 + 9));
    // The boards: stacked on the leaves past the end, and a board passed on is gone once it's caught.
    expect(at(document.querySelector(".barn-stack")!).y).toBe(6);
    expect([...document.querySelectorAll(".scene-lob")].every((e) => e.classList.contains("barn-pass"))).toBe(true);
    cleanup();
  }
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
  pass(400); // (an ended activity's layer may stay a moment to fade, counted from the end of that pass)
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

test("a row laid doesn't move the one on top along or turn it round, and on a row too short to walk it stays put", () => {
  vi.useFakeTimers();
  const x = () => parseFloat(document.querySelectorAll<HTMLElement>(".barn-hand")[4].style.getPropertyValue("--at-x"));
  const { rerender } = render(<BarnCrew {...props} built={4} building />);
  for (let built = 4; built < BARN_ROWS - 1; built++) {
    pass(500);
    const was = x();
    rerender(<BarnCrew {...props} built={built + 1} building />);
    expect(Math.abs(x() - was), `row ${built + 1}`).toBeLessThanOrEqual(12); // (no further than the new row's end has come in)
  }
  expect(walkOn({ at: 80, way: -1, tick: 0 }, 1, 15, 0, 90)).toEqual({ at: 65, way: -1, tick: 1 });
  expect(walkOn({ at: 80, way: 1, tick: 3 }, 3, 15, 0, 60)).toEqual({ at: 60, way: 1, tick: 3 }); // a shorter row
  expect(walkOn({ at: 30, way: 1, tick: 0 }, 5, 15, 30, 30)).toEqual({ at: 30, way: 1, tick: 5 });
});

test("with little room outside the barn the crew close up rather than stand on one spot, and there's no plan there", () => {
  vi.useFakeTimers();
  const xs = () => [...document.querySelectorAll<HTMLElement>(".barn-hand")].slice(0, 3).map((e) => parseFloat(e.style.getPropertyValue("--at-x"))).sort((a, b) => a - b);
  render(<BarnCrew {...props} built={10} building />);
  expect(document.querySelector(".barn-plan")).not.toBeNull();
  cleanup();
  render(<BarnCrew {...props} left={100} built={10} building />);
  expect(document.querySelector(".barn-plan")).toBeNull();
  const [a, b, c] = xs();
  expect(a).toBeGreaterThan(0);
  expect(b - a).toBeGreaterThan(15);
  expect(c - b).toBeGreaterThan(15);
});
