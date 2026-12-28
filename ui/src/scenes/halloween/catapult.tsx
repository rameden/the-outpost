// The pumpkin catapult: five spooks march in with timber, a counterweight and a basket of pumpkins,
// level a stretch of the heap and put up a wooden trebuchet on it: a base, an A-frame, a long throwing
// arm on a pivot, a grey box of a counterweight on its short end. Three times one of them winds the arm
// down, the count puts a pumpkin in, and it's let go: the arm swings up and flings the pumpkin in a high
// arc into the sweets a way off, where it splats in a burst of orange bits and the heap there gets a
// little bigger. A cheer, then they take the catapult apart and carry it off. Only for looks: it takes
// no clicks (scenes/Ground.tsx shows and stops it). Nothing in it flickers (halloween/pack.ts).
//
// Everything is worked out in `u`: px along the throw from the back of the trebuchet's base towards
// where the pumpkins land (the throw points at the window's middle, so u runs left to right or right
// to left), and `h`: px up from the heap. Each spook has a list of keys (where it is at set times, and
// what it's doing from there), and the scene is drawn from them by the scenes' clock.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SPOOKS } from "../../visitors/spooks.ts";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { depthAt, lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- The drawings ----------
const PAINT = { N: "#8a5a33", n: "#6b4426", K: "#2a1608", G: "#8e939c", g: "#5f646d", O: "#f08a1c", o: "#c96a12", S: "#4c8a3c", B: "#a87a3c", b: "#7a5426" };
const BASE_W = 24, FRAME_H = 24;                    // drift pixels: the trebuchet's footprint and height
const PIVOT = { u: 12 * PX, h: (FRAME_H - 2.5) * PX }; // where the arm turns, px
const LONG = 22 * PX, SHORT = 8 * PX;               // the arm either side of the pivot, px

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The base: a beam on two little wheels.
const BASE = grid(BASE_W, FRAME_H);
for (let c = 0; c < BASE_W; c++) { BASE.put(c, FRAME_H - 4, "N"); BASE.put(c, FRAME_H - 3, "n"); }
for (const c of [3, 19]) for (const [dc, dr] of [[0, 2], [1, 2], [0, 1], [1, 1]]) BASE.put(c + dc, FRAME_H - 3 + dr, dr === 2 ? "K" : "b");
// The A-frame: two legs leaning in to the pivot, a crossbar, and the pin at the top.
const FRAME = grid(BASE_W, FRAME_H);
for (let r = 2; r < FRAME_H - 4; r++) {
  const k = (r - 2) / (FRAME_H - 7);
  const left = Math.round(lerp(11, 4, k)), right = Math.round(lerp(12, 19, k));
  FRAME.put(left, r, "N"); FRAME.put(left + 1, r, "n"); FRAME.put(right, r, "n"); FRAME.put(right - 1, r, "N");
}
for (let c = 7; c < 17; c++) FRAME.put(c, 12, "n");
FRAME.put(11, 1, "K"); FRAME.put(12, 1, "K");
const BASE_ROWS = BASE.rows(), FRAME_ROWS = FRAME.rows();
// The arm, lying flat (long end to the back), the pivot `LONG` px from its back end; a sling at the end.
const ARM = ["K" + "N".repeat(29), "K" + "n".repeat(29)];
// The counterweight: a grey box on a strap, long enough that it sits just over the base while the arm hangs.
const WEIGHT = ["..KK..", "..KK..", "..KK..", "..KK..", "GGGGGG", "GGGGGG", "GgGGgG", "GGGGGG", "gggggg"];
// A pumpkin; a basket of them (up to three left); a plank and a box to carry.
const PUMPKIN = ["..S..", ".OOO.", "OOOOO", ".ooo."];
function basket(left: number) {
  const g = grid(12, 8);
  for (const [c, r] of [[1, 3], [7, 3], [4, 2]].slice(0, left)) { g.put(c + 1, r, "S"); for (let i = 0; i < 3; i++) g.put(c + i, r + 1, i === 2 ? "o" : "O"); }
  ["BBBBBBBBBBBB", ".BbBbBbBbBB.", "..BBBBBBBB.."].forEach((row, i) => [...row].forEach((ch, c) => g.put(c, 5 + i, ch)));
  return g.rows();
}
const BASKETS = [0, 1, 2, 3].map(basket);           // by how many are left in it
const PLANK = ["NNNNNNNN", "nnnnnnnn"];
const BOX = ["GGGG", "GgGG", "gggg"];

