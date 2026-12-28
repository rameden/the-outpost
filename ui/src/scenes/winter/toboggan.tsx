// The toboggan run: five elves march in with planks, level a stretch of drift (cut down to its lowest),
// and put up a tall timber tower and a long icy chute on it. Three take turns to slide down it on a red
// toboggan and glide out across the snow; then all five squeeze onto one long toboggan together, ride it
// down and glide to a stop, hop off and cheer. Then they take the run apart and carry the planks off. Only for looks: it takes no clicks (scenes/Ground.tsx shows and stops it).
//
// Everything is worked out in `u`: px along the run from the foot of the tower's ladder towards where
// the chute ends (the run points at the window's middle, so u runs left to right or right to left),
// and `h`: px up from the drift. Each elf has a list of keys (where it is at set times, and what it's
// doing from there), and the scene is drawn from them by the scenes' clock.

import { useState, type ReactNode } from "react";
import { ELF } from "../../visitors/elves.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, lineAt, pick, share, useCues, type Line } from "./mounds.tsx";

// ---------- The drawings ----------
const PAINT = { N: "#8a5a33", n: "#6b4426", I: "#a9d6ef", W: "var(--snow-body)", L: "var(--snow-rim)", K: "#2a1608", R: "#d8382e" };
const TOWER_W = 11, TOWER_H = 32, CHUTE_W = 40, CHUTE_H = TOWER_H - 8;   // drift pixels: the whole run is 51 wide
const DECK = (TOWER_H - 8) * PX;                                // the top of the platform, px up
const RUN = (TOWER_W + CHUTE_W) * PX;                           // how far the run goes, px

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The tower in three goes: the legs and the ladder, the cross braces, and the platform with its hut.
const LEGS = grid(TOWER_W, TOWER_H), BRACES = grid(TOWER_W, TOWER_H), TOP = grid(TOWER_W, TOWER_H);
for (let r = 10; r < TOWER_H; r++) {
  LEGS.put(2, r, "N"); LEGS.put(3, r, "n"); LEGS.put(9, r, "N"); LEGS.put(10, r, "n");
  LEGS.put(0, r, "n");
  if (r % 2) LEGS.put(1, r, "N");
}
LEGS.put(0, 8, "n"); LEGS.put(0, 9, "n");
for (let top = 10; top + 5 <= TOWER_H; top += 5) for (let k = 0; k < 5; k++) { BRACES.put(4 + k, top + k, "n"); BRACES.put(8 - k, top + k, "n"); }
for (let c = 1; c < TOWER_W; c++) { TOP.put(c, 8, "N"); TOP.put(c, 9, "n"); }
for (let r = 3; r < 8; r++) for (let c = 3; c < 7; c++) TOP.put(c, r, c > 3 && c < 6 && r > 4 ? "K" : "N");
for (let c = 2; c < 8; c++) { TOP.put(c, 2, "n"); TOP.put(c, 1, c === 2 || c === 7 ? "L" : "W"); }
for (let c = 3; c < 7; c++) TOP.put(c, 0, "W");

// The ice's top, in drift pixels up from the ground, at column `cu` of the chute: steep at the platform,
// easing out flat at the foot.
const topAt = (cu: number) => 1 + (CHUTE_H - 1) * (1 - cu / (CHUTE_W - 1)) ** 2;

const CHUTE = grid(CHUTE_W, CHUTE_H), TRESTLES = grid(CHUTE_W, CHUTE_H);
for (let cu = 0; cu < CHUTE_W; cu++) {
  const row = CHUTE_H - Math.round(topAt(cu));
  CHUTE.put(cu, row, "I"); CHUTE.put(cu, row + 1, "N"); CHUTE.put(cu, row + 2, "n");
}
for (const cu of [6, 16, 26]) {
  for (let r = CHUTE_H - Math.round(topAt(cu)) + 3; r < CHUTE_H; r++) { TRESTLES.put(cu, r, "N"); TRESTLES.put(cu + 1, r, "n"); }
  for (const c of [cu - 1, cu + 2]) TRESTLES.put(c, CHUTE_H - 1, "n");
}

