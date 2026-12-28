// The champagne tower: five dwarves carry in a wooden table, a stepladder and a crate of glasses, and
// stack ten coupes on the table in a pyramid (four, three, two, one). One climbs the ladder with a
// green bottle and pours into the top glass, and the fizz runs down level by level, each glass filling
// gold and sparkling. Then they take a glass each and clink, put them back, clear the table and carry
// the lot off. Not the toast (toast.tsx: flutes, up on the stage): this stands on its own in the
// confetti, wherever there's room. Only for looks: it takes no clicks (styles/newyear-party.css).
//
// Run as Winter's toboggan run is: everything is worked out in `u`, px along from the table's middle
// (the ladder's on the side away from the window's middle, so u runs towards it), and `h`, px up from
// the confetti. Each dwarf has a list of keys (where it is at set times, and what it's doing from
// there), and the scene is drawn from them by the scenes' clock.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "../../utils/format.ts";
import { DWARF } from "../../visitors/dwarves.ts";
import type { Paint } from "../../visitors/visit.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { depthAt, lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- The drawings ----------
// Wood, glass, the fizz and its froth, the bottle's green, its gold foil and its label.
const PAINT: Paint = { N: "#9a6534", n: "#6e4423", G: "#8fbcd4", f: "#f2c23a", o: "#fff1a6", B: "#2f7a3e", b: "#1f5a2c", Y: "#e8b92d", W: "#f3efe2" };

// A table 27 drift pixels wide and 8 high: its top, an apron, two legs at each end and a bar between them.
const TABLE_W = 27, TABLE_H = 8;
const TABLE = Array.from({ length: TABLE_H }, (_, r) =>
  r === 0 ? "N".repeat(TABLE_W) : r === 1 ? "n".repeat(TABLE_W) : `.nN${(r === 5 ? "n" : ".").repeat(TABLE_W - 6)}Nn.`);
const TABLE_LEFT = -42;            // its left edge, u
const TABLE_TOP = TABLE_H * PX;    // what stands on it stands this high

// A coupe, 5 by 4: a wide rim, a shallow bowl, a stem and a foot. Empty, half full, or full to a froth.
export type Fill = 0 | 1 | 2;
export const coupe = (fill: Fill) => [fill === 2 ? "GfofG" : "G...G", fill >= 1 ? ".GfG." : ".G.G.", "..G..", ".GGG."];

// The pyramid: ten glasses, four on the table, three on those, two, one; in the order they're stacked.
const GLASSES = [
  ...[0, 6, 12, 18].map((col) => ({ level: 0, col })),
  ...[3, 9, 15].map((col) => ({ level: 1, col })),
  ...[6, 12].map((col) => ({ level: 2, col })),
  { level: 3, col: 9 },
] as const;
const TOP_GLASS = 9;
const PYR_W = 23, PYR_H = 16;               // drift pixels
const PYR_LEFT = TABLE_LEFT + 2 * PX;       // u
const glassU = (i: number) => PYR_LEFT + (GLASSES[i].col + 2) * PX + 1.5;    // the middle of glass i
const rimH = (i: number) => TABLE_TOP + (GLASSES[i].level + 1) * 4 * PX;     // and the top of its rim

// The pyramid as it stands: each glass as full as it is (null: not there), and the fizz running down
// the outsides of a full glass into the ones under it while those are still filling.
export function pyramid(glasses: readonly (Fill | null)[]): string[] {
  const g = Array.from({ length: PYR_H }, () => Array<string>(PYR_W).fill("."));
  const top = (level: number) => PYR_H - 4 * (level + 1);
  glasses.forEach((fill, i) => {
    if (fill == null) return;
    const { level, col } = GLASSES[i];
    coupe(fill).forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== ".") g[top(level) + r][col + c] = ch; }));
  });
  glasses.forEach((fill, i) => {
    const { level, col } = GLASSES[i];
    const under = GLASSES.map((x, j) => (x.level === level - 1 ? glasses[j] : null));
    if (fill !== 2 || level === 0 || under.every((u) => u == null || u === 2)) return;
    for (const c of [col - 1, col + 5]) for (let r = top(level) + 1; r <= top(level) + 4; r++) if (g[r]?.[c] === ".") g[r][c] = "f";
  });
  return g.map((row) => row.join(""));
}

