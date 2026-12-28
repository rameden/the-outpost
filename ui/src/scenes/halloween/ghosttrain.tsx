// The ghost train: four spooks march in with the parts, level a stretch of the heap, and lay a short
// track (grey rails on sleepers, on low wooden trestles) into a tunnel (a dark plum arch with a jagged
// mouth and a little skull sign over it), with a lamp on a post at the start. The ghost hides in the
// tunnel. The pumpkin-head climbs into a black cart with orange trim and rides it through the tunnel
// and out the far side, and back again; on each run the ghost pops out of the mouth and the rider
// jumps. Three runs, then the ghost comes out, they cheer, and they lift the lamp, the tunnel and the
// track and carry them off. Nothing in it flickers (the lamp glows steadily: Halloween's rule, in its
// pack.ts). Only for looks: it takes no clicks (scenes/Ground.tsx shows and stops it).
//
// As for Winter's toboggan run: everything's worked out in `u`, px along the track from its start
// towards the tunnel (the track points at the window's middle, so u runs left to right or right to
// left), and `h`, px up from the heap. Each spook has a list of keys (where it is at set times, and
// what it's doing from there), and the scene is drawn from them by the scenes' clock.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { JACK, SPOOKS } from "../../visitors/spooks.ts";
import type { Look } from "../../visitors/visit.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { depthAt, lerp, pick, share, useCues } from "../winter/mounds.tsx";
import "../../styles/halloween-ghosttrain.css";

// ---------- The drawings ----------
const PAINT = {
  R: "#a8aebb", S: "#5a3a20", N: "#7a5230", n: "#4e3420",   // rails, sleepers, timber
  P: "#4a2466", q: "#7d48c4", K: "#120818", T: "#efe8d2",   // the tunnel: plum, its rim, its mouth, teeth (and the skull)
  B: "#1a1420", O: "#f08a1c", g: "#6d6a78", Y: "#ffd84a",   // the cart, its trim, its wheels; the lamp
};

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    at: (c: number, r: number) => g[r]?.[c],
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The track, in two goes: the trestles, and the rails on their sleepers with a stop at the end.
const TRACK_W = 76, TRACK_H = 8, RAIL_ROW = 2;
export const RAIL = (TRACK_H - RAIL_ROW) * PX;           // the top of the rails, px up: where the cart's wheels run
const TRESTLES = grid(TRACK_W, TRACK_H), RAILS = grid(TRACK_W, TRACK_H);
for (let c = 0; c < TRACK_W; c++) {
  RAILS.put(c, RAIL_ROW, "R");
  if (c % 4 < 2) RAILS.put(c, RAIL_ROW + 1, "S");
}
for (const r of [0, 1]) { RAILS.put(TRACK_W - 2, r, "O"); RAILS.put(TRACK_W - 1, r, "B"); }
for (let c = 3; c + 4 < TRACK_W; c += 11) {
  for (let k = 0; k < 4; k++) TRESTLES.put(c + k, 4, "N");
  for (const r of [5, 6, 7]) { TRESTLES.put(c, r, "n"); TRESTLES.put(c + 3, r, "n"); }
  TRESTLES.put(c + 1, 5, "N"); TRESTLES.put(c + 2, 6, "N");
}

