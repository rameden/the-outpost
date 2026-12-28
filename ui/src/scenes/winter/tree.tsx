// The tree raising: five elves carry a tall pine in lying down, with a box of baubles and a ladder, and
// level a stretch of drift for it. Two of them haul it upright on two ropes, heave by heave, and stake
// the ropes into the snow either side. They hang baubles on it (red, gold and blue) and a string of
// lights round it, and one climbs the ladder to set a gold star on top. The lights come on and it stands
// a while, the elves admiring it; then they take the star, the lights and the baubles off, pull up the
// stakes, let it down on the ropes and carry it all off. Only for looks: it takes no clicks
// (scenes/Ground.tsx shows and stops it).
//
// Everything is worked out in `u`: px along the drift from the foot of the trunk, towards the window's
// middle (the side the tree's top lies on), and `h`: px up from the drift. Each elf has a list of keys
// (where it is at set times, and what it's doing from there), and the scene is drawn from them by the
// scenes' clock, as the toboggan run's is (toboggan.tsx).

import { useState, type ReactNode } from "react";
import { Bubble, Pixels, Visitor, placed, useLook } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, lineAt, pick, share, useCues, type Line } from "./mounds.tsx";

// ---------- The drawings ----------
const PAINT = {
  D: "#1f5e35", d: "#16462a", g: "#3a8a4e",            // the pine: its body, its shade, its lit side
  N: "#8a5a33", n: "#6b4426",                          // wood: the trunk, the ladder, the stakes
  R: "#d8382e", r: "#f2867a", Y: "#e8b82a", y: "#fff0a0", B: "#3b6ea8", b: "#9cc2ea", // baubles, and the star
  O: "#ffcf6a", o: "#ff9a52", w: "#fff4cf",            // the lights' bulbs
  X: "#c8402f", x: "#2f8f4a",                          // the bauble box
};
const W = 19, CROWN = 30, TRUNK = 3, TALL = CROWN + TRUNK;  // drift pixels: the tree's width and height
const MID = (W - 1) / 2;                                     // its middle column
const TIERS = [
  { top: 0, bottom: 10, from: 0, to: 3.5 },
  { top: 7, bottom: 20, from: 1.5, to: 6.5 },
  { top: 16, bottom: 30, from: 3, to: 9.4 },
] as const;

// How far either side of the middle the pine reaches at `row` (counted down from its tip), and the tier
// that's widest there.
export function half(row: number): number {
  let most = -1;
  for (const t of TIERS) if (row >= t.top && row < t.bottom) most = Math.max(most, Math.round(t.from + ((t.to - t.from) * (row - t.top)) / (t.bottom - 1 - t.top)));
  return most;
}
const tierOf = (row: number) => TIERS.reduce((best, t, i) => (row >= t.top && row < t.bottom ? i : best), -1);

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The pine: three tiers of dark green, lighter on the left, shaded on the right and along each tier's hem.
const PINE = grid(W, TALL);
for (let r = 0; r < CROWN; r++) {
  const hw = half(r), t = TIERS[tierOf(r)], hem = r === t.bottom - 1 || (r === t.bottom - 2 && hw > 3);
  for (let c = MID - hw; c <= MID + hw; c++) {
    const off = c - MID;
    PINE.put(c, r, hem && Math.abs(off) > hw - 3 ? "d" : off < -hw / 3 ? "g" : off > hw / 2 ? "d" : "D");
  }
}
for (let r = CROWN; r < TALL; r++) { PINE.put(MID - 1, r, "N"); PINE.put(MID, r, "N"); PINE.put(MID + 1, r, "n"); }
const PINE_ROWS = PINE.rows();