const ROWS = { legs: LEGS.rows(), braces: BRACES.rows(), top: TOP.rows(), trestles: TRESTLES.rows(), chute: CHUTE.rows() };

// A toboggan `w` drift pixels long, its nose curled up; an elf sitting (the standing elf's top half with
// its legs out in front); a plank, and the plank an elf carries.
const SIT = [...ELF.frames[0].slice(0, 9).map((row) => row.padEnd(13, ".")), "..LLLLLLLLFF."];
const PLANK = ["NNNNNNNN", "nnnnnnnn"];
const SHORT = 12, LONG = 18;   // the toboggans' lengths
const toboggan = (w: number) => [".".repeat(w - 1) + "R", "R".repeat(w), "N".repeat(w - 1) + "n"];
const BOARDS = { [SHORT]: toboggan(SHORT), [LONG]: toboggan(LONG) };
const TUNICS = [{}, { T: "#3b6ea8" }, { T: "#8a4fa8" }, { T: "#c98a22" }, { T: "#2d6a8f" }] as const;
const PAINTS = TUNICS.map((tunic) => ({ ...ELF.paint, ...tunic }));

// ---------- Where it goes ----------
const SPAN = 360;    // px of clear drift it takes: from the queue behind the tower to where the toboggans glide to
const BACK = 80;     // px of that behind the tower's ladder (the queue)
const ELVES = [0, 1, 2, 3, 4] as const;
const queue = (e: number) => -14 - 15 * e;   // where each waits, along the run (u)
const WORK = [3, 20, 12, 81, 120];           // where each puts a plank in: the legs, braces, platform, trestles, chute
const LADDER = 3;                            // the middle of the ladder
const LANDS = [214, 236, 258];               // where each of the first three glides to a stop (its toboggan's middle)
const STOP = 182;                            // and where the long toboggan does, all five on it
const SPEED = 160;                           // px a second they march at

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; level: number }

// Where the run goes: the foot of its ladder (x0 px), which way it points (towards the window's middle),
// where the elves come from and go to, and how long that takes them; and the stretch it takes (its
// middle, px), and how deep the drift's left there once it's levelled. null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  // (The mounds rise and fall, as for the snowmen: the elves level it before they build.)
  const c = findSpot(stage, { span: SPAN, minDepth: 2, maxRange: 8 }, rand);
  if (c == null) return null;
  const cols = stage.drift.slice(Math.max(0, Math.floor((c - SPAN / 2) / PX)), Math.ceil((c + SPAN / 2) / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms(queue(0)))), exit: Math.min(4500, Math.max(1500, ms(LANDS[0]))), mid: c, level };
}

// ---------- The scene, in ms ----------
// Times are from when the elves reach their places (the march before is `lead`, and may be long or short).
const STEP = 1400;                                 // each elf puts one part up: it walks over, hammers, walks back
const RIDES = 5 * STEP + 800, RIDE = 4600;         // three rides, one after another
export const BOARD = RIDES + 3 * RIDE + 1200;      // they start to climb on to the long toboggan, one every half second
export const GO = BOARD + 2000 + 1500;             // the last one's on, and off it goes
const DOWN = 1500, GLIDE = 1500;                   // down the chute, then out across the snow to a stop
export const STOPPED = GO + DOWN + GLIDE;
const CHEER = STOPPED + 400, CARRY = CHEER + 2600;  // they hop off and cheer, then take the run down
const TAKE = 600;                                  // between one of them taking a part down and the next
export const TOBOGGAN_MS = 5000 + CARRY + 4 * TAKE + 400 + 4500 + 300;
const JOIN = (e: number) => (e + 2) % 5;           // the order they board in: the two who watched, then the three who rode
const CU_REST = 8;                                 // where the long toboggan waits at the top of the chute