// A stepladder 9 by 21, side on: two rails spreading to the foot, a step every four rows, a cap to
// stand on. And folded flat, as it's carried.
const LADDER_H = 21;
const LADDER = Array.from({ length: LADDER_H }, (_, r) => {
  if (r === 0) return ".NNNNNNN.";
  const row = Array<string>(9).fill(".");
  const spread = r > 10 ? 1 : 0;
  row[1 - spread] = "N"; row[7 + spread] = "N";
  if (r % 5 === 0) for (let c = 2 - spread; c < 7 + spread; c++) row[c] = "n";
  return row.join("");
});
const LADDER_FOLDED = ["N".repeat(LADDER_H), "n...".repeat(5) + "n", "N".repeat(LADDER_H)];
const STEP_TOP = LADDER_H * PX;            // where the pourer stands, up

// The bottle, 3 by 9: gold foil, a green neck and body, a label.
const BOTTLE = [".Y.", "YYY", ".B.", "BBB", "BBB", "WWW", "WWW", "BBB", "bbb"];
// The crate the glasses come in, their rims showing over its side while there are some in it.
const crate = (full: boolean) => [full ? "G.GG.GG.G." : "..........", "NNNNNNNNNN", "NnnnnnnnnN", "NNNNNNNNNN", "NnnnnnnnnN", "NNNNNNNNNN"];

// The dwarves' party colours, as the balloon contest dresses them.
const dress = (kit: Paint): Paint => ({ ...DWARF.paint, ...kit });
const PAINTS = [
  dress({}), dress({ P: "#35c4c9", C: "#e0409a", J: "#2f9d8e" }), dress({ P: "#ff8a3d", C: "#35c4c9", J: "#e0409a" }),
  dress({ P: "#5cc96b", C: "#ffd84a", J: "#3d4a94" }), dress({ J: "#1f2537", P: "#ffd84a", C: "#e0409a" }),
] as const;

// ---------- Where it goes ----------
const DWARVES = [0, 1, 2, 3, 4] as const;
const POURER = 4;
const EDGE = 44;                           // where they stand to reach the table, either side of it (u)
const LADDER_U = -41;                      // where the ladder stands: its middle (u)
const CRATE_U = 70;
const BOTTLE_U = -34;                      // where the bottle's set down on the table
const ARRIVE = [-50, 50, -76, 70, -100];   // where each is when they've carried it all in: the table between the first two
const SPOT = [100, 124, -90, 76, -66];     // where each stands with its glass: three to the right, two to the left
const FACING = [-1, -1, 1, 1, -1] as const;
const SIDE = [1, 1, -1, 1, -1] as const;   // which side of the table each reaches over
const SPEED = 160;                         // px a second they walk at
const SPAN = 270, MIDDLE = 16;             // px of clear confetti it takes, and its middle (u)
const LEVEL_U = 15, LEVEL_REACH = 75;      // the stretch under the table, the ladder and the crate, levelled as they set up

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; level: number }

// Where the table goes (x0 px, its middle), which way u runs (towards the window's middle), where
// they come in from, how long walking in and out takes them, and how deep the confetti is under the
// table once it's levelled. null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 6 }, rand);
  if (c == null) return null;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = Math.round(c - dir * MIDDLE);
  const lo = x0 + dir * LEVEL_U - LEVEL_REACH, hi = x0 + dir * LEVEL_U + LEVEL_REACH;
  const cols = stage.drift.slice(Math.max(0, Math.floor(lo / PX)), Math.ceil(hi / PX) + 1);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (px: number) => Math.min(6000, Math.max(2500, Math.round((px / SPEED) * 1000)));
  return { x0, dir, uEdge, lead: ms(CRATE_U - uEdge), exit: ms(SPOT[1] - uEdge + 30), level: cols.length ? Math.min(...cols) : 0 };
}

