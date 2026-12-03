// Winter's snow that settles: a drift along the bottom of the window and a thin cap along the top
// bar, deeper each day of the season (components/Snowdrift.tsx draws them). This file is the
// sums, and knows nothing of the page: how deep on a date, and the shape of the top of the snow,
// a column at a time.
//
// The depth goes by the date alone, so it is the same after a reload and the same in every window.

import { seasonById, type Season } from "./seasons.ts";

const DAY = 86_400_000;
const mmdd = (text: string) => text.split("-").map(Number) as [number, number];
// Midnight of a date, counted the same whatever the clocks did in between (so a change to summer
// time doesn't lose a day).
const daysOf = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY;

// How far into a dated season a date is: 0 its first day, 1 its last, in between by whole days.
// null outside it, or for a season with no dates.
export function seasonProgress(season: Season, date: Date): number | null {
  if (!season.from || !season.to) return null;
  const [fm, fd] = mmdd(season.from), [tm, td] = mmdd(season.to);
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  const crosses = tm * 100 + td < fm * 100 + fd; // it runs on into the next year
  // The year it began in: this one, or (for a date after New Year in one that crosses it) last year.
  const began = crosses && m * 100 + d < fm * 100 + fd ? y - 1 : y;
  const first = daysOf(began, fm, fd), last = daysOf(crosses ? began + 1 : began, tm, td);
  const today = daysOf(y, m, d);
  if (today < first || today > last) return null;
  return last === first ? 1 : (today - first) / (last - first);
}

// How deep Winter's snow is on a date, from 0 (the first of December) to 1 (the sixth of
// January); null outside Winter (when it's chosen by hand out of season).
export const snowDepth = (date: Date): number | null => {
  const winter = seasonById("winter");
  return winter ? seasonProgress(winter, date) : null;
};

// The drift is drawn in pixels three page px square, like the visitors; the cap in pixels of two.
export const DRIFT_PX = 3;
export const CAP_PX = 2;
const DRIFT_MOST = 8; // pixels deep at the end of the season (24 page px)...
const CAP_MOST = 3;   // ...and on the top bar (6 page px). A dusting of one on the first day.
// Out of season it's a dusting: the first day's.
export const driftRows = (depth: number | null) => 1 + Math.round(Math.min(1, Math.max(0, depth ?? 0)) * (DRIFT_MOST - 1));
export const capRows = (depth: number | null) => 1 + Math.round(Math.min(1, Math.max(0, depth ?? 0)) * (CAP_MOST - 1));

// A slow rise and fall along the window, 0 to 1, the same for a column every time (two waves of
// different lengths, so it doesn't look like it repeats).
const swell = (i: number) => (Math.sin(i * 0.11) + Math.sin(i * 0.043 + 1.7) + 2) / 4;

// How many pixels deep each column is, for a window `columns` pixels wide with snow `rows` deep
// at its deepest: drifts and dips, never less than one. shift moves the swell along (the cap's is
// not the drift's).
export function skyline(columns: number, rows: number, shift = 0): number[] {
  return Array.from({ length: Math.max(0, columns) }, (_, i) => Math.max(1, Math.round(rows * (0.55 + 0.45 * swell(i + shift)))));
}

// What each column stands on, in page px above the window's bottom: 0 for the window's edge, or
// the top of a ledge along the bottom (a folded-away zone's rail, such as the terminal's), so the
// snow settles on the rail instead of covering it. Each ledge is in page px: its left and right,
// and how far its top is above the window's bottom.
export interface Ledge { left: number; right: number; top: number }
export function floors(columns: number, px: number, ledges: readonly Ledge[]): number[] {
  return Array.from({ length: Math.max(0, columns) }, (_, i) => {
    const x0 = i * px, x1 = x0 + px;
    let most = 0;
    for (const l of ledges) if (x1 > l.left && x0 < l.right) most = Math.max(most, l.top);
    return most;
  });
}

// The same, kept down out of the way of some boxes (the Composer's): over a column a box covers,
// or comes within `margin` of, the snow comes no higher than the box's bottom edge. Each box is
// in page px: its left and right, and how far its bottom is above the window's bottom. under: what
// each column stands on (floors above), when it isn't the window's edge.
export interface Clear { left: number; right: number; above: number }
export function keepClear(heights: readonly number[], px: number, boxes: readonly Clear[], margin = px * 2, under: readonly number[] = []): number[] {
  return heights.map((h, i) => {
    const x0 = i * px, x1 = x0 + px;
    let most = h;
    for (const b of boxes) if (x1 > b.left - margin && x0 < b.right + margin) most = Math.min(most, Math.max(0, Math.floor((b.above - (under[i] ?? 0) - 1) / px)));
    return most;
  });
}

// The outline of a run of columns, as SVG path data, standing on a floor `floor` px down (the
// drift) or hanging from the top (the cap, with floor 0 and down). rim: only each column's top
// pixel (or bottom, hanging), the edge the light catches. under: how far above the floor each
// column stands (floors above), for a drift that settles on a rail.
export function columnsPath(heights: readonly number[], px: number, floor: number, rim = false, hanging = false, under: readonly number[] = []): string {
  let out = "";
  heights.forEach((h, i) => {
    if (h <= 0) return;
    const tall = (rim ? 1 : h) * px;
    const y = hanging ? (rim ? (h - 1) * px : 0) : floor - (under[i] ?? 0) - h * px;
    out += `M${i * px} ${y}h${px}v${tall}h-${px}z`;
  });
  return out;
}

// A little picture in the snow's pixels (a snow fort), as SVG path data: the cells of `rows` (the
// top row first) that are `ch`, standing on a floor `bottom` px down with its left edge at `left`
// px. flip: turned to face the other way.
export function cellsPath(rows: readonly string[], ch: string, left: number, bottom: number, px: number, flip = false): string {
  let out = "";
  const wide = Math.max(0, ...rows.map((r) => r.length));
  rows.forEach((row, r) => {
    const y = bottom - (rows.length - r) * px;
    for (let c = 0; c < row.length; c++) if (row[c] === ch) out += `M${left + (flip ? wide - 1 - c : c) * px} ${y}h${px}v${px}h-${px}z`;
  });
  return out;
}