// The baubles (col and row of their top-left pixel; each is two by two, with a glint), in the order
// they go on: the high ones from the ladder, the low ones from the snow.
const BAUBLE = { R: ["Rr", "RR"], Y: ["Yy", "YY"], B: ["Bb", "BB"] } as const;
export const BAUBLES = [
  { c: 7, r: 6, k: "R" }, { c: 8, r: 17, k: "B" }, { c: 10, r: 8, k: "B" }, { c: 3, r: 22, k: "Y" }, { c: 5, r: 13, k: "Y" },
  { c: 13, r: 21, k: "R" }, { c: 11, r: 14, k: "R" }, { c: 7, r: 25, k: "B" }, { c: 12, r: 26, k: "Y" },
] as const;
const high = (i: number) => BAUBLES[i].r < 16;

// The string of lights, in three swags (the bottom tier's first), a bulb every other column, sagging
// between the pine's sides.
const SWAGS = [[19, 26, 2.5], [10, 16, 2], [3, 8, 1.5]] as const;
export const LIGHTS = SWAGS.map(([a, b, sag]) => {
  const g = grid(W, TALL);
  for (let c = 1; c < W; c += 2) {
    const p = c / (W - 1), r = Math.round(lerp(a, b, p) + sag * Math.sin(Math.PI * p));
    if (Math.abs(c - MID) <= half(r) - 1) g.put(c, r, "Oow"[(c >> 1) % 3]);
  }
  return g.rows();
});

const STAR = ["..Y..", ".YYY.", "YYyYY", ".YYY.", ".Y.Y."];
const LADDER_UP = Array.from({ length: 20 }, (_, r) => (r % 3 === 1 ? "NnnnnnN" : "N.....N"));
const LADDER_FLAT = ["N".repeat(20), "n.n.n.n.n.n.n.n.n.n.".slice(0, 20), "N".repeat(20)];
const BOX = ["XXxXXX", "XXxXXX", "xxxxxx", "XXxXXX"];
const STAKE = ["Nn", "Nn", "Nn", "Nn"];
const TUNICS = [{}, { T: "#3b6ea8" }, { T: "#8a4fa8" }, { T: "#c98a22" }, { T: "#2d6a8f" }] as const;

// ---------- Where it goes ----------
const SPAN = 306;    // px of clear drift it takes: the ropes, the tree lying down, and the elf with the ladder out past them
const SPEED = 120;   // px a second they carry it at
const ELVES = [0, 1, 2, 3, 4] as const;
const ROPE_ON = 60;  // px up the trunk the ropes are tied
const LIE = 28;      // px up the trunk's foot is while the tree lies on its branches
const LONG = TALL * PX + 18; // px from the trunk's foot to past the star

export interface Place { x0: number; dir: 1 | -1; uEdge: number; uExit: number; lead: number; exit: number; level: number }

// Where the tree goes: its trunk's foot (x0 px, on the middle of the stretch it takes), which way its
// top lies (towards the window's middle), where the elves come from and go to and how long that takes
// them, and how deep the drift's left once it's levelled. null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 8 }, rand);
  if (c == null) return null;
  const cols = stage.drift.slice(Math.max(0, Math.floor((c - SPAN / 2) / PX)), Math.ceil((c + SPAN / 2) / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0;
  const dir = c < stage.width / 2 ? 1 : -1;
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - c);
  const uExit = uEdge - LONG - 20;   // (the trunk's foot, with all of the tree off the window; it comes in from there too)
  const ms = (from: number, to: number) => Math.round((Math.abs(to - from) / SPEED) * 1000);
  return { x0: c, dir, uEdge, uExit, lead: Math.min(6000, Math.max(2500, ms(uExit, 0))), exit: Math.min(6000, Math.max(2500, ms(0, uExit))), level };
}

