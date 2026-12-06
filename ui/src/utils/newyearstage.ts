// The party stage the dwarves put up in New Year's confetti when the camp's idle (scenes/Ground.tsx
// keeps how far it's got; scenes/newyear/Stage.tsx draws the dwarves at it, its lit sign and who's
// at its windows; scenes/newyear/finale.tsx brings it down). This is the stage itself and where it
// goes, and knows nothing of the page.
//
// A raised platform with a trapdoor or two in its front, a scaffold tower at each end with a gap or
// two in it, and between the towers a sign: a frame ringed with light bulbs, and in it the year in
// giant bulbs. A big rocket stands on the sign's top, where the flag would be. It's built a row at a
// time from the bottom up, in all a minute's work, and (it being a two-day party) it starts sooner
// than Winter's igloo camp does. Where it goes, and what it stands on, is utils/buildspot.ts.

import { year } from "../visitors/dwarves.ts";
import { digit } from "../visitors/moves.ts";
import { buildBase, buildSpot } from "./buildspot.ts";

export const STAGE_COLUMNS = 71;
const W = STAGE_COLUMNS;
export const stageSpot = (clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4) => buildSpot(W, clear, keepOff, apart);
export const stageBase = (heights: readonly number[], column: number) => buildBase(W, heights, column);
const ROWS = 60;

// A window (or a trapdoor): its left column, its bottom row (counted up from the stage's foot), how wide.
export interface Opening { column: number; row: number; wide: number }
export const WINDOW_TALL = 7;
export const WINDOWS: readonly Opening[] = [
  { column: 6, row: 5, wide: 9 }, { column: 31, row: 5, wide: 9 }, { column: 56, row: 5, wide: 9 }, // trapdoors in the platform's front
  { column: 2, row: 20, wide: 9 }, { column: 2, row: 31, wide: 9 },                                   // the left tower
  { column: 60, row: 20, wide: 9 }, { column: 60, row: 31, wide: 9 },                                 // and the right
];

// What stands where, counted up from the foot.
export const DECK_ROWS = 16;      // the platform: rows 0 to 15
export const TOWER_WIDE = 11;     // each scaffold tower's width (columns)
export const TOWER_TOP = 44;      // the towers and the sign are this many rows high: the roof the rocket stands on
export const ROCKET_ROWS = 16;    // the rocket, on its cradle
// Where the rocket stands: its column (the flag's, so the middle).
export const FLAG_COLUMN = (W - 1) / 2;
export const SIGN = { left: 11, right: 59, bottom: 18, top: 43 } as const; // the sign's frame, outermost columns and rows

// A light bulb: its left column and bottom row, and how wide and tall (drift pixels). `lit` ones are
// the year's; the rest ring the frame.
export interface Bulb { column: number; row: number; size: number; year: boolean }

// The rocket, top row first (R red, W white, g its porthole, d its nozzle; the stage draws it on a cradle).
export const ROCKET_ART: readonly string[] = [
  "....R....", "...RRR...", "...RRR...", "..RRRRR..", "..RRRRR..", "..WWWWW..", "..WgggW..", "..WgggW..", "..WWWWW..",
  "..RRRRR..", ".RRWWWRR.", "RRRWWWRRR", "RR.WWW.RR", "RR.ddd.RR", "...ddd...",
];

