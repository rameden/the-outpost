// How a scene's drift changes while you watch, whatever it's made of (useDrift.ts keeps it;
// utils/snowdrift.ts has its shape; the pack says what falls: Winter's snow, New Year's confetti):
// it lands a pixel at a time, faster while the crew are at work, and only the visitors clear it, a
// path at a time (or it goes of itself, when you ask it to). Like snowdrift.ts this knows nothing of
// the page: the drift is a row of columns, each a whole number of pixels deep.

// How deep it may get at the top of a mound, in pixels: ten at the start of the pack's season, twenty
// at its end (the pack's depth for the date, 0 to 1: Winter's from snowDepth).
const CEILING_LEAST = 10, CEILING_MOST = 20;
export const ceilingRows = (depth: number | null) => CEILING_LEAST + Math.round(Math.min(1, Math.max(0, depth ?? 0)) * (CEILING_MOST - CEILING_LEAST));

// The mounds along the window, 0 (a dip between two) to 1 (the top of one), the same for a column
// every time: two waves of different lengths, the shorter about ninety page px from top to top.
export const mound = (i: number) => Math.min(1, Math.max(0, (Math.sin(i * 0.21) + 0.8 * Math.sin(i * 0.083 + 1.3) + 1.8) / 3.6));

// How deep each column may get, for a drift `ceiling` pixels deep at its deepest: the full depth at
// the top of a mound, a third of it in the dips.
export function moundCaps(columns: number, ceiling: number): number[] {
  return Array.from({ length: Math.max(0, columns) }, (_, i) => Math.max(1, Math.round(ceiling * (0.35 + 0.65 * mound(i)))));
}

// A fresh drift, a few pixels deep, already shaped into the beginnings of its mounds.
export function fresh(columns: number, ceiling: number): number[] {
  return moundCaps(columns, Math.max(2, Math.round(ceiling * 0.3)));
}

// How fast it comes down, as pixels a second over `columns` columns: idle, a pixel's depth all along
// the window every two and a half minutes; with the crew at work, every forty seconds, faster still
// for more of them at once (up to three times as fast).
export function fallPerSecond(columns: number, busy: number): number {
  if (busy <= 0) return columns / 150;
  return (columns / 40) * Math.min(3, 1 + (busy - 1) * 0.5);
}

// One pixel of it lands on column `i`: it rolls down into a lower neighbour with room under its cap (so
// it lies no steeper than a pixel from one column to the next), then settles, if there's room
// under its own column's cap. It changes `heights` in place; true if it settled.
export function settle(heights: number[], i: number, caps: readonly number[], rand: () => number = Math.random): boolean {
  return settleAt(heights, i, caps, rand) >= 0;
}
// The same, saying where it settled: its column, or -1 if it didn't.
export function settleAt(heights: number[], i: number, caps: readonly number[], rand: () => number = Math.random): number {
  const n = heights.length;
  if (!n) return -1;
  const lower = (c: number, than: number) => c >= 0 && c < n && heights[c] < than && heights[c] < (caps[c] ?? Infinity);
  let at = Math.min(n - 1, Math.max(0, i));
  for (let step = 0; step < n; step++) {
    const l = lower(at - 1, heights[at]), r = lower(at + 1, heights[at]);
    if (!l && !r) break;
    at = l && r ? (heights[at - 1] < heights[at + 1] || (heights[at - 1] === heights[at + 1] && rand() < 0.5) ? at - 1 : at + 1) : l ? at - 1 : at + 1;
  }
  if (heights[at] >= (caps[at] ?? Infinity)) return -1;
  heights[at] += 1;
  return at;
}

// `count` pixels of it, each on a column picked at random, more often over a mound (the wind leaves more
// there), so it builds into mounds and dips rather than a flat layer. How many settled.
export function fall(heights: number[], count: number, caps: readonly number[], rand: () => number = Math.random): number {
  let settled = 0;
  for (let k = 0; k < count; k++) {
    let i = Math.floor(rand() * heights.length);
    for (let tries = 0; tries < 4 && rand() > 0.1 + 0.9 * mound(i); tries++) i = Math.floor(rand() * heights.length);
    if (settle(heights, i, caps, rand)) settled++;
  }
  return settled;
}

// The drift for a window of another width: the columns it had, cut off or carried on with the
// last one's depth (it doesn't vanish when the window's made wider).
export function resample(heights: readonly number[], columns: number): number[] {
  const last = heights.length ? heights[heights.length - 1] : 0;
  return Array.from({ length: Math.max(0, columns) }, (_, i) => (i < heights.length ? heights[i] : last));
}

// A visitor clearing it (Winter's elves with a shovel) clears the columns within `reach` px of `x`
// down to `keep` pixels, but for any it spares (what the visitors have built, and the forts). How many it took.
export function dig(heights: number[], px: number, x: number, reach = px * 4, keep = 0, spare: (column: number) => boolean = () => false): number {
  let took = 0;
  const from = Math.max(0, Math.floor((x - reach) / px)), to = Math.min(heights.length - 1, Math.floor((x + reach) / px));
  for (let c = from; c <= to; c++) if (heights[c] > keep && !spare(c)) { took += heights[c] - keep; heights[c] = keep; }
  return took;
}

// ---------- Gathered into piles (a pack that gathers: Autumn's leaves) ----------
//
// What falls lies in a thin layer (`layer`, a few pixels deep at most), and the visitors clearing it
// don't take it away: they rake it together into piles (`piles`, how much of each column is pile,
// on top of what's left of the layer there). Drawn, the two are one drift: their sum.

// Each column's layer and pile together.
export const together = (layer: readonly number[], piles: readonly number[]) => layer.map((h, i) => h + (piles[i] ?? 0));