// ---------- The scene, in ms ----------
// Times are from when the elves have set the tree down (the march in before is `lead`).
export const HAUL = 1200, HEAVES = 4, HEAVE = 1100;            // four heaves, each a pull and a breath
export const UP = HAUL + HEAVES * HEAVE;                        // it's upright
const STAKED = [7000, 8200];                                    // each rope staked
const LADDER_AT = 9000;                                         // the ladder up against it
export const BAUB = 9800, BAUB_GAP = 600;                       // the baubles going on
export const STRING = BAUB + BAUBLES.length * BAUB_GAP + 600, SWAG_GAP = 900; // the lights going on, swag by swag
export const STAR_ON = STRING + SWAGS.length * SWAG_GAP + 700;  // the star on top
export const LIT = STAR_ON + 1600;                              // the lights come on
export const ADMIRE = 9000;                                     // how long it stands lit
const TAKE = LIT + ADMIRE;                                      // and then it all comes off
const STAR_OFF = TAKE + 1200, DARK = TAKE + 600;
const UNSWAG = STAR_OFF + 600;                                  // the lights off, the top swag first
const UNBAUB = UNSWAG + SWAGS.length * 600 + 500, UNBAUB_GAP = 350; // the baubles off, the last on first
const LADDER_OFF = UNBAUB + BAUBLES.length * UNBAUB_GAP + 1200;
const UNSTAKED = [LADDER_OFF + 900, LADDER_OFF + 700];          // each rope off its stake
export const LOWER = LADDER_OFF + 2600, LOWERING = 3600;        // let down on the ropes
const UNTIE = LOWER + LOWERING + 300;
export const OFF = UNTIE + 1500;                                // off they go with it
export const TREE_MS = 6000 + OFF + 6000 + 300;

// How far over the tree is (degrees from upright, its top towards the window's middle) at `t`: lying
// down, then up a heave at a time, standing, and let down slowly again.
export function tilt(t: number): number {
  if (t < UP) {
    const p = Math.max(0, t - HAUL) / HEAVE, k = Math.floor(p), f = Math.min(1, (p - k) / 0.65);
    return 90 * (1 - Math.min(1, (k + (1 - (1 - f) ** 2)) / HEAVES));
  }
  if (t < LOWER) return 0;
  const p = share(t, LOWER, LOWERING);
  return 90 * (p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2);
}

// What's on the tree at `t`: how many baubles, how many swags, whether the star's on and the lights are lit.
export function dressed(t: number) {
  const on = (from: number, gap: number, n: number) => Math.max(0, Math.min(n, Math.floor((t - from) / gap) + 1));
  const baubles = t < UNBAUB ? on(BAUB, BAUB_GAP, BAUBLES.length) : BAUBLES.length - on(UNBAUB, UNBAUB_GAP, BAUBLES.length);
  const swags = t < UNSWAG ? on(STRING, SWAG_GAP, SWAGS.length) : SWAGS.length - on(UNSWAG, 600, SWAGS.length);
  return { baubles, swags, star: t >= STAR_ON && t < STAR_OFF, lit: t >= LIT && t < DARK };
}

// ---------- What each elf does ----------
type Act = "walk" | "stand" | "heave" | "hammer" | "reach" | "climb" | "cheer";
type Carry = "box" | "ladder" | "star";
export interface Key { t: number; u: number; h: number; act: Act; carry?: Carry; face?: 1 | -1 }

const UNDER = [16, 48, 80];               // where the three who carry the tree walk, along it from its foot
const PULL = [[-46, -76], [-80, -110]];   // where each rope's hauler stands as it starts, and has backed off to by the end
const STAKE_AT = [-84, 84];               // where each rope's staked
const STANDS = [-48, 48, -30, 30, -16];   // where each waits while the tree's dressed
const ASIDE = -138, LOOK_AT = -110;       // where the one with the ladder waits, out past the haulers, and admires the tree from
const BOX_AT = -40, LADDER_U = -16, ON_LADDER = 36, AT_TOP = 50;
const baubleU = (i: number) => (BAUBLES[i].c + 1 - MID - 0.5) * PX;
// Who hangs each bauble: the elf on the ladder the high ones, the four on the snow the low ones in turn.
export const hanger = (i: number) => (high(i) ? 4 : BAUBLES.slice(0, i).filter((_, j) => !high(j)).length % 4);

