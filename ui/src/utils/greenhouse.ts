// The glass greenhouse the bunnies put up in Spring's petals when the camp's idle (scenes/Ground.tsx
// keeps how far it's got; scenes/spring/Greenhouse.tsx draws the bunnies at it, and the one with the
// watering can and the bee once it's up; scenes/spring/bloom.tsx is how it comes down). This is the
// greenhouse itself and where it goes, and knows nothing of the page.
//
// A low brick kerb with a white sill, walls of pale glass panes in white frames, a pitched glass roof
// with a finial on its ridge, and a door at its left end, half panelled and half glazed. Through the
// glass: a wooden shelf of potted seedlings, a few of them in flower. It goes up a row at a time from
// the kerb, in all about forty seconds' work. Nothing in it flickers: the glass's glints are fixed.

export const GREENHOUSE_COLUMNS = 51;
const W = GREENHOUSE_COLUMNS;
const MID = (W - 1) / 2;

// Its rows, counted up from its foot: the kerb and its sill, the walls up to the eaves, then the roof
// coming in two columns a row each side up to the ridge, and the finial on that.
export const SILL_ROW = 2;
export const EAVES_ROW = 17;
const RIDGE_ROW = EAVES_ROW + 12;
const ROWS = RIDGE_ROW + 2;
// The glazing bars, down the walls and up the roof, a pane's width apart.
const BARS = [0, 10, 20, 30, 40, 50];
// The door: its frame's two sides and its top, and the row its glass starts at (green panel under it).
export const DOOR = { from: 2, to: 8, top: 14, glass: 7 } as const;
// The shelf the pots stand on (its top row), and the pots: each one's left column (three wide), two
// to each pane right of the door's, the plant in it up its middle column.
export const SHELF_ROW = 6;
export const POTS: readonly number[] = [12, 16, 22, 26, 32, 36, 42, 46];
const FLOWERING = new Set([1, 4, 6]); // which of them are in flower

// Where a bunny can look out: the door's glass (its left column, bottom row and how wide).
export interface Opening { column: number; row: number; wide: number }
export const WINDOW_TALL = DOOR.top - DOOR.glass;
export const WINDOWS: readonly Opening[] = [{ column: DOOR.from + 1, row: DOOR.glass, wide: DOOR.to - DOOR.from - 1 }];

