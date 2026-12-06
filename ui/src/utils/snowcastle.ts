// The snow castle the elves build in Winter's drift when the camp's idle (scenes/Ground.tsx
// keeps how far it's got; scenes/winter/Castle.tsx draws the elves at it, its flag and who's at its windows).
// This is the castle itself and where it goes, and knows nothing of the page.
//
// A wall and battlements between two corner towers, a tall keep with a gate and a tower on it, a dozen
// windows. It's built a row at a time from the bottom up, in all a minute's work.

export const CASTLE_COLUMNS = 71;
const W = CASTLE_COLUMNS;
const ROWS = 60;

// A window (or the gate): its left column, its bottom row (counted up from the castle's foot), how wide.
export interface Opening { column: number; row: number; wide: number }
// Where the two corner towers' middles are (the same distance in from each side).
const TOWER = 6;
const towerWindows = (cx: number): Opening[] => [6, 18, 36].map((row) => ({ column: cx - 2, row, wide: 5 }));
export const WINDOWS: readonly Opening[] = [
  ...towerWindows(TOWER), ...towerWindows(W - 1 - TOWER),               // both corner towers, and their turrets
  { column: 16, row: 5, wide: 5 }, { column: 50, row: 5, wide: 5 },      // the curtain wall
  { column: 28, row: 17, wide: 5 }, { column: 38, row: 17, wide: 5 },    // the keep, low down
  { column: 32, row: 25, wide: 7 },                                       // its great window
  { column: 33, row: 41, wide: 5 },                                       // the keep's upper tower
];
export const WINDOW_TALL = 5;

// The castle in the drift's pixels, the top row first: X the snow, l its lit top edges, o an opening
// (a window, the gate), d its shaded side and joints, i ice.
//
// A curtain wall with battlements runs between two corner towers (each with a flared top, battlements
// and a turret under an icy cone roof) and a tall central keep with a gate under an arch, a portcullis
// in it, and a smaller tower on top under a cone, where the main flag goes.
export const CASTLE: readonly string[] = (() => {
  const g: string[][] = Array.from({ length: ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };
  const block = (r0: number, r1: number, from: number, to: number, ch = "X") => { for (let r = r0; r <= r1; r++) put(r, from, to, ch); };
  // Something the same either side of its middle `cx`, `half` columns each way.
  const around = (row: number, cx: number, half: number, ch = "X") => put(row, cx - half, cx + half, ch);
  const MID = (W - 1) / 2;

  // The curtain wall, with a battlement along it.
  block(0, 15, 1, W - 2);
  for (const from of [13, 17, 21]) { block(16, 17, from, from + 1); block(16, 17, W - 2 - from, W - 1 - from); }
  // A corner tower: its body, a flared top, battlements, a turret and its cone.
  const tower = (cx: number) => {
    for (let r = 0; r <= 27; r++) around(r, cx, 5);
    for (let r = 28; r <= 33; r++) around(r, cx, 6);
    block(34, 35, cx - 6, cx - 5); block(34, 35, cx + 5, cx + 6);
    for (let r = 34; r <= 43; r++) around(r, cx, 3);
    [4, 3, 2, 1, 0, 0].forEach((half, i) => around(44 + i, cx, half, "i"));
  };
  tower(TOWER); tower(W - 1 - TOWER);
  // The keep: a body, a flared top with battlements, an upper tower and its cone.
  for (let r = 0; r <= 33; r++) around(r, MID, 10);
  for (let r = 34; r <= 38; r++) around(r, MID, 11);
  for (const from of [24, 28]) { block(39, 40, from, from + 1); block(39, 40, W - 2 - from, W - 1 - from); }
  block(39, 50, MID - 6, MID + 6);
  [7, 6, 5, 4, 3, 2, 1, 0, 0].forEach((half, i) => around(51 + i, MID, half, "i"));

  // Shading: under each flared top, down the outer edge of the towers and keep.
  for (const cx of [TOWER, W - 1 - TOWER]) {
    around(28, cx, 6, "d");
    const outer = cx + 5 * Math.sign(cx - MID);
    block(0, 27, outer, outer, "d");
  }
  around(34, MID, 11, "d");
  for (const edge of [MID - 10, MID + 10]) block(0, 33, edge, edge, "d");

  // The windows and the gate, last, so they cut through the shading.
  for (const w of WINDOWS) for (let r = w.row; r < w.row + WINDOW_TALL; r++) put(r, w.column, w.column + w.wide - 1, "o");
  block(0, 8, MID - 4, MID + 4, "o");
  [4, 3, 2].forEach((half, i) => around(9 + i, MID, half, "o"));
  around(12, MID, 3, "i"); // the arch's ice keystone
  // The portcullis: bars, and a crossbar, in the gate (raised a little at the foot).
  for (let r = 3; r <= 11; r++) for (const c of [MID - 2, MID, MID + 2]) if (g[r][c] === "o") g[r][c] = "d";
  for (let c = MID - 4; c <= MID + 4; c++) if (g[6][c] === "o") g[6][c] = "d";

  // Lit top edges: snow with nothing above it. Then the joints between the blocks, as a few shaded dots.
  const lit = (r: number, c: number) => (g[r][c] === "X" || g[r][c] === "i") && (r === ROWS - 1 || g[r + 1][c] === ".");
  const edges: [number, number][] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < W; c++) if (lit(r, c)) edges.push([r, c]);
  for (const [r, c] of edges) g[r][c] = "l";
  for (let r = 1; r < 34; r++) for (let c = 0; c < W; c++) {
    const k = Math.min(c, W - 1 - c); // (so both sides match)
    if (g[r][c] === "X" && r % 6 === 2 && (k + (Math.floor(r / 6) % 2) * 3) % 6 === 0) g[r][c] = "d";
  }
  return g.map((row) => row.join("")).reverse();
})();
export const CASTLE_ROWS = CASTLE.length;
// Where the main flagpole stands once it's done: its column, on top of the keep's tower; and the two
// smaller ones, on the corner turrets.
export const FLAG_COLUMN = (W - 1) / 2;
export const TOWER_FLAGS: readonly number[] = [TOWER, W - 1 - TOWER];

