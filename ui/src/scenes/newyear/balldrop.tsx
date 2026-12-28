// The ball drop: five dwarves march in with the parts, level a stretch of confetti, and put up a tall
// grey mast with guy-lines and a gold cap, a winch at its foot and a big countdown sign beside it. They
// haul a glitter ball to the top with the winch, then let it down as the sign counts from ten; at the
// bottom it bursts into confetti, they cheer and wish everyone a happy New Year, and take the lot down
// and carry it off. Any time New Year's on, not only at midnight (the stage's finale, finale.tsx, is
// the midnight one), and it doesn't need the stage. Only for looks: it takes no clicks
// (styles/newyear-balldrop.css; scenes/Ground.tsx shows and stops it).
//
// Everything is worked out in `u`: px along from the mast's foot towards the sign (which is towards
// the window's middle, so u runs left to right or right to left), and `h`: px up. Each dwarf has a list
// of keys (where it is at set times, and what it's doing from there), as the toboggan run's elves do,
// and the scene is drawn from them by the scenes' clock.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { INK } from "../../visitors/moves.ts";
import { year } from "../../visitors/dwarves.ts";
import { Bubble, Pixels, Visitor, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { findSpot } from "../script.ts";
import { depthAt, lerp, pick, share, useCues } from "../winter/mounds.tsx";

// ---------- The drawings ----------
const PAINT = { ...INK, D: "#1d1a2b" };   // (D: the sign's dark face)

function grid(w: number, h: number) {
  const g = Array.from({ length: h }, () => Array<string>(w).fill("."));
  return {
    put(c: number, r: number, ch: string) { if (g[r]?.[c] !== undefined) g[r][c] = ch; },
    rows: () => g.map((row) => row.join("")),
  };
}

// The mast in three goes: its lower half on a base plate, its upper half with the gold cap, and the
// guy-lines from near its top out to a stake each side. 31 drift pixels wide (the stakes), 52 tall.
const MAST_W = 31, MAST_H = 52, MID = 15;
const LOWER = grid(MAST_W, MAST_H), UPPER = grid(MAST_W, MAST_H), GUYS = grid(MAST_W, MAST_H);
for (let r = 26; r < MAST_H; r++) { LOWER.put(MID - 1, r, "S"); LOWER.put(MID, r, "A"); }
for (let c = MID - 3; c <= MID + 2; c++) LOWER.put(c, MAST_H - 1, "s");
for (let r = 3; r < 26; r++) { UPPER.put(MID - 1, r, "S"); UPPER.put(MID, r, "A"); }
UPPER.put(MID - 1, 0, "Y"); UPPER.put(MID, 0, "Y");
for (let c = MID - 2; c <= MID + 1; c++) { UPPER.put(c, 1, c === MID - 2 ? "W" : "Y"); UPPER.put(c, 2, "y"); }
const GUY_TOP = 8;
for (let r = GUY_TOP + 1; r < MAST_H; r++) {
  const out = Math.round(((r - GUY_TOP) * MID) / (MAST_H - 1 - GUY_TOP));
  GUYS.put(MID - 1 - out, r, "s"); GUYS.put(MID + out, r, "s");
}
for (const c of [0, MAST_W - 1]) { GUYS.put(c, MAST_H - 2, "N"); GUYS.put(c, MAST_H - 1, "N"); }
const LOWER_ROWS = LOWER.rows(), UPPER_ROWS = UPPER.rows(), GUY_ROWS = GUYS.rows();

// The glitter ball: silver, with white and gold facets.
const BALL = [
  "..sSWSs..",
  ".SYSWSYS.",
  "SWSYSWSYs",
  "SSWSYSWSs",
  "SYSWSSYSs",
  "SWSYSWSss",
  "sSYSWSYSs",
  ".sSWSYSs.",
  "..sssss..",
];
const BALL_PX = BALL.length * PX;

// The winch: a drum on two posts (its crank's drawn by the stylesheet, so it can turn).
const WINCH = ["A.....A", "AsSsSsA", "AsSsSsA", "A.....A", "NNNNNNN"];

// The sign: a dark board in a gold frame on two legs, with what it shows lit on it.
const SIGN_W = 20, BOARD_H = 14, LEGS_H = 8;
const DIGITS: Readonly<Record<string, readonly string[]>> = {
  0: ["XXX", "X.X", "X.X", "X.X", "XXX"], 1: [".X.", "XX.", ".X.", ".X.", "XXX"], 2: ["XXX", "..X", "XXX", "X..", "XXX"],
  3: ["XXX", "..X", "XXX", "..X", "XXX"], 4: ["X.X", "X.X", "XXX", "..X", "..X"], 5: ["XXX", "X..", "XXX", "..X", "XXX"],
  6: ["XXX", "X..", "XXX", "X.X", "XXX"], 7: ["XXX", "..X", "..X", "..X", "..X"], 8: ["XXX", "X.X", "XXX", "X.X", "XXX"],
  9: ["XXX", "X.X", "XXX", "..X", "XXX"],
};

// The sign showing `text` (digits), each lit pixel `scale` drift pixels square, in the board's middle.
export function signRows(text: string, scale: number): string[] {
  const g = grid(SIGN_W, BOARD_H + LEGS_H);
  for (let r = 0; r < BOARD_H; r++) for (let c = 0; c < SIGN_W; c++) {
    g.put(c, r, r === 0 || r === BOARD_H - 1 || c === 0 || c === SIGN_W - 1 ? "y" : "D");
  }
  for (let r = BOARD_H; r < BOARD_H + LEGS_H; r++) { g.put(3, r, "N"); g.put(SIGN_W - 4, r, "N"); }
  const chars = [...text].filter((ch) => DIGITS[ch]);
  const wide = chars.length * 3 * scale + Math.max(0, chars.length - 1) * scale;
  const left = Math.floor((SIGN_W - wide) / 2), top = Math.floor((BOARD_H - 5 * scale) / 2);
  chars.forEach((ch, i) => DIGITS[ch].forEach((row, r) => [...row].forEach((on, c) => {
    if (on !== "X") return;
    for (let a = 0; a < scale; a++) for (let b = 0; b < scale; b++) g.put(left + i * 4 * scale + c * scale + b, top + r * scale + a, i % 2 ? "P" : "Y");
  })));
  return g.rows();
}

// What each dwarf carries in, and out again.
const POLE = ["SSSSSSSSSSSS", "AAAAAAAAAAAA"];
const BOX = ["yyyyyyy", "yDDDDDy", "yyyyyyy"];
const POLE_DOWN = POLE.map((r) => r.slice(0, 8));   // the last length of it, carried out again
const LOADS = [POLE, POLE, BALL, WINCH, BOX] as const;

// ---------- Where it goes ----------
const SPAN = 310;    // px of clear confetti it takes: from behind the winch to past the watchers
const BACK = 80;     // px of that behind the mast
const DWARVES = [0, 1, 2, 3, 4] as const;
const WINCH_U = -24, SIGN_U = 78;               // the winch's middle, and the sign's
const HOME = [142, 166, 190, -42, 118];         // where each stands while it's not working (the winder by the winch)
const WORK = [0, 0, 6, WINCH_U, SIGN_U];        // where each puts its part up: the mast's halves, the guy-lines, the winch, the sign
const SPEED = 160;                              // px a second they march at
const FOOT_H = 3, TOP_H = (MAST_H - 3) * PX - BALL_PX - 2;   // the ball's bottom, px up from the mast's foot, at the bottom and the top

export interface Place { x0: number; dir: 1 | -1; uEdge: number; lead: number; exit: number; mid: number; level: number }

// Where the drop goes: the mast's foot (x0 px), which way the sign is from it (towards the window's
// middle), where the dwarves come from and go to and how long that takes them; and the stretch it takes
// (its middle, px), and how deep the confetti's left there once it's levelled. null when there's no room.
export function place(stage: Stage, rand: () => number = stage.rand): Place | null {
  const c = findSpot(stage, { span: SPAN, minDepth: 1, maxRange: 10 }, rand);
  if (c == null) return null;
  const cols = stage.drift.slice(Math.max(0, Math.floor((c - SPAN / 2) / PX)), Math.ceil((c + SPAN / 2) / PX) + 1);
  const level = cols.length ? Math.min(...cols) : 0;
  const dir = c < stage.width / 2 ? 1 : -1, x0 = c - dir * (SPAN / 2 - BACK);
  const uEdge = dir * ((dir > 0 ? -40 : stage.width + 40) - x0);
  const ms = (from: number) => Math.round((Math.abs(uEdge - from) / SPEED) * 1000);
  return { x0, dir, uEdge, lead: Math.min(5000, Math.max(2500, ms(HOME[2]))), exit: Math.min(4500, Math.max(1500, ms(0))), mid: c, level };
}

// ---------- The scene, in ms ----------
// Times are from when the dwarves reach their places (the march before is `lead`).
const STEP = 1400;                                  // each dwarf puts one part up: it walks over, hammers, walks back
export const HOIST = 5 * STEP + 1200;               // the ball's hooked on, and up it goes
const HAUL = 4000;
export const COUNT = HOIST + HAUL + 1800;           // the sign starts at ten, and the ball comes down
export const BURST = COUNT + 10_000;                // it's at the bottom: confetti
const CHEER = 2600;                                 // they cheer, then go over to take it down
export const CARRY = BURST + 3600;
const TAKE = 600;                                   // between one of them taking a part down and the next
export const BALL_DROP_MS = 5000 + CARRY + 4 * TAKE + 400 + 4500 + 300;

// Which parts are up at a time (ms from when the dwarves are in place): up one by one, and down again in
// turn, the sign first, as the dwarves take them.
export function standing(t: number) {
  const up = (k: number) => t >= k * STEP + 700, down = (k: number) => t < CARRY + TAKE * k;
  return { lower: up(0) && down(4), upper: up(1) && down(3), guys: up(2) && down(2), winch: up(3) && down(1), sign: up(4) && down(0) };
}

// Where the ball is: in its carrier's hands, set down at the mast's foot, hauled up and let down again,
// and gone once it's burst. h is its bottom, px up from the mast's foot.
export function ballAt(t: number): { where: "carried" | "foot" | "hung"; h: number } | null {
  if (t >= BURST) return null;
  if (t < 2 * STEP + 700) return { where: "carried", h: 0 };
  if (t < HOIST) return { where: "foot", h: FOOT_H };
  if (t < COUNT) return { where: "hung", h: lerp(FOOT_H, TOP_H, share(t, HOIST, HAUL)) };
  return { where: "hung", h: lerp(TOP_H, FOOT_H, share(t, COUNT, BURST - COUNT)) };
}

// What the sign shows: nothing till the count, ten down to one, then the year.
export function shows(t: number, now = new Date()): { text: string; scale: number } {
  if (t < COUNT) return { text: "", scale: 2 };
  if (t < BURST) return { text: String(10 - Math.floor((t - COUNT) / 1000)), scale: 2 };
  return { text: year(now), scale: 1 };
}

// ---------- What each dwarf does ----------
type Act = "walk" | "stand" | "hammer" | "crank" | "cheer";
// Where a dwarf is from `t`, until the next key (`u` is got to by then), and what it's doing: its load
// in its hands, and which way it faces if not the way it's going.
export interface Key { t: number; u: number; act: Act; load?: boolean; face?: 1 | -1 }

export function keys(e: number, go: Pick<Place, "uEdge" | "lead" | "exit">): Key[] {
  const out: Key[] = [], s = e * STEP, home = HOME[e], faceMast = (home < 0 ? 1 : -1) as 1 | -1;
  const at = (t: number, u: number, act: Act, more: Partial<Key> = {}) => out.push({ t, u, act, ...more });
  at(-go.lead + 250 * e, go.uEdge, "walk", { load: true });
  at(250 * e, home, "stand", { load: true, face: faceMast });
  at(s, home, "walk", { load: true });
  at(s + 700, WORK[e], "hammer");
  at(s + 1500, WORK[e], "walk");
  at(s + 2200, home, "stand", { face: faceMast });
  if (e === 2) {   // hooks the ball on
    at(HOIST - 1300, home, "walk");
    at(HOIST - 600, 6, "hammer", { face: -1 });
    at(HOIST, 6, "walk");
    at(HOIST + 900, home, "stand", { face: -1 });
  }
  if (e === 3) {   // winds it up, and lets it down
    at(HOIST, home, "crank", { face: 1 });
    at(HOIST + HAUL, home, "stand", { face: 1 });
    at(COUNT, home, "crank", { face: 1 });
  }
  at(BURST, home, "cheer", { face: faceMast });
  // Then over to take a part down (the sign first, the mast's foot last), and away with it.
  const took = CARRY + TAKE * (4 - e);
  at(BURST + CHEER, home, "walk");
  at(took - 300, WORK[e], "hammer");
  at(took, WORK[e], "stand", { load: true });
  at(took + 400, WORK[e], "walk", { load: true });
  at(took + 400 + go.exit, go.uEdge, "walk", { load: true });
  return out;
}

export interface Pose { u: number; act: Act; face: 1 | -1; load: boolean }

// Where a dwarf is at `t` by its keys.
export function pose(list: readonly Key[], t: number): Pose {
  const i = Math.max(0, list.findLastIndex((k) => k.t <= t)), a = list[i], b = list[i + 1] ?? a;
  const p = b.t > a.t ? share(t, a.t, b.t - a.t) : 1;
  return { u: lerp(a.u, b.u, p), act: a.act, face: a.face ?? (b.u < a.u ? -1 : 1), load: !!a.load };
}

// ---------- What's said ----------
const SAYS = {
  hook: ["Mind the glitter.", "Don't drop it. It's the only one.", "Who polished this?"],
  after: ["Same time next year?", "Who's sweeping this up?", "Best ball yet.", "Again! Again!"],
};
type Line = readonly [number, number, string];
function linesOf(plan: { hook: string; after: string }): Line[] {
  return [
    [300, 0, "Pole up, ball down. Easy."], [3000, 1, "Is it straight?"], [4600, 2, "Straight enough."],
    [HOIST - 600, 2, plan.hook], [HOIST + 600, 3, "Heave!"], [HOIST + 2400, 3, "Ho!"],
    [COUNT - 1600, 4, "Everyone ready?"], [COUNT + 100, 1, "Ten!"],
    [COUNT + 7000, 0, "Three!"], [COUNT + 8000, 1, "Two!"], [COUNT + 9000, 2, "One!"],
    [BURST + 100, 0, "Happy New Year!"], [BURST + 1900, 4, plan.after],
  ];
}

// ---------- Drawing ----------
const FLECKS = 28;   // pieces in the burst
export function BallDropScene({ stage, doing, at: go, rand }: { stage: Stage; doing: ViewProps["doing"]; at: Place; rand: () => number }) {
  const t = useSceneClock();
  const { x0, dir, lead, exit } = go;
  const endAt = lead + CARRY + 4 * TAKE + 400 + exit + 300;
  const [plan] = useState(() => ({
    keys: DWARVES.map((e) => keys(e, go)),
    hook: pick(rand, SAYS.hook), after: pick(rand, SAYS.after),
    // Where each piece of the burst flies to (px from where it burst), and its colour.
    flecks: Array.from({ length: FLECKS }, (_, i) => ({ dx: Math.round((rand() - 0.5) * 110), up: Math.round(30 + rand() * 60), hue: i % 6, at: Math.round(rand() * 120) })),
  }));
  const tau = t - lead;
  const xOf = (u: number) => x0 + dir * u, ground = (u: number) => stage.surface(xOf(u));
  // What the mast stands on: the levelled confetti, not what's piled on its foot after the burst.
  const base = stage.surface(x0) - (depthAt(stage, x0) - go.level) * PX;
  // The stretch is levelled as they get there; the burst piles some back round the mast's foot; then
  // it's theirs till they've gone.
  useCues(t, [[lead, () => doing.dig(go.mid, SPAN / 2, go.level)], [lead + BURST + 900, () => doing.pile(x0, 45, 2)], [endAt, () => doing.done()]]);

  const up = standing(tau);
  const poses = DWARVES.map((e) => pose(plan.keys[e], tau));
  const leg = Math.floor(t / 240) % 2 as 0 | 1;
  const ball = ballAt(tau);
  const sign = shows(tau);
  const written = useMemo(() => signRows(sign.text, sign.scale), [sign.text, sign.scale]); // (redrawn only when it says something else)
  const flip = { transform: `scaleX(${dir})` };
  const mastLeft = -(MID * PX);
  const winchAt = { x: xOf(WINCH_U), y: base };

  // The rope, while the ball hangs on it: from the winch's drum up over the cap, and down to the ball.
  let rope: ReactNode = null;
  if (ball?.where === "hung") {
    const topY = base + (MAST_H - 1) * PX, drumX = xOf(WINCH_U + 6), drumY = base + 3 * PX;
    const mastX = xOf(0), dx = mastX - drumX, dy = topY - drumY;
    rope = (
      <>
        <i className="bd-rope" style={{ ...placed(drumX, drumY), width: Math.hypot(dx, dy), transform: `rotate(${-Math.atan2(dy, dx)}rad)` }} />
        <i className="bd-rope down" style={{ ...placed(mastX, base + ball.h + BALL_PX), height: topY - base - ball.h - BALL_PX }} />
      </>
    );
  }

  const walkers = DWARVES.map((e) => {
    const po = poses[e], x = xOf(po.u);
    const hop = po.act === "hammer" ? Math.floor(tau / 480) : po.act === "crank" ? Math.floor(tau / 600) : po.act === "cheer" ? Math.floor((tau + e * 130) / 400) : undefined;
    const carried = po.load && (e !== 2 || ball?.where === "carried" || tau > CARRY);
    return (
      <Visitor key={e} x={x} y={ground(po.u)} faces={(po.face * dir) as 1 | -1} frame={po.act === "walk" ? leg : 0} hop={hop}>
        {carried && <Pixels className={e === 2 && tau < CARRY ? "bd-carry ball" : "bd-carry"} rows={e === 2 && tau > CARRY ? POLE_DOWN : LOADS[e]} paint={PAINT} />}
      </Visitor>
    );
  });

  // What's said, over whoever says it (each line till the next, two seconds at most).
  const lines = linesOf(plan);
  const i = lines.findLastIndex(([from]) => tau >= from);
  const say = i >= 0 && tau < Math.min(lines[i][0] + 1800, lines[i + 1]?.[0] ?? Infinity) ? lines[i] : null;
  const bubble = say ? <Bubble x={xOf(poses[say[1]].u)} y={ground(poses[say[1]].u) + 41} text={say[2]} /> : null;

  const burstX = xOf(0), burstY = base + FOOT_H + BALL_PX / 2;
  return (
    <div className="bd-scene" aria-hidden="true">
      <div className="bd-mast" style={placed(x0, base)}>
        <div className="bd-flip" style={flip}>
          {up.guys && <Pixels className="bd-part" style={{ left: mastLeft }} rows={GUY_ROWS} paint={PAINT} />}
          {up.lower && <Pixels className="bd-part" style={{ left: mastLeft }} rows={LOWER_ROWS} paint={PAINT} />}
          {up.upper && <Pixels className="bd-part" style={{ left: mastLeft }} rows={UPPER_ROWS} paint={PAINT} />}
        </div>
      </div>
      {up.winch && (
        <div className="bd-winch" style={placed(winchAt.x, winchAt.y)}>
          <Pixels className="bd-part" style={{ left: -10 }} rows={WINCH} paint={PAINT} />
          <i className={poses[3].act === "crank" ? "bd-crank turn" : "bd-crank"} />
        </div>
      )}
      {up.sign && <Pixels className="bd-sign" style={{ ...placed(xOf(SIGN_U) - (SIGN_W * PX) / 2, base) }} rows={written} paint={PAINT} />}
      {rope}
      {ball && ball.where !== "carried" && (
        <div className="bd-ball" style={placed(xOf(0), base + ball.h)}>
          <Pixels className="bd-part" style={{ left: -BALL_PX / 2 }} rows={BALL} paint={PAINT} />
          {ball.where === "hung" && <span className="bd-sparkles"><i /><i /><i /><i /></span>}
        </div>
      )}
      {tau >= BURST && tau < BURST + 2400 && (
        <div className="bd-burst" style={placed(burstX, burstY)}>
          {plan.flecks.map((f, k) => (
            <i key={k} className={`c${f.hue}`} style={{ "--dx": `${f.dx}px`, "--up": `${-f.up}px`, "--down": `${burstY - base}px`, animationDelay: `${f.at}ms` } as CSSProperties} />
          ))}
        </div>
      )}
      {walkers}
      {bubble}
    </div>
  );
}

export const BALL_DROP: Activity = {
  name: "balldrop",
  ms: BALL_DROP_MS,
  every: [300_000, 600_000],
  can: (stage) => place(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [at] = useState(() => place(stage, rand));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!at) live.current.done(); }, [at]); // (no room for it after all: it's over at once)
    return at ? <BallDropScene stage={stage} doing={doing} at={at} rand={rand} /> : null;
  },
};
