// The harvest barn the critters build in Autumn's leaves when the camp's idle (scenes/Ground.tsx keeps
// how far it's got; scenes/autumn/Barn.tsx draws the critters at it, its weathervane, the crate of
// apples by its door and who looks out of its hayloft). This is the barn itself and where it goes, and
// knows nothing of the page.
//
// A red barn seen end on: boards with darker lines between them on a stone footing, white corner
// boards, a gambrel roof (steep low down, shallow over the top) edged in white, a hayloft with straw
// showing, and big double doors framed in white with an X brace on each. Built a row at a time from
// the ground up, in about forty seconds' work.
//
// Autumn's leaves lie in a thin layer that's raked into piles (scenes/scene.ts, Pack.gathers), not a
// deep drift, so the barn stands on the bare ground under them, whatever's lying or heaped there: its
// base is always the ground's, and nothing under it brings it down (only the barn dance's gust, and
// Blow).

export const BARN_COLUMNS = 49;
const W = BARN_COLUMNS;
const M = 24;                  // its middle column
export const WALL_ROWS = 17;   // its walls, up to the eaves; the roof is the rest
const TOP = 32;                // its ridge's row
export const BARN_ROWS = TOP + 1;

// How far out from the middle the roof reaches on each row above the walls: the eaves, the steep
// lower slope, then the shallow one up to the ridge.
const ROOF_HALF = [24, 24, 23, 23, 22, 22, 21, 21, 20, 18, 15, 12, 10, 8, 5, 3];
const half = (row: number) => (row < WALL_ROWS ? M - 1 : ROOF_HALF[row - WALL_ROWS] ?? -1);
const inside = (row: number, column: number) => row >= 0 && row <= TOP && Math.abs(column - M) <= half(row);

// The doors: one each side of a middle post, in a frame; and the hayloft over them. Rows up from the foot.
const DOOR = { half: 9, tall: 12 };    // the frame's outer half-width, and the doors' height inside it
const LOFT = { half: 5, from: 19, to: 25 }; // its frame's half-width, and its bottom and top rows (the frame's)

// Where a critter can look out (its left column, its bottom row counted up from the foot, how wide):
// the doorway, and the hayloft.
export interface Opening { column: number; row: number; wide: number }
export const WINDOW_TALL = 5;
export const WINDOWS: readonly Opening[] = [
  { column: M - DOOR.half + 1, row: 0, wide: 2 * DOOR.half - 1 }, // the doorway
  { column: M - LOFT.half + 1, row: LOFT.from + 1, wide: 2 * LOFT.half - 1 }, // the hayloft
];
// Where the weathervane stands once it's done: on the ridge, in the middle.
export const FLAG_COLUMN = M;