export function keys(e: number, go: Pick<Place, "uExit" | "lead" | "exit">): Key[] {
  const out: Key[] = [];
  const at = (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more });
  const facing = (u: number) => (u < 0 ? 1 : -1) as 1 | -1;
  // Round the tree with the string of lights, from one side to the other for each swag (at `from`, a
  // swag every `gap`, each walk taking `walk`), then back to where it stood (from `back`, half a second).
  const round = (from: number, gap: number, walk: number, back: number) => {
    let side = STANDS[e];
    for (let s = 0; s < SWAGS.length; s++) {
      const T = from + s * gap;
      at(T - walk, side, 0, "walk");
      side = -side;
      at(T, side, 0, "stand", { face: facing(side) });
    }
    at(back, side, 0, "walk");
    at(back + 500, STANDS[e], 0, "stand", { face: facing(STANDS[e]) });
  };
  // In: three under the tree, one with the box and one with the ladder behind it.
  const inAt = e < 3 ? UNDER[e] : e === 3 ? -26 : ASIDE;
  const carry: Carry | undefined = e === 3 ? "box" : e === 4 ? "ladder" : undefined;
  at(-go.lead, go.uExit + inAt - (e < 3 ? 0 : 30), 0, "walk", { carry });
  at(0, inAt, 0, "stand", { carry });
  if (e < 2) {
    // A hauler: out from under it to its rope, heave it up, stake the rope, and wait by it.
    const [from, to] = PULL[e];
    at(300, inAt, 0, "walk");
    at(1000, from, 0, "stand", { face: 1 });
    at(HAUL, from, 0, "heave", { face: 1 });
    at(UP, to, 0, "stand", { face: 1 });
    at(UP + 300, to, 0, "walk");
    at(STAKED[e] - 900, STAKE_AT[e], 0, "hammer");
    at(STAKED[e], STAKE_AT[e], 0, "walk");
    at(STAKED[e] + 800, STANDS[e], 0, "stand", { face: e === 0 ? 1 : -1 });
  } else if (e === 2) {
    at(300, inAt, 0, "walk");
    at(1000, STANDS[2], 0, "stand", { face: 1 });
  } else if (e === 3) {
    at(400, BOX_AT + 10, 0, "stand");
    at(900, BOX_AT + 10, 0, "walk");
    at(2000, STANDS[3], 0, "stand", { face: -1 });
  } else {
    at(LADDER_AT - 1100, ASIDE, 0, "walk", { carry: "ladder" });
    at(LADDER_AT, LADDER_U, 0, "stand");
    at(LADDER_AT + 100, LADDER_U, 0, "climb");
    at(LADDER_AT + 900, LADDER_U, ON_LADDER, "stand", { face: 1 });
  }
  // Dressing it: each takes its turn to hang a bauble (the elf on the ladder its high ones).
  BAUBLES.forEach((_, i) => {
    if (hanger(i) !== e) return;
    const T = BAUB + i * BAUB_GAP;
    if (e === 4) { at(T - 100, LADDER_U, ON_LADDER, "reach", { face: 1 }); at(T + 400, LADDER_U, ON_LADDER, "stand", { face: 1 }); return; }
    at(T - 500, STANDS[e], 0, "walk");
    at(T - 50, baubleU(i), 0, "reach", { face: baubleU(i) < STANDS[e] ? -1 : 1 });
    at(T + 350, baubleU(i), 0, "walk");
    at(T + 850, STANDS[e], 0, "stand", { face: facing(STANDS[e]) });
  });
  // The lights: two walk the string round, swapping sides for each swag; the star goes up the ladder.
  if (e === 2 || e === 3) round(STRING, SWAG_GAP, 700, STAR_ON - 400);
  if (e === 4) {
    at(STAR_ON - 900, LADDER_U, ON_LADDER, "climb", { carry: "star" });
    at(STAR_ON - 150, LADDER_U, AT_TOP, "reach", { carry: "star", face: 1 });
    at(STAR_ON, LADDER_U, AT_TOP, "reach", { face: 1 });
    at(STAR_ON + 300, LADDER_U, AT_TOP, "climb");
    at(STAR_ON + 1300, LADDER_U, 0, "walk");
  }
  // Lit: they cheer, then stand and look at it a while.
  const home = e === 4 ? LOOK_AT : STANDS[e];
  at(LIT + 150 * e, home, 0, "cheer", { face: facing(home) });
  at(LIT + 1800, home, 0, "stand", { face: facing(home) });
  // Undressing it: the star back down the ladder, the lights round again, the baubles off.
  if (e === 4) {
    at(TAKE - 500, home, 0, "walk");
    at(TAKE + 400, LADDER_U, 0, "climb");
    at(STAR_OFF - 300, LADDER_U, AT_TOP, "reach", { face: 1 });
    at(STAR_OFF, LADDER_U, AT_TOP, "climb", { carry: "star" });
    at(STAR_OFF + 400, LADDER_U, ON_LADDER, "stand", { carry: "star", face: 1 });
  }
  if (e === 2 || e === 3) round(UNSWAG, 600, 500, UNBAUB - 900);
  [...BAUBLES.keys()].reverse().forEach((i, n) => {
    if (hanger(i) !== e) return;
    const T = UNBAUB + n * UNBAUB_GAP, carry: Carry | undefined = e === 4 ? "star" : undefined;
    if (e === 4) { at(T - 150, LADDER_U, ON_LADDER, "reach", { face: 1, carry }); at(T + 200, LADDER_U, ON_LADDER, "stand", { face: 1, carry }); return; }
    at(T - 400, STANDS[e], 0, "walk");
    at(T - 50, baubleU(i), 0, "reach", { face: baubleU(i) < STANDS[e] ? -1 : 1 });
    at(T + 250, baubleU(i), 0, "walk");
    at(T + 650, STANDS[e], 0, "stand", { face: facing(STANDS[e]) });
  });
  if (e === 4) {
    at(LADDER_OFF - 900, LADDER_U, ON_LADDER, "climb", { carry: "star" });
    at(LADDER_OFF - 100, LADDER_U, 0, "stand");
    at(LADDER_OFF, LADDER_U, 0, "walk", { carry: "ladder" });
    at(LADDER_OFF + 1100, ASIDE, 0, "stand", { carry: "ladder", face: 1 });
  }
  // Down: the haulers pull their stakes and let it down on the ropes (the one on the far side comes round first).
  if (e < 2) {
    const [from, to] = PULL[e];
    at(UNSTAKED[e] - 900, STANDS[e], 0, "walk");
    at(UNSTAKED[e] - 400, STAKE_AT[e], 0, "hammer");
    at(UNSTAKED[e], STAKE_AT[e], 0, "walk");
    at(LOWER - 200, to, 0, "heave", { face: 1 });
    at(LOWER + LOWERING, from, 0, "stand", { face: 1 });
  }
  // Away: three under the tree again, the box picked up, and off the way they came.
  if (e === 3) {
    at(UNTIE, STANDS[3], 0, "walk");
    at(UNTIE + 800, BOX_AT + 10, 0, "stand", { carry: "box", face: -1 });
  }
  if (e < 3) {
    at(UNTIE, e < 2 ? PULL[e][0] : STANDS[2], 0, "walk");
    at(OFF - 300, UNDER[e], 0, "stand", { face: -1 });
  }
  const end = e < 3 ? UNDER[e] : e === 3 ? BOX_AT + 10 : ASIDE;
  at(OFF, end, 0, "walk", { carry });
  at(OFF + go.exit, go.uExit + end, 0, "walk", { carry });
  return out.sort((a, b) => a.t - b.t);
}

