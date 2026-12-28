// The duck-pond regatta: two bunnies dig a long shallow pond into the petals, water fills it, and three
// ducklings sail across it in leaf boats (a green one, a red one and a gold one) while the bee hovers over
// it with a little flag as referee. There's a chequered flag on a post at the far end. One wins, they all
// cheer, the ducklings carry their leaves out, the bunnies fill the pond back in, and off they go. Only
// for looks: it takes no clicks (scenes/Ground.tsx shows and stops it).
//
// Everything is worked out in `u`: px along the race from the pond's starting edge towards the finish
// (the race heads for the window's middle, so u runs left to right or right to left), and `h`: px up
// from the petals. Each visitor has a list of keys (where it is at set times, and what it's doing from
// there), and the scene is drawn from them by the scenes' clock, as the toboggan run is.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BUNNIES, BUNNY } from "../../visitors/bunnies.ts";
import type { Look } from "../../visitors/visit.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, pick, share, useCues } from "../winter/mounds.tsx";
// Its looks, loaded with it (and so with Spring's pack, scenes/packs.ts).
import "../../styles/spring-regatta.css";

const lookOf = (name: string): Look => BUNNIES.looks.find((l) => l.name === name) ?? BUNNY;
const DUCK = lookOf("duckling"), BEE = lookOf("bee");

// ---------- The drawings ----------
// A leaf boat, its tips curled up and a vein down it, facing right; a duckling sat in one (its top
// half); the chequered flag on its post (the post's foot at its bottom left); and the bee's little flag.
const LEAF = ["X............x", "XX..........xX", ".XXvvvvvvvvXX.", "..xXXXXXXXXx.."];
export const BOATS = [
  { name: "Green", paint: { X: "#5fae4f", x: "#3f7f35", v: "#a6dc8a" } },
  { name: "Red", paint: { X: "#d8452e", x: "#a3301f", v: "#f39a7e" } },
  { name: "Gold", paint: { X: "#f2b81c", x: "#c98a22", v: "#ffe48a" } },
] as const;
const SAT = DUCK.frames[0].slice(0, 9);
const FINISH = [
  "NKWKW", "NWKWK", "NKWKW", "NWKWK",
  ...Array.from({ length: 12 }, () => "N...."),
];
const FINISH_LEFT = FINISH.map((r) => [...r].reverse().join("")); // the finish flag flying the other way
const LITTLE_FLAG = ["NRR", "NRR", "N..", "N..", "N.."];
const WAVED = ["RR.", "RRN", "..N", "..N", "..N"];
const PAINT = { N: "#8a5a33", K: "#2a2118", W: "#fdfaf2", R: "#e0402e" };

// ---------- Where it goes ----------
const POND = 240;          // px of pond, its starting edge to its finish edge
const SPAN = 380;          // px of clear petals it takes: the pond, and its banks for the queue and the flag
const KEEP = 1;            // drift pixels left in the bottom of the pond
const START = 22;          // where the boats line up (their middles), along the race
const FINISHED = POND - 22; // and where they cross the line
const FLAG = POND + 6;     // the finish flag's post, on the far bank
const SPEED = 140;         // px a second they walk at
const BUNS = [0, 1] as const, DUCKS = [0, 1, 2] as const;
const DIG_AT = [POND * 0.3, POND * 0.7];   // where each bunny digs
const BANKS = [-26, POND + 30];             // and where each stands to watch
const QUEUE = (d: number) => -48 - 16 * d;  // where each duckling waits
const ASHORE = (d: number) => POND + 50 + 16 * d; // and where each hops out to, past the flag

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; rail: number; level: number; most: number }

// Where the pond goes: its starting edge (x0 px), which way the race heads (towards the window's middle),
// where they come from and go to, and how long that takes them; the stretch's middle (px), where the
// drift's bottom is there (rail, px up), and how deep it is at its shallowest (the banks, drift pixels)
// and its deepest (what's put back when it's filled in).
// null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  // (The pond's dug flat whatever the petals were like, so the mounds may rise and fall over it as they
  // do once the pile's deep, two thirds of its depth from dip to top; but there must be enough under
  // the shallowest of them for three rows of water.)
  const c = findSpot(stage, { span: SPAN, minDepth: KEEP + 3, maxRange: 14 }, rand);
  if (c == null) return null;
  const col = (x: number) => Math.min(stage.columns - 1, Math.max(0, Math.floor(x / PX)));
  const cols = stage.drift.slice(col(c - POND / 2), col(c + POND / 2) + 1);
  const level = Math.min(...cols), most = Math.max(...cols);
  const rail = stage.surface(c) - stage.drift[col(c)] * PX;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - (dir * POND) / 2;
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2000, ms(QUEUE(2)))), exit: Math.min(5000, Math.max(2000, ms(ASHORE(2)))), mid: c, rail, level, most };
}

