// Apple picking: an apple tree stands up out of the leaves, and the three critters come to it, the
// scarecrow with a ladder, the hedgehog with a basket. The scarecrow props the ladder against the tree,
// the squirrel runs up it into the branches and shakes them, and the first apple to come loose drops
// straight on to the hedgehog's head: bonk, a ring of little stars, and a wobble. Then they pick the rest
// into the basket, the squirrel from up in the tree and the scarecrow from below, take the ladder down,
// and carry the lot off; the tree fades away behind them. Only for looks: it takes no clicks
// (scenes/Ground.tsx shows and stops it; styles/autumn-apples.css).
//
// Worked out as the toboggan run is: `u`, px along the ground from the tree's trunk towards the window's
// middle (so it runs left to right or right to left), and `h`, px up from the leaves. Each critter has a
// list of keys (where it is at set times, and what it's doing from there), and the scene is drawn from
// them by the scenes' clock.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../../utils/format.ts";
import { CRITTERS } from "../../visitors/critters.ts";
import type { Look } from "../../visitors/visit.ts";
import { Bubble, Lob, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- The drawings ----------
const PAINT = { G: "#2f5a2a", g: "#4a7d3a", D: "#22421f", N: "#7a4a22", n: "#5a3518", R: "#c8302a", r: "#8f1f1c", L: "#b5803f", l: "#8a5a2b", W: "#c99a55", w: "#9a6c34" };
const CROWN_W = 26, CROWN_H = 18, TREE_H = 31;   // drift pixels: a round crown on a trunk, 78 px wide and 93 tall

// The crown: a round of dark green, lighter where the sun's on it (up and to the back), darker underneath.
export const CROWN = Array.from({ length: CROWN_H }, (_, r) => Array.from({ length: CROWN_W }, (_, c) => {
  const dx = (c + 0.5 - CROWN_W / 2) / (CROWN_W / 2), dy = (r + 0.5 - CROWN_H / 2) / (CROWN_H / 2);
  if (dx * dx + dy * dy > 1) return ".";
  if (dx < 0.1 && dy < -0.15 && (c + 2 * r) % 3 === 0) return "g";
  if (dy > 0.45 && (3 * c + r) % 4 === 0) return "D";
  return "G";
}).join(""));
// The trunk, coming up into the crown, with a root out each side.
export const TRUNK = Array.from({ length: TREE_H }, (_, r) => {
  const row = Array<string>(CROWN_W).fill(".");
  if (r >= CROWN_H - 4) { row[11] = "N"; row[12] = "N"; row[13] = "N"; row[14] = "n"; }
  if (r === CROWN_H - 1 || r === CROWN_H) { row[9] = "N"; row[10] = "N"; }   // a bough going off to the back
  if (r === TREE_H - 1) { row[10] = "n"; row[15] = "n"; }
  return row.join("");
});
const APPLE = [".n", "RR", "Rr"];                                          // 6 px wide, 9 tall
const LADDER = Array.from({ length: 20 }, (_, r) => (r % 4 === 1 ? "LLLLL" : "L...l"));   // 15 px wide, 60 tall
const LADDER_FLAT = Array.from({ length: 5 }, (_, c) => LADDER.map((row) => row[c]).join(""));   // carried on its side
// The basket, with up to eight apples heaped in it (where each goes, in order).
const BASKET = ["...www...", "..w...w..", ".w.....w.", "WWWWWWWWW", "WwWwWwWwW", ".WwWwWwW.", "..WWWWW.."];
const HEAP = [[2, 2], [2, 4], [2, 6], [2, 3], [2, 5], [1, 4], [1, 3], [1, 5]] as const;
export const basketRows = (n: number) => BASKET.map((row, r) => [...row].map((ch, c) => (HEAP.slice(0, n).some(([hr, hc]) => hr === r && hc === c) ? "R" : ch)).join(""));
const BASKETS = Array.from({ length: HEAP.length + 1 }, (_, n) => basketRows(n)); // with none to all eight (made once: it's drawn at every step)

// ---------- Where it goes ----------
// The apples on the tree, (u, h) of each one's middle and bottom. The first is the one that falls; the
// others are picked, the high ones by the squirrel, the low ones by the scarecrow.
export const APPLES = [[22, 66], [-20, 76], [-28, 54], [-4, 84], [30, 52], [12, 78], [2, 46], [16, 42]] as const;
const HIGH = 64;
const LADDER_FOOT = -36, LADDER_TOP = [-22, 56] as const, BOUGH = [-10, 60] as const;   // where the ladder stands, and the squirrel climbs to
const BASKET_U = 70, BY_BASKET = 48, PROPS = -50, REACHES = 10;   // the basket, the hedgehog beside it; the scarecrow by the ladder and under the tree
export const UNDER = APPLES[0][0];   // where the hedgehog stands, looking up
const SPAN = 170, MIDDLE = 10;       // px of clear ground it takes, and the middle of that, along u
const SPEED = 120;                   // px a second they walk at

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number }