// How deep the snow under it must be all along it to start building, and below which it falls.
export const CASTLE_NEEDS = 4;
export const CASTLE_HOLDS = 2;

// Which columns have nothing over them all the way up (the castle's taller than any drift): none
// of the boxes (the Composer's, in page px from the window's left) comes within `margin` px of one.
export function clearColumns(columns: number, px: number, boxes: readonly { left: number; right: number }[], margin = px * 4): boolean[] {
  return Array.from({ length: Math.max(0, columns) }, (_, i) => !boxes.some((b) => (i + 1) * px > b.left - margin && i * px < b.right + margin));
}

// Where it goes: the column (its left edge) nearest the middle of the window where nothing's above
// it all along it (room: per column, true where it's clear all the way up, so not under the
// Composer), keeping `apart` columns off the spans given (the snow forts). null where it won't fit.
export function castleSpot(clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4): number | null {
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

// The snow it stands on: the least of it all along it (pixels).
export const castleBase = (heights: readonly number[], column: number) => Math.min(...heights.slice(column, column + W));

// When an idle camp's elves build it: there's somewhere for it and snow enough to start, it isn't
// finished, the crew aren't at work, and it's been quiet a little while. A row goes on this often,
// so the whole of it takes a minute. Building it and its siege are the big show, so they don't come
// round often: a castle's started from the ground up no sooner than everyMs after the last one was.
export const BUILD_MS = 60_000; // how long the whole of it takes the elves
export const BUILD = { quietMs: 20_000, rowMs: BUILD_MS / ROWS, everyMs: 600_000 } as const;
export function wantsBuild(built: number, base: number, busy: number, quietMs: number): boolean {
  return built < CASTLE_ROWS && base >= CASTLE_NEEDS && busy <= 0 && quietMs >= BUILD.quietMs;
}

// How far along the castle's row `row` (counted up from its foot) runs: its first and last columns
// with snow in them, where an elf at work on that row stands.
export function rowSpan(row: number): { from: number; to: number } {
  const line = CASTLE[CASTLE_ROWS - 1 - Math.min(CASTLE_ROWS - 1, Math.max(0, row))];
  const from = line.search(/[^.]/), to = line.length - 1 - [...line].reverse().join("").search(/[^.]/);
  return from < 0 ? { from: 0, to: W - 1 } : { from, to };
}

// How many rows up from its foot the castle's top is at `column` (0 to CASTLE_COLUMNS - 1), with
// `built` rows of it standing: where an elf on it stands. 0 where there's nothing.
export function roofRow(built: number, column: number): number {
  for (let row = Math.min(built, CASTLE_ROWS) - 1; row >= 0; row--) if (CASTLE[CASTLE_ROWS - 1 - row][column] !== ".") return row + 1;
  return 0;
}

// Where the crew at work on row `row` (counted up from the foot) stand: its widest unbroken run of
// snow (the keep, not a battlement), first and last column.
export function workRun(row: number): { from: number; to: number } {
  const line = CASTLE[CASTLE_ROWS - 1 - Math.min(CASTLE_ROWS - 1, Math.max(0, row))];
  let best = { from: 0, to: W - 1 }, size = 0;
  for (const m of line.matchAll(/[^.]+/g)) if (m[0].length > size) { size = m[0].length; best = { from: m.index, to: m.index + m[0].length - 1 }; }
  return best;
}