// ---------- The scene, in ms ----------
// Times are from when they reach their places (the walk in before is `lead`).
const DIGS = [500, 1200, 1900];           // the pond dug out from its middle, a third wider each time
const FILL = 2600, FILL_MS = 1800;        // the water comes up
const BOARD = (d: number) => 4600 + 450 * d; // each duckling into its boat
const MARKS = 6400;                       // the bee's "On your marks"
export const GO = 7800;
export const LAPS = [4600, 5000, 5300];   // how long the winner takes to cross, the second, the third
export const WON = GO + LAPS[0];
const ASHORE_AT = GO + LAPS[2] + 900;     // they hop out with their leaves
const BACKFILL = WON + 3600;              // the bunnies fill the pond back in
const FILLS = [BACKFILL + 500, BACKFILL + 1100, BACKFILL + 1700];
const LEAVE = BACKFILL + 2400;
const PLANT = 300, PICK = LEAVE + 700;    // the finish flag goes in, and comes out again
export const REGATTA_MS = 5000 + PICK + 5000 + 300;

// How far along a boat is, 0 to 1 at s (0 to 1) of its time: a surge early on for some, a late one
// for others (`w`, -1 to 1), but never going backwards.
export const sail = (s: number, w: number) => s + (w * Math.sin(2 * Math.PI * s)) / (2 * Math.PI);

// How many rows of water there are at `t`, of `deep` when full: up a row at a time, and gone once
// they've left (by then the petals are back over it).
export const water = (t: number, deep: number): number => (t < FILL || t >= LEAVE ? 0 : Math.ceil(share(t, FILL, FILL_MS) * deep));

// ---------- What each one does ----------
type Act = "walk" | "stand" | "dig" | "boat" | "cheer" | "hover";
export interface Key { t: number; u: number; h: number; act: Act; carry?: "leaf" | "flag"; face?: 1 | -1 }

const keyList = () => {
  const out: Key[] = [];
  return { out, at: (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more }) };
};

// A bunny: in with the others, digs, stands on its bank through the race, cheers, fills in, and goes.
// The second brings the finish flag, plants it on the far bank first, and takes it away at the end.
export function bunnyKeys(b: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const { out, at } = keyList(), dug = DIG_AT[b], bank = BANKS[b];
  if (b) {
    at(-go.lead + 300, go.uEdge, 0, "walk", { carry: "flag" });
    at(0, FLAG, 0, "stand", { carry: "flag" });
    at(PLANT, FLAG, 0, "walk");
    at(PLANT + 600, dug, 0, "dig");
  } else {
    at(-go.lead, go.uEdge, 0, "walk");
    at(0, dug, 0, "dig");
  }
  at(DIGS[2] + 300, dug, 0, "walk");
  at(DIGS[2] + 300 + 900, bank, 0, "stand", { face: b ? -1 : 1 });
  at(WON + 400, bank, 0, "cheer");
  at(WON + 2600, bank, 0, "walk");
  at(BACKFILL, dug, 0, "dig");
  at(LEAVE, dug, 0, "walk");
  if (b) {
    at(PICK - 200, FLAG, 0, "stand");
    at(PICK, FLAG, 0, "walk", { carry: "flag" });
    at(PICK + go.exit, go.uEdge, 0, "walk", { carry: "flag" });
  } else at(LEAVE + go.exit, go.uEdge, 0, "walk");
  return out;
}

// A duckling: in, waits on the bank, into its boat, races, cheers in it, hops out with its leaf past
// the flag, and carries it off.
export function duckKeys(d: number, rank: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const { out, at } = keyList();
  at(-go.lead + 200 * (d + 2), go.uEdge, 0, "walk");
  at(400 + 200 * d, QUEUE(d), 0, "stand");
  at(BOARD(d), QUEUE(d), 0, "walk");
  at(BOARD(d) + 500, START, 0, "boat");
  at(GO, START, 0, "boat");
  at(GO + LAPS[rank], FINISHED, 0, "boat");
  at(ASHORE_AT + 300 * d, FINISHED, 0, "walk", { carry: "leaf" });
  at(ASHORE_AT + 300 * d + 700, ASHORE(d), 0, "cheer", { carry: "leaf", face: -1 });
  at(LEAVE + 200 * d, ASHORE(d), 0, "walk", { carry: "leaf" });
  at(LEAVE + 200 * d + go.exit, go.uEdge, 0, "walk", { carry: "leaf" });
  return out;
}