// The tunnel: a plum arch over the track, its mouth (at the start's end) dark and fanged, the far end
// open where the rails come out, and a skull on a board over the mouth.
const TUN_W = 22, TUN_H = 24, ARCH = 6;                  // ARCH: the row its top is at, under the sign
const TUN_AT = 28;                                       // the track's column it starts at
const archTop = (c: number) => ARCH + Math.round(9 * (1 - Math.sqrt(1 - ((c - 10.5) / 11.5) ** 2)));
const MOUTH = { from: 3, to: 10, top: 12 };              // its columns, and its top row in the middle
const TUNNEL = grid(TUN_W, TUN_H);
for (let c = 0; c < TUN_W; c++) {
  const top = archTop(c);
  TUNNEL.put(c, top, "q");
  for (let r = top + 1; r < TUN_H; r++) TUNNEL.put(c, r, "P");
}
for (let c = MOUTH.from; c <= MOUTH.to; c++) {
  const m = (c - (MOUTH.from + MOUTH.to) / 2) / ((MOUTH.to - MOUTH.from) / 2 + 0.5);
  const top = MOUTH.top + Math.round(3 * (1 - Math.sqrt(1 - m * m)));
  TUNNEL.put(c, top - 1, "q");
  for (let r = top; r < TUN_H; r++) TUNNEL.put(c, r, "K");
  if ((c - MOUTH.from) % 2 === 0) TUNNEL.put(c, top, "T");               // the teeth along its top
  if ((c - MOUTH.from) % 4 === 2) TUNNEL.put(c, top + 1, "T");           // and a fang or two
}
for (let r = TUN_H - 6; r < TUN_H; r++) for (const c of [TUN_W - 2, TUN_W - 1]) TUNNEL.put(c, r, "K");
export const SIGN_TOP = TUN_H * PX;                      // the top of the skull sign, px up
const SIGN_U = (TUN_AT + 6.5) * PX;                      // and its middle, along the track
const SIGN = ["NNNNNNNNN", "NnnTTTnnN", "NnTKTKTnN", "NnnTTTnnN", "NNNNNNNNN"];
SIGN.forEach((row, r) => [...row].forEach((ch, k) => TUNNEL.put(2 + k, r, ch)));
for (const c of [3, 9]) for (let r = SIGN.length; TUNNEL.at(c, r) === "."; r++) TUNNEL.put(c, r, "n");

// The lamp on its post. Its light's a steady glow round it (halloween-ghosttrain.css).
const LAMP = [".nnn.", "nYYYn", "nYYYn", ".nnn.", ...Array<string>(11).fill("..N.."), ".nNn."];

// The cart, and the pumpkin-head sitting in it (its head and shoulders: the cart hides the rest).
const CART = ["OOOOOOOOOO", "OBBBBBBBBO", "OBBBBBBBBO", ".gg....gg."];
const RIDER = JACK.frames[0].slice(0, 9);
const CART_W = CART[0].length * PX;

const TRESTLE_ROWS = TRESTLES.rows(), RAIL_ROWS = RAILS.rows(), TUNNEL_ROWS = TUNNEL.rows();

// What each carries in, and out again: a trestle, a length of rail, a piece of the tunnel, the lamp.
const CARRIED = [["N..N", "NNNN", "N..N"], ["RRRRRRRR", "SS..SS.."], ["qqqqqq", "PPPPPP", "PKKKKP"], ["nYn", ".N.", ".N."]];

// ---------- Who's who ----------
const look = (name: string): Look => SPOOKS.looks.find((l) => l.name === name) ?? JACK;
const GHOST = look("ghost");
const CREW = [JACK, GHOST, look("bones"), look("witch")] as const;   // 0 rides, 1 haunts the tunnel, 2 and 3 watch
const SPOOKS_HERE = [0, 1, 2, 3] as const;
const PART = [1, 3, 0, 2];       // the part each puts up and takes down: the rails, the lamp, the trestles, the tunnel

// ---------- Where it goes ----------
const SPAN = 374;                // px of clear heap it takes: from the queue behind the lamp to the stop at the track's end
const BACK = 134;                // px of that behind the track's start
// Where each waits, along the track (u): a body's width apart, so none stands in front of another, and
// the one with farthest to walk to put its part in at the front.
const queue = (e: number) => [-92, -120, -64, -36][e];
const LAMP_U = -12;                                              // where the lamp's post stands
const WORK = [60, 30, (TUN_AT + TUN_W / 2) * PX, LAMP_U + 6];    // where each part's put in: trestles, rails, tunnel, lamp
const TUN_MID = (TUN_AT + TUN_W / 2) * PX;
const MOUTH_U = (TUN_AT + (MOUTH.from + MOUTH.to + 1) / 2) * PX; // the middle of the tunnel's mouth
const START = 18, END = TRACK_W * PX - 6 - CART_W / 2;          // where the cart's middle waits, and where it stops
// Where each stands to watch, a body's width apart too (the ghost's in the tunnel; the one at the front
// of the queue sees well enough from there).
const WATCH = [START - 22, TUN_MID, 48, queue(3)];
const GHOST_OUT = MOUTH_U - 30;                                  // where the ghost stands once it's out: clear of the skull sign over the mouth
const SPEED = 150;                                               // px a second they march at

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; level: number }