export interface Pose { u: number; h: number; act: Act; p: number; face: 1 | -1; carry?: Carry }

// Where an elf is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act, p, face: a.face ?? (b.u < a.u ? -1 : 1), carry: a.carry };
}

// Where the tree's trunk foot is along the drift (u) at `t`, and how far up (it rests on its branches lying down).
export function trunkAt(t: number, go: Pick<Place, "uExit" | "lead" | "exit">) {
  const a = tilt(t), lift = LIE * Math.sin((a * Math.PI) / 180);
  if (t < 0) return { u: lerp(go.uExit, 0, share(t, -go.lead, go.lead)), h: lift + 6, a };
  if (t >= OFF) return { u: lerp(0, go.uExit, share(t, OFF, go.exit)), h: lift + 6, a };
  return { u: 0, h: lift, a };
}

// ---------- What's said ----------
const SAYS = {
  admire: ["Best one yet.", "It's perfect.", "Smells like Christmas.", "Is it straight? It's straight."],
  keep: ["Five more minutes?", "Can we keep it?", "Leave it up all year!", "Same time next year?"],
};

// Every line, by when it's said, with the two that are picked each time.
export const linesOf = (plan: { admire: string; keep: string }): Line[] => [
  [-1400, 2, "Mind the needles!"],
  [HAUL - 1200, 0, "On three. One, two..."],
  ...Array.from({ length: HEAVES }, (_, k): Line => [HAUL + k * HEAVE, k % 2, k % 2 ? "Ho!" : "Heave!", 900]),
  [UP + 300, 2, "Is it straight?"], [UP + 1600, 3, "Straight-ish."],
  [LADDER_AT + 200, 4, "Nobody wobble the ladder."],
  [BAUB + 600, 1, "Red goes at the front."], [BAUB + 2600, 3, "Gold's the front."],
  [STRING, 2, "Who tangled these?"], [STRING + 1500, 3, "Not me."],
  [STAR_ON - 900, 4, "And now... the star."],
  [LIT + 200, 0, "Lights!"], [LIT + 2000, 2, "Ooooh."], [LIT + 4000, 1, plan.admire], [LIT + 6400, 3, plan.keep],
  [STAR_OFF - 200, 4, "Back in the box, star."],
  [LOWER, 0, "Gently... gently..."], [LOWER + 1900, 1, "Timber! Slowly."],
  [OFF - 1200, 3, "Ready? Lift!"],
];