// ---------- The scene, in ms ----------
// Times are from when they've carried it all in (the walk before is `lead`, and may be long or short).
const LADDER_UP = 600;                     // the ladder's opened out
const STACK = 1000, PER = 300;             // a glass on the pyramid every PER ms from STACK, the bottom row first
const STACKED = STACK + GLASSES.length * PER;
const CLIMB = STACKED + 400, UP = CLIMB + 1200;
export const POP = UP + 300;                      // off comes the foil, out pops the cork
export const POUR = UP + 700;
const LEVEL_MS = 1100;                     // the fizz takes this long to get from one level to the next
export const POURED = POUR + 3 * LEVEL_MS + 1000;
const DOWN = POURED + 400;
const BOTTLE_DOWN = DOWN + 1500;
const TAKE = [POURED + 3500, POURED + 4300, POURED + 3000, POURED + 2600, POURED + 2200];   // when each takes a glass
const GLASS_OF = [6, 5, 7, 8, 9];          // and which: the pourer has the top one
export const CLINK = POURED + 5500;
const SIP = CLINK + 2000, DRUNK = SIP + 800;
const CLEAR = SIP + 2000;
const PUT = [CLEAR + 1100, CLEAR + 1700, CLEAR + 1100, CLEAR + 500, CLEAR + 500];          // when each puts its glass back
const SLOT = [21, 15, -21, 27, -27];       // and where on the table (u)
const CLEARING = CLEAR + 2400, ITEM_MS = 220;   // then the table's cleared into the crate, a thing at a time
const CLEARED = [3, 4, 0, 2, 1];           // the glasses put back, in the order they were
const LEFT_IN_PYRAMID = [4, 3, 2, 1, 0];   // what's left of the pyramid, top down
export const BARE = CLEARING + (CLEARED.length + 1 + LEFT_IN_PYRAMID.length) * ITEM_MS;
const FOLD = CLEARING;                     // the ladder's folded up
export const LIFT = BARE + 800;            // the table and the crate are picked up
const LEAVE = LIFT + 400;
export const TOWER_MS = 6000 + LEAVE + 6000 + 300 + 500;

// When the thing cleared k-th goes into the crate.
const clearedAt = (k: number) => CLEARING + (k + 1) * ITEM_MS;

// How full the glasses on a level are at `t`: the top one first, then down a level at a time.
export function fillAt(level: number, t: number): Fill {
  const from = POUR + (3 - level) * LEVEL_MS;
  return t < from + 400 ? 0 : t < from + 900 ? 1 : 2;
}

// What's on the table at `t` (ms from when it's all carried in): each glass of the pyramid and how
// full (null: not there), the bottle, and the glasses put back (by where they are, u).
export function tableAt(t: number): { glasses: (Fill | null)[]; bottle: boolean; set: number[] } {
  const glasses = GLASSES.map((x, i): Fill | null => {
    if (t < STACK + (i + 1) * PER) return null;
    const taker = GLASS_OF.indexOf(i);
    if (taker >= 0 && t >= TAKE[taker]) return null;
    const left = LEFT_IN_PYRAMID.indexOf(i);
    if (left >= 0 && t >= clearedAt(CLEARED.length + 1 + left)) return null;
    return fillAt(x.level, t);
  });
  const bottle = t >= BOTTLE_DOWN && t < clearedAt(CLEARED.length);
  const set = DWARVES.filter((e) => t >= PUT[e] && t < clearedAt(CLEARED.indexOf(e))).map((e) => SLOT[e]);
  return { glasses, bottle, set };
}

// The glass being put on the pyramid at `t`, if one is: lifted from the hand of the dwarf stacking
// them (standing at `hand`, u) in an arc to its place, so none hangs there on its own before it's
// down. Its middle (u) and its foot (h).
export function placing(t: number, hand: number): { i: number; u: number; h: number } | null {
  if (t < STACK || t >= STACKED) return null;
  const i = Math.floor((t - STACK) / PER), p = (t - STACK - i * PER) / PER;
  const from = { u: hand - 13.5, h: 9 }, to = { u: glassU(i), h: TABLE_TOP + GLASSES[i].level * 4 * PX };
  return { i, u: lerp(from.u, to.u, p), h: lerp(from.h, to.h, p) + Math.sin(Math.PI * p) * 12 };
}

// What stands where it's set up at `t`, rather than being carried: the table, the ladder, the crate.
export function standing(t: number) {
  return { table: t >= 0 && t < LIFT, ladder: t >= LADDER_UP && t < FOLD, crate: t >= 0 && t < LIFT };
}