// Where the track goes: its start (x0 px), which way it points (towards the window's middle), where
// the spooks come from and go to, and how long that takes them; and the stretch it takes (its middle,
// px), and how deep the heap's left there once it's levelled. null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 8 }, rand);
  if (c == null) return null;
  const cols = stage.drift.slice(Math.max(0, Math.floor((c - SPAN / 2) / PX)), Math.ceil((c + SPAN / 2) / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms(queue(3)))), exit: Math.min(4500, Math.max(1500, ms(WORK[1]))), mid: c, level };
}

// ---------- The scene, in ms ----------
// Times are from when the spooks reach their places (the march before is `lead`, and may be long or short).
const STEP = 1400;                               // each puts one part up: walks over, hammers, walks back
const PARTS = 4;
export const RUNS = PARTS * STEP + 1800;         // the first run
const RUN = 6200, RUN_COUNT = 3;                 // each: off it goes, through and out, a pause, and back
const FWD = 2800, PAUSE = 500, BACK_MS = 2200;   // the start of a run is 400 in; it stops at the buffer, well clear of the tunnel, before coming back
export const POP = 700, POP_MS = 900;            // the ghost's out of the mouth this far into the ride forward, for this long
const JUMP = 800, JUMP_MS = 450;                 // and the rider jumps
export const OUT = RUNS + RUN_COUNT * RUN;       // the rider climbs out; the ghost comes out of the tunnel
const CHEER = OUT + 900, CARRY = CHEER + 2000;   // they cheer, then take it down
const TAKE = 700;                                // between one part coming down and the next
export const GHOST_TRAIN_MS = 5000 + CARRY + (PARTS - 1) * TAKE + 400 + 4500 + 300;

// Which parts are up at a time (ms from when the spooks are in place): up one by one, the trestles first,
// and down again the other way, the lamp first.
export function standing(t: number) {
  const up = (k: number) => t >= k * STEP + 700, down = (k: number) => t < CARRY + TAKE * (PARTS - 1 - k);
  return { trestles: up(0) && down(0), rails: up(1) && down(1), tunnel: up(2) && down(2), lamp: up(3) && down(3) };
}

const smooth = (p: number) => (p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2);
const runAt = (r: number) => RUNS + r * RUN + 400;   // when run r's cart sets off

// Where the cart's middle is along the track: waiting at the start, then on each run through the
// tunnel to the stop and back.
export function cartAt(t: number): number {
  for (let r = 0; r < RUN_COUNT; r++) {
    const go = runAt(r);
    if (t < go) break;
    if (t < go + FWD) return lerp(START, END, smooth(share(t, go, FWD)));
    if (t < go + FWD + PAUSE) return END;
    if (t < go + FWD + PAUSE + BACK_MS) return lerp(END, START, smooth(share(t, go + FWD + PAUSE, BACK_MS)));
  }
  return START;
}

// Whether the ghost's out of the mouth at t, and which run's it is; and how high the rider's jumped (px).
export const popping = (t: number) => [0, 1, 2].find((r) => t >= runAt(r) + POP && t < runAt(r) + POP + POP_MS) ?? null;
export function jumped(t: number): number {
  const r = [0, 1, 2].find((k) => t >= runAt(k) + JUMP && t < runAt(k) + JUMP + JUMP_MS);
  return r == null ? 0 : Math.round(14 * Math.sin(Math.PI * share(t, runAt(r) + JUMP, JUMP_MS)));
}