// Where the tree stands (x0 px), which way the rest of it goes (towards the window's middle), where the
// critters come from and go back to (the window's nearer edge, behind the tree), and how long that takes
// them. null when there's no room: a stretch of ground with nothing over it and no pile on it.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 0, maxRange: 2 }, rand);
  if (c == null) return null;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * MIDDLE;
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2000, ms(BASKET_U))), exit: Math.min(5000, Math.max(1500, ms(BASKET_U))) };
}

// ---------- The scene, in ms ----------
// Times are from when they're at the tree (the walk in before it is `lead`).
const PROPPED = 900;                                // the ladder's up
export const FALL = 4300, HIT = FALL + 450;         // the first apple comes loose, and lands on the hedgehog's head
const SITS = HIT + 500, BOUNCED = SITS + 500;      // it sits there half a second, then bounces off on to the ground beside it
const ROLLED = BOUNCED + 400;                      // and rolls on, clear of the hedgehog
export const ROLLS = 24;                           // how far along it ends up from where it fell (px: the hedgehog's 27 wide, the apple 6)
const DIZZY = HIT + 2900;                           // the stars go
const PICK = 9600, PICK_EVERY = 1000, TOSS = 700;   // the rest are picked one a second, and tossed into the basket
const IN_BASKET = 8600;                             // when the hedgehog puts the one that hit it in
const LADDER_DOWN = 18900;
export const LEAVE = 20200;                         // the hedgehog picks the basket up, and off they go
export const APPLES_MS = 5000 + LEAVE + 5000 + 400;

// The order the others are picked in: high and low in turn.
const ORDER = [1, 2, 3, 4, 5, 6, 7] as const;
export const pickedAt = (i: number) => PICK + ORDER.indexOf(i as (typeof ORDER)[number]) * PICK_EVERY;
const picker = (i: number) => (APPLES[i][1] >= HIGH ? SQUIRREL : SCARECROW);

// How many apples are in the basket at a time.
export const inBasket = (t: number) => (t >= IN_BASKET ? 1 : 0) + ORDER.filter((i) => t >= pickedAt(i) + TOSS).length;
// Whether each apple's still on the tree.
export const onTree = (t: number) => APPLES.map((_, i) => (i === 0 ? t < FALL : t < pickedAt(i)));
export const ladderUp = (t: number) => t >= PROPPED && t < LADDER_DOWN;

// ---------- What each critter does ----------
const SQUIRREL = 0, HEDGEHOG = 1, SCARECROW = 2;   // the order of the cast's looks (visitors/critters.ts)
const WHO = ["squirrel", "hedgehog", "scarecrow"] as const;
type Act = "walk" | "stand" | "climb" | "shake" | "reach" | "wobble";
type Carry = "ladder" | "basket" | "apple";
// Where a critter is from `t`, until the next key (`u` and `h` are got to by then), what it's doing, what
// it's carrying, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; h: number; act: Act; carry?: Carry; face?: 1 | -1 }

