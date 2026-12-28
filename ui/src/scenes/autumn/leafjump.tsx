// The leaf-pile jump: the squirrel and the hedgehog rake a big pile of leaves together while the
// scarecrow puts up a tall ladder platform beside it, with a plank out over the pile. They take turns
// to climb up and jump off into the pile; the leaves burst out of it each time, and they rake it back
// up between jumps. For the finale all three climb up and jump at once. Then they rake the pile back
// out flat, take the platform down and carry it off. Only for looks: it takes no clicks (scenes/Ground.tsx
// shows and stops it).
//
// The big pile is drawn by the scene, not heaped in the drift: the leaves it's raked from are the ones
// lying about, and they're spread back where they were before the critters go, so the ground's left as
// it was found.
//
// Everything is worked out in `u`: px along from the foot of the platform's ladder towards the pile
// (it points at the window's middle, so u runs left to right or right to left), and `h`: px up from the
// ground there. Each critter has a list of keys (where it is at set times, and what it's doing from
// there), and the scene is drawn from them by the scenes' clock, as the toboggan run is.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CRITTERS } from "../../visitors/critters.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- The drawings ----------
// Wood, its shade, the pennant; the pile's body, its bright top, and the leaves' four colours flecked
// through it (the ones that fall, styles/decorations.css).
const PAINT = {
  N: "#8a5a33", n: "#6b4426", R: "#c8402f", T: "#5a3a1e",
  B: "var(--leaves-body)", L: "var(--leaves-rim)",
  "1": "var(--decor-bit-1)", "2": "var(--decor-bit-2)", "3": "var(--decor-bit-3)", "4": "var(--decor-bit-4)",
};
const TOWER_W = 13, TOWER_H = 30;              // drift pixels: the platform, its plank out over the pile
const DECK_ROW = 6;                            // the deck's top row
export const DECK = (TOWER_H - DECK_ROW) * PX; // where they stand on it, px up

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The platform in three goes: the ladder and its legs (with braces), the deck and the plank out over
// the pile, and the rail at the back with a pennant on it.
const LEGS = grid(TOWER_W, TOWER_H), DECK_PART = grid(TOWER_W, TOWER_H), RAIL = grid(TOWER_W, TOWER_H);
for (let r = DECK_ROW + 2; r < TOWER_H; r++) {
  LEGS.put(0, r, "N"); LEGS.put(3, r, "n"); LEGS.put(7, r, "N"); LEGS.put(8, r, "n");
  if ((r - DECK_ROW) % 3 === 0) { LEGS.put(1, r, "n"); LEGS.put(2, r, "n"); }   // the ladder's rungs
}
for (let top = DECK_ROW + 3; top + 4 <= TOWER_H; top += 7) for (let k = 0; k < 4; k++) { LEGS.put(4 + k, top + k, "n"); LEGS.put(7 - k, top + k + 3, "n"); }
for (let c = 0; c < TOWER_W; c++) { DECK_PART.put(c, DECK_ROW, "N"); DECK_PART.put(c, DECK_ROW + 1, c < 9 ? "n" : "."); }
DECK_PART.put(TOWER_W - 1, DECK_ROW - 1, "n");                                      // a lip at the plank's end
for (let r = 1; r < DECK_ROW; r++) { RAIL.put(0, r, "n"); RAIL.put(4, r, "n"); }
for (let c = 0; c <= 4; c++) RAIL.put(c, 2, "N");
RAIL.put(0, 0, "n"); RAIL.put(1, 0, "R"); RAIL.put(2, 0, "R"); RAIL.put(3, 0, "R"); RAIL.put(1, 1, "R");
const PARTS = { legs: LEGS.rows(), deck: DECK_PART.rows(), rail: RAIL.rows() }; // (made once: they're drawn at every step)

// The pile: PILE_W drift pixels wide and up to PILE_ROWS high when it's all raked up, rounded, with a
// bright top and the leaves flecked through it. Drawn at `rows` high (0 to PILE_ROWS).
const PILE_W = 29, PILE_ROWS = 13;
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
export function pileShape(rows: number): string[] {
  const half = (PILE_W - 1) / 2;
  const tall = Array.from({ length: PILE_W }, (_, c) => {
    const d = Math.abs(c - half) / (half + 1);
    return Math.max(0, Math.round(rows * (1 - d * d) ** 0.6 + (rows > 3 ? hash(c, 7) - 0.5 : 0)));
  });
  const top = Math.max(0, ...tall);
  return Array.from({ length: top }, (_, r) => tall.map((t, c) => {
    const from = top - t;                                    // the row its top's on
    if (r < from) return ".";
    if (r === from) return hash(c, r) < 0.35 ? "3" : "L";
    const k = hash(c, r);
    return k < 0.14 ? "1" : k < 0.26 ? "2" : k < 0.32 ? "3" : k < 0.42 ? "4" : "B";
  }).join(""));
}
const SHAPES = Array.from({ length: PILE_ROWS + 1 }, (_, rows) => pileShape(rows));