// ---------- What each dwarf does ----------
type Act = "walk" | "stand" | "work" | "climb" | "pour" | "raise" | "sip" | "cheer";
type Hold = "table" | "ladder" | "crate" | "bottle" | "glass";
// Where a dwarf is from `t`, until the next key (`h` and `u` are got to by then), what it's doing, what's
// in its hands, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; h: number; act: Act; hold?: Hold; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [];
  let u = ARRIVE[e] - (CRATE_U - go.uEdge), h = 0, hold: Hold | undefined = e < 2 ? "table" : (["ladder", "crate", "bottle"] as const)[e - 2];
  const at = (t: number, act: Act, face?: 1 | -1) => { out.push({ t, u, h, act, hold, ...(face ? { face } : {}) }); };
  // Walks from where it is to `to`, from `t` (in `ms`, or at its pace): when it gets there.
  const walk = (t: number, to: number, ms?: number) => {
    at(t, "walk");
    const took = ms ?? Math.round((Math.abs(to - u) / SPEED) * 1000);
    u = to;
    return t + took;
  };
  const climb = (t: number, to: number, ms: number) => { at(t, "climb"); h = to; return t + ms; };
  // Over to the table to take something from it or put something on it at `t`, and back to `then`.
  const reach = (t: number, side: 1 | -1, then: Hold | undefined, back?: number, face?: 1 | -1) => {
    const there = side * EDGE, ms = Math.round((Math.abs(there - u) / SPEED) * 1000);
    if (u !== there) { walk(t - 300 - ms, there); }
    at(t - 300, "work", (-side) as 1 | -1);
    hold = then;
    at(t, "stand", (-side) as 1 | -1);
    if (back != null) at(walk(t + 200, back), "stand", face);
  };

  // In with it all; then each to its first job.
  walk(-go.lead, ARRIVE[e], go.lead);
  if (e < 2) hold = undefined;
  if (e === 3) hold = undefined;
  at(0, "stand");
  if (e === 0) at(walk(400, SPOT[0]), "stand", -1);
  if (e === 1) at(walk(400, SPOT[1]), "stand", -1);
  if (e === 2) { at(walk(200, LADDER_U - 21), "work", 1); hold = undefined; at(LADDER_UP, "stand", 1); }
  if (e === 3) { at(walk(200, EDGE), "work", -1); at(walk(STACKED, SPOT[3]), "stand", 1); }
  if (e === POURER) {
    at(walk(1200, LADDER_U), "stand", 1);
    at(climb(CLIMB, STEP_TOP, 1200), "stand", 1);
    at(POUR, "pour", 1);
    at(POURED, "stand", 1);
    at(climb(DOWN, 0, 1000), "stand", 1);
    reach(BOTTLE_DOWN, -1, undefined);
  }
  // A glass each, and the toast.
  reach(TAKE[e], SIDE[e], "glass", SPOT[e], FACING[e]);
  at(CLINK, "raise", FACING[e]);
  at(CLINK + 1400, "stand", FACING[e]);
  at(SIP, "sip", FACING[e]);
  at(SIP + 1200, "stand", FACING[e]);
  // The glasses back on the table, the table cleared into the crate, the ladder folded; up with the table and the crate.
  reach(PUT[e], SIDE[e], undefined);
  if (e === 0) { at(walk(PUT[0] + 300, 118), "stand", -1); at(BARE - 300, "cheer"); at(BARE + 500, "stand", -1); }
  if (e === 1) { at(walk(PUT[1] + 300, 100), "stand", -1); at(walk(BARE + 100, EDGE + 6), "stand", -1); }
  if (e === 2) { at(walk(PUT[2] + 300, LADDER_U - 17), "stand", 1); at(FOLD - 400, "work", 1); hold = "ladder"; at(FOLD, "stand"); at(walk(FOLD + 300, -84), "stand", 1); }
  if (e === 3) { at(CLEARING, "work", -1); at(BARE, "stand", -1); at(walk(BARE + 100, CRATE_U), "work", 1); }
  if (e === POURER) at(walk(PUT[e] + 300, -EDGE - 6), "stand", 1);
  if (e === 1 || e === POURER) hold = "table";
  if (e === 3) hold = "crate";
  at(LIFT, "stand");
  // And off with it all, together.
  const D = SPOT[1] + 30 - go.uEdge;
  walk(LEAVE, u - D, go.exit);
  at(LEAVE + go.exit, "walk");
  return out;
}