// The bee: flies in, hovers over the middle of the pond, and flies off.
export function beeKeys(go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const { out, at } = keyList();
  at(-go.lead, go.uEdge, 70, "walk");
  at(800, POND / 2, 46, "hover");
  at(LEAVE + 600, POND / 2, 46, "walk");
  at(LEAVE + 600 + go.exit, go.uEdge, 70, "walk");
  return out;
}

export interface Pose { u: number; h: number; act: Act; face: 1 | -1; carry?: "leaf" | "flag" }

// Where one is at `t` by its keys. In a boat, it sails rather than going steadily (w: how it surges).
export function pose(list: readonly Key[], t: number, w = 0): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  let p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  if (a.act === "boat") p = sail(p, w);
  return { u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act, face: a.face ?? (b.u < a.u ? -1 : 1), carry: a.carry };
}

// ---------- What's said ----------
const SAYS = {
  dig: ["Dig it long, dig it shallow.", "A pond! For ducks!"],
  fill: ["Here comes the water.", "Mind your paws."],
  marks: "On your marks…",
  go: "Go!",
  won: (who: string) => `${who} leaf wins!`,
  winner: ["Quack-tastic!", "Did you see that?", "Wind in my sprout!"],
  cheer: ["Rematch!", "Lovely sailing.", "Photo finish!"],
};

// Petals put back over the pond, `rows` deep: a row along all of it at a time, so each lies where it's
// put rather than rolling off into the part that's still dug out.
function fill(doing: ViewProps["doing"], x: number, reach: number, rows: number) {
  for (let r = 0; r < rows; r++) doing.pile(x, reach, 1);
}

