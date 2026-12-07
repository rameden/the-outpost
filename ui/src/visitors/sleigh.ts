// Winter's rare one (catch three bright snowflakes: finds/finds.ts): not a visitor on foot but
// Santa's sleigh going over the page, eight reindeer in pairs and Rudolph in front, on a path that
// swoops and dips rather than a straight line, and one or two presents dropped into the drift as it
// goes. This file is what it looks like, the path it takes and how a present falls; Sleigh.tsx
// draws it on a canvas over the page.
//
// Everything is in page px from the window's top left, and ms.

import { PX } from "./moves.ts";

export const SLEIGH = "camp:rare-winter"; // the window event that sends it over
export const FLY_MS = [9_000, 11_000] as const; // how long it takes to cross (least and most)
export const REST_MS = 20_000; // how long a present sits in the snow
export const FADE_MS = 1_500;  // and how long it takes to go

// ---------- The drawings (facing right; "." is nothing) ----------
// A reindeer: antlers, a head with a nose (N, Rudolph's lights up), a body with a pale belly, and
// two frames of legs for a gallop.
const DEER_TOP = ["............A.A", "...........AAA.", "...........BBB.", "..........BBBKN", "W.BBBBBBBBBBB..", ".BBBBBBBBBBBB..", ".BBLLLLLLLLB..."];
export const DEER = [[".B.B......B.B..", "B...B....B...B."], ["..BB.....BB....", "..B.B....B.B..."]].map((legs) => [...DEER_TOP, ...legs]);
// The sleigh, with Santa sat in it (hat, face, beard) and his sack behind him.
export const SLEIGH_ART = [
  "........W...........", ".......RR...........", "......RRRR..........", ".....WWWWWW.........", "......SSKS..........",
  ".....WWWWWW.........", ".PPP.RWWWWR.........", "PPPPPRRRRRRR......Y.", "RRRRRRRRRRRRRRRRRRYY", "rRRRRRRRRRRRRRRRRRR.",
  ".YYYYYYYYYYYYYYYYY..", "..Y..........Y......", "YYYYYYYYYYYYYYYYYYYY",
];
// A present: C its paper, Y its ribbon and bow.
export const GIFT = [".Y.Y.", "..Y..", "CCYCC", "CCYCC", "CCYCC"];
export const PAINT: Record<string, string> = {
  A: "#d9c9a3", B: "#8a5a3b", L: "#c49a6c", K: "#1a1a1a", N: "#1a1a1a", W: "#f4f6fb",
  R: "#d8382e", r: "#a3241d", S: "#f2c7a5", Y: "#e8b730", P: "#9c7a4c",
};
export const BACK_PAINT: Record<string, string> = { ...PAINT, A: "#a89b7c", B: "#5e3d29", L: "#8e6d4c" }; // the far one of a pair
export const NOSE = { on: "#ff4a3d", off: "#b52a20" };
export const PAPER = ["#3fa34d", "#3a7bd5", "#c94bb0", "#e8873a"];
export const TRAIL = ["#fff3b0", "#ffffff", "#e8b730"];

// ---------- The team, laid out facing right from its top left ----------
export const PAIRS = 4;                    // pairs of reindeer, then Rudolph alone in front
const DEER_W = 15 * PX, SLEIGH_W = 20 * PX;
export const STEP = 48;                    // from one pair to the next
export const FIRST = SLEIGH_W + 6;         // from the sleigh's back to the last pair
export const TEAM_W = FIRST + PAIRS * STEP + DEER_W;
export const TEAM_H = 13 * PX;
export const GIFT_PX = GIFT[0].length * PX;
export const AHEAD = 120;
export const SACK = { x: 2 * PX, y: 6 * PX };  // where a present comes from
export const TAIL = { x: 0, y: 11 * PX };      // where the sparkle trail comes off

// Where each reindeer is (its top left), how far it bobs at time t, and which is Rudolph.
export function team(t: number): { x: number; y: number; frame: number; back: boolean; rudolph: boolean }[] {
  const out: { x: number; y: number; frame: number; back: boolean; rudolph: boolean }[] = [];
  for (let i = 0; i <= PAIRS; i++) {
    const x = FIRST + i * STEP, y = 4 * PX + Math.sin(t * 0.011 + i * 0.9) * PX, frame = (Math.floor(t / 140) + i) % 2, rudolph = i === PAIRS;
    if (!rudolph) out.push({ x: x + 7, y: y - 2 * PX, frame, back: true, rudolph });
    out.push({ x, y, frame, back: false, rudolph });
  }
  return out;
}

// ---------- The path ----------
export interface Flight {
  dir: -1 | 1;         // 1: left to right
  from: number;        // the team's left edge at the start and the end
  to: number;
  ys: readonly [number, number, number, number]; // its height along the way (a curve through these)
  ms: number;          // how long it takes
  drops: number[];     // where across the window a present comes out (sack x), in the order it gets there
  paper: string[];     // each one's colour
}

const between = (lo: number, hi: number, roll: number) => lo + (hi - lo) * roll;