export interface Pose { u: number; h: number; act: Act; face: 1 | -1; hold?: Hold }

// Where a dwarf is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act, face: a.face ?? (b.u < a.u ? -1 : 1), hold: a.hold };
}

// ---------- What's said ----------
const SAYS = {
  toast: ["To the new year!", "To next year's tower!", "To steady hands!"],
  after: ["Fizzy.", "It tickles.", "Bubbles up my nose."],
};
type Line = readonly [number, number, string];
// [when, who, what], in order: one at a time, over whoever says it. Each is up till the next (saidAt,
// below), so they're far enough apart to read.
export const lines = (toast: string, after: string): Line[] => [
  [200, 3, "Careful. It's the good glass."],
  [1300, 1, "Is the table level?"],
  [2200, 0, "Level enough."],
  [STACK + 2100, 3, "Ten glasses. No wobbles."],
  [CLIMB - 400, POURER, "Hold the ladder."],
  [CLIMB + 500, 2, "Holding. Mostly."],
  [POP, POURER, "Pop!"],
  [POUR + 600, POURER, "Steady…"],
  [POUR + 2200, 1, "It's working!"],
  [POUR + 3400, 0, "Ooooh."],
  [POURED, POURER, "Not a drop spilt."],
  [TAKE[POURER] - 400, POURER, "Top one's mine."],
  [CLINK + 100, 0, toast],
  [CLINK + 1600, 2, "Cheers!"],
  [SIP + 900, 1, after],
  [CLEAR, 3, "Right. Tidy up."],
  [BARE - 1100, 0, "Same tower next year?"],
  [LIFT - 800, 1, "Lift on three."],
  [LEAVE + 500, POURER, "Mind the confetti."],
];

// What's being said at `t`: the last line begun, till the next one or 1.7 seconds, whichever's first.
export function saidAt(said: readonly Line[], t: number): Line | null {
  const line = said.findLast(([from]) => t >= from);
  return line && t < line[0] + 1700 ? line : null;
}