// A rake (held out in front, its teeth on the ground ahead) and a plank carried overhead.
const RAKE = ["n......", ".n.....", "..n....", "...n...", "....n..", ".....n.", "...TTTT", "...T.T.T"];
const PLANK = ["NNNNNNNN", "nnnnnnnn"];

// ---------- Where it goes ----------
const SPAN = 270;     // px of clear ground it takes: from behind the ladder to past where they rake
const BACK = 50;      // px of that behind the ladder
export const PILE_U = 93;                    // the pile's middle, along from the ladder
const PLANK_U = 33;                          // where a jumper stands, at the plank's end
const LADDER = 6;                            // the middle of the ladder
const RAKE_AT = [150, 172, 194];             // where each rakes from, on the pile's far side
const DECK_AT = [33, 20, 8];                 // where each stands on the deck for the finale
const LAND_AT = [PILE_U + 20, PILE_U, PILE_U - 20]; // and where each lands
const WORK = [6, 24, 4];                     // where the scarecrow puts up each part: the legs, the deck, the rail
const SPEED = 160;                           // px a second they march at
const CRITTER = [0, 1, 2] as const;          // the squirrel, the hedgehog, the scarecrow (visitors/critters.ts)

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number }

// Where it goes: the foot of the ladder (x0 px), which way the pile is from it (towards the window's
// middle), where the critters come from and go to, and how long that takes them. null when there's no
// room: a stretch of ground clear to the sky, off the piles they've raked already (they're more than the
// thin layer deep, so not flat).
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 0, maxRange: 2 }, rand);
  if (c == null) return null;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms(RAKE_AT[1]))), exit: Math.min(4500, Math.max(1500, ms(WORK[0]))) };
}

// ---------- The scene, in ms ----------
// Times are from when the critters reach their places (the march before is `lead`).
const STEP = 1300;                                  // the scarecrow puts up a part: walks over and hammers
const RISE = 5000;                                  // the other two rake the pile up
export const JUMPS = 6200, JUMP = 5800, LEAP = 800; // three jumps, one after another
const LANDS = CRITTER.map((e) => JUMPS + e * JUMP + 3300 + LEAP);
export const FINALE = JUMPS + 3 * JUMP;             // all three climb up
export const LEAP_ALL = FINALE + 5200;              // and jump together
export const LANDED = LEAP_ALL + 900;
const CHEER = LANDED + 2000;
const RAKE_OUT = CHEER + 1800, SPREAD = 2600;      // they rake the pile back out flat
const CARRY = RAKE_OUT + SPREAD + 1500;             // then take the platform down, the rail first
const TAKE = 700;                                   // between one taking a part down and the next
export const LEAFJUMP_MS = 5000 + CARRY + 2 * TAKE + 400 + 4500 + 300;

// Which parts of the platform are up at a time: up one by one, and down again in turn, the rail first.
export function standing(t: number) {
  const up = (k: number) => t >= k * STEP + 700, down = (k: number) => t < CARRY + TAKE * (2 - k);
  return { legs: up(0) && down(0), deck: up(1) && down(1), rail: up(2) && down(2) };
}

// How much of the pile there is, 0 to 1: raked up at the start; knocked down by each jump and raked
// back up once the jumper's out; flatter after the finale, and spread back out to nothing at the end.
const DIP = 0.62, AFTER_ALL = 0.5;
export function pileLevel(t: number): number {
  if (t >= LANDED) return AFTER_ALL * (1 - share(t, RAKE_OUT, SPREAD));
  const last = LANDS.findLast((l) => t >= l);
  if (last != null) return DIP + (1 - DIP) * share(t, last + 1500, 1800);
  return share(t, 300, RISE);
}

// How high the pile's top is, px, at a place along it (u), with `level` of it there.
export function pileTop(u: number, level: number): number {
  const rows = SHAPES[Math.round(level * PILE_ROWS)], c = Math.round((u - PILE_U) / PX + (PILE_W - 1) / 2);
  if (!rows.length || c < 0 || c >= PILE_W) return 0;
  const from = rows.findIndex((row) => row[c] !== ".");
  return from < 0 ? 0 : (rows.length - from) * PX;
}

