// Spring's maypole: two bunnies march in with a tall pole on their shoulders (a gold knob on top, four
// ribbons tied on under it), a duckling and a bee behind with a garland. They level a stretch of the
// petals, walk the pole up, the bee hangs the garland near the top, and each takes a ribbon's end: pink,
// yellow, blue and green. Then they dance round it, two one way and two the other, over and under, and
// the ribbons plait themselves down the pole as they go; they stop to admire it, dance it all undone
// again, give the ribbons back, take the garland off, walk the pole down and carry it off. Only for
// looks: it takes no clicks (scenes/Ground.tsx shows and stops it).
//
// As on Winter's toboggan run (winter/toboggan.tsx), everything's worked out in `u`: px along the
// ground from the foot of the pole, towards the window's middle (they come from the edge behind it,
// and go back that way), and `h`: px up from the drift. Each dancer has a list of keys (where it is at
// set times, and what it's doing from there), but for the dance itself, which goes by how far the
// ribbons are wound. The scene is drawn from them by the scenes' clock.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BUNNIES } from "../../visitors/bunnies.ts";
import type { Look, Paint } from "../../visitors/visit.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- Who dances ----------
// Two bunnies (one in lavender dungarees, so they're told apart), the duckling and the bee, each with
// its own ribbon: pink, yellow, blue, green.
const [BUNNY, DUCKLING, BEE] = BUNNIES.looks;
const LOOKS: readonly Look[] = [BUNNY, BUNNY, DUCKLING, BEE];
const PAINTS: readonly (Paint | undefined)[] = [undefined, { ...BUNNY.paint, G: "#8a6fc4" }, undefined, undefined];
export const RIBBONS = ["#ef7aa8", "#f2c63a", "#5b9be0", "#5fb85a"] as const;
const DANCERS = [0, 1, 2, 3] as const;
const FLOAT = 6;   // how far the bee hovers off the ground (it has no feet to put down)
const HAND = 15;   // where a dancer holds its ribbon, px up from its feet

// ---------- The drawings ----------
// The pole: a gold knob, the four ribbons' knots under it, then cream wood. Where the ribbons are wound
// on, they're plaited down it in diagonal bands; the garland hangs over the two rows under the knob.
const PAINT: Paint = {
  Y: "#e8b730", y: "#b98a1c", w: "#fff1a8", C: "#f3ead8", c: "#d2c09c", G: "#4f9a4a", g: "#3a7a36", H: "#f4a3b8",
  a: RIBBONS[0], b: RIBBONS[1], d: RIBBONS[2], e: RIBBONS[3],
};
const RIB = ["a", "b", "d", "e"] as const;
export const POLE_H = 34;                       // drift pixels tall
const L = POLE_H * PX;                          // px
const WIND_AT = 7, WIND = 18;                   // the row the ribbons wind down from, and how many rows they cover when all wound
const GARLAND_ROW = 4;                          // its top row
const GARLAND = ["GHGGHG", ".gGgG."];

// The pole with `wound` rows of plait on it.
export function poleRows(wound: number): string[] {
  const rows = [".YY.", "YwYy", ".yy."];
  for (let r = 3; r < POLE_H; r++) {
    if (r === WIND_AT - 1) { rows.push("abde"); continue; }
    const k = r - WIND_AT;
    rows.push(k >= 0 && k < wound ? `.${RIB[Math.floor(k / 2) % 4]}${RIB[(Math.floor(k / 2) + 2) % 4]}.` : ".Cc.");
  }
  return rows;
}
const POLES = Array.from({ length: WIND + 1 }, (_, n) => poleRows(n)); // with none to all of it (made once: it's drawn at every step)

