// A bank of snow rolled into a ball by the pointer (Bank.tsx keeps the bank, on the top edge of the
// Composer's box, listens and draws): the rules, which like drift.ts know nothing of the page. The
// pointer going along through the snow gathers what it passes into a ball, which grows and leaves the
// edge bare behind it; left alone, the ball sinks back into the bank where it stands, so none is
// lost but what's rolled off the box's end. The bank is a row of columns like the drift, each a whole
// number of pixels deep. Distances are in page px and depths in the bank's pixels.

import { skyline } from "../utils/snowdrift.ts";
import { dig, heap } from "./drift.ts";

// How deep the bank may get at its deepest, in pixels: the pack's least on the first day of its
// season (and out of it), its most on the last.
export const bankRows = (depth: number | null, [least, most]: readonly [number, number]) => least + Math.round(Math.min(1, Math.max(0, depth ?? 0)) * (most - least));

// How deep each column may get, for a bank `columns` long and `rows` deep at its deepest: a slow rise
// and fall along it (snowdrift.ts's skyline, as the top bar's cap), falling away to a pixel at each end.
export function bankCaps(columns: number, rows: number): number[] {
  return skyline(columns, rows, 140).map((h, i) => Math.min(h, i + 1, columns - i));
}

// The bank as the pointer may move it: its columns (changed in place), how deep each may get, and
// how many page px wide a column is.
export interface Lying {
  heights: number[];
  caps: readonly number[];
  px: number;
}

// What the pointer does to it, each saying how many pixels it moved.
export interface Hand {
  take(x: number, reach: number, keep?: number): number; // what lies within reach px of x, down to keep pixels deep
  put(column: number, count: number): number;            // count pixels back, heaped at a column
}

// Whether a point is in the snow: under its top at that column (x from the bank's left, y up from what it lies on).
export function inSnow(heights: readonly number[], px: number, x: number, y: number): boolean {
  const c = Math.floor(x / px);
  return c >= 0 && c < heights.length && y >= 0 && y < heights[c] * px;
}

export function take(l: Lying, x: number, reach: number, keep = 0): number {
  return dig(l.heights, l.px, x, reach, keep);
}

// Heaped at a column, under the caps (drift.ts's heap, which gives up once nothing near has room):
// what's left then goes to the nearest column that has, however far, so only a full bank turns any away.
export function put(l: Lying, column: number, count: number, rand: () => number = Math.random): number {
  const h = l.heights, n = h.length;
  if (!n || count <= 0) return 0;
  const none = Array<number>(n).fill(0), room = (c: number) => c >= 0 && c < n && h[c] < (l.caps[c] ?? Infinity);
  let landed = 0;
  for (let at = Math.min(n - 1, Math.max(0, column)); landed < count; ) {
    landed += heap(h, none, at, count - landed, l.caps, rand);
    if (landed >= count) break;
    let next = -1;
    for (let d = 1; next < 0 && d < n; d++) next = room(at - d) ? at - d : room(at + d) ? at + d : -1;
    if (next < 0) break;
    at = next;
  }
  return landed;
}

// ---------- Rolled into a ball ----------

// A ball: where its middle is (from the bank's left), how many of the bank's pixels are in it, and how far it has rolled
// (to the right; for drawing it turned).
export interface Ball { x: number; mass: number; turned: number }

// Packed, it's smaller than it was lying loose: this many of the bank's pixels to one of the ball's.
export const PACKED = 6;
// Before there's a ball to speak of it takes what lies this many pixels either side.
const LEAST_REACH = 1.5;

// Its radius, in pixels: from its mass, up to the pack's most.
export function radius(mass: number, most: number): number {
  return mass <= 0 ? 0 : Math.min(most, Math.max(1, Math.sqrt(mass / (Math.PI * PACKED))));
}
// How far either side of its middle it takes the snow (page px): as wide as it is.
export const reach = (mass: number, most: number, px: number) => Math.max(LEAST_REACH, radius(mass, most)) * px;

// It rolls from where it is to `to`, taking the snow within its reach a column at a time on the
// way, so a quick pointer leaves no column behind. All it takes is added to its mass; how much.
export function roll(ball: Ball, to: number, by: Pick<Hand, "take">, most: number, px: number): number {
  const from = ball.x, dir = Math.sign(to - from);
  let took = 0;
  for (let x = from, last = false; !last; x += dir * px) {
    last = dir === 0 || (to - x) * dir <= 0;
    const got = by.take(last ? to : x, reach(ball.mass, most, px));
    ball.mass += got;
    took += got;
  }
  ball.turned += to - from;
  ball.x = to;
  return took;
}