// Which parts of the run are up at a time (ms from when the elves are in place): up one by one, and down
// again in turn, the chute first, as the elves take its planks.
export function standing(t: number) {
  const up = (k: number) => t >= k * STEP + 700, down = (k: number) => t < CARRY + TAKE * k;
  return {
    legs: up(0) && down(4), braces: up(1) && down(3), top: up(2) && down(2), trestles: up(3) && down(1), chute: up(4) && down(0),
  };
}

// ---------- Where the toboggan is on the chute ----------
// The middle of a toboggan at column `cu` of the chute, and how steeply it points (degrees, clockwise when it faces down the run).
export function boardAt(cu: number) {
  const slope = ((2 * (CHUTE_H - 1)) / (CHUTE_W - 1)) * (1 - cu / (CHUTE_W - 1));
  return { u: (TOWER_W + cu + 0.5) * PX, h: topAt(cu) * PX, deg: Math.round((Math.atan(slope) * 180) / Math.PI / 5) * 5 };
}
// A seat `off` px along a toboggan there: where an elf sits.
function seatAt(cu: number, off: number) {
  const b = boardAt(cu), a = (b.deg * Math.PI) / 180;
  return { u: b.u + off * Math.cos(a), h: b.h - off * Math.sin(a) + 6 };
}
const seatOff = (j: number) => -18 + 9 * j;
const ride = (p: number, from = 2) => from + (CHUTE_W - 1 - from) * p ** 1.5;   // the column it's got to, p (0 to 1) of the way down
const easeOut = (p: number) => 1 - (1 - p) ** 2;

// Where a toboggan is: down the chute from column `from` by `down`, then gliding out on the snow to
// `to` by `glide` (both 0 to 1). Its middle along the run (u), up from the run's foot (h, or null on the
// snow), and how steeply it points.
function sledAt(from: number, down: number, glide: number, to: number) {
  if (glide <= 0) { const b = boardAt(ride(down, from)); return { u: b.u, h: b.h as number | null, deg: b.deg }; }
  const end = boardAt(CHUTE_W - 1);
  return { u: lerp(end.u, to, easeOut(glide)), h: null, deg: 0 };
}

// ---------- What each elf does ----------
type Act = "walk" | "stand" | "hammer" | "climb" | "sit" | "ride" | "cheer" | "seat";
// Where an elf is from `t`, until the next key (`h` and `u` are got to by then), and what it's doing: the
// plank in its hands, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; h: number; act: Act; plank?: boolean; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [], j = JOIN(e), B = BOARD + 500 * j, s = e * STEP;
  const at = (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more });
  at(-go.lead + 250 * e, go.uEdge, 0, "walk", { plank: true });
  at(250 * e, queue(e), 0, "stand", { plank: true });
  at(s, queue(e), 0, "walk", { plank: true });
  at(s + 700, WORK[e], 0, "hammer");
  at(s + 1500, WORK[e], 0, "walk");
  at(s + 2200, queue(e), 0, "stand");
  let from = queue(e);
  if (e < 3) {
    const R0 = RIDES + e * RIDE, sit = seatAt(2, 0), off = LANDS[e] + 16;
    at(R0, queue(e), 0, "walk");
    at(R0 + 700, LADDER, 0, "climb");
    at(R0 + 1900, LADDER, DECK, "walk");
    at(R0 + 2400, sit.u, sit.h, "sit");
    at(R0 + 3000, sit.u, sit.h, "ride");
    at(R0 + 3000 + DOWN + GLIDE, off, 0, "stand", { face: -1 });
    from = off;
  }
  at(B - (e < 3 ? 1800 : 1200), from, 0, "walk");
  at(B, LADDER, 0, "climb");
  at(B + 1100, LADDER, DECK, "walk");
  // On the long toboggan from boarding till it stops; then off beside it, cheering; then over to the run
  // to take a part of it down, and away with the planks.
  const rest = seatAt(CU_REST, seatOff(j)), off = STOP + seatOff(j), part = WORK[4 - j];
  at(B + 1500, rest.u, rest.h, "seat");
  at(STOPPED, off, 0, "stand", { face: j < 2 ? -1 : 1 });
  at(CHEER, off, 0, "cheer");
  at(CHEER + 1600, off, 0, "walk");
  const took = CARRY + TAKE * j;
  at(took - 300, part, 0, "hammer");
  at(took, part, 0, "stand", { plank: true });
  at(took + 400, part, 0, "walk", { plank: true });
  at(took + 400 + go.exit, go.uEdge, 0, "walk", { plank: true });
  return out;
}