// ---------- What each critter does ----------
type Act = "walk" | "stand" | "hammer" | "rake" | "climb" | "leap" | "sunk" | "cheer";
// Where a critter is from `t`, until the next key (`u` and `h` are got to by then), and what it's
// doing: a plank in its hands, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; h: number; act: Act; plank?: boolean; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [];
  const at = (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more });
  const home = RAKE_AT[e], rake = (t: number) => at(t, home, 0, "rake", { face: -1 });
  // In: the scarecrow with the planks puts the platform up while the other two rake the pile.
  if (e === 2) {
    at(-go.lead + 500, go.uEdge, 0, "walk", { plank: true });
    at(0, -20, 0, "stand", { plank: true });
    let from = -20;
    for (let k = 0; k < 3; k++) {
      at(k * STEP, from, 0, "walk", { plank: true });
      at(k * STEP + 500, WORK[k], 0, "hammer", { face: 1 });
      from = WORK[k];
    }
    at(3 * STEP, from, 0, "walk");
    rake(3 * STEP + 1400);
  } else {
    at(-go.lead + 250 * e, go.uEdge, 0, "walk");
    rake(250 * e);
  }
  // Its turn: over to the ladder, up it, out along the plank, and off into the pile; it climbs out of
  // the leaves and goes back to raking.
  const R0 = JUMPS + e * JUMP, sunk = Math.round(DIP * PILE_ROWS * PX) - 20;
  at(R0, home, 0, "walk");
  at(R0 + 1200, LADDER, 0, "climb");
  at(R0 + 2300, LADDER, DECK, "walk");
  at(R0 + 2700, PLANK_U, DECK, "stand", { face: 1 });
  at(R0 + 3300, PLANK_U, DECK, "leap");
  at(R0 + 3300 + LEAP, PILE_U, sunk, "sunk");
  at(R0 + 4900, PILE_U, sunk, "walk");
  rake(R0 + 5600);
  // The finale: all three up on the deck, the first up furthest out; off together; out of the leaves to
  // cheer; then they rake the pile flat, take a part of the platform down each and carry it off.
  const F = FINALE + 400 * e;
  at(F, home, 0, "walk");
  at(F + 1200, LADDER, 0, "climb");
  at(F + 2300, LADDER, DECK, "walk");
  at(F + 2800, DECK_AT[e], DECK, "stand", { face: 1 });
  at(LEAP_ALL, DECK_AT[e], DECK, "leap");
  at(LANDED, LAND_AT[e], 0, "sunk");
  at(LANDED + 1300, LAND_AT[e], 0, "walk");
  at(CHEER, home, 0, "cheer", { face: -1 });
  rake(RAKE_OUT);
  const took = CARRY + TAKE * e, part = WORK[2 - e];
  at(took - 1500, home, 0, "walk");
  at(took - 300, part, 0, "hammer", { face: 1 });
  at(took, part, 0, "stand", { plank: true });
  at(took + 400, part, 0, "walk", { plank: true });
  at(took + 400 + go.exit, go.uEdge, 0, "walk", { plank: true });
  return out;
}

export interface Pose { u: number; h: number; act: Act; p: number; face: 1 | -1; plank: boolean }

// Where a critter is at `t` by its keys (a leap goes up in an arc on the way).
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  const arc = a.act === "leap" ? 36 * 4 * p * (1 - p) : 0;
  return {
    u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p) + arc, act: a.act, p,
    face: a.face ?? (b.u < a.u ? -1 : 1), plank: !!a.plank,
  };
}

// ---------- What's said ----------
const SAYS = {
  build: [[600, 0, "Bigger pile!"], [2600, 2, "Hold the ladder."], [4600, 1, "Biggest one yet."]] as const,
  go: [["Geronimo!", "Here I come!"], ["Mind my prickles!", "Coming through!"], ["Cannonball!", "Straw first!"]],
  judge: ["Ten! Lovely crunch.", "Nine. Leaf in your ear.", "Big splash!"],
};

type Line = readonly [number, number, string]; // from when, who, what
// Everything that's said, in order; go: what each shouts as it jumps.
function linesOf(go: readonly string[]): Line[] {
  const lines: Line[] = [
    ...SAYS.build,
    ...CRITTER.flatMap((e): Line[] => [[JUMPS + e * JUMP + 2700, e, go[e]], [LANDS[e] + 1300, (e + 1) % 3, SAYS.judge[e]]]),
    [FINALE + 3700, 0, "All together?"], [FINALE + 4400, 1, "One… two…"], [LEAP_ALL - 100, 2, "THREE!"],
    [CHEER + 100, 0, "Again! Again!"], [CHEER + 1000, 2, "Tomorrow."], [RAKE_OUT + 300, 1, "Spread 'em back out."],
  ];
  return lines.sort((a, b) => a[0] - b[0]);
}