// ---------- Where it goes ----------
const SPAN = 420;    // px of the heap it takes: from where the spooks wait behind it to just past where the pumpkins land
const BACK = 140;    // px of that behind the base (where three of them wait)
const TARGET = 240;  // where the pumpkins land (u)
const SPOOKS5 = [0, 1, 2, 3, 4] as const;
// Where each waits, a body's width or more apart so each one reads: three behind it (the count by its
// basket) and two in front, out of the arm's way and short of where the pumpkins come down.
const queue = (e: number) => [-90, 104, 136, -122, -60][e];
const BASKET = -30;                                         // where the basket's put down (its middle)
const WORK = [36, 30, 42, 60, BASKET];                      // where each puts its part: the base, the frame, the arm, the weight, the basket
const WIND = -14;                                           // where the winder stands to pull the arm down
const SPEED = 140;                                          // px a second they march at

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; reach: number; level: number }

// Where the catapult goes: the back of its base (x0 px), which way it throws (towards the window's
// middle), where the spooks come from and go to, and how long that takes them; and the stretch it
// stands on (its middle and half its width, px) and how deep the heap's left there once it's levelled. null when there's
// no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 8 }, rand);
  if (c == null) return null;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  // (Levelled from just behind the basket to just past the base.)
  const lo = Math.min(x0 - dir * 70, x0 + dir * (BASE_W * PX + 10)), hi = Math.max(x0 - dir * 70, x0 + dir * (BASE_W * PX + 10));
  const cols = stage.drift.slice(Math.max(0, Math.floor(lo / PX)), Math.ceil(hi / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0;
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms(queue(0)))), exit: Math.min(4500, Math.max(1500, ms(WORK[0]))), mid: (lo + hi) / 2, reach: (hi - lo) / 2, level };
}

// ---------- The scene, in ms ----------
// Times are from when the spooks reach their places (the march before is `lead`, and may be long or short).
const STEP_MS = 80;                             // the scene's drawn in steps of this
const STEP = 1400;                              // each spook puts one part up: it walks over, hammers, walks back
export const THROWS = 4 * STEP + 1600;          // the basket's down: the first throw starts
export const THROW = 6400;                      // one throw, from winding to the splat and a word on it
const WINDING = 500, WOUND = 1700;              // the arm's pulled down over these
const LOADED = 2700;                            // the pumpkin's in the sling
export const LET_GO = 3600, SWING = 350;        // and the arm's let go, and swings up and over
const FLIGHT = 1500;                            // the pumpkin's time in the air
export const SPLAT = LET_GO + SWING + FLIGHT;   // it lands, from the throw's start
const SETTLE = 700;                             // the arm swinging back to hang
export const CHEER = THROWS + 3 * THROW + 1200;  // (after the last word on the last throw)
const CARRY = CHEER + 2400;                     // they take it down
const TAKE = 600;                               // between one of them taking a part and the next
export const CATAPULT_MS = 5000 + CARRY + 4 * TAKE + 400 + 4500 + 300;
const ORDER = [3, 2, 1, 0, 4];                  // who takes its part away when: the weight, the arm, the frame, the base, the basket
export const throwAt = (k: number) => THROWS + k * THROW;

// Which parts are up at a time (ms from when the spooks are in place): up one by one, and down again
// the other way round.
export function standing(t: number) {
  const up = (e: number) => t >= e * STEP + 700, down = (e: number) => t < CARRY + TAKE * ORDER.indexOf(e);
  return { base: up(0) && down(0), frame: up(1) && down(1), arm: up(2) && down(2), weight: up(3) && down(3), basket: up(4) && down(4) };
}

