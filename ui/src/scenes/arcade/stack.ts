// The arcade's stack along the bottom of the window (Stack.tsx draws it and runs it): what falls
// there comes down as blocks, four at a time, and stacks up like the snow, the way the old falling-
// block games do it. The window's bottom edge is cut into wells side by side (sections), each WELL
// blocks wide, and none goes under the Composer. A little player of its own (plan) picks where each
// piece goes, as a game left running in an arcade shows off by itself, not always well; a row that
// fills right across its well flashes and goes, and the rows above it come down. A well stacked too
// high is game over: it's cleared, and starts again.
//
// This knows nothing of the page. A well is a grid of rows, counted up from its floor, each a row of
// cells: 0 for empty, else the colour (1 to 7, one per kind of piece; DEAD for a well that's lost).

import type { Clear, Ledge } from "../../utils/snowdrift.ts";

export const CELL = 9;            // page px a block is square
export const WELL = 10;           // blocks across a well, as in the real thing
export const MIN_WELL = 4;        // the narrowest a well may be (an edge left over narrower stays empty)
export const ROWS = 7;            // how high a well may stack: a block left above this is game over
export const SKY = 6;             // how many rows over its stack a piece comes in
export const HIGH = ROWS + SKY + 4; // rows a well has room for, falling pieces and all
export const DEAD = 8;            // the colour of a lost well's blocks

// The seven pieces, each four blocks, top row first.
export const KINDS = ["I", "O", "T", "S", "Z", "J", "L"] as const;
export type Kind = (typeof KINDS)[number];
const SHAPES: Readonly<Record<Kind, readonly string[]>> = {
  I: ["XXXX"],
  O: ["XX", "XX"],
  T: ["XXX", ".X."],
  S: [".XX", "XX."],
  Z: ["XX.", ".XX"],
  J: ["X..", "XXX"],
  L: ["..X", "XXX"],
};

export type Block = readonly [column: number, row: number];
// A shape as blocks, from its bottom-left corner (rows up).
const blocksOf = (shape: readonly string[]): Block[] =>
  shape.flatMap((line, i) => [...line].flatMap((ch, c): Block[] => (ch === "X" ? [[c, shape.length - 1 - i]] : [])));
// A quarter turn clockwise, set back on its bottom-left corner.
const turn = (blocks: readonly Block[]): Block[] => {
  const t = blocks.map(([c, r]) => [r, -c] as const);
  const c0 = Math.min(...t.map((b) => b[0])), r0 = Math.min(...t.map((b) => b[1]));
  return t.map(([c, r]) => [c - c0, r - r0] as const);
};
const key = (blocks: readonly Block[]) => blocks.map(([c, r]) => `${c},${r}`).sort().join(" ");
// Each piece's turns, as blocks (only the different ones: the O has one, the I, S and Z two).
export const TURNS: readonly (readonly Block[][])[] = KINDS.map((k) => {
  const all: Block[][] = [blocksOf(SHAPES[k])];
  for (let i = 0; i < 3; i++) all.push(turn(all[i]));
  return all.filter((b, i) => all.findIndex((o) => key(o) === key(b)) === i);
});
export const wide = (blocks: readonly Block[]) => 1 + Math.max(...blocks.map((b) => b[0]));
export const tall = (blocks: readonly Block[]) => 1 + Math.max(...blocks.map((b) => b[1]));

// ---------- Where the wells go ----------

export interface Slot { col: number; width: number; floor: number } // its left block from the window's left, blocks across, and what it stands on (page px up)

// The wells for a window this wide: side by side from its left edge, in the runs of blocks with
// nothing over them (the Composer's box, with a block's margin, if its bottom is lower than `above`
// px: the height the stack and what falls into it take). A run is cut into wells WELL wide; what's
// left over makes one more if it's MIN_WELL or more, and otherwise widens the last. Each stands on
// the highest rail (a ledge) under it.
export function slots(width: number, boxes: readonly Clear[], ledges: readonly Ledge[], above: number): Slot[] {
  const n = Math.floor(width / CELL);
  const open = Array.from({ length: n }, (_, i) => {
    const x0 = i * CELL, x1 = x0 + CELL;
    return !boxes.some((b) => b.above < above && x1 > b.left - CELL && x0 < b.right + CELL);
  });
  const out: Slot[] = [];
  for (let i = 0; i < n;) {
    if (!open[i]) { i++; continue; }
    let j = i;
    while (j < n && open[j]) j++;
    const run = j - i, whole = Math.floor(run / WELL), left = run - whole * WELL;
    const widths = Array.from({ length: whole }, () => WELL);
    if (left >= MIN_WELL) widths.push(left);
    else if (widths.length) widths[widths.length - 1] += left;
    let at = i;
    for (const w of widths) {
      const x0 = at * CELL, x1 = (at + w) * CELL;
      const floor = Math.max(0, ...ledges.filter((l) => x1 > l.left && x0 < l.right).map((l) => l.top));
      out.push({ col: at, width: w, floor });
      at += w;
    }
    i = j;
  }
  return out;
}

// ---------- A well ----------

export type Grid = number[][]; // rows up from the floor, HIGH of them, each `width` cells

export const empty = (width: number): Grid => Array.from({ length: HIGH }, () => new Array<number>(width).fill(0));