// ---------- What each spook does ----------
type Act = "walk" | "stand" | "hammer" | "ride" | "hide" | "cheer";
// Where a spook is from `t`, until the next key (`u` is got to by then), and what it's doing: what it
// carries, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; act: Act; carry?: boolean; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [], k = PART[e], s = k * STEP;
  const at = (t: number, u: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, act, ...more });
  at(-go.lead + 250 * k, go.uEdge, "walk", { carry: true });
  at(250 * k, queue(e), "stand", { carry: true });
  at(s, queue(e), "walk", { carry: true });
  at(s + 700, WORK[k], "hammer");
  at(s + 1500, WORK[k], "walk");
  if (e === 1) {                                    // straight into the tunnel to wait, then out of its mouth
    at(s + 2600, TUN_MID, "hide");
    at(OUT + 200, TUN_MID, "walk");
    at(OUT + 800, GHOST_OUT, "stand", { face: -1 });
  } else at(s + 2200, queue(e), "stand");
  if (e === 0) {                                    // into the cart, for all three runs
    at(RUNS - 1200, queue(e), "walk");
    at(RUNS - 300, START, "ride");
    at(OUT, START, "walk");
    at(OUT + 500, WATCH[0], "stand", { face: 1 });
  } else if (e > 1) {
    if (WATCH[e] !== queue(e)) at(RUNS - 1500, queue(e), "walk");
    at(RUNS - 500, WATCH[e], "stand", { face: 1 });
  }
  // Cheering where they are; then over to take their part down, and away with it.
  const spot = e === 1 ? GHOST_OUT : WATCH[e];
  at(CHEER, spot, "cheer");
  at(CHEER + 1500, spot, "walk");
  const took = CARRY + TAKE * (PARTS - 1 - k);
  at(took - 300, WORK[k], "hammer");
  at(took, WORK[k], "stand", { carry: true });
  at(took + 400, WORK[k], "walk", { carry: true });
  at(took + 400 + go.exit, go.uEdge, "walk", { carry: true });
  return out;
}

export interface Pose { u: number; act: Act; p: number; face: 1 | -1; carry: boolean }

// Where a spook is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), act: a.act, p, face: a.face ?? (b.u < a.u ? -1 : 1), carry: !!a.carry };
}

// ---------- What's said ----------
const SAYS = {
  build: [[400, 2, "Mind your toes."], [2000, 0, "Is it straight?"], [3600, 3, "Spookier. Good."], [5000, 1, "I'll be inside."]] as const,
  boo: [["Boo!", "BOO!"], ["Wooooo!", "Boo, again!"], ["Surprise!", "Boo! Still me."]],
  eek: [["Eek!", "Aaah!"], ["Not again!", "Eep!"], ["I knew. Eek!", "Aaaah! Ha!"]],
  after: ["Again!", "Once more!", "Okay. I'm done."],
};

