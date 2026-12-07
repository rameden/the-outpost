// The candy cottage the spooks build out of Halloween's heap of sweets when the camp's idle
// (scenes/Ground.tsx keeps how far it's got; scenes/halloween/Cottage.tsx draws the spooks at it and
// who looks out of its window). This is the cottage itself and where it goes, and knows nothing of
// the page.
//
// Pink frosted walls under a wafer roof with icing dripping off its eaves, a candy-corn chimney, a
// warm lit window, a chocolate door, gumdrops studded on its walls and a lollipop either side. Its
// right-hand corner, where the roof meets the wall, has a bite out of it (the ghost's). It's built a row at a time from the
// bottom up, in about forty seconds' work.

export const COTTAGE_COLUMNS = 66;
const W = COTTAGE_COLUMNS;
const ROWS = 34;

// The walls (their columns, and their top row), the roof's eave row and how far it overhangs them,
// and the chimney's columns.
const WALL = { from: 9, to: 56, top: 15 };
const EAVE = 16, OVERHANG = 3;
const CHIMNEY = { from: 43, to: 47, top: ROWS - 1 };
// The bite out of its right-hand corner, eave and wall: its middle, and how far it reaches.
export const BITE = { column: 59, row: 15, reach: 5.5 };

// Where a spook can look out (its left column, its bottom row counted up from the cottage's foot, how
// wide): the door, and the lit window.
export interface Opening { column: number; row: number; wide: number }
export const WINDOW_TALL = 7;
export const WINDOWS: readonly Opening[] = [
  { column: 15, row: 0, wide: 8 },  // the door
  { column: 35, row: 6, wide: 8 },  // the window
];

// The gumdrops on its walls: each one's left column and bottom row, and its colour.
const GUMDROPS: readonly [number, number, string][] = [
  [10, 11, "g"], [25, 11, "r"], [29, 7, "u"], [46, 11, "g"], [51, 7, "r"], [26, 2, "g"], [49, 2, "u"], [11, 6, "u"],
];

// The cottage in the drift's pixels, the top row first: P its pink frosted walls, h their shaded side,
// T the wafer roof, W the wafer's grid (and the bitten edge), i icing (and the window's frame), w the
// lit window, C the chocolate door, c its panels, k its knob, y o the chimney's candy corn (its tip
// iced), g r u gumdrops (r a lollipop's red too), s a lollipop's stick.
export const COTTAGE: readonly string[] = (() => {
  const g: string[][] = Array.from({ length: ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };

  // The walls, shaded down their right-hand side.
  for (let r = 0; r <= WALL.top; r++) { put(r, WALL.from, WALL.to, "P"); put(r, WALL.to, WALL.to, "h"); }
  // The door: chocolate, round-topped, in two panels, with a knob.
  for (let r = 0; r <= 10; r++) put(r, r === 10 ? 17 : r === 9 ? 16 : 15, r === 10 ? 20 : r === 9 ? 21 : 22, "C");
  for (const [from, to] of [[1, 3], [5, 8]]) for (let r = from; r <= to; r++) { put(r, 16, 17, "c"); put(r, 20, 21, "c"); }
  g[4][21] = "k";
  // The window: lit, in a frame of icing, with a cross of it.
  for (let r = 5; r <= 13; r++) put(r, 34, 43, "i");
  for (let r = 6; r <= 12; r++) put(r, 35, 42, "w");
  for (let r = 6; r <= 12; r++) put(r, 38, 39, "i");
  put(9, 35, 42, "i");
  // Gumdrops.
  for (const [c, r, ch] of GUMDROPS) { put(r, c, c + 2, ch); put(r + 1, c + 1, c + 1, ch); }

  // The roof: a wafer gable over the walls, a grid pressed in it, iced along its eave and its slopes.
  for (let r = EAVE; r < ROWS; r++) {
    const from = WALL.from - OVERHANG + 2 * (r - EAVE), to = WALL.to + OVERHANG - 2 * (r - EAVE);
    if (to < from) break;
    for (let c = from; c <= to; c++) g[r][c] = r === EAVE || c <= from + 1 || c >= to - 1 ? "i" : (r - EAVE) % 3 === 2 || c % 4 === 0 ? "W" : "T";
  }
  // Icing dripping off the eave down the walls: a drip of one, two or three pixels, here and there.
  for (let c = WALL.from; c <= WALL.to; c++) {
    const drip = [0, 1, 2, 0, 1, 0, 3][(c * 5) % 7];
    for (let k = 1; k <= drip; k++) g[EAVE - k][c] = "i";
  }
  // The chimney: a candy corn, yellow at its foot, orange, and a white tip, coming up through the roof.
  for (let r = 20; r <= CHIMNEY.top; r++) {
    const ch = r >= CHIMNEY.top - 2 ? "i" : r >= CHIMNEY.top - 6 ? "o" : "y";
    const narrow = r === CHIMNEY.top ? 2 : r === CHIMNEY.top - 1 ? 1 : 0;
    put(r, CHIMNEY.from + narrow, CHIMNEY.to - narrow, ch);
  }
  // A lollipop either side: a stick, and a round red head with a white swirl.
  for (const at of [2, W - 3]) {
    for (let r = 0; r <= 11; r++) g[r][at] = "s";
    for (let r = 12; r <= 16; r++) {
      const h = r === 12 || r === 16 ? 1 : 2;
      for (let c = at - h; c <= at + h; c++) g[r][c] = (c + r) % 3 === 0 ? "i" : "r";
    }
  }
  // The bite: a round piece gone from the corner where the roof meets the wall (not the lollipop
  // beside it), toothmarks round its edge, which shows the wafer and the sponge inside.
  const near = (r: number, c: number) => Math.hypot(r - BITE.row, c - BITE.column);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c <= WALL.to + OVERHANG; c++) {
    if (g[r][c] === "." || "yo".includes(g[r][c])) continue;
    const d = near(r, c), tooth = Math.cos(Math.atan2(r - BITE.row, c - BITE.column) * 7) > 0.4 ? 1 : 0;
    if (d <= BITE.reach + tooth) g[r][c] = ".";
    else if (d <= BITE.reach + tooth + 1.2) g[r][c] = r >= EAVE ? "W" : "h";
  }
  return g.map((row) => row.join("")).reverse();
})();
export const COTTAGE_ROWS = COTTAGE.length;
// The rows of its walls (counted up from its foot, the eave the first of the roof's), and where its chimney's tip is: what crowns it.
export const EAVE_ROW = EAVE;
export const FLAG_COLUMN = (CHIMNEY.from + CHIMNEY.to) / 2;