// ---------- The arm ----------
const HANG = 75, DOWN = -50, OVER = 115;        // degrees clockwise from flat (long end to the back): hanging, wound, at the top of the swing
const easeIn = (p: number) => p * p, easeOut = (p: number) => 1 - (1 - p) ** 2;

// The arm's angle at `t`: hanging, then for each throw pulled down, held, let go up and over, and back to hang.
export function armAt(t: number): number {
  for (let k = 2; k >= 0; k--) {
    const T = throwAt(k);
    if (t < T) continue;
    const s = t - T;
    if (s < WINDING) return HANG;
    if (s < WOUND) return lerp(HANG, DOWN, easeOut(share(s, WINDING, WOUND - WINDING)));
    if (s < LET_GO) return DOWN;
    if (s < LET_GO + SWING) return lerp(DOWN, OVER, easeIn(share(s, LET_GO, SWING)));
    return lerp(OVER, HANG, easeOut(share(s, LET_GO + SWING, SETTLE)));
  }
  return HANG;
}
// Where the arm's long end is (the sling) and its short end (where the weight hangs) at angle `deg`, px.
export function ends(deg: number) {
  const a = (deg * Math.PI) / 180;
  return {
    sling: { u: PIVOT.u - LONG * Math.cos(a), h: PIVOT.h + LONG * Math.sin(a) },
    weight: { u: PIVOT.u + SHORT * Math.cos(a), h: PIVOT.h - SHORT * Math.sin(a) },
  };
}

// ---------- What each spook does ----------
type Act = "walk" | "stand" | "hammer" | "pull" | "cheer";
type Carry = "plank" | "box" | "basket" | "pumpkin";
const CARRIES: readonly Carry[] = ["plank", "plank", "plank", "box", "basket"];
// Where a spook is from `t`, until the next key (`u` is got to by then), and what it's doing: what's
// in its hands, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; act: Act; carry?: Carry; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [], s = e * STEP, mine = CARRIES[e], home = queue(e);
  const at = (t: number, u: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, act, ...more });
  at(-go.lead + 250 * e, go.uEdge, "walk", { carry: mine });
  at(250 * e, home, "stand", { carry: mine });
  at(s, home, "walk", { carry: mine });
  at(s + 700, WORK[e], "hammer");
  at(s + 1500, WORK[e], "walk");
  at(s + 2100, home, "stand", { face: 1 });
  for (let k = 0; k < 3; k++) {
    const T = throwAt(k);
    if (e === k) {               // its turn to wind the arm down
      const walk = Math.round((Math.abs(home - WIND) / SPEED) * 1000); // over there and back as it marches, so the farther ones set off sooner
      at(T + WINDING - walk, home, "walk");
      at(T + WINDING, WIND, "pull", { face: 1 });
      at(T + WOUND, WIND, "walk");
      at(T + WOUND + walk, home, "stand", { face: 1 });
    }
    if (e === 4) {               // the count fetches a pumpkin from the basket and puts it in the sling
      const sling = ends(DOWN).sling.u - 8;
      at(T + WOUND, home, "walk", { carry: "pumpkin" });
      at(T + LOADED - 300, sling, "hammer");
      at(T + LOADED, sling, "walk");
      at(T + LOADED + 600, home, "stand", { face: 1 });
    }
  }
  // A cheer where they stand; then over to take a part down, and away with it.
  const j = ORDER.indexOf(e), part = WORK[e], took = CARRY + TAKE * j;
  at(CHEER, home, "cheer");
  at(CHEER + 1600, home, "walk");
  at(took - 300, part, "hammer");
  at(took, part, "stand", { carry: mine });
  at(took + 400, part, "walk", { carry: mine });
  at(took + 400 + go.exit, go.uEdge, "walk", { carry: mine });
  return out;
}

export interface Pose { u: number; act: Act; face: 1 | -1; carry?: Carry }