// ---------- Drawing ----------
// Leaves bursting out of the pile where someone's landed in it (a new key bursts again).
function Burst({ x, y, big }: { x: number; y: number; big: boolean }) {
  const n = big ? 26 : 14, wide = big ? 190 : 110, high = big ? 75 : 50;
  return (
    <div className="leafjump-burst" style={placed(x, y)}>
      {Array.from({ length: n }, (_, k) => (
        <i key={k} className={`leafjump-leaf leafjump-leaf-${(k % 4) + 1}`}
          style={{ "--dx": `${Math.round((hash(k, n) - 0.5) * wide)}px`, "--up": `${Math.round(-(18 + hash(n, k) * high))}px`, "--t": `${Math.round(hash(k, 3) * 120)}ms` } as CSSProperties} />
      ))}
    </div>
  );
}

export function LeafJumpScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + CARRY + 2 * TAKE + 400 + exit + 300;
  useCues(t, [[endAt, () => doing.done()]]);
  const [plan] = useState(() => ({
    keys: CRITTER.map((e) => keys(e, go)),
    lines: linesOf(SAYS.go.map((lines) => pick(rand, lines))),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const [base] = useState(() => ground(0));             // what the platform stands on: where it was put up, whatever lands since
  const up = standing(tau), level = pileLevel(tau), rows = Math.round(level * PILE_ROWS);
  const poses = CRITTER.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const pileFoot = ground(PILE_U);
  // How high a critter's feet are. Up the ladder and on the deck it's the platform that holds it, not
  // the leaves under it (a leaf landing there would bob it): it steps off them over the first rung or two.
  const feet = (po: Pose) => {
    const from = po.act === "sunk" ? pileFoot
      : po.act === "leap" ? lerp(base, pileFoot, po.p)
      : po.h > 0 && po.u < TOWER_W * PX ? lerp(ground(po.u), base, Math.min(1, po.h / (4 * PX)))
      : ground(po.u);
    return from + po.h;
  };

  // The critters: those in the pile behind it, the rest in front.
  const critter = (e: number) => {
    const po = poses[e], moving = po.act === "walk" || po.act === "climb" || po.act === "rake";
    const hop = po.act === "hammer" ? Math.floor(tau / 480) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : po.act === "sunk" ? Math.floor((tau + e * 90) / 300) : undefined;
    return (
      <Visitor key={e} x={xOf(po.u)} y={feet(po)} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0}
        hop={hop} look={CRITTERS.looks[e]}>
        {po.act === "rake" && <Pixels className="leafjump-rake" rows={RAKE} paint={PAINT} />}
        {po.plank && <Pixels className="leafjump-carry" rows={PLANK} paint={PAINT} />}
      </Visitor>
    );
  };
  const sunk = CRITTER.filter((e) => poses[e].act === "sunk"), out = CRITTER.filter((e) => poses[e].act !== "sunk");

  // A burst of leaves for a while after each landing, the finale's the biggest.
  const landings = [...LANDS.map((l, e) => ({ l, u: PILE_U, e })), { l: LANDED, u: PILE_U, e: 3 }];
  const burst = landings.find(({ l }) => tau >= l && tau < l + 1400);

  // What's said, over whoever says it (each line till the next one starts, at most a couple of seconds).
  const { lines } = plan;
  const i = lines.findLastIndex(([from]) => tau >= from);
  const say = i >= 0 && tau < Math.min(lines[i][0] + 1800, lines[i + 1]?.[0] ?? Infinity) ? lines[i] : null;
  let bubble: ReactNode = null;
  if (say) {
    const po = poses[say[1]];
    bubble = <Bubble x={xOf(po.u)} y={feet(po) + 41} text={say[2]} />;
  }

  return (
    <div className="leafjump-scene" aria-hidden="true">
      <div className="leafjump-tower" style={placed(x0, base)}>
        <div className="leafjump-flip" style={{ transform: `scaleX(${dir})` }}>
          {up.legs && <Pixels className="leafjump-part" rows={PARTS.legs} paint={PAINT} />}
          {up.deck && <Pixels className="leafjump-part" rows={PARTS.deck} paint={PAINT} />}
          {up.rail && <Pixels className="leafjump-part" rows={PARTS.rail} paint={PAINT} />}
        </div>
      </div>
      {sunk.map(critter)}
      {rows > 0 && (
        <div className="leafjump-pile" style={placed(xOf(PILE_U), pileFoot)}>
          <Pixels rows={SHAPES[rows]} paint={PAINT} />
        </div>
      )}
      {out.map(critter)}
      {burst && <Burst key={burst.e} x={xOf(burst.u)} y={pileFoot + pileTop(burst.u, burst.e === 3 ? AFTER_ALL : DIP)} big={burst.e === 3} />}
      {bubble}
    </div>
  );
}

export const LEAFJUMP: Activity = {
  name: "leafjump",
  ms: LEAFJUMP_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (the room can go between its being picked and its starting)
    return at ? <LeafJumpScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