export interface Pose { u: number; h: number; act: Act; p: number; face: 1 | -1; plank: boolean }

// Where an elf is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return {
    u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act, p,
    face: a.face ?? (b.u < a.u ? -1 : 1), plank: !!a.plank,
  };
}

// ---------- What's said ----------
const SAYS = {
  build: [[400, 0, "Measure twice."], [3000, 1, "Is it level?"], [5200, 3, "Level-ish."]] as const,
  go: [["Wheee!", "Whoa-ho!"], ["Who waxed this?", "Is this waxed?"], ["Again! Again!", "Faster!"]],
  judge: ["Eight. Points for noise.", "Seven. Mind the hat.", "Ten, ten, ten!"],
};

// Every line, by when it's said, with what each rider shouts on the way down (picked each time).
export const linesOf = (go: readonly string[]): Line[] => [
  ...SAYS.build,
  ...[0, 1, 2].flatMap((r): Line[] => [[RIDES + r * RIDE + 2300, r, go[r]], [RIDES + r * RIDE + 5000, 3 + (r % 2), SAYS.judge[r]]]),
  [BOARD + 500, 3, "Room for one more!"], [BOARD + 1700, 1, "Squeeze up!"],
  [GO - 700, 0, "Everyone hold on!"], [GO + 300, 2, "Wheeeeee!"],
  [CHEER + 100, 1, "Best. Ride. Ever."], [CHEER + 1500, 4, "Again tomorrow?"],
];

// ---------- Drawing ----------
// A toboggan of `len` drift pixels with sitters on it (each `off` px along it, in a tunic), its middle
// at (x, y), tilted `a` degrees, going `dir`.
function Rig({ x, y, dir, a, len, sitters = [] }: { x: number; y: number; dir: 1 | -1; a: number; len: typeof SHORT | typeof LONG; sitters?: readonly { off: number; e: number }[] }) {
  return (
    <div className="tob-rig" style={{ ...placed(x, y), transform: `rotate(${a * dir}deg)` }}>
      <div className="tob-flip" style={{ transform: `scaleX(${dir})` }}>
        <Pixels className="tob-board" style={{ left: (-len * PX) / 2 }} rows={BOARDS[len]} paint={PAINT} />
        {sitters.map(({ off, e }) => <Pixels key={e} className="tob-sitter" style={{ left: off - 19 }} rows={SIT} paint={PAINTS[e]} />)}
      </div>
    </div>
  );
}

