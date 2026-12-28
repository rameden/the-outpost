// The igloo camp the elves build in Winter's drift when the camp's idle (scenes/Ground.tsx keeps how
// far it's got; scenes/winter/Igloo.tsx draws the elves at it, its flag, the smoke from its stovepipe
// and who's at its door and window). This is the camp itself and where it goes, and knows nothing of
// the page.
//
// One big round igloo with a tunnel out front on its left and a little igloo beside it on its right:
// blocks laid in rings, a warm lit window framed in ice, a clear ice skylight, a stovepipe. Low and
// wide, a soft lump in the snow rather than a tower. It's built a ring at a time from the bottom up,
// the way an igloo is, in all about forty seconds' work.

import { buildBase, buildSpot } from "./buildspot.ts";

export const IGLOO_COLUMNS = 71;
const W = IGLOO_COLUMNS;
const ROWS = 28;

// The big igloo, the tunnel and the little igloo: each a half-dome, its middle column, how far out
// it reaches either side, and how tall it is (rows above its foot).
const BIG = { cx: 33, rx: 22, ry: 24 };
const TUNNEL = { cx: 9, rx: 9, ry: 10 };
const LITTLE = { cx: 62, rx: 8, ry: 10 };
// Where an elf can look out (its left column, its bottom row counted up from the camp's foot, how
// wide): the tunnel's door, the little igloo's door, and the big one's lit window.
export interface Opening { column: number; row: number; wide: number }
export const WINDOW_TALL = 5;
export const WINDOWS: readonly Opening[] = [
  { column: 6, row: 0, wide: 7 },   // the tunnel's door
  { column: 60, row: 0, wide: 5 },  // the little igloo's
  { column: 37, row: 8, wide: 6 },  // the big one's window
];
// The stovepipe: its two columns, through the big igloo's roof, right of its top.
export const PIPE_COLUMN = 39;

// The camp in the drift's pixels, the top row first: X the snow, l its lit top edges, d its shaded
// side and the joints between the blocks, i ice, o a doorway, w the lit window, p the stovepipe.
export const IGLOO: readonly string[] = (() => {
  const g: string[][] = Array.from({ length: ROWS }, () => Array<string>(W).fill("."));
  const put = (row: number, from: number, to: number, ch: string) => { for (let c = Math.max(0, from); c <= Math.min(W - 1, to); c++) g[row][c] = ch; };
  const half = (rx: number, ry: number, r: number) => Math.round(rx * Math.sqrt(Math.max(0, 1 - (r / (ry + 0.5)) ** 2)));
  // A half-dome of blocks, `course` rows to a ring of them: its snow, the joints between its blocks
  // (each ring's offset from the one under it), and its shaded right-hand side.
  const dome = ({ cx, rx, ry }: { cx: number; rx: number; ry: number }, course: number, block: number) => {
    for (let r = 0; r <= ry; r++) {
      const h = half(rx, ry, r);
      for (let c = cx - h; c <= cx + h; c++) {
        if (c < 0 || c >= W) continue;
        const ring = Math.floor(r / course), joint = r % course === course - 1 || (c - cx + ring * (block / 2) + 100 * block) % block === 0;
        g[r][c] = c === cx + h || joint ? "d" : "X";
      }
    }
  };
  // The big one first, then the tunnel and the little one in front of it.
  dome(BIG, 4, 8);
  dome(TUNNEL, 3, 6);
  dome(LITTLE, 3, 6);

  // The doorways: round-topped, the tunnel's a little bigger.
  for (let r = 0; r <= 7; r++) { const h = half(3, 7, r); put(r, TUNNEL.cx - h, TUNNEL.cx + h, "o"); }
  for (let r = 0; r <= 5; r++) { const h = half(2, 5, r); put(r, LITTLE.cx - h, LITTLE.cx + h, "o"); }
  // The lit window, in a frame of ice blocks, and a clear ice skylight higher up.
  const [win] = WINDOWS.slice(2);
  for (let r = win.row - 1; r <= win.row + WINDOW_TALL; r++) put(r, win.column - 1, win.column + win.wide, "i");
  for (let r = win.row; r < win.row + WINDOW_TALL; r++) put(r, win.column, win.column + win.wide - 1, "w");
  for (let r = 15; r <= 17; r++) put(r, 23, 26, "i");

  // Lit top edges: snow with nothing above it.
  const lit: [number, number][] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < W; c++) if ("Xd".includes(g[r][c]) && (r === ROWS - 1 || g[r + 1][c] === ".")) lit.push([r, c]);
  for (const [r, c] of lit) g[r][c] = "l";
  // The stovepipe, standing up out of the roof.
  let roof = 0;
  while (roof + 1 < ROWS && g[roof + 1][PIPE_COLUMN] !== ".") roof++;
  for (let r = roof + 1; r < ROWS; r++) put(r, PIPE_COLUMN, PIPE_COLUMN + 1, "p");
  return g.map((row) => row.join("")).reverse();
})();
export const IGLOO_ROWS = IGLOO.length;
// Where its flagpole stands once it's done: on the top of the big igloo.
export const FLAG_COLUMN = BIG.cx;