// ---------- Drawing ----------
export function TreeScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const look = useLook();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + OFF + exit + 300;
  // The stretch is levelled as they get there, so the tree stands square on it; then it's theirs till the end.
  useCues(t, [[lead, () => doing.dig(x0, SPAN / 2, go.level)], [endAt, () => doing.done()]]);
  const [plan] = useState(() => ({
    keys: ELVES.map((e) => keys(e, go)),
    lines: linesOf({ admire: pick(rand, SAYS.admire), keep: pick(rand, SAYS.keep) }),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const base = ground(0);
  const poses = ELVES.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const paintOf = (e: number) => ({ ...look.paint, ...TUNICS[e] });
  const trunk = trunkAt(tau, go);
  const on = dressed(tau);
  const footX = xOf(trunk.u), footY = (trunk.u === 0 ? base : ground(trunk.u)) + trunk.h;

  // The ropes: tied up the trunk, to a hauler's hands or a stake.
  const rad = (trunk.a * Math.PI) / 180;
  const tie = { x: footX + dir * ROPE_ON * Math.sin(rad), y: footY + ROPE_ON * Math.cos(rad) };
  const staked = (r: number) => tau >= STAKED[r] && tau < UNSTAKED[r];
  const ropes = tau >= 900 && tau < UNTIE ? [0, 1].map((r) => {
    if (staked(r)) return { x: xOf(STAKE_AT[r]), y: ground(STAKE_AT[r]) + 4 };
    const po = poses[r];
    return { x: xOf(po.u) + dir * po.face * 7, y: ground(po.u) + po.h + 15 };
  }) : [];
  const SKY = 220;

  // The elves.
  const walkers = ELVES.map((e) => {
    const po = poses[e];
    const moving = po.act === "walk" || po.act === "climb";
    const hop = po.act === "hammer" ? Math.floor(tau / 300) : po.act === "reach" ? Math.floor(tau / 400)
      : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : po.act === "heave" ? Math.floor((tau - HAUL) / HEAVE) : undefined;
    const held = po.carry === "box" ? <Pixels className="tree-held tree-held-box" rows={BOX} paint={PAINT} />
      : po.carry === "ladder" ? <Pixels className="tree-held tree-held-ladder" rows={LADDER_FLAT} paint={PAINT} />
        : po.carry === "star" ? <Pixels className="tree-held tree-held-star" rows={STAR} paint={PAINT} /> : null;
    return (
      <Visitor key={e} x={xOf(po.u)} y={ground(po.u) + po.h} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0}
        hop={hop} className={po.act === "heave" ? "tree-heave" : undefined} paint={paintOf(e)}>
        {held}
      </Visitor>
    );
  });

  // What's said, over whoever says it.
  const say = lineAt(plan.lines, tau);
  let bubble: ReactNode = null;
  if (say) {
    const po = poses[say[1]];
    bubble = <Bubble x={xOf(po.u)} y={ground(po.u) + po.h + 41} text={say[2]} />;
  }

  const ladderUp = tau >= LADDER_AT && tau < LADDER_OFF;
  const boxDown = tau >= 400 && tau < UNTIE + 800;
  return (
    <div className="tree-scene" aria-hidden="true">
      {ropes.length > 0 && (
        <svg className="tree-ropes" width={stage.width} height={SKY} viewBox={`0 0 ${stage.width} ${SKY}`} focusable="false">
          {ropes.map((end, r) => <line key={r} x1={tie.x} y1={SKY - tie.y} x2={end.x} y2={SKY - end.y} />)}
        </svg>
      )}
      {[0, 1].map((r) => (staked(r) ? <Pixels key={r} className="tree-stake" style={placed(xOf(STAKE_AT[r]) - PX, ground(STAKE_AT[r]) - 2 * PX)} rows={STAKE} paint={PAINT} /> : null))}
      {boxDown && <Pixels className="tree-box" style={placed(xOf(BOX_AT) - 3 * PX, ground(BOX_AT))} rows={BOX} paint={PAINT} />}
      <div className="tree-pine" style={{ ...placed(footX, footY), transform: `rotate(${trunk.a * dir}deg)` }}>
        <Pixels className="tree-part tree-body" rows={PINE_ROWS} paint={PAINT} />
        {BAUBLES.slice(0, on.baubles).map((b, i) => (
          <Pixels key={i} className="tree-bauble" style={{ left: (b.c - W / 2) * PX, bottom: (TALL - b.r - 2) * PX }} rows={BAUBLE[b.k]} paint={PAINT} />
        ))}
        {LIGHTS.slice(0, on.swags).map((rows, s) => (
          <Pixels key={s} className={on.lit ? "tree-part tree-lights tree-lit" : "tree-part tree-lights"} rows={rows} paint={PAINT} />
        ))}
        {on.star && <Pixels className="tree-star" style={{ bottom: (TALL - 1) * PX }} rows={STAR} paint={PAINT} />}
      </div>
      {ladderUp && <Pixels className="tree-ladder" style={placed(xOf(LADDER_U) - 3.5 * PX, ground(LADDER_U))} rows={LADDER_UP} paint={PAINT} />}
      {walkers}
      {bubble}
    </div>
  );
}

export const TREE: Activity = {
  name: "tree",
  ms: TREE_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    return at ? <TreeScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