// ---------- Drawing ----------
export function TowerScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + LEAVE + exit + 300;
  // The stretch is levelled as they set up, so the table stands square; then it's theirs till the end.
  useCues(t, [[lead, () => doing.dig(x0 + dir * LEVEL_U, LEVEL_REACH, go.level)], [endAt, () => doing.done()]]);
  const [plan] = useState(() => ({
    keys: DWARVES.map((e) => keys(e, go)),
    said: lines(pick(rand, SAYS.toast), pick(rand, SAYS.after)),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  // What the table stands on: the confetti as it was levelled, whatever lands on it after.
  const base = stage.surface(x0) - (depthAt(stage, x0) - go.level) * PX;
  const up = standing(tau), on = tableAt(tau);
  const filled = on.glasses.join();   // (redrawn only when a glass comes, goes or fills)
  const rows = useMemo(() => pyramid(filled.split(",").map((f) => (f === "" ? null : (Number(f) as Fill)))), [filled]);
  const poses = DWARVES.map((e) => pose(plan.keys[e], tau));
  const leg = (Math.floor(t / 240) % 2) as 0 | 1;
  const pouring = tau >= POUR + 200 && tau < POURED;

  // The table in its carriers' hands, between them, when it's not standing.
  const carriers = poses.filter((p) => p.hold === "table");
  const carried = !up.table && carriers.length === 2 ? (carriers[0].u + carriers[1].u) / 2 : null;

  const walkers = DWARVES.map((e) => {
    const po = poses[e], moving = po.act === "walk" || po.act === "climb";
    const hop = po.act === "work" ? Math.floor(tau / 480) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : po.act === "raise" ? "raise" : undefined;
    let held: ReactNode = null;
    if (po.hold === "bottle") held = <Pixels className={cx("cht-bottle", po.act === "pour" && "pour")} rows={BOTTLE} paint={PAINT} />;
    if (po.hold === "ladder") held = <Pixels className="cht-ladder-held" rows={LADDER_FOLDED} paint={PAINT} />;
    if (po.hold === "crate") held = <Pixels className="cht-crate-held" rows={crate(true)} paint={PAINT} />;
    if (po.hold === "glass") {
      const fill = tau < DRUNK ? fillAt(GLASSES[GLASS_OF[e]].level, tau) : 0;
      held = <div className={cx("cht-glass", po.act === "raise" && "up", po.act === "sip" && "sip")}><Pixels rows={coupe(fill)} paint={PAINT} /></div>;
    }
    return (
      <Visitor key={e} x={xOf(po.u)} y={ground(po.u) + po.h} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0} hop={hop} paint={PAINTS[e]}>
        {held}
      </Visitor>
    );
  });

  // The clinks, between neighbours: the three on the right, the two on the left.
  const tings = tau >= CLINK + 400 && tau < CLINK + 1000
    ? [[3, 0], [0, 1], [2, 4]].map(([a, b]) => {
      const u = (poses[a].u + poses[b].u) / 2;
      return <i key={`${a}${b}`} className="cht-ting" style={placed(xOf(u), ground(u) + 30)} />;
    })
    : null;

  const say = saidAt(plan.said, tau);
  let bubble: ReactNode = null;
  if (say) {
    const po = poses[say[1]];
    // On the ground beside the table, it opens away from the glasses, if there's room that way.
    const x = xOf(po.u), away = Math.sign(po.u) * dir < 0 ? "left" : "right", wide = say[2].length * 6.5 + 20;
    const room = away === "left" ? x - wide > 0 : x + wide < stage.width;
    bubble = <Bubble x={x} y={ground(po.u) + po.h + 41} text={say[2]} towards={po.h === 0 && room ? away : undefined} />;
  }

  const lifted = placing(tau, poses[3].u);
  const fizz = on.glasses.flatMap((fill, i) => (fill === 2 ? [<span key={i} className="cht-fizz" style={{ left: glassU(i), bottom: rimH(i) }}><i /><i /></span>] : []));
  return (
    <div className="cht-scene" aria-hidden="true">
      <div className="cht-set" style={placed(x0, base)}>
        <div className="cht-flip" style={{ transform: `scaleX(${dir})` }}>
          {up.ladder && <Pixels className="cht-piece" style={{ left: LADDER_U - 13 }} rows={LADDER} paint={PAINT} />}
          {up.crate && <Pixels className="cht-piece" style={{ left: CRATE_U - 15 }} rows={crate(tau < STACKED - 1200 || tau >= CLEARING + 300)} paint={PAINT} />}
          {up.table && <Pixels className="cht-piece" style={{ left: TABLE_LEFT }} rows={TABLE} paint={PAINT} />}
          {up.table && <Pixels className="cht-piece cht-pyramid" style={{ left: PYR_LEFT, bottom: TABLE_TOP }} rows={rows} paint={PAINT} />}
          {on.bottle && <Pixels className="cht-piece" style={{ left: BOTTLE_U - 4, bottom: TABLE_TOP }} rows={BOTTLE} paint={PAINT} />}
          {on.set.map((u) => <Pixels key={u} className="cht-piece" style={{ left: u - 7, bottom: TABLE_TOP }} rows={coupe(0)} paint={PAINT} />)}
          {lifted && <Pixels key={lifted.i} className="cht-piece cht-lifted" style={{ left: Math.round(lifted.u - 7.5), bottom: Math.round(lifted.h) }} rows={coupe(0)} paint={PAINT} />}
          {fizz}
          {pouring && <i className="cht-stream" style={{ left: glassU(TOP_GLASS) - 1.5, bottom: rimH(TOP_GLASS) - 3 }} />}
          {tau >= POP && tau < POP + 600 && <i className="cht-pop" style={{ left: LADDER_U + 10, bottom: STEP_TOP + 40 }} />}
        </div>
      </div>
      {carried != null && <Pixels className="cht-carried" style={placed(xOf(carried) - (TABLE_W * PX) / 2, ground(carried) + 14)} rows={TABLE} paint={PAINT} />}
      {walkers}
      {tings}
      {bubble}
    </div>
  );
}

export const CHAMPAGNE_TOWER: Activity = {
  name: "champagne-tower",
  ms: TOWER_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (no room for it after all: it's over at once)
    return at ? <TowerScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