// How deep the sweets under it must be all along it to start building, and below which it falls.
export const COTTAGE_NEEDS = 3;
export const COTTAGE_HOLDS = 2;

// When an idle camp's spooks build it: there's somewhere for it and sweets enough to start, it isn't
// finished, the crew aren't at work, and it's been quiet a little while. A row goes on this often, so
// the whole of it takes forty seconds. It comes round once every five to ten minutes, at random.
export const BUILD_MS = 40_000;
export const BUILD = { quietMs: 15_000, rowMs: BUILD_MS / ROWS, everyMs: [300_000, 600_000] as const } as const;
export function wantsCottage(built: number, base: number, busy: number, quietMs: number): boolean {
  return built < COTTAGE_ROWS && base >= COTTAGE_NEEDS && busy <= 0 && quietMs >= BUILD.quietMs;
}

// Where it goes: the column (its left edge) nearest the middle of the window where nothing's above it
// all along it (clear: per column, true where it's clear all the way up, so not under the Composer),
// keeping `apart` columns off the spans given. null where it won't fit. (The same as Winter's igloo's,
// which keeps it in utils/buildspot.ts: this can go there once that's in.)
export function cottageSpot(clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4): number | null {
  const n = clear.length, middle = (n - W) / 2;
  let best: number | null = null;
  for (let c = 0; c + W <= n; c++) {
    if (keepOff.some((k) => c < k.to + apart && c + W > k.from - apart)) continue;
    let ok = true;
    for (let i = c; i < c + W && ok; i++) ok = clear[i];
    if (ok && (best == null || Math.abs(c - middle) < Math.abs(best - middle))) best = c;
  }
  return best;
}
// The sweets it stands on, from its left column: the least of them all along it (pixels).
export const cottageBase = (heights: readonly number[], column: number) => Math.min(...heights.slice(column, column + W));

const line = (row: number) => COTTAGE[COTTAGE_ROWS - 1 - Math.min(COTTAGE_ROWS - 1, Math.max(0, row))];

// How many rows up from its foot its top is at `column` (0 to COTTAGE_COLUMNS - 1), with `built` rows
// of it standing: where a spook on it stands. 0 where there's nothing.
export function roofRow(built: number, column: number): number {
  for (let row = Math.min(built, COTTAGE_ROWS) - 1; row >= 0; row--) if (COTTAGE[COTTAGE_ROWS - 1 - row][column] !== ".") return row + 1;
  return 0;
}

// Where the crew at work on row `row` (counted up from the foot) stand: its widest unbroken run (the
// house's, not a lollipop's or the chimney's), first and last column.
export function workRun(row: number): { from: number; to: number } {
  let best = { from: 0, to: W - 1 }, size = 0;
  for (const m of line(row).matchAll(/[^.yo]+/g)) if (m[0].length > size) { size = m[0].length; best = { from: m.index, to: m.index + m[0].length - 1 }; }
  return best;
}