// ---------- Where it goes ----------
const SPAN = 320;    // px of clear drift it takes: from behind the lying pole to the far side of the dance
const BACK = 170;    // px of that behind the pole's foot
const SPEED = 120;   // px a second they march at
const CARRY_H = 27;  // how high the pole's carried, on the bunnies' shoulders
const LIFT = 24;     // where the bunny walking it up holds it, px up
const R0 = 66, R1 = 36;                          // how far out they dance: ribbons unwound, and all wound
const TURNS = 3;                                 // times round the pole, winding it (and as many unwinding)
// Where round the pole each starts and stops: a quarter turn apart, and turned so that they're evenly
// spread seen from the side too, and none stands behind another.
const theta0 = (e: number) => Math.atan(1 / 3) + (e * Math.PI) / 2;
const way = (e: number) => (e % 2 ? -1 : 1);     // two go one way round and two the other: over, under
const ringU = (e: number) => R0 * Math.cos(theta0(e));
const behind = (e: number) => Math.sin(theta0(e)) < 0;
// Where they wait, off to the back: the duckling behind the lying pole's tip, the bee behind it.
const WAIT = [-10, -L + 10, -L - 20, -L - 50];
// How far behind the first bunny each starts and ends (so all four walk as far, and arrive together).
const TRAIL = [0, L - 20, L + 10, L + 40];

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; level: number; fill: number }

// Where the maypole goes: its foot (x0 px), which way's the window's middle, where they come from and go
// back to, and how long that takes; and the stretch it takes (its middle, px), and how deep the petals
// are left there once it's levelled, and how many rows they spread back over it as they go (as much
// as they cut off the highest of it). null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 8 }, rand);
  if (c == null) return null;
  const cols = stage.drift.slice(Math.max(0, Math.floor((c - SPAN / 2) / PX)), Math.ceil((c + SPAN / 2) / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0, fill = cols.length ? Math.max(...cols) - level : 0;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = Math.round((Math.abs(uEdge - WAIT[0]) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms)), exit: Math.min(4500, Math.max(2000, ms)), mid: c, level, fill };
}

// ---------- The scene, in ms ----------
// Times are from when they reach their places (the march before is `lead`).
const SET = 600;                                   // the pole's set down
const RAISE = 700, RAISE_MS = 2000;                // walked up
const GARLAND_ON = 3900;                           // the bee's flown it up and hung it
const RING = 2900;                                 // the others go to their places round it, and take their ribbons
export const DANCE = 5200;
const DANCE_MS = 14000, ADMIRE_MS = 2000, UNWIND_MS = 8000;
export const WOUND = DANCE + DANCE_MS;             // all plaited; they stop and admire it
const UNWIND = WOUND + ADMIRE_MS;
export const RETURN = UNWIND + UNWIND_MS + 200;    // they walk their ribbons back to the pole and let go
export const GARLAND_OFF = RETURN + 2000;          // the bee takes the garland down
export const LOWER = GARLAND_OFF + 1000, LOWER_MS = 2000;
const PICK = LOWER + LOWER_MS + 400;               // the bunnies get it on their shoulders
export const OFF = PICK + 800;                     // and off they go with it
const ROW_OFF = 80, ROW_BACK = 200;                // the petals are levelled a row at a time, and spread back a row at a time
export const MAYPOLE_MS = 5000 + OFF + 4500 + 300;

// How far the ribbons are wound, 0 to 1.
export function wound(t: number): number {
  return t < UNWIND ? share(t, DANCE, DANCE_MS) : 1 - share(t, UNWIND, UNWIND_MS);
}

const ease = (p: number) => p * p * (3 - 2 * p);
const stepped = (deg: number) => Math.round(deg / 7.5) * 7.5;   // it tips in steps, as the pixels do

// The pole at `t`: how far it's tipped from upright (deg: 90 lying, 0 standing), how high it's carried
// (px), whether the garland's on it, and how many rows of plait.
export function pole(t: number) {
  const tilt = t < LOWER ? 90 * (1 - ease(share(t, RAISE, RAISE_MS))) : 90 * ease(share(t, LOWER, LOWER_MS));
  const lift = t < PICK ? CARRY_H * (1 - share(t, 0, SET)) : CARRY_H * share(t, PICK, 600);
  return { tilt: stepped(tilt), lift, garland: t >= GARLAND_ON && t < GARLAND_OFF, rows: Math.round(wound(t) * WIND) };
}