// Let go, it sinks back into the bank where it stands: up to `count` of its pixels (all of it
// unless said) go back, and leave it. How many went.
export function slump(ball: Ball, by: Pick<Hand, "put">, px: number, count = ball.mass): number {
  const back = by.put(Math.floor(ball.x / px), Math.min(count, ball.mass));
  ball.mass -= back;
  return back;
}

// Rolled from `from` up against an end of the bank (`width` px long), it goes on off it by itself:
// -1 the left end, 1 the right.
export function leaving(ball: Ball, from: number, width: number, most: number, px: number): -1 | 0 | 1 {
  const r = radius(ball.mass, most) * px;
  if (ball.x < from && ball.x - r <= 0) return -1;
  if (ball.x > from && ball.x + r >= width) return 1;
  return 0;
}

// ---------- Kicked up ----------

// The pointer going along from `from` to `to` kicks up the top of what it comes to: the columns its
// leading side (`reach` px ahead of it) passes on the way, a pixel off each (two where it's four deep
// or more), and never a column's last. So one pass takes a column's top once, however many moves it
// was made in, and a stretch gone through is thinned and not bared. Which column each pixel taken
// came off, in the order it came to them, up to `most` of them.
export function kick(l: Lying, from: number, to: number, reach: number, most = Infinity): number[] {
  const n = l.heights.length, dir = Math.sign(to - from), up: number[] = [];
  const lead = (x: number) => Math.floor((x + dir * reach) / l.px);
  for (let c = lead(from) + dir; dir && (lead(to) - c) * dir >= 0 && up.length < most; c += dir) {
    if (c < 0 || c >= n) continue;
    const take = Math.min(l.heights[c] >= 4 ? 2 : 1, l.heights[c] - 1, most - up.length);
    for (let i = 0; i < take; i++) up.push(c);
    if (take > 0) l.heights[c] -= take;
  }
  return up;
}

// Something hard that's come down at `speed` (page px a ms) comes back up with `keep` of it, till
// it's too slow to: how fast it goes up again, or 0 when it stays where it landed.
export const BOUNCE_LEAST = 0.05;
export const bounced = (speed: number, keep = 0): number => { const up = Math.abs(speed) * keep; return up >= BOUNCE_LEAST ? up : 0; };

// ---------- As it's drawn ----------

// A ball as square pixels: its size across (`cells`, of the bank's pixels), the column its left
// edge is on, and which of them are it, row by row from its top: "X" its body, "l" its edge, where
// the light catches it (the snow's rim), and "." nothing. Its radius goes by half pixels and its
// middle sits on the pixels' grid, so its outline holds still as it rolls and grows a ring at a time.
export function ballCells(ball: Ball, most: number, px: number): { left: number; cells: number; rows: string[] } {
  const R = Math.round(radius(ball.mass, most) * 2) / 2, cells = Math.round(R * 2);
  const mid = cells % 2 ? Math.floor(ball.x / px) + 0.5 : Math.round(ball.x / px);
  const inside = (a: number, b: number) => a >= 0 && b >= 0 && a < cells && b < cells && (a + 0.5 - R) ** 2 + (b + 0.5 - R) ** 2 <= R * R - 0.3;
  // Two marks in it that go round as it rolls, once it's big enough to show them.
  const marks = new Set<string>();
  if (R >= 3) {
    const turn = ball.turned / (R * px);
    for (const a of [turn, turn + 2.2]) marks.add(`${Math.floor(R + Math.cos(a) * R * 0.45)},${Math.floor(R + Math.sin(a) * R * 0.45)}`);
  }
  const rows = Array.from({ length: cells }, (_, b) => Array.from({ length: cells }, (_, a) => {
    if (!inside(a, b)) return ".";
    const edge = !inside(a, b - 1) || (R >= 2.5 && (!inside(a - 1, b) || !inside(a + 1, b) || !inside(a, b + 1)));
    return edge || marks.has(`${a},${b}`) ? "l" : "X";
  }).join(""));
  return { left: Math.round(mid - R), cells, rows };
}