// blocked: the stretches across the window where something stands over the drift (the Composer),
// where a present would land on top of it rather than in the snow: it drops none there if it can help it.
export function plan(width: number, height: number, rand: () => number = Math.random, blocked: readonly (readonly [number, number])[] = []): Flight {
  const dir: -1 | 1 = rand() < 0.5 ? 1 : -1;
  const [left, right] = [-TEAM_W - 20, width + 20];
  const top = Math.max(60, height * 0.08), low = Math.max(top + 80, height * 0.45);
  const ys = [between(top, low, rand()), between(top, low + 60, rand()), between(top - 30, low + 60, rand()), between(top, low, rand())] as const;
  // One present, or two; never right at an edge.
  const two = rand() < 0.5;
  // (A present carries on a little way as it falls: AHEAD px at most, past where it came out.)
  const open = (x: number) => { const [a, b] = dir > 0 ? [x, x + AHEAD] : [x - AHEAD, x]; return blocked.every(([l, r]) => b + GIFT_PX < l || a - GIFT_PX > r); };
  const spot = (lo: number, hi: number) => {
    let x = Math.round(between(lo, hi, rand()) * width);
    for (let tries = 0; tries < 12 && !open(x); tries++) x = Math.round(between(lo, hi, rand()) * width);
    return x;
  };
  const drops = two ? [spot(0.08, 0.48), spot(0.52, 0.92)] : [spot(0.1, 0.9)];
  if (dir < 0) drops.reverse();
  const first = Math.floor(rand() * PAPER.length);
  return { dir, from: dir > 0 ? left : right, to: dir > 0 ? right : left, ys, ms: Math.round(between(FLY_MS[0], FLY_MS[1], rand())), drops, paper: drops.map((_, i) => PAPER[(first + i) % PAPER.length]) };
}

// Its pace changes along the way (it glides, then surges), but it never stops or turns back.
const SURGE = 0.45;
const pace = (u: number) => u + (SURGE / (2 * Math.PI)) * Math.sin(2 * Math.PI * u);
const paceRate = (u: number) => 1 + SURGE * Math.cos(2 * Math.PI * u);
const curve = (ys: Flight["ys"], u: number) => { const v = 1 - u; return v * v * v * ys[0] + 3 * v * v * u * ys[1] + 3 * v * u * u * ys[2] + u * u * u * ys[3]; };
const curveRate = (ys: Flight["ys"], u: number) => { const v = 1 - u; return 3 * v * v * (ys[1] - ys[0]) + 6 * v * u * (ys[2] - ys[1]) + 3 * u * u * (ys[3] - ys[2]); };
const WAVE = 14; // and a slow rise and fall over the top of the curve
export const TILT = 0.35; // the most it leans (radians)

// Where the team is at u (0 to 1 of the way): its top left (as though it faced right), and how far
// it leans to follow its path.
export function place(f: Flight, u: number): { x: number; y: number; tilt: number } {
  const s = Math.min(1, Math.max(0, u));
  const x = f.from + (f.to - f.from) * pace(s);
  const y = curve(f.ys, s) + WAVE * Math.sin(3 * Math.PI * s);
  const dx = (f.to - f.from) * paceRate(s), dy = curveRate(f.ys, s) + WAVE * 3 * Math.PI * Math.cos(3 * Math.PI * s);
  const tilt = Math.max(-TILT, Math.min(TILT, Math.atan(dy / dx)));
  return { x, y, tilt };
}

// A point on the team (facing right, from its top left) on the page, with the team at p facing dir.
export function onPage(p: { x: number; y: number; tilt: number }, dir: -1 | 1, local: { x: number; y: number }) {
  const lx = dir > 0 ? local.x : TEAM_W - local.x;
  const cx = TEAM_W / 2, cy = TEAM_H / 2, dx = lx - cx, dy = local.y - cy;
  const cos = Math.cos(p.tilt), sin = Math.sin(p.tilt);
  return { x: p.x + cx + dx * cos - dy * sin, y: p.y + cy + dx * sin + dy * cos };
}

// ---------- A present ----------
const FALL = 0.0007; // px/ms²
export interface Gift { x: number; y: number; vx: number; vy: number; paper: string; bounced: boolean; landed: number | null }

export const drop = (at: { x: number; y: number }, dir: -1 | 1, paper: string): Gift => ({ x: at.x - GIFT_PX / 2, y: at.y, vx: dir * 0.05, vy: -0.05, paper, bounced: false, landed: null });

// dt ms on for a present falling at time now: it bounces once, then sits on the drift (floor(x): the
// drift's top at x).
export function fall(g: Gift, dt: number, now: number, floor: (x: number) => number): void {
  if (g.landed !== null) return;
  g.vy += FALL * dt;
  g.x += g.vx * dt;
  g.y += g.vy * dt;
  const ground = floor(g.x + GIFT_PX / 2) - GIFT_PX;
  if (g.y < ground) return;
  g.y = ground;
  if (!g.bounced && g.vy > 0.12) { g.vy *= -0.3; g.vx *= 0.5; g.bounced = true; return; }
  g.vx = 0; g.vy = 0; g.landed = now;
}

// How much of a present shows (1 to 0) at time now: all of it until it's sat its while, then less.
export const shows = (g: Gift, now: number) => g.landed === null ? 1 : Math.max(0, Math.min(1, 1 - (now - g.landed - REST_MS) / FADE_MS));