// The barn in the leaves' pixels, the top row first: R its red boards, p the darker lines between them,
// f the stone footing, t white trim (corner boards, the roof's edge, the frames and braces), r the
// roof, l the roof's lit top edge, D a door, o the hayloft's dark, s straw.
export const BARN: readonly string[] = (() => {
  const g: string[][] = Array.from({ length: BARN_ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };
  // The boards, with a line between each and the next, and the footing.
  for (let r = 0; r <= TOP; r++) for (let c = 0; c < W; c++) if (inside(r, c)) g[r][c] = (c - M) % 4 === 0 ? "p" : "R";
  put(0, M - half(0), M + half(0), "f");
  // The roof: a band two pixels deep along the top of the gable, lit along its top edge.
  const band = (r: number, c: number) => r >= WALL_ROWS && inside(r, c) && !(inside(r + 2, c) && Math.abs(c - M) <= half(r) - 2);
  for (let r = WALL_ROWS; r <= TOP; r++) for (let c = 0; c < W; c++) if (band(r, c)) g[r][c] = inside(r + 1, c) ? "r" : "l";
  // White trim just under the roof's edge, and the corner boards.
  const trim: [number, number][] = [];
  for (let r = WALL_ROWS - 1; r <= TOP; r++) for (let c = 0; c < W; c++) {
    if (!inside(r, c) || band(r, c)) continue;
    if ([[1, 0], [1, -1], [1, 1], [0, -1], [0, 1]].some(([dr, dc]) => band(r + dr, c + dc))) trim.push([r, c]);
  }
  for (const [r, c] of trim) g[r][c] = "t";
  for (let r = 0; r < WALL_ROWS; r++) { g[r][M - half(r)] = "t"; g[r][M + half(r)] = "t"; }
  // The doors: a white frame and middle post, and on each door a white X from corner to corner.
  for (let r = 0; r <= DOOR.tall; r++) put(r, M - DOOR.half, M + DOOR.half, "t");
  for (const [from, to] of [[M - DOOR.half + 1, M - 1], [M + 1, M + DOOR.half - 1]]) {
    const wide = to - from;
    for (let r = 0; r < DOOR.tall; r++) {
      put(r, from, to, "D");
      const k = Math.round((r * wide) / (DOOR.tall - 1));
      g[r][from + k] = "t";
      g[r][to - k] = "t";
    }
  }
  // The hayloft: a white frame, dark inside, straw heaped in the bottom of it.
  for (let r = LOFT.from; r <= LOFT.to; r++) put(r, M - LOFT.half, M + LOFT.half, "t");
  for (let r = LOFT.from + 1; r < LOFT.to; r++) put(r, M - LOFT.half + 1, M + LOFT.half - 1, "o");
  const straw = [2, 2, 1, 2, 3, 2, 1, 2, 2]; // how many rows of it in each column across
  straw.forEach((n, i) => { for (let k = 0; k < n; k++) g[LOFT.from + 1 + k][M - LOFT.half + 1 + i] = "s"; });
  return g.map((row) => row.join("")).reverse();
})();

// What it stands on: the ground, always (Ground.tsx puts its foot a pixel under its base, so 1 is the
// ground's own height). So it never falls of itself: holds is 0.
export const BARN_HOLDS = 0;
export const barnBase = (_drift: readonly number[], _column: number) => 1;

// Where it goes: the column (its left edge) nearest the window's middle where nothing's above it all
// along it (clear: per column, true where it's clear all the way up, so not under the Composer),
// keeping `apart` columns off the spans given. null where it won't fit. (The same as Winter's igloo
// camp's, in utils/buildspot.ts once that's in.)
export function barnSpot(clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4): number | null {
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

// When an idle camp's critters build it: it isn't finished, the crew aren't at work, and it's been
// quiet a little while (the leaves under it don't matter). A row goes up this often, so the whole of
// it takes forty seconds. It and its barn dance come round once every five to ten minutes.
export const BUILD_MS = 40_000;
export const BUILD = { quietMs: 20_000, rowMs: BUILD_MS / BARN_ROWS, everyMs: [300_000, 600_000] as const } as const;
export function wantsBarn(built: number, _base: number, busy: number, quietMs: number): boolean {
  return built < BARN_ROWS && busy <= 0 && quietMs >= BUILD.quietMs;
}

const line = (row: number) => BARN[BARN_ROWS - 1 - Math.min(BARN_ROWS - 1, Math.max(0, row))];

// How many rows up from its foot its top is at `column` (0 to BARN_COLUMNS - 1), with `built` rows of
// it standing: where a critter on it stands. 0 where there's nothing.
export function roofRow(built: number, column: number): number {
  for (let row = Math.min(built, BARN_ROWS) - 1; row >= 0; row--) if (BARN[BARN_ROWS - 1 - row][column] !== ".") return row + 1;
  return 0;
}

// Where the one at work on row `row` (counted up from the foot) walks: its first and last column.
export function workRun(row: number): { from: number; to: number } {
  const l = line(row), from = l.search(/[^.]/), to = l.length - 1 - [...l].reverse().join("").search(/[^.]/);
  return from < 0 ? { from: 0, to: W - 1 } : { from, to };
}

// The roof (all above the walls), and a door, as rows of the barn's own letters, top first: what the
// barn dance draws flying off, and sliding open.
export const ROOF: readonly string[] = BARN.slice(0, BARN_ROWS - WALL_ROWS);
export const DOOR_LEAF: readonly string[] = BARN.slice(BARN_ROWS - DOOR.tall).map((row) => row.slice(M - DOOR.half + 1, M));