// Where a spook is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), act: a.act, face: a.face ?? (b.u < a.u ? -1 : 1), carry: a.carry };
}

// ---------- What's said ----------
const SAYS = {
  build: [[300, 0, "Right. Siege engine."], [2900, 2, "Which end's the pointy end?"], [5300, 3, "Counterweight's on!"]] as const,
  go: [["Three… two… one…", "Ready… aim…"], ["Mind your heads!", "Fire away!"], ["Last one! Make it count.", "One more for luck!"]],
  hit: [["Splat!", "Right in the sweets!"], ["Bullseye!", "Ten points!"], ["Pumpkin pie!", "What a mess. Lovely."]],
  cheer: [[CHEER + 100, 4, "Best siege ever."], [CHEER + 1000, 1, "Same time next year?"]] as const,
};

// ---------- Drawing ----------
// The arm's pivot, turned to `deg`: what's in it goes round with the arm (halloween-catapult.css eases
// the turn from step to step). `at`: how far along the arm from the pivot (towards the short end) a
// thing hangs that goes round with it but stays upright: the weight, and the pumpkin in the sling.
function Pivot({ deg, at, children }: { deg: number; at?: number; children: ReactNode }) {
  return (
    <div className="cat-pivot" style={{ left: PIVOT.u, bottom: PIVOT.h, transform: `rotate(${deg}deg)` }}>
      {at == null ? children : <div className="cat-pivot" style={{ left: at, bottom: 0, transform: `rotate(${-deg}deg)` }}>{children}</div>}
    </div>
  );
}

// What a spook carries, held up in front of it (the basket full on the way in, empty on the way out).
function Held({ carry, full }: { carry: Carry; full: boolean }) {
  const rows = carry === "pumpkin" ? PUMPKIN : carry === "box" ? BOX : carry === "basket" ? BASKETS[full ? 3 : 0] : PLANK;
  return <Pixels className="cat-carry" style={{ left: (-rows[0].length * PX) / 2 }} rows={rows} paint={PAINT} />;
}