// Where the bunny walking it up (or down) is, along the ground, with the pole tipped `tilt`: under it,
// where it's LIFT px up, as near the foot as it can stand.
export function liftU(tilt: number) {
  const a = ((90 - tilt) * Math.PI) / 180;
  const s = Math.min(L - 10, LIFT / Math.max(0.01, Math.sin(a)));
  return -Math.max(12, s * Math.cos(a));
}

// Where a dancer is in the dance, with the ribbons wound `w`: round the pole, nearer it the more's wound.
export function dancer(e: number, w: number) {
  const th = theta0(e) + way(e) * TURNS * 2 * Math.PI * w, r = lerp(R0, R1, w);
  return { u: r * Math.cos(th), back: Math.sin(th) < 0, depth: Math.sin(th), going: -way(e) * Math.sin(th) };
}

// ---------- What each one does ----------
type Act = "walk" | "stand" | "brace" | "lift" | "fly" | "cheer";
// Where one is from `t`, until the next key (`u` and `h` are got to by then), and what it's doing: the
// garland in its hands, which way it faces if not the way it's going, and whether it's behind the pole.
export interface Key { t: number; u: number; h: number; act: Act; face?: 1 | -1; garland?: boolean; back?: boolean }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [];
  const at = (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more });
  const top = (POLE_H - GARLAND_ROW - 5) * PX, ring = ringU(e), back = behind(e);
  const toward = (u: number) => (u > 0 ? -1 : 1) as 1 | -1;
  at(-go.lead, go.uEdge - TRAIL[e], 0, "walk", { garland: e === 3 });
  at(0, WAIT[e], 0, "stand", { garland: e === 3, face: 1 });
  if (e === 0) {
    at(SET, -10, 0, "walk");
    at(SET + 400, 8, 0, "brace", { face: -1 });
    at(RAISE + RAISE_MS, 8, 0, "stand", { face: -1 });
  } else if (e === 1) {
    at(RAISE, WAIT[1], 0, "lift", { face: 1 });
    at(RAISE + RAISE_MS, -12, 0, "brace", { face: 1 });
    at(RING - 200, -12, 0, "stand", { face: 1 });
  } else if (e === 3) {
    at(RING, WAIT[3], 0, "fly", { garland: true });
    at(GARLAND_ON - 200, 14, top, "stand", { garland: true, face: -1 });
    at(GARLAND_ON, 14, top, "stand", { face: -1 });
  }
  const from = e === 3 ? GARLAND_ON + 200 : RING;
  at(from, out[out.length - 1].u, out[out.length - 1].h, e === 3 ? "fly" : "walk");
  at(from + 1000, ring, 0, "stand", { face: toward(ring), back });
  // (The dance is worked out from how far the ribbons are wound: dancer().)
  at(RETURN, ring, 0, "walk");
  const by = [8, -12, -26, 20][e];
  at(RETURN + 1000, by, 0, "stand", { face: toward(by) });
  if (e === 0) {
    at(LOWER, 8, 0, "brace", { face: -1 });
    at(LOWER + LOWER_MS, 8, 0, "walk");
    at(LOWER + LOWER_MS + 300, -10, 0, "stand", { face: -1 });
    at(OFF, -10, 0, "walk");
  } else if (e === 1) {
    at(LOWER, -12, 0, "lift", { face: 1 });
    at(LOWER + LOWER_MS, WAIT[1], 0, "stand", { face: -1 });
    at(OFF, WAIT[1], 0, "walk");
  } else if (e === 2) {
    at(RETURN + 1300, by, 0, "walk");
    at(RETURN + 2500, WAIT[2], 0, "stand", { face: 1 });
    at(OFF - 400, WAIT[2], 0, "walk");
  } else {
    at(RETURN + 1000, by, 0, "fly");
    at(GARLAND_OFF - 200, 14, top, "stand", { face: -1 });
    at(GARLAND_OFF, 14, top, "fly", { garland: true });
    at(GARLAND_OFF + 800, WAIT[3], 0, "stand", { garland: true, face: 1 });
    at(OFF - 400, WAIT[3], 0, "walk", { garland: true });
  }
  const off = out[out.length - 1].t;
  at(off + go.exit, go.uEdge - TRAIL[e], 0, "walk", { garland: e === 3 });
  return out;
}