// ---------- Drawing ----------
export function RegattaScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, mid, rail, level, most } = go;
  const reach = POND / 2, deep = level - KEEP, bank = rail + level * PX;
  // Rows of petals put back in the pond by the k-th third: as many as were dug from its deepest column (each
  // column stops at its own cap, so the mounds come back as they were).
  const back = (k: number) => Math.ceil(((most - KEEP) * k) / 3);
  const endAt = lead + PICK + go.exit + 300;
  // How far it's got with the pond: dug (1 on), and how many thirds of it put back.
  const pond = useRef({ dug: false, back: 0 });
  useCues(t, [
    ...DIGS.map((ms, k) => [lead + ms, () => { pond.current.dug = true; doing.dig(mid, (reach * (k + 1)) / 3, KEEP); }] as const),
    ...FILLS.map((ms, k) => [lead + ms, () => { pond.current.back = k + 1; fill(doing, mid, reach, back(k + 1) - back(k)); }] as const),
    [endAt, () => doing.done()],
  ]);
  // Taken off before it's over (its time's up while the page was hidden, or the crew got busy): the
  // pond's filled in all the same, rather than left as a hole in the petals.
  const last = useRef({ doing, mid, reach, rows: most - KEEP });
  last.current = { doing, mid, reach, rows: most - KEEP };
  useEffect(() => () => {
    const { dug, back: thirds } = pond.current, { doing: d, mid: m, reach: r, rows } = last.current;
    if (dug && thirds < 3) fill(d, m, r, rows - Math.ceil((rows * thirds) / 3));
  }, []);
  const [plan] = useState(() => {
    // The order they finish in (order[0] wins), and how each one surges.
    const order = [...DUCKS].sort(() => rand() - 0.5);
    const surge = DUCKS.map(() => rand() * 1.6 - 0.8);
    const digging = pick(rand, SAYS.dig), filling = pick(rand, SAYS.fill), winner = pick(rand, SAYS.winner), cheer = pick(rand, SAYS.cheer);
    // What's said: from when, by which, what.
    const lines: (readonly [number, "bun" | "duck" | "bee", number, string])[] = [
      [200, "bun", 0, digging], [FILL + 200, "bun", 1, filling],
      [MARKS, "bee", 0, SAYS.marks], [GO, "bee", 0, SAYS.go],
      [WON + 300, "bee", 0, SAYS.won(BOATS[order[0]].name)], [WON + 1900, "duck", order[0], winner],
      [ASHORE_AT + 1300, "duck", order[2], cheer],
    ];
    return { surge, lines, buns: BUNS.map((b) => bunnyKeys(b, go)), ducks: DUCKS.map((d) => duckKeys(d, order.indexOf(d), go)), bee: beeKeys(go) };
  });
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const leg = (Math.floor(t / 240) % 2) as 0 | 1;
  const buns = BUNS.map((b) => pose(plan.buns[b], tau));
  const ducks = DUCKS.map((d) => pose(plan.ducks[d], tau, plan.surge[d]));
  const bee = pose(plan.bee, tau);
  const rows = water(tau, deep);
  const floor = rail + KEEP * PX, top = floor + deep * PX;   // the pond's bottom, and the water's top when full: level with the banks
  const boatsOn = tau >= BOARD(0) - 300 && tau < ASHORE_AT;
  // A boat's middle: on the water, the nearer lanes a little lower in it, rocking a pixel once it's won.
  const lane = (d: number) => top - 2 - 2 * d + (tau >= WON && tau < ASHORE_AT && Math.floor((tau + d * 200) / 400) % 2 ? PX : 0);

  const walker = (key: string, n: number, po: Pose, look: Look, y: number, extra?: ReactNode) => {
    const moving = po.act === "walk";
    const hop = po.act === "dig" ? Math.floor((tau + n * 210) / 420) : po.act === "cheer" ? Math.floor((tau + n * 130) / 400) : undefined;
    return (
      <Visitor key={key} x={xOf(po.u)} y={y} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0} hop={hop} look={look}
        className={po.act === "hover" ? "reg-hover" : undefined}>
        {extra}
      </Visitor>
    );
  };

  // The bee's flag: held up from "On your marks", swept down at "Go!", and up again for the winner.
  const flagOut = tau >= GO && tau < GO + 900;
  const beeFlag = tau >= MARKS && tau < BACKFILL ? <Pixels className="reg-little-flag" rows={flagOut ? WAVED : LITTLE_FLAG} paint={PAINT} /> : null;

  // What's said, over whoever says it.
  const say = plan.lines.find(([from]) => tau >= from && tau < from + 1600);
  let bubble: ReactNode = null;
  if (say) {
    const [, who, n, text] = say;
    const po = who === "bun" ? buns[n] : who === "duck" ? ducks[n] : bee;
    const y = who === "bee" ? bank + po.h + 41 : po.act === "boat" ? lane(n) + 34 : ground(po.u) + 41;
    bubble = <Bubble x={xOf(po.u)} y={y} text={text} />;
  }

  // The pond, the length of what was dug, from its floor (or the petals filling it back in) up to the
  // water's top line, with a few ripples.
  const bottom = floor + back(FILLS.filter((ms) => tau >= ms).length) * PX, high = floor + rows * PX - bottom;
  const pool = high > 0 && (
    <div className="reg-water" style={{ ...placed(Math.min(xOf(0), xOf(POND)), bottom), width: POND, height: high }}>
      {high >= 2 * PX && [0.18, 0.46, 0.74].map((f, k) => <i key={k} className={`reg-ripple r${k}`} style={{ left: Math.round(f * POND), bottom: high - 2 * PX }} />)}
    </div>
  );

  return (
    <div className="reg-scene" aria-hidden="true">
      {pool}
      {tau >= PLANT && tau < PICK && <Pixels className="reg-finish" style={placed(xOf(FLAG) - (dir < 0 ? 4 * PX : 0), ground(FLAG))} rows={dir < 0 ? FINISH_LEFT : FINISH} paint={PAINT} />}
      {BUNS.map((b) => walker(`b${b}`, b, buns[b], BUNNY, ground(buns[b].u), buns[b].carry === "flag" ? <Pixels className="reg-carry-flag" rows={FINISH} paint={PAINT} /> : null))}
      {DUCKS.map((d) => {
        const po = ducks[d], boat = BOATS[d];
        if (po.act === "boat" || (boatsOn && tau >= BOARD(d) + 500)) {
          return (
            <div key={`d${d}`} className={`reg-boat lane${d}`} style={placed(xOf(po.u), lane(d))}>
              <div className="reg-flip" style={{ transform: `scaleX(${dir})` }}>
                <Pixels className="reg-sat" rows={SAT} paint={DUCK.paint} />
                <Pixels className="reg-leaf" rows={LEAF} paint={boat.paint} />
              </div>
            </div>
          );
        }
        return walker(`d${d}`, d, po, DUCK, ground(po.u), po.carry === "leaf" ? <Pixels className="reg-carry" rows={LEAF} paint={boat.paint} /> : null);
      })}
      {/* The leaves bobbing at the start, waiting for their sailors. */}
      {boatsOn && DUCKS.filter((d) => tau < BOARD(d) + 500).map((d) => (
        <div key={`e${d}`} className={`reg-boat lane${d}`} style={placed(xOf(START), lane(d))}>
          <div className="reg-flip" style={{ transform: `scaleX(${dir})` }}><Pixels className="reg-leaf" rows={LEAF} paint={BOATS[d].paint} /></div>
        </div>
      ))}
      {walker("bee", 0, bee, BEE, bank + bee.h, beeFlag)}
      {bubble}
    </div>
  );
}

export const REGATTA: Activity = {
  name: "regatta",
  ms: REGATTA_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (the room can go between its being picked and its starting)
    return at ? <RegattaScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