// The stage in the drift's pixels, the top row first: X boards, l their lit top edges, d their joints
// and shade, s scaffold poles and braces, h the dark behind the sign and the scaffold, f the sign's
// frame, u a bulb (the year's, or on the frame), o an opening (a window, a trapdoor), R and W the
// rocket (red, white), g its porthole.
//
// year: the four digits to light (the year being seen in).
export function stageOf(year: string): { shape: string[]; bulbs: Bulb[] } {
  const g: string[][] = Array.from({ length: ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };
  const block = (r0: number, r1: number, from: number, to: number, ch = "X") => { for (let r = r0; r <= r1; r++) put(r, from, to, ch); };
  const bulbs: Bulb[] = [];
  const bulb = (column: number, row: number, size: number, isYear: boolean) => { block(row, row + size - 1, column, column + size - 1, "u"); bulbs.push({ column, row, size, year: isYear }); };

  // The platform: boards, a lit top edge, a joint every eight columns, a plank line or two.
  block(0, DECK_ROWS - 1, 0, W - 1);
  for (let c = 8; c < W; c += 8) block(0, DECK_ROWS - 2, c, c, "d");
  block(0, 0, 0, W - 1, "d"); block(5, 5, 0, W - 1, "d"); block(12, 12, 0, W - 1, "d");
  block(DECK_ROWS - 1, DECK_ROWS - 1, 0, W - 1, "l");
  // A raised riser under the sign, so it sits up out of the platform's front.
  block(DECK_ROWS, DECK_ROWS + 1, SIGN.left, SIGN.right); block(DECK_ROWS + 1, DECK_ROWS + 1, SIGN.left, SIGN.right, "d");

  // A scaffold tower: poles down its outer edge, lattice where there's no window, boards for a roof.
  const tower = (from: number, outer: number) => {
    const to = from + TOWER_WIDE - 1;
    const lattice = (r0: number, r1: number) => {
      for (let r = r0; r <= r1; r++) for (let c = from; c <= to; c++) g[r][c] = (c + r) % 4 === 0 || (c - r) % 4 === 0 ? "s" : "h";
    };
    block(DECK_ROWS, DECK_ROWS, from, to);
    lattice(17, 19); lattice(27, 30); lattice(38, 41);
    block(20, 26, from, to, "h"); block(31, 37, from, to, "h");
    block(42, 43, from, to); block(43, 43, from, to, "l");
    block(DECK_ROWS, TOWER_TOP - 1, outer, outer + 1, "s"); // the two poles (over the rest)
    block(19, 19, from, to, "s"); // a rung under the lower opening
  };
  tower(0, 0);
  tower(W - TOWER_WIDE, W - 2);

  // The sign: a frame, three thick, with a dark inside; bulbs ringing it, and the year's in the middle.
  block(SIGN.bottom, SIGN.top, SIGN.left, SIGN.right, "f");
  block(SIGN.bottom + 3, SIGN.top - 3, SIGN.left + 3, SIGN.right - 3, "h");
  const inLeft = SIGN.left + 3, inRight = SIGN.right - 3; // the inside's columns
  for (let c = inLeft + 1; c + 1 <= inRight; c += 4) { bulb(c, SIGN.bottom + 1, 2, false); bulb(c, SIGN.top - 2, 2, false); }
  for (let r = SIGN.bottom + 6; r + 1 <= SIGN.top - 5; r += 4) { bulb(SIGN.left + 1, r, 2, false); bulb(SIGN.right - 2, r, 2, false); }
  // The year, four digits of bulbs three across and five down, a bulb two pixels and a gap one.
  const digits = year.padStart(4, "0").slice(-4).split("").map((ch) => digit(Number(ch)).rows);
  const WIDE = 8, GAP = 3, TALL = 14;
  const first = Math.round((W - (4 * WIDE + 3 * GAP)) / 2), base = Math.round((SIGN.bottom + SIGN.top - TALL) / 2);
  digits.forEach((rowsOf, i) => rowsOf.forEach((line, y) => [...line].forEach((ch, x) => {
    if (ch !== ".") bulb(first + i * (WIDE + GAP) + x * 3, base + (4 - y) * 3, 2, true);
  })));

  // The windows and trapdoors, last, so they cut through the rest.
  for (const w of WINDOWS) block(w.row, w.row + WINDOW_TALL - 1, w.column, w.column + w.wide - 1, "o");

  // The rocket on its cradle, in the middle on top.
  const from = FLAG_COLUMN - 4;
  put(TOWER_TOP, from, from + 8, "s");
  ROCKET_ART.forEach((line, i) => [...line].forEach((ch, x) => { if (ch !== ".") g[TOWER_TOP + ROCKET_ROWS - 1 - i][from + x] = ch; }));

  // Lit top edges on the boards with nothing above them (the towers' roofs, the riser).
  const lit = (r: number, c: number) => g[r][c] === "X" && (r === ROWS - 1 || g[r + 1][c] === ".");
  for (let c = 0; c < W; c++) for (let r = 0; r < ROWS; r++) if (lit(r, c)) g[r][c] = "l";
  return { shape: g.map((row) => row.join("")).reverse(), bulbs };
}

// The stage for the year being seen in, made once as the page loads.
export const THE_STAGE = stageOf(year());
export const STAGE_ROWS = ROWS;

// How deep the confetti under it must be all along it to start building, and below which it falls.
export const STAGE_NEEDS = 3;
export const STAGE_HOLDS = 2;

// When an idle camp's dwarves build it: there's somewhere for it and confetti enough to start, it isn't
// finished, the crew aren't at work, and it's been quiet a little while: a New Year's party doesn't
// wait, so not long. A row goes on this often, so the whole of it takes a minute.
export const BUILD_MS = 60_000;
export const BUILD = { quietMs: 8_000, rowMs: BUILD_MS / ROWS } as const;
export function wantsStage(built: number, base: number, busy: number, quietMs: number): boolean {
  return built < ROWS && base >= STAGE_NEEDS && busy <= 0 && quietMs >= BUILD.quietMs;
}

// How many rows up from its foot the stage's top is at `column` (0 to STAGE_COLUMNS - 1), with
// `built` rows of it standing: where a dwarf on it stands. 0 where there's nothing.
export function stageRoof(shape: readonly string[], built: number, column: number): number {
  const rows = shape.length;
  for (let row = Math.min(built, rows) - 1; row >= 0; row--) if (shape[rows - 1 - row][column] !== ".") return row + 1;
  return 0;
}

// How far along the stage's row `row` (counted up from its foot) runs: its first and last columns.
export function rowSpan(shape: readonly string[], row: number): { from: number; to: number } {
  const rows = shape.length, line = shape[rows - 1 - Math.min(rows - 1, Math.max(0, row))];
  const from = line.search(/[^.]/), to = line.length - 1 - [...line].reverse().join("").search(/[^.]/);
  return from < 0 ? { from: 0, to: W - 1 } : { from, to };
}

// Where the crew at work on row `row` stand: its widest unbroken run (the deck, not a tower's pole).
export function workRun(shape: readonly string[], row: number): { from: number; to: number } {
  const rows = shape.length, line = shape[rows - 1 - Math.min(rows - 1, Math.max(0, row))];
  let best = { from: 0, to: W - 1 }, size = 0;
  for (const m of line.matchAll(/[^.]+/g)) if (m[0].length > size) { size = m[0].length; best = { from: m.index, to: m.index + m[0].length - 1 }; }
  return best;
}

// The stage's bulbs in the order a chase lights them: left to right, the lower first.
export const chaseOrder = (bulbs: readonly Bulb[]): Bulb[] => [...bulbs].sort((a, b) => a.column - b.column || a.row - b.row);

// The place on a path (a list of points, joined by straight lines) that's `q` of the way along it
// (0 to 1), and how far along it is as a whole, in px: where a fuse's spark is.
export function alongPath(points: readonly (readonly [number, number])[], q: number): { x: number; y: number; length: number; burnt: number } {
  const lens = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const length = lens.reduce((a, b) => a + b, 0), burnt = Math.min(1, Math.max(0, q)) * length;
  let left = burnt;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i] || i === lens.length - 1) {
      const k = lens[i] === 0 ? 0 : Math.min(1, left / lens[i]);
      return { x: points[i][0] + (points[i + 1][0] - points[i][0]) * k, y: points[i][1] + (points[i + 1][1] - points[i][1]) * k, length, burnt };
    }
    left -= lens[i];
  }
  const last = points[points.length - 1];
  return { x: last[0], y: last[1], length, burnt };
}