export interface Pose { u: number; h: number; act: Act | "dance"; face: 1 | -1; garland: boolean; back: boolean; holding: boolean }

// Where one is at `t`: by its keys, or in the dance.
export function pose(e: number, list: readonly Key[], t: number): Pose {
  const holding = t >= (e === 3 ? GARLAND_ON + 1200 : RING + 1000) && t < RETURN + 1000;
  if (t >= DANCE && t < RETURN) {
    const d = dancer(e, wound(t)), still = t >= WOUND && t < UNWIND;
    const face = (still ? (d.u > 0 ? -1 : 1) : Math.sign(d.going * (t < UNWIND ? 1 : -1)) || 1) as 1 | -1;
    return { u: d.u, h: 0, act: still ? "cheer" : "dance", face, garland: false, back: d.back, holding };
  }
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return {
    u: a.act === "lift" ? liftU(pole(t).tilt) : lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act,
    face: a.face ?? (b.u < a.u ? -1 : 1), garland: !!a.garland, back: !!a.back, holding,
  };
}

// ---------- What's said ----------
const SAYS = {
  here: ["This'll do.", "Down here!", "Mind the tulips."],
  dance: ["Over, under!", "Under, over!", "Hop, skip, twirl!"],
  bee: ["Bzz. Which way?", "Left wing, right wing!"],
  done: ["Look at that!", "Perfect plait!", "Prettiest pole yet."],
  bye: ["Same time next year?", "My ears are dizzy."],
};
type Line = readonly [number, number, string]; // from when, who, what
function linesOf(rand: () => number): Line[] {
  const here = pick(rand, SAYS.here), dance = pick(rand, SAYS.dance), bee = pick(rand, SAYS.bee), done = pick(rand, SAYS.done), bye = pick(rand, SAYS.bye);
  return [
    [300, 0, here], [RAISE + 200, 1, "Heave... ho!"], [RAISE + RAISE_MS, 0, "Up she goes!"],
    [GARLAND_ON + 200, 2, "Ooh, pretty!"],
    [DANCE + 600, 0, dance], [DANCE + 5000, 3, bee], [DANCE + 9500, 2, "Quack-step!"],
    [WOUND + 200, 1, done], [UNWIND + 600, 2, "Now backwards!"],
    [LOWER + LOWER_MS + 600, 3, bye],
  ];
}

// ---------- Drawing ----------
// A ribbon from (x1, y1) to (x2, y2), in the drift's pixels: a stepped line of squares, each once
// (two steps of the line can round to the same square).
export function cells(x1: number, y1: number, x2: number, y2: number) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / PX));
  const seen = new Map<string, readonly [number, number]>();
  for (let i = 0; i <= n; i++) {
    const x = Math.round(lerp(x1, x2, i / n) / PX) * PX, y = Math.round(lerp(y1, y2, i / n) / PX) * PX;
    seen.set(`${x},${y}`, [x, y]);
  }
  return [...seen.values()];
}

// The ribbons, each one path of those squares (one node a ribbon, kept from step to step).
function Ribbons({ lines, high, z }: { lines: readonly { from: readonly [number, number]; to: readonly [number, number]; c: string }[]; high: number; z: number }) {
  if (!lines.length) return null;
  const wide = Math.max(...lines.flatMap((l) => [l.from[0], l.to[0]])) + PX;
  return (
    <svg className="mp-ribbons" width={wide} height={high} style={{ zIndex: z }} shapeRendering="crispEdges" focusable="false">
      {lines.map((l) => (
        <path key={l.c} style={{ fill: l.c }} d={cells(l.from[0], l.from[1], l.to[0], l.to[1]).map(([x, y]) => `M${x - 1} ${high - y - PX}h${PX}v${PX}h${-PX}z`).join("")} />
      ))}
    </svg>
  );
}