// `count` pixels heaped up at column `at`: each lands on top there and rolls down a pile's side to its
// foot, so they build into a heap no steeper than a pixel a column, up to each column's cap (the layer
// and pile together); once its top's at the cap, they land on the nearest column within SPILL that
// has room, and it spreads. How many landed; once one can't, none of the rest does either.
const SPILL = 12;
export function heap(piles: number[], layer: readonly number[], at: number, count: number, caps: readonly number[], rand: () => number = Math.random): number {
  const n = piles.length;
  if (!n || count <= 0) return 0;
  const sum = together(layer, piles), from = Math.min(n - 1, Math.max(0, at));
  let landed = 0;
  for (; landed < count; landed++) {
    let c = settleAt(sum, from, caps, rand);
    for (let d = 1; c < 0 && d <= SPILL; d++) {
      for (const side of rand() < 0.5 ? [-1, 1] : [1, -1]) {
        const i = from + side * d;
        if (c < 0 && i >= 0 && i < n && sum[i] < (caps[i] ?? Infinity)) c = settleAt(sum, i, caps, rand);
      }
    }
    if (c < 0) break;
    piles[c] += 1;
  }
  return landed;
}

// A visitor raking at `x` (page px): the layer within `reach` px of it is taken up onto its rake,
// with what it carried already, and once it carries `load` pixels (or it's done, `drop`) it leaves
// them in a heap where it stands. What it carries on (what didn't fit, or not enough yet for a heap).
export function rake(layer: number[], piles: number[], px: number, x: number, reach: number, carried: number, load: number, caps: readonly number[], drop = false, rand: () => number = Math.random): number {
  let have = carried + dig(layer, px, x, reach);
  if (have > 0 && (have >= load || drop)) have -= heap(piles, layer, Math.floor(x / px), have, caps, rand);
  return drop ? 0 : have;
}

// The whole layer raked into piles at once (nobody to rake it, or for less motion): from the
// window's middle out to each edge, a heap every `load` pixels gathered. None is left lying (what
// didn't fit in a heap is gone).
export function rakeAll(layer: number[], piles: number[], px: number, reach: number, load: number, caps: readonly number[], rand: () => number = Math.random): void {
  const n = layer.length, mid = Math.floor(n / 2), step = Math.max(1, Math.floor(reach / px));
  for (const dir of [-1, 1]) {
    let carried = 0;
    for (let c = mid; c >= 0 && c < n; c += dir * step) carried = rake(layer, piles, px, c * px + px / 2, reach, carried, load, caps, false, rand);
    const end = dir < 0 ? 0 : n - 1;
    rake(layer, piles, px, end * px + px / 2, reach, carried, load, caps, true, rand);
  }
  layer.fill(0);
}

// How full the drift is, 0 to 1: its average depth against its caps (a column with no room, under
// the Composer, doesn't count).
export function fullness(heights: readonly number[], caps: readonly number[]): number {
  let have = 0, room = 0;
  heights.forEach((h, i) => { const cap = caps[i] ?? 0; if (cap > 0) { have += Math.min(h, cap); room += cap; } });
  return room ? have / room : 0;
}

// When an idle camp calls the visitors out to clear it: not while the crew are at work, not until it's
// been quiet a little while, only once the drift's nearly full (the visitors' games come first),
// and not again straight after.
export const CLEAR_WHEN = { quietMs: 30_000, full: 0.85, againMs: 90_000 } as const;
export function wantsClearing(full: number, busy: number, quietMs: number, sinceLastMs: number): boolean {
  return busy <= 0 && quietMs >= CLEAR_WHEN.quietMs && full >= CLEAR_WHEN.full && sinceLastMs >= CLEAR_WHEN.againMs;
}

// ---------- Forts ----------

// A fort is built from the drift once it's deep enough, two of them, one in each half of the window
// facing the other (Winter's snow forts, New Year's crates): as far from the middle as the drift is
// deep, and nowhere it hasn't room to stand (under the Composer). Each stands on the drift under it,
// and falls when that's dug or goes.
export const FORT_COLUMNS = 10;  // how wide a fort is, in drift pixels
export const FORT_NEEDS = 6;     // how deep the drift under one must be, all along it, for it to stand
export interface Fort { column: number; faces: -1 | 1; base: number } // its left column, which way it faces, and the drift it stands on (pixels)

// Where the two forts go, for these caps: the column in each half, around a fifth of the way in from
// its edge, with the most room under it. null for a half with nowhere room enough.
export function fortSpots(caps: readonly number[]): ({ column: number; faces: -1 | 1 } | null)[] {
  const n = caps.length;
  const best = (from: number, to: number) => {
    let at = -1, most = 0;
    for (let c = Math.max(0, from); c + FORT_COLUMNS <= Math.min(n, to); c++) {
      const room = Math.min(...caps.slice(c, c + FORT_COLUMNS));
      if (room > most) { most = room; at = c; }
    }
    return most >= FORT_NEEDS ? at : -1;
  };
  const left = best(Math.round(n * 0.08), Math.round(n * 0.38)), right = best(Math.round(n * 0.62), Math.round(n * 0.92));
  return [left >= 0 ? { column: left, faces: 1 } : null, right >= 0 ? { column: right, faces: -1 } : null];
}

// The forts standing now: at their spots, where the drift all along one is deep enough.
export function forts(heights: readonly number[], spots: readonly ({ column: number; faces: -1 | 1 } | null)[]): Fort[] {
  return spots.flatMap((spot): Fort[] => {
    if (!spot) return [];
    const under = heights.slice(spot.column, spot.column + FORT_COLUMNS);
    const base = Math.min(...under);
    return under.length === FORT_COLUMNS && base >= FORT_NEEDS ? [{ ...spot, base }] : [];
  });
}