export function CatapultScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock(STEP_MS);
  const { x0, dir, lead, exit } = go;
  const endAt = lead + CARRY + 4 * TAKE + 400 + exit + 300;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  // Where a spook's feet go: on the highest of the heap under them (so none sinks into a lump), and a
  // ghost a little over it, as ghosts float. Under where it's drawn, which is on a whole px (placed,
  // bits.tsx): worked out from the part of a pixel it's at between steps, the heap under it could be
  // the column before the one it's drawn over, and at the edge of the levelled stretch that's lower.
  const feet = (u: number, e: number) => Math.max(...[-6, 0, 6].map((dx) => stage.surface(Math.round(xOf(u)) + dx))) + (SPOOKS.looks[e].floats ? 3 : 0);
  // The stretch it stands on is levelled as they get there; each pumpkin heaps the sweets up a little where it lands.
  useCues(t, [
    [lead, () => doing.dig(go.mid, go.reach, go.level)],
    ...[0, 1, 2].map((k) => [lead + throwAt(k) + SPLAT, () => doing.pile(xOf(TARGET), 9, 1)] as const),
    [endAt, () => doing.done()],
  ]);
  const [plan] = useState(() => ({
    keys: SPOOKS5.map((e) => keys(e, go)),
    go: SAYS.go.map((lines) => pick(rand, lines)),
    hit: SAYS.hit.map((lines) => pick(rand, lines)),
  }));
  const tau = t - lead;
  // What it stands on: the heap's top there as it was levelled, whatever lands on it after (so a pumpkin
  // landing doesn't lift the whole catapult).
  const mid = xOf(BASE_W * PX / 2), base = stage.surface(mid) - (depthAt(stage, mid) - go.level) * PX;
  const up = standing(tau);
  const poses = SPOOKS5.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const deg = armAt(tau);

  // The throw going on (or the last), and how far into it.
  const k = [2, 1, 0].find((n) => tau >= throwAt(n)) ?? -1, s = k < 0 ? -1 : tau - throwAt(k);
  const inSling = k >= 0 && s >= LOADED && s < LET_GO + SWING;
  const thrown = k < 0 ? 0 : k + (s >= LET_GO + SWING ? 1 : 0);   // pumpkins flung so far
  const left = 3 - thrown - (k >= 0 && s >= WOUND && s < LET_GO + SWING ? 1 : 0);  // and in the basket (not the one carried or loaded)
  // The pumpkin leaves the sling where it was last drawn there: at the step before the swing was over.
  const flung = lead + throwAt(Math.max(0, k)) + LET_GO + SWING, from = ends(armAt((Math.ceil(flung / STEP_MS) - 1) * STEP_MS - lead)).sling;

  const walkers = SPOOKS5.map((e) => {
    const po = poses[e];
    const moving = po.act === "walk";
    const hop = po.act === "hammer" ? Math.floor(tau / 480) : po.act === "pull" ? Math.floor(tau / 600) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : undefined;
    return (
      <Visitor key={e} x={xOf(po.u)} y={feet(po.u, e)} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0} hop={hop} look={SPOOKS.looks[e]} className={`cat-${SPOOKS.looks[e].name}`}>
        {po.carry && <Held carry={po.carry} full={tau < THROWS} />}
      </Visitor>
    );
  });

  const lines: (readonly [number, number, string])[] = [
    ...SAYS.build,
    ...[0, 1, 2].flatMap((n) => [[throwAt(n) + LET_GO - 1100, n, plan.go[n]], [throwAt(n) + SPLAT + 150, [3, 1, 2][n], plan.hit[n]]] as const),
    ...SAYS.cheer,
  ];
  const say = lines.find(([at]) => tau >= at && tau < at + 1700);
  let bubble: ReactNode = null;
  if (say) { const po = poses[say[1]]; bubble = <Bubble x={xOf(po.u)} y={feet(po.u, say[1]) + 41} text={say[2]} />; }

  const landX = xOf(TARGET), landY = ground(TARGET);
  return (
    <div className="cat-scene" aria-hidden="true">
      <div className="cat-rig" style={placed(x0, base)}>
        <div className="cat-flip" style={{ transform: `scaleX(${dir})` }}>
          {up.weight && <Pivot deg={deg} at={SHORT}><Pixels className="cat-part cat-weight" style={{ left: -9, bottom: -WEIGHT.length * PX }} rows={WEIGHT} paint={PAINT} /></Pivot>}
          {up.arm && <Pivot deg={deg}><Pixels className="cat-arm" style={{ left: -LONG, bottom: -PX }} rows={ARM} paint={PAINT} /></Pivot>}
          {up.frame && <Pixels className="cat-part" rows={FRAME_ROWS} paint={PAINT} />}
          {up.base && <Pixels className="cat-part" rows={BASE_ROWS} paint={PAINT} />}
          {inSling && <Pivot deg={deg} at={-LONG}><Pixels className="cat-part cat-loaded" style={{ left: -7, bottom: -4 }} rows={PUMPKIN} paint={PAINT} /></Pivot>}
          {up.basket && <Pixels className="cat-part cat-basket" style={{ left: BASKET - 18 }} rows={BASKETS[left]} paint={PAINT} />}
        </div>
      </div>
      {k >= 0 && s >= LET_GO + SWING && s < SPLAT && (
        <Lob key={`lob${k}`} className="cat-lob" from={[xOf(from.u), base + from.h]} to={[landX, landY]} ms={FLIGHT} peak={70}>
          <Pixels className="cat-flying" rows={PUMPKIN} paint={PAINT} />
        </Lob>
      )}
      {k >= 0 && s >= SPLAT && s < SPLAT + 900 && <b key={`splat${k}`} className="cat-splat" style={placed(landX, landY)} />}
      {walkers}
      {bubble}
    </div>
  );
}

export const CATAPULT: Activity = {
  name: "catapult",
  ms: CATAPULT_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (no room for it after all: it's over at once)
    return at ? <CatapultScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