// How deep the snow under it must be all along it to start building, and below which it falls.
export const IGLOO_NEEDS = 4;
export const IGLOO_HOLDS = 2;

// Where it goes, and the snow it stands on (utils/buildspot.ts).
export const iglooSpot = (clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4) => buildSpot(W, clear, keepOff, apart);
export const iglooBase = (heights: readonly number[], column: number) => buildBase(W, heights, column);

// When an idle camp's elves build it: there's somewhere for it and snow enough to start, it isn't
// finished, the crew aren't at work, and it's been quiet a little while. A ring goes on this often,
// so the whole of it takes forty seconds. It and its housewarming are the big show, so they don't
// come round often: one's started from the ground up 5 to 10 minutes (everyMs, drawn at random) after
// the last one was, and once that's up it goes before anything else.
export const BUILD_MS = 40_000; // how long the whole of it takes the elves
export const BUILD = { quietMs: 20_000, rowMs: BUILD_MS / ROWS, everyMs: [300_000, 600_000] as const } as const;
export function wantsBuild(built: number, base: number, busy: number, quietMs: number): boolean {
  return built < IGLOO_ROWS && base >= IGLOO_NEEDS && busy <= 0 && quietMs >= BUILD.quietMs;
}

const line = (row: number) => IGLOO[IGLOO_ROWS - 1 - Math.min(IGLOO_ROWS - 1, Math.max(0, row))];

// How far along its row `row` (counted up from its foot) runs: its first and last columns with snow in them.
export function rowSpan(row: number): { from: number; to: number } {
  const l = line(row), from = l.search(/[^.]/), to = l.length - 1 - [...l].reverse().join("").search(/[^.]/);
  return from < 0 ? { from: 0, to: W - 1 } : { from, to };
}

// Someone walking up and down along a ring: where they've got to (px), and which way they're going.
export interface Walk { x: number; way: -1 | 1 }

// The walk `step` px further on, between two ends that may have moved since: brought inside them first,
// and turned back at whichever it comes to.
export function walkOn({ x, way }: Walk, step: number, a: number, b: number): Walk {
  const lo = Math.min(a, b), hi = Math.max(a, b), inside = (at: number) => Math.min(hi, Math.max(lo, at));
  const to = inside(x) + way * step;
  if (step > 0 && hi > lo && (to >= hi || to <= lo)) return { x: inside(to >= hi ? 2 * hi - to : 2 * lo - to), way: to >= hi ? -1 : 1 };
  return { x: inside(to), way };
}

// How many rows up from its foot its top is at `column` (0 to IGLOO_COLUMNS - 1), with `built` rows
// of it standing: where an elf on it stands. 0 where there's nothing.
export function roofRow(built: number, column: number): number {
  for (let row = Math.min(built, IGLOO_ROWS) - 1; row >= 0; row--) if (IGLOO[IGLOO_ROWS - 1 - row][column] !== ".") return row + 1;
  return 0;
}

// Where the crew at work on row `row` (counted up from the foot) stand: its widest unbroken run of
// snow (the big igloo's ring, not the stovepipe), first and last column.
export function workRun(row: number): { from: number; to: number } {
  let best = { from: 0, to: W - 1 }, size = 0;
  for (const m of line(row).matchAll(/[^.p]+/g)) if (m[0].length > size) { size = m[0].length; best = { from: m.index, to: m.index + m[0].length - 1 }; }
  return best;
}