export function TobogganScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + CARRY + 4 * TAKE + 400 + exit + 300;
  // The stretch is levelled as they get there, so the run stands square on it; then it's theirs till the end.
  useCues(t, [[lead, () => doing.dig(go.mid, SPAN / 2, go.level)], [endAt, () => doing.done()]]);
  const [plan] = useState(() => ({
    keys: ELVES.map((e) => keys(e, go)),
    lines: linesOf(SAYS.go.map((lines) => pick(rand, lines))),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const base = ground(0);                                   // what the run stands on
  const up = standing(tau);
  const poses = ELVES.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;

  // Where a toboggan is, drawn: on the chute (h from the run's foot) or on the snow.
  const rig = (at: ReturnType<typeof sledAt>, len: typeof SHORT | typeof LONG, sitters: readonly { off: number; e: number }[] = [], key?: number) => {
    const y = at.h != null ? base + at.h : ground(at.u) + 3;
    return { x: xOf(at.u), y, el: <Rig key={key} x={xOf(at.u)} y={y} dir={dir} a={at.deg} len={len} sitters={sitters} /> };
  };
  // The long toboggan: waiting at the top of the chute from the first elf's climb, down it with all five
  // on, out across the snow to a stop, and left there till it's carried off with the rest.
  const longAt = sledAt(CU_REST, share(tau, GO, DOWN), share(tau, GO + DOWN, GLIDE), STOP);
  const longSitters = ELVES.filter((e) => poses[e].act === "seat").map((e) => ({ off: seatOff(JOIN(e)), e }));
  const long = tau >= BOARD && tau < CARRY ? rig(longAt, LONG, longSitters) : null;

  // The three short ones: each waits at the top for its rider, goes down the chute, glides out, and stays where it stops.
  const shorts = [0, 1, 2].map((r) => {
    const R0 = RIDES + r * RIDE;
    if (tau < R0 || tau >= CARRY) return null;
    const sitting = poses[r].act === "sit" || poses[r].act === "ride";
    const at = sledAt(2, share(tau, R0 + 3000, DOWN), share(tau, R0 + 3000 + DOWN, GLIDE), LANDS[r]);
    return rig(at, SHORT, sitting ? [{ off: 0, e: r }] : [], r).el;
  });

  // The elves not riding something.
  const walkers = ELVES.map((e) => {
    const po = poses[e];
    if (po.act === "sit" || po.act === "ride" || po.act === "seat") return null;
    const x = xOf(po.u), moving = po.act === "walk" || po.act === "climb";
    const hop = po.act === "hammer" ? Math.floor(tau / 480) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : undefined;
    return (
      <Visitor key={e} x={x} y={ground(po.u) + po.h} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0}
        hop={hop} paint={PAINTS[e]}>
        {po.plank && <Pixels className="tob-carry" rows={PLANK} paint={PAINT} />}
      </Visitor>
    );
  });

  // What's said, over whoever says it.
  const say = lineAt(plan.lines, tau);
  let bubble: ReactNode = null;
  if (say) {
    const e = say[1], po = poses[e];
    // (Over a rider, it's over its toboggan.)
    const on = po.act === "seat" ? long : po.act === "sit" || po.act === "ride" ? rig(sledAt(2, share(tau, RIDES + e * RIDE + 3000, DOWN), share(tau, RIDES + e * RIDE + 3000 + DOWN, GLIDE), LANDS[e]), SHORT) : null;
    bubble = on ? <Bubble x={on.x} y={on.y + 47} text={say[2]} /> : <Bubble x={xOf(po.u)} y={ground(po.u) + po.h + 41} text={say[2]} />;
  }

  return (
    <div className="tob-scene" aria-hidden="true">
      <div className="tob-run" style={placed(x0, base)}>
        <div className="tob-flip" style={{ transform: `scaleX(${dir})` }}>
          {up.legs && <Pixels className="tob-part" rows={ROWS.legs} paint={PAINT} />}
          {up.braces && <Pixels className="tob-part" rows={ROWS.braces} paint={PAINT} />}
          {up.top && <Pixels className="tob-part" rows={ROWS.top} paint={PAINT} />}
          {up.trestles && <Pixels className="tob-part tob-chute-at" rows={ROWS.trestles} paint={PAINT} />}
          {up.chute && <Pixels className="tob-part tob-chute-at tob-chute" rows={ROWS.chute} paint={PAINT} />}
        </div>
      </div>
      {shorts}
      {long?.el}
      {walkers}
      {bubble}
    </div>
  );
}

export const TOBOGGAN: Activity = {
  name: "toboggan",
  ms: TOBOGGAN_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    return at ? <TobogganScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