// The greenhouse in the drift's pixels, the top row first: k the brick kerb and m its joints, f the
// white frame (sill, glazing bars, eaves, ridge, door frame) and l its outer edge, g the glass and h
// its glints, D the door's painted panel and n its handle, s the shelf, p a pot and r its rim, e a
// seedling's stem and leaves, b a flower and y its middle.
export const GREENHOUSE: readonly string[] = (() => {
  const g: string[][] = Array.from({ length: ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };
  const half = (row: number) => row <= EAVES_ROW ? MID : MID - 2 * (row - EAVES_ROW); // how far out from the middle a row reaches

  // The kerb, its joints staggered a course to a row, and its sill.
  for (let r = 0; r < SILL_ROW; r++) for (let c = 0; c < W; c++) g[r][c] = (c + r * 2) % 5 === 0 ? "m" : "k";
  put(SILL_ROW, 0, W - 1, "f");
  // The walls and the roof: glass, with the glints on it.
  for (let r = SILL_ROW + 1; r <= RIDGE_ROW; r++) put(r, MID - half(r), MID + half(r), "g");
  for (let r = SILL_ROW + 1; r <= RIDGE_ROW; r++) for (let c = 0; c < W; c++) if (g[r][c] === "g" && (c + r) % 13 === 0 && r > SHELF_ROW + 6) g[r][c] = "h";

  // Inside: the shelf on its legs, its pots, two to a pane, and the seedlings in them (some flowering).
  put(SHELF_ROW, 11, W - 3, "s");
  for (let r = SILL_ROW + 1; r < SHELF_ROW; r++) { put(r, 12, 12, "s"); put(r, W - 5, W - 5, "s"); }
  POTS.forEach((c, i) => {
    const x = c + 1, r = SHELF_ROW;
    put(r + 1, c, c + 2, "p"); put(r + 2, c, c + 2, "r");
    put(r + 3, x, x, "e"); put(r + 4, c, c + 2, "e");
    if (FLOWERING.has(i)) { put(r + 5, c, c + 2, "b"); put(r + 5, x, x, "y"); put(r + 6, x, x, "b"); }
    else { put(r + 5, c, c, "e"); put(r + 5, c + 2, c + 2, "e"); }
  });

  // The frame over it all: the glazing bars, up the walls and on up the roof, the eaves, the roof's
  // edges and its ridge, and the finial.
  for (const c of BARS) for (let r = SILL_ROW + 1; r <= RIDGE_ROW; r++) if (g[r][c] !== ".") g[r][c] = "f";
  put(EAVES_ROW, 0, W - 1, "f");
  for (let r = EAVES_ROW + 1; r <= RIDGE_ROW; r++) { const h = half(r); put(r, MID - h, MID - h + 1, "f"); put(r, MID + h - 1, MID + h, "f"); }
  put(RIDGE_ROW, MID - 1, MID + 1, "f");
  put(RIDGE_ROW + 1, MID, MID, "f");

  // The door: its frame, its green panel, its glass and its handle, the kerb broken for it.
  for (let r = 0; r <= DOOR.top; r++) { put(r, DOOR.from, DOOR.from, "f"); put(r, DOOR.to, DOOR.to, "f"); }
  put(DOOR.top, DOOR.from, DOOR.to, "f");
  for (let r = 0; r < DOOR.glass; r++) put(r, DOOR.from + 1, DOOR.to - 1, "D");
  for (let r = DOOR.glass; r < DOOR.top; r++) put(r, DOOR.from + 1, DOOR.to - 1, "g");
  put(DOOR.glass - 1, DOOR.from + 1, DOOR.to - 1, "f"); // the rail between them
  put(DOOR.glass - 3, DOOR.to - 2, DOOR.to - 2, "n");

  // Its outline, so it stands off a white page: the outermost frame above the kerb, where nothing's
  // beside it or over it.
  const out = (r: number, c: number) => c < 0 || c >= W || r >= ROWS || g[r][c] === ".";
  const edge: [number, number][] = [];
  for (let r = SILL_ROW; r < ROWS; r++) for (let c = 0; c < W; c++) if (g[r][c] === "f" && (out(r, c - 1) || out(r, c + 1) || out(r + 1, c))) edge.push([r, c]);
  for (const [r, c] of edge) g[r][c] = "l";
  return g.map((row) => row.join("")).reverse();
})();
export const GREENHOUSE_ROWS = GREENHOUSE.length;
// Where its flag would stand (on the finial): the middle of its ridge.
export const FLAG_COLUMN = MID;

// How deep the petals under it must be all along it to start building, and below which it falls.
export const GREENHOUSE_NEEDS = 3;
export const GREENHOUSE_HOLDS = 2;

// Where it goes: the column (its left edge) nearest the middle of the window where nothing's above it
// all along it (clear: per column, true where it's clear all the way up, so not under the Composer),
// keeping `apart` columns off the spans given. null where it won't fit. (The same as Winter's igloo
// camp's, which keeps it in utils/buildspot.ts on its own branch: this can move there once that's in.)
export function greenhouseSpot(clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4): number | null {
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
// The petals it stands on, from its left column: the least of them all along it (pixels).
export const greenhouseBase = (heights: readonly number[], column: number) => Math.min(...heights.slice(column, column + W));

// When an idle camp's bunnies build it: there's somewhere for it and petals enough to start, it isn't
// finished, the crew aren't at work, and it's been quiet a little while. A row goes on this often, so
// the whole of it takes forty seconds. It comes round once every five to ten minutes at most.
export const BUILD_MS = 40_000;
export const BUILD = { quietMs: 20_000, rowMs: BUILD_MS / ROWS, everyMs: [300_000, 600_000] as const } as const;
export function wantsBuild(built: number, base: number, busy: number, quietMs: number): boolean {
  return built < GREENHOUSE_ROWS && base >= GREENHOUSE_NEEDS && busy <= 0 && quietMs >= BUILD.quietMs;
}

const line = (row: number) => GREENHOUSE[GREENHOUSE_ROWS - 1 - Math.min(GREENHOUSE_ROWS - 1, Math.max(0, row))];

// How far along its row `row` (counted up from its foot) runs: its first and last columns with anything in them.
export function rowSpan(row: number): { from: number; to: number } {
  const l = line(row), from = l.search(/[^.]/), to = l.length - 1 - [...l].reverse().join("").search(/[^.]/);
  return from < 0 ? { from: 0, to: W - 1 } : { from, to };
}

// How many rows up from its foot its top is at `column` (0 to GREENHOUSE_COLUMNS - 1), with `built`
// rows of it standing: where a bunny on it stands. 0 where there's nothing.
export function roofRow(built: number, column: number): number {
  for (let row = Math.min(built, GREENHOUSE_ROWS) - 1; row >= 0; row--) if (GREENHOUSE[GREENHOUSE_ROWS - 1 - row][column] !== ".") return row + 1;
  return 0;
}