export function MaypoleScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + OFF + exit + 300;
  // The stretch is levelled as they get there, so the pole stands straight; then it's theirs till the
  // end, and as they go they spread the petals back over it (up to each column's cap: the mounds again),
  // so it isn't left a trough the slow petals take minutes to fill. Both a row at a time, so nobody
  // sees it all go, or come, at once.
  const [plan] = useState(() => ({
    keys: DANCERS.map((e) => keys(e, go)),
    lines: linesOf(rand),
    offs: Array.from({ length: Math.max(1, go.fill) }, (_, k) => k), // the rows to take off, the last at `lead`
    backs: Array.from({ length: go.fill }, (_, k) => k),
  }));
  useCues(t, [
    ...plan.offs.map((k) => [lead - k * ROW_OFF, () => doing.dig(go.mid, SPAN / 2, go.level + k)] as const).reverse(),
    ...plan.backs.map((k) => [lead + OFF + k * ROW_BACK, () => doing.pile(go.mid, SPAN / 2, 1)] as const),
    [endAt, () => doing.done()],
  ]);
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const poses = DANCERS.map((e) => pose(e, plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const bob = (e: number) => (e === 3 ? FLOAT + (Math.floor((t + 90) / 300) % 2) * PX : 0);

  // The pole: carried with the first bunny, else stood at its foot.
  const p = pole(tau);
  const footU = tau < 0 || tau >= OFF ? poses[0].u + 10 : 0;
  const base = ground(footU), footY = base + p.lift + (p.tilt ? 6 * Math.sin((p.tilt * Math.PI) / 180) : 0);
  const px = xOf(footU), upright = p.tilt === 0 && p.lift === 0;
  const anchorY = base + (POLE_H - WIND_AT - p.rows) * PX;

  // The ribbons, while it stands: to each one's hand, or hanging loose down the pole.
  const front: { from: readonly [number, number]; to: readonly [number, number]; c: string }[] = [], back: typeof front = [];
  if (upright) DANCERS.forEach((e) => {
    const po = poses[e], hx = xOf(po.u), side = hx < px ? -PX : PX;
    if (po.holding) (po.back ? back : front).push({ from: [px + side, anchorY], to: [hx, ground(po.u) + po.h + bob(e) + HAND], c: RIBBONS[e] });
    else front.push({ from: [px + (e - 1.5) * 2, anchorY], to: [px + (e - 1.5) * 8, base + 9], c: RIBBONS[e] });
  });
  const high = Math.ceil(base + L + 60);

  const dancers = DANCERS.map((e) => {
    const po = poses[e], moving = po.act === "walk" || po.act === "dance" || po.act === "fly" || po.act === "lift";
    const hop = po.act === "brace" ? Math.floor(tau / 480) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : undefined;
    const style: CSSProperties = { zIndex: po.back ? 1 : 4 };
    return (
      <Visitor key={e} x={xOf(po.u)} y={ground(po.u) + po.h + bob(e)} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0}
        hop={hop} look={LOOKS[e]} paint={PAINTS[e]} style={style}>
        {po.garland && <Pixels className="mp-carry" rows={GARLAND} paint={PAINT} />}
      </Visitor>
    );
  });

  // What's said, over whoever says it.
  const say = plan.lines.find(([from]) => tau >= from && tau < from + 1700);
  let bubble: ReactNode = null;
  if (say) {
    const po = poses[say[1]];
    bubble = <Bubble x={xOf(po.u)} y={ground(po.u) + po.h + bob(say[1]) + 41} text={say[2]} />;
  }

  return (
    <div className="mp-scene" aria-hidden="true">
      <Ribbons lines={back} high={high} z={1} />
      <div className="mp-pole" style={{ ...placed(px, footY), zIndex: 2 }}>
        <div className="mp-tilt" style={{ transform: `rotate(${-dir * p.tilt}deg)` }}>
          <Pixels className="mp-stick" rows={POLES[p.rows]} paint={PAINT} />
        </div>
      </div>
      {p.garland && <Pixels className="mp-garland" style={{ ...placed(px - 9, base + (POLE_H - GARLAND_ROW - 2) * PX), zIndex: 2 }} rows={GARLAND} paint={PAINT} />}
      <Ribbons lines={front} high={high} z={3} />
      {dancers}
      <div className="mp-say">{bubble}</div>
    </div>
  );
}

export const MAYPOLE: Activity = {
  name: "maypole",
  ms: MAYPOLE_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (the room can go between its being picked and its starting)
    return at ? <MaypoleScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