// ---------- Drawing ----------
export function GhostTrainScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + CARRY + (PARTS - 1) * TAKE + 400 + exit + 300;
  // The stretch is levelled as they get there, so the track lies square on it; then it's theirs till the end.
  useCues(t, [[lead, () => doing.dig(go.mid, SPAN / 2, go.level)], [endAt, () => doing.done()]]);
  const [plan] = useState(() => ({
    keys: SPOOKS_HERE.map((e) => keys(e, go)),
    boo: SAYS.boo.map((lines) => pick(rand, lines)),
    eek: SAYS.eek.map((lines) => pick(rand, lines)),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  // What the track stands on: the heap's top at its start as it was levelled, whatever lands on it after.
  const base = stage.surface(x0) - (depthAt(stage, x0) - go.level) * PX;
  const up = standing(tau);
  const poses = SPOOKS_HERE.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const part = (on: boolean, rows: readonly string[], left: number, className = "") =>
    on && <Pixels className={`gt-part ${className}`} style={{ left }} rows={rows} paint={PAINT} />;

  // The cart, on the rails while they're down, with the pumpkin-head in it while it rides.
  const cartU = cartAt(tau), cartY = base + RAIL, riding = poses[0].act === "ride";
  const cart = up.rails && (
    <div className="gt-cart" style={placed(xOf(cartU), cartY)}>
      <div className="gt-flip" style={{ transform: `scaleX(${dir})` }}>
        {riding && <Pixels className="gt-rider" style={{ bottom: 6 + jumped(tau) }} rows={RIDER} paint={JACK.paint} />}
        <Pixels className="gt-car" rows={CART} paint={PAINT} />
      </div>
    </div>
  );

  // The spooks not in the cart or the tunnel.
  const walkers = SPOOKS_HERE.map((e) => {
    const po = poses[e];
    if (po.act === "ride" || po.act === "hide") return null;
    const moving = po.act === "walk";
    const hop = po.act === "hammer" ? Math.floor(tau / 480) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : undefined;
    return (
      <Visitor key={e} x={xOf(po.u)} y={ground(po.u)} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0} hop={hop} look={CREW[e]}>
        {po.carry && <Pixels className="gt-carry" rows={CARRIED[PART[e]]} paint={PAINT} />}
      </Visitor>
    );
  });

  // The ghost, out of the tunnel's mouth for a moment on each run.
  const run = popping(tau);
  const boo = run != null && up.tunnel && (
    <Visitor key={`boo${run}`} x={xOf(MOUTH_U)} y={base + 9} faces={(-dir) as 1 | -1} className="gt-boo" look={GHOST} />
  );

  // What's said, over whoever says it (the rider's over the cart).
  const lines: (readonly [number, number, string])[] = [
    ...SAYS.build.map(([at, who, text]) => [at, who, text] as const),
    [RUNS - 1500, 3, "All aboard!"],
    ...[0, 1, 2].flatMap((r) => [[runAt(r) + POP, 1, plan.boo[r]], [runAt(r) + 2100, 0, plan.eek[r]], [runAt(r) + FWD + PAUSE + BACK_MS, 0, SAYS.after[r]]] as const),
    [OUT + 900, 1, "Got you every time."], [OUT + 2300, 0, "I knew. Mostly."], [CARRY - 400, 3, "Pack it up."],
  ];
  const say = [...lines].reverse().find(([from]) => tau >= from && tau < from + 1500);
  let bubble: ReactNode = null;
  if (say) {
    const [, e, text] = say, po = poses[e];
    // (Kept off the skull sign over the mouth: the ghost's over it while it pops out, and the rest
    // opening away from it, back towards the start or on past the tunnel.)
    const off = (u: number) => ((u < SIGN_U) === (dir > 0) ? "left" : "right") as "left" | "right";
    bubble = e === 1 && run != null ? <Bubble x={xOf(MOUTH_U)} y={base + SIGN_TOP + 3} text={text} />
      : e === 0 && po.act === "ride" ? <Bubble x={xOf(cartU)} y={cartY + 40 + jumped(tau)} text={text} towards={off(cartU)} />
      : po.act === "hide" ? null
      : <Bubble x={xOf(po.u)} y={ground(po.u) + 41} text={text} towards={off(po.u)} />;
  }

  return (
    <div className="gt-scene" aria-hidden="true">
      <div className="gt-run" style={placed(x0, base)}>
        <div className="gt-flip" style={{ transform: `scaleX(${dir})` }}>
          {part(up.lamp, LAMP, LAMP_U - 6, "gt-lamp")}
          {up.lamp && <i className="gt-glow" style={{ left: LAMP_U }} />}
          {part(up.trestles, TRESTLE_ROWS, 0)}
          {part(up.rails, RAIL_ROWS, 0, "gt-rails")}
        </div>
      </div>
      {cart}
      {walkers}
      <div className="gt-run" style={placed(x0, base)}>
        <div className="gt-flip" style={{ transform: `scaleX(${dir})` }}>
          {part(up.tunnel, TUNNEL_ROWS, TUN_AT * PX, "gt-tunnel")}
        </div>
      </div>
      {boo}
      {bubble}
    </div>
  );
}

export const GHOST_TRAIN: Activity = {
  name: "ghost-train",
  ms: GHOST_TRAIN_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (no room for it after all: it's over at once)
    return at ? <GhostTrainScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