export function keys(who: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [];
  const at = (t: number, u: number, h: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, h, act, ...more });
  const reaches = (from: number) => ORDER.filter((i) => picker(i) === who).forEach((i) => {
    const t = pickedAt(i); at(t - 200, from, who === SQUIRREL ? BOUGH[1] : 0, "reach"); at(t + 300, from, who === SQUIRREL ? BOUGH[1] : 0, "stand", { face: 1 });
  });
  if (who === SQUIRREL) {
    at(-go.lead + 300, go.uEdge, 0, "walk");
    at(300, -22, 0, "stand", { face: 1 });
    at(1300, -22, 0, "walk");
    at(1600, LADDER_FOOT, 0, "climb");
    at(2800, LADDER_TOP[0], LADDER_TOP[1], "walk");
    at(3200, BOUGH[0], BOUGH[1], "stand", { face: 1 });
    at(3400, BOUGH[0], BOUGH[1], "shake");
    at(5000, BOUGH[0], BOUGH[1], "stand", { face: 1 });
    reaches(BOUGH[0]);
    at(16800, BOUGH[0], BOUGH[1], "walk");
    at(17200, LADDER_TOP[0], LADDER_TOP[1], "climb");
    at(18400, LADDER_FOOT, 0, "walk");
    at(18800, -22, 0, "stand", { face: 1 });
    at(LEAVE, -22, 0, "walk");
  } else if (who === HEDGEHOG) {
    at(-go.lead, go.uEdge, 0, "walk", { carry: "basket" });
    at(0, BASKET_U, 0, "stand", { face: -1 });
    at(1600, BASKET_U, 0, "walk");
    at(2400, UNDER, 0, "stand", { face: -1 });
    at(HIT, UNDER, 0, "wobble", { face: -1 });
    at(DIZZY - 400, UNDER, 0, "walk");
    at(DIZZY + 100, UNDER + ROLLS, 0, "stand");
    at(DIZZY + 300, UNDER + ROLLS, 0, "walk", { carry: "apple" });
    at(IN_BASKET, BY_BASKET, 0, "stand", { face: -1 });
    at(LEAVE - 300, BY_BASKET, 0, "walk");
    at(LEAVE, BASKET_U, 0, "stand", { carry: "basket", face: -1 });
    at(LEAVE + 200, BASKET_U, 0, "walk", { carry: "basket" });
  } else {
    at(-go.lead + 150, go.uEdge, 0, "walk", { carry: "ladder" });
    at(150, PROPS, 0, "stand", { carry: "ladder", face: 1 });
    at(PROPPED, PROPS, 0, "stand", { face: 1 });
    at(8800, PROPS, 0, "walk");
    at(9400, REACHES, 0, "stand", { face: 1 });
    reaches(REACHES);
    at(16800, REACHES, 0, "walk");
    at(17800, PROPS, 0, "stand", { face: 1 });
    at(LADDER_DOWN, PROPS, 0, "stand", { carry: "ladder", face: 1 });
    at(LEAVE, PROPS, 0, "walk", { carry: "ladder" });
  }
  at(LEAVE + 200 + go.exit, go.uEdge, 0, "walk", { carry: who === HEDGEHOG ? "basket" : who === SCARECROW ? "ladder" : undefined });
  return out.sort((a, b) => a.t - b.t);
}

export interface Pose { u: number; h: number; act: Act; face: 1 | -1; carry?: Carry }

// Where a critter is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), h: lerp(a.h, b.h, p), act: a.act, face: a.face ?? (b.u < a.u ? -1 : 1), carry: a.carry };
}

// Where the first apple is as it falls and bounces off (u, h up from the ground under it), till it's
// picked up again; null while it's on the tree or once it's gone in the basket.
export function fallen(t: number): { u: number; h: number } | null {
  const [u0, h0] = APPLES[0];
  if (t < FALL || t >= DIZZY + 300) return null;
  if (t < HIT) return { u: u0, h: lerp(h0, 33, share(t, FALL, HIT - FALL) ** 2) };   // (a hedgehog's 33 px tall)
  if (t >= BOUNCED) return { u: lerp(u0 + 16, u0 + ROLLS, 1 - (1 - share(t, BOUNCED, ROLLED - BOUNCED)) ** 2), h: 0 };
  const p = share(t, SITS, BOUNCED - SITS);
  return { u: lerp(u0, u0 + 16, p), h: lerp(33, 0, p) + 16 * Math.sin(Math.PI * p) };
}

// ---------- What's said ----------
const OUCH = ["Ow. Found one, though.", "That's one picked, then.", "I saw stars. Three of them."];
const SAYS = (ouch: string): readonly (readonly [number, number, string])[] => [
  [300, SCARECROW, "Ladder's up. Mind the rungs."],
  [3500, SQUIRREL, "Shake it loose!"],
  [HIT + 300, SQUIRREL, "Sorry! Sorry!"],
  [HIT + 2200, HEDGEHOG, ouch],
  [PICK - 300, SCARECROW, "Gently, into the basket."],
  [pickedAt(5) + 100, SQUIRREL, "Catch!"],
  [LEAVE - 1400, HEDGEHOG, "Pie, then?"],
  [LEAVE + 400, SQUIRREL, "Crumble!"],
];

// ---------- Drawing ----------
// Where each apple hangs in the crown, and the ladder against it.
const HUNG: readonly CSSProperties[] = APPLES.map(([u, h]) => ({ left: u - 3, bottom: h - (TREE_H - CROWN_H) * PX }));
const PROPPED_AT: CSSProperties = { left: LADDER_FOOT - 7 };