// A fresh well with a few rows of junk in it already, ragged, with a gap or two in each row (as the
// old games' second mode starts), so there's something to clear from the start.
export function junk(width: number, rows: number, rand: () => number = Math.random): Grid {
  const g = empty(width);
  for (let r = 0; r < Math.min(rows, ROWS - 2); r++) {
    const gaps = new Set([Math.floor(rand() * width)]);
    if (rand() < 0.5 + r * 0.2) gaps.add(Math.floor(rand() * width));
    for (let c = 0; c < width; c++) if (!gaps.has(c) && (r === 0 || g[r - 1][c] || rand() < 0.5)) g[r][c] = 1 + Math.floor(rand() * KINDS.length);
  }
  return g;
}

export const widthOf = (g: Grid) => g[0]?.length ?? 0;

// Whether these blocks fit with their bottom-left corner at column x, row y.
export function fits(g: Grid, blocks: readonly Block[], x: number, y: number): boolean {
  const w = widthOf(g);
  return blocks.every(([c, r]) => x + c >= 0 && x + c < w && y + r >= 0 && y + r < HIGH && !g[y + r][x + c]);
}

// The row a piece at column x lands on, dropped from row y.
export function landing(g: Grid, blocks: readonly Block[], x: number, y: number): number {
  let at = y;
  while (at > 0 && fits(g, blocks, x, at - 1)) at--;
  return at;
}

// Put the blocks down for good, in this colour.
export function lock(g: Grid, blocks: readonly Block[], x: number, y: number, colour: number): void {
  for (const [c, r] of blocks) g[y + r][x + c] = colour;
}

// The rows full right across, lowest first.
export const fullRows = (g: Grid): number[] => g.flatMap((row, r) => (row.every((v) => v) ? [r] : []));

// Take those rows away; the rows above come down.
export function clearRows(g: Grid, rows: readonly number[]): void {
  const w = widthOf(g);
  for (const r of [...rows].sort((a, b) => b - a)) { g.splice(r, 1); g.push(new Array<number>(w).fill(0)); }
}

// How high each column is stacked (0: nothing in it).
export function heights(g: Grid): number[] {
  return Array.from({ length: widthOf(g) }, (_, c) => { for (let r = HIGH - 1; r >= 0; r--) if (g[r][c]) return r + 1; return 0; });
}
export const top = (g: Grid) => Math.max(0, ...heights(g));
export const isEmpty = (g: Grid) => g.every((row) => row.every((v) => !v));
// Stacked past ROWS: game over.
export const toppedOut = (g: Grid) => top(g) > ROWS;

// ---------- The player ----------

export interface Move { turn: number; x: number; lines: number }

// How good a well looks: the weights an old hand might settle on (fewer holes and a flatter, lower
// stack are better; clearing rows best of all), and losing worst of all.
function judge(g: Grid, lines: number): number {
  const h = heights(g);
  let holes = 0;
  for (let c = 0; c < h.length; c++) for (let r = 0; r < h[c]; r++) if (!g[r][c]) holes++;
  let bumps = 0;
  for (let c = 1; c < h.length; c++) bumps += Math.abs(h[c] - h[c - 1]);
  const sum = h.reduce((a, b) => a + b, 0), most = Math.max(0, ...h);
  return lines * 8 - sum * 0.5 - holes * 3.5 - bumps * 0.4 - (most > ROWS ? 1000 : most > ROWS - 2 ? 6 : 0);
}

// Where to put a piece of this kind (its index in KINDS) in this well: its turn, its column, and
// the rows it would clear. Mostly the best place it can see; now and then (sloppy, a chance from 0
// to 1) one of the next few best, as a player not quite paying attention would. null: nowhere fits.
export function plan(g: Grid, kind: number, rand: () => number = Math.random, sloppy = 0.15): Move | null {
  const from = Math.min(HIGH - 4, top(g) + SKY);
  const all: (Move & { score: number })[] = [];
  TURNS[kind].forEach((blocks, t) => {
    for (let x = 0; x + wide(blocks) <= widthOf(g); x++) {
      if (!fits(g, blocks, x, from)) continue;
      const y = landing(g, blocks, x, from);
      const after = g.map((row) => [...row]);
      lock(after, blocks, x, y, 1);
      const full = fullRows(after);
      clearRows(after, full);
      all.push({ turn: t, x, lines: full.length, score: judge(after, full.length) + rand() * 0.3 });
    }
  });
  if (!all.length) return null;
  all.sort((a, b) => b.score - a.score);
  const pick = rand() < sloppy ? all[Math.floor(rand() * Math.min(4, all.length))] : all[0];
  return { turn: pick.turn, x: pick.x, lines: pick.lines };
}

// ---------- Scoring ----------

// Points for rows cleared at once, at a level (as the old games count them).
export const POINTS = [0, 100, 300, 500, 800] as const;
export const points = (lines: number, level: number) => (POINTS[Math.min(4, lines)] ?? 0) * Math.max(1, level);
// What a clear is called.
export const CALLS = ["", "", "DOUBLE", "TRIPLE", "TETRIS!"] as const;
export const ALL_CLEAR_BONUS = 1000;

// How brisk it is with this many of the crew at work: the level, how long a piece takes to fall a
// row, how many fall at once, and how long between one coming in and the next.
export function tempo(busy: number): { level: number; fallMs: number; most: number; gapMs: [number, number] } {
  const b = Math.max(0, Math.min(3, Math.floor(busy)));
  return {
    level: 1 + b,
    fallMs: [190, 130, 100, 75][b],
    most: [2, 3, 4, 5][b],
    gapMs: ([[900, 2200], [500, 1300], [350, 900], [250, 650]] as const)[b] as [number, number],
  };
}