export function ApplesScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  useCues(t, [[lead + LEAVE + 200 + exit + 400, () => doing.done()]]);
  const [plan] = useState(() => ({ keys: [0, 1, 2].map((w) => keys(w, go)), says: SAYS(pick(rand, OUCH)) }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  const [base] = useState(() => ground(0));   // what the tree stands on: where it came up, whatever lands since
  const looks = CRITTERS.looks as readonly Look[];
  const poses = plan.keys.map((list) => pose(list, tau));
  const leg = (Math.floor(t / 240) % 2) as 0 | 1;
  const shaking = tau >= 3400 && tau < 5000;
  const up = onTree(tau), count = inBasket(tau);

  // How high a critter's feet are. Up the ladder and on the bough it's the tree that holds it, not the
  // leaves under it (a leaf landing there would bob it): it steps off them over the first rung or two.
  const feet = (po: Pose) => lerp(ground(po.u), base, Math.min(1, po.h / (4 * PX))) + po.h;

  const critters = poses.map((po, w) => {
    const moving = po.act === "walk" || po.act === "climb";
    const hop = po.act === "shake" ? Math.floor(tau / 300) : po.act === "reach" ? 1 : w === HEDGEHOG && po.act === "stand" && po.u === BY_BASKET ? count : undefined;
    return (
      <Visitor key={w} x={xOf(po.u)} y={feet(po)} faces={(po.face * dir) as 1 | -1} frame={moving ? leg : 0}
        hop={hop} look={looks[w]} className={cx(`orch-${WHO[w]}`, po.act === "wobble" && "orch-wobble")}>
        {po.carry === "ladder" && <Pixels className="orch-carry-ladder" rows={LADDER_FLAT} paint={PAINT} />}
        {po.carry === "basket" && <Pixels className="orch-carry-basket" rows={BASKETS[tau >= LEAVE ? count : 0]} paint={PAINT} />}
        {po.carry === "apple" && <Pixels className="orch-carry-apple" rows={APPLE} paint={PAINT} />}
      </Visitor>
    );
  });

  // The first apple, falling, and the bonk.
  const fell = fallen(tau);
  const head = ground(UNDER) + 33;
  const dizzy = tau >= HIT && tau < DIZZY;

  // The others, tossed into the basket as they're picked.
  const tossed = ORDER.filter((i) => tau >= pickedAt(i) && tau < pickedAt(i) + TOSS).map((i) => (
    <Lob key={i} from={[xOf(APPLES[i][0]), base + APPLES[i][1] + 3]} to={[xOf(BASKET_U), ground(BASKET_U) + 12]} ms={TOSS} peak={picker(i) === SQUIRREL ? 6 : 24}>
      <Pixels className="orch-tossed" rows={APPLE} paint={PAINT} />
    </Lob>
  ));

  const say = plan.says.find(([from]) => tau >= from && tau < from + 1700);
  let bubble: ReactNode = null;
  if (say) {
    const po = poses[say[1]];
    bubble = <Bubble x={xOf(po.u)} y={feet(po) + 41} text={say[2]} />;
  }

  return (
    <div className="orch-scene" aria-hidden="true">
      <div className={cx("orch-tree", tau >= LEAVE + 200 && "going")} style={placed(x0, base)}>
        <div className="orch-flip" style={{ transform: `scaleX(${dir})` }}>
          <Pixels className="orch-trunk" rows={TRUNK} paint={PAINT} />
          <div className={cx("orch-crown", shaking && "shaking")}>
            <Pixels className="orch-leaves" rows={CROWN} paint={PAINT} />
            {HUNG.map((at, i) => up[i] && <Pixels key={i} className="orch-apple" style={at} rows={APPLE} paint={PAINT} />)}
          </div>
          {ladderUp(tau) && <Pixels className="orch-ladder" style={PROPPED_AT} rows={LADDER} paint={PAINT} />}
        </div>
      </div>
      {tau >= 0 && tau < LEAVE && <Pixels className="orch-basket" style={placed(xOf(BASKET_U) - 13, ground(BASKET_U))} rows={BASKETS[count]} paint={PAINT} />}
      {critters}
      {fell && <Pixels className="orch-fall" style={placed(xOf(fell.u) - 3, ground(fell.u) + fell.h)} rows={APPLE} paint={PAINT} />}
      {tau >= HIT && tau < HIT + 700 && <b className="orch-bonk" style={placed(xOf(UNDER + 10), head + 4)}>Bonk!</b>}
      {dizzy && <div className="orch-stars" style={placed(xOf(UNDER), head + 3)}><i /><i /><i /></div>}
      {tossed}
      {bubble}
    </div>
  );
}

export const APPLE_PICKING: Activity = {
  name: "apples",
  ms: APPLES_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (the room can go between its being picked and its starting)
    return at ? <ApplesScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
