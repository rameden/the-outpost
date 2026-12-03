// Two elves build a snowman each on a flat stretch of the drift: each rolls three snowballs (they grow
// as they roll), stacks them and dresses its snowman, both of them fine ones. Then one elf brings out a
// top hat for its snowman as a last touch; sparkles go up, the snowman wiggles, hops, says hello, and
// bounds away off the edge of the window, hat and all, with its builder running after it. The scene
// ends once it's gone.

import { useRef, useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { d, SPARK } from "../../visitors/moves.ts";
import type { Drawing } from "../../visitors/visit.ts";
import { PX, type Activity, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { ELF } from "../../visitors/elves.ts";
import { findSpot, useScript, type Wish } from "../script.ts";

// ---------- The drawings ----------

const SNOW: Record<string, string> = { w: "var(--snow-body)", L: "var(--snow-rim)" };
const rounds = new Map<number, string[]>();
// A ball of snow n pixels across, shaded on its lower right.
function round(n: number): string[] {
  let rows = rounds.get(n);
  if (!rows) {
    const r = n / 2;
    rows = Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => {
      const dx = x + 0.5 - r, dy = y + 0.5 - r;
      return dx * dx + dy * dy > r * r ? "." : dx + dy > r * 0.7 ? "L" : "w";
    }).join(""));
    rounds.set(n, rows);
  }
  return rows;
}

const TOP_HAT = d("..KKK..", "..KKK..", "..KRK..", "KKKKKKK");

// How each snowman is dressed. Each piece is a drawing and where it goes: from the middle of the
// head or the middle ball (x its left edge, y its bottom edge, in px).
interface Piece { art: Drawing; on: "head" | "middle"; x: number; y: number }
interface Rig {
  sizes: readonly [number, number, number]; // the ball, the middle and the head, in pixels across
  kit: Record<string, Piece>;
  order: readonly string[];                 // the order the elf puts them on (the top hat comes later)
}
const DAPPER: Rig = {
  sizes: [9, 7, 5], order: ["scarf", "nose", "eyes", "buttons", "arms"],
  kit: {
    hat: { art: TOP_HAT, on: "head", x: -10, y: 12 },
    scarf: { art: d("RRRRRRR", "rr..RR.", "....RR."), on: "middle", x: -10, y: 12 },
    nose: { art: d("OOO"), on: "head", x: -3, y: 6 },
    eyes: { art: d(".K.K.", ".....", "K...K", ".KKK."), on: "head", x: -7, y: 0 },
    buttons: { art: d("K", ".", "K", ".", "K"), on: "middle", x: -1, y: 3 },
    arms: { art: d("R...........R", "N...........N", ".NN.......NN.", "...N.....N..."), on: "middle", x: -19, y: 4 },
  },
};
const COSY: Rig = {
  sizes: [9, 7, 5], order: ["hat", "scarf", "nose", "eyes", "buttons", "arms"],
  kit: {
    hat: { art: d("...W...", "..GGG..", ".GGGGG.", "GWGWGWG"), on: "head", x: -10, y: 12 },
    scarf: { art: d("GWGWGWG", "....GW.", "....WG."), on: "middle", x: -10, y: 12 },
    nose: { art: d("OOO"), on: "head", x: -3, y: 6 },
    eyes: { art: d(".K.K.", ".....", ".K.K.", "..K.."), on: "head", x: -7, y: 0 },
    buttons: { art: d("K", ".", "K", ".", "K"), on: "middle", x: -1, y: 3 },
    arms: { art: d("N...........N", ".N.........N.", "..NN.....NN..", "....N...N...."), on: "middle", x: -19, y: 4 },
  },
};
const RIGS = [DAPPER, COSY] as const;
const PAINTS = [ELF.paint, { ...ELF.paint, G: "#3b6ea8", T: "#2d6a8f" }] as const;
// Where the sparkles come up round a snowman coming alive (px from its feet).
const SPARKLES = [[-30, 18], [22, 34], [-24, 52], [26, 8], [-6, 74], [14, 62]] as const;

// ---------- The scene ----------

interface Hand { x: number; faces: -1 | 1; frame: 0 | 1; go: number; hop: number; say: string | null; holds: boolean }
interface Man {
  bottom: number; middle: number; head: number; // what's stacked, in pixels across (0: not yet)
  roll: { dia: number; x: number; go: number } | null; // the ball being rolled along the ground
  kit: readonly string[];                       // what's on it, in the order put on
  x: number; go: number;                        // where it stands, and over how long it's getting there (once it's off)
  heads: -1 | 0 | 1;                            // the way it's running (0: it isn't)
  magic: boolean; alive: boolean; bound: number; // sparkling, wiggling, and how many bounds it's made
  say: string | null;
}
interface Show {
  hands: readonly [Hand, Hand];
  men: readonly [Man, Man];
  leaving: boolean;
}

const SPAN = 270;       // the width of the stretch it needs (px)
const WISH: Wish = { span: SPAN, minDepth: 2, maxRange: 8 }; // (the mounds rise and fall: each snowman stands on the snow where it is)
const APART = 52;       // from the middle to each snowman
const BEHIND = 44;      // from a snowman to where its next ball starts rolling
const PUSH = 22;        // from a ball to the elf rolling it
const STAND = 34;       // from a snowman to where its builder stands
const BOUND = 240;      // how long one of the snowman's bounds takes (ms)
const OFF = 60;         // how far past the window's edge it goes
const MS = 30_000;

const hand = (x: number, faces: -1 | 1): Hand => ({ x, faces, frame: 0, go: 0, hop: 0, say: null, holds: false });
const man = (x: number): Man => ({ bottom: 0, middle: 0, head: 0, roll: null, kit: [], x, go: 0, heads: 0, magic: false, alive: false, bound: 0, say: null });
const start = (c: number): Show => ({
  hands: [hand(c - APART - BEHIND - PUSH, 1), hand(c + APART + BEHIND + PUSH, -1)],
  men: [man(c - APART), man(c + APART)], leaving: false,
});

function Snowmen({ stage, doing, rand }: ViewProps) {
  const [c] = useState(() => findSpot(stage, WISH, rand) ?? stage.width / 2);
  const [show, set] = useState(() => start(c));
  const now = useRef(stage);
  now.current = stage;

  useScript((at) => {
    const hands = (i: 0 | 1, p: Partial<Hand> | ((h: Hand) => Partial<Hand>)) =>
      set((w) => ({ ...w, hands: w.hands.map((h, j) => j === i ? { ...h, ...(typeof p === "function" ? p(h) : p) } : h) as unknown as Show["hands"] }));
    const men = (i: 0 | 1, p: Partial<Man> | ((m: Man) => Partial<Man>)) =>
      set((w) => ({ ...w, men: w.men.map((m, j) => j === i ? { ...m, ...(typeof p === "function" ? p(m) : p) } : m) as unknown as Show["men"] }));
    const hop = (i: 0 | 1) => hands(i, (h) => ({ hop: h.hop + 1 }));
    const say = (i: 0 | 1, t: number, text: string, ms = 1800) => {
      at(t, () => hands(i, { say: text }));
      at(t + ms, () => hands(i, (h) => h.say === text ? { say: null } : {}));
    };
    const speak = (t: number, text: string, ms = 1500) => {
      at(t, () => men(0, { say: text }));
      at(t + ms, () => men(0, (m) => m.say === text ? { say: null } : {}));
    };
    // An elf goes to x over ms, legs going.
    const walk = (i: 0 | 1, t: number, x: number, ms: number, faces: -1 | 1) => {
      at(t, () => hands(i, { x, faces, go: ms, frame: 1 }));
      for (let k = 1; k * 260 < ms; k++) at(t + k * 260, () => hands(i, { frame: k % 2 ? 0 : 1 }));
      at(t + ms, () => hands(i, { frame: 0, go: 0 }));
    };
    // Some snow taken from the drift where a ball's started.
    const dig = (x: number) => {
      const deep = Math.round(now.current.drift[Math.round(x / PX)] ?? 0);
      if (deep >= 2) doing.dig(x, 14, deep - 1);
    };

    // Each snowman: its balls rolled from near it to it (growing as they go) and stacked, then dressed.
    const build = (s: 0 | 1, S: number, dir: 1 | -1, times: { roll: readonly number[]; len: readonly number[]; kit: readonly number[] }, dias: readonly (readonly number[])[], lines: readonly [number, string][]) => {
      const rig = RIGS[s];
      const parts = ["bottom", "middle", "head"] as const;
      const from = S - dir * BEHIND;
      parts.forEach((part, k) => {
        const t = times.roll[k], len = times.len[k], steps = dias[k];
        at(t, () => { hands(s, { x: from - dir * PUSH, faces: dir, go: 0 }); men(s, { roll: { dia: steps[0], x: from, go: 0 } }); dig(from); });
        at(t + 40, () => { hands(s, { x: S - dir * PUSH, go: len, frame: 1 }); men(s, (m) => ({ roll: { ...(m.roll as NonNullable<Man["roll"]>), x: S, go: len } })); });
        steps.forEach((dia, j) => { if (j) at(t + (len * j) / steps.length, () => men(s, (m) => ({ roll: m.roll && { ...m.roll, dia } }))); });
        for (let j = 1; j * 260 < len; j++) at(t + 40 + j * 260, () => hands(s, { frame: j % 2 ? 0 : 1 }));
        at(t + len + 60, () => { men(s, { [part]: steps[steps.length - 1], roll: null } as Partial<Man>); hands(s, { frame: 0, go: 0 }); hop(s); });
        // Back for the next ball, or to stand at the snowman.
        if (k < 2) walk(s, t + len + 300, from - dir * PUSH, times.roll[k + 1] - (t + len + 300), dir === 1 ? -1 : 1);
        else walk(s, t + len + 300, S - dir * STAND, 500, dir);
      });
      rig.order.forEach((piece, j) => at(times.kit[j], () => { men(s, (m) => ({ kit: [...m.kit, piece] })); hop(s); }));
      lines.forEach(([t, text]) => say(s, t, text));
    };

    const A = c - APART, B = c + APART;
    build(0, A, 1, { roll: [600, 3700, 6000], len: [2300, 1600, 1000], kit: [7700, 8600, 9400, 10200, 11000] },
      [[3, 5, 7, 9], [3, 5, 7], [3, 5]],
      [[1000, "Roll, roll, roll!"], [4000, "Rounder. ROUNDER."], [8600, "Carrot. Reindeer-approved."], [11200, "Looking sharp."]]);
    build(1, B, -1, { roll: [900, 4200, 6800], len: [2600, 1800, 1200], kit: [8900, 9600, 10300, 11200, 12000, 12600] },
      [[3, 5, 7, 9], [3, 5, 7], [3, 5]],
      [[1400, "Bigger! Bigger!"], [5000, "Nice and round."], [9000, "A woolly hat, for the cold."], [12600, "Perfect."]]);

    // The top hat, and what it does.
    say(0, 13200, "One last thing...", 1500);
    at(13200, () => { hands(0, { holds: true }); hop(0); });
    at(14200, () => { hands(0, { holds: false }); men(0, (m) => ({ kit: [...m.kit, "hat"] })); hop(0); });
    at(14900, () => men(0, { magic: true }));
    at(15500, () => men(0, { alive: true }));
    say(1, 15900, "Did it just... move?", 1700);
    at(16900, () => men(0, (m) => ({ bound: m.bound + 1, go: 0 })));
    speak(17100, "Hello!", 1300);
    say(0, 18000, "It's ALIVE!", 1500);
    at(18000, () => { hop(0); hop(1); });
    speak(18900, "Must dash!", 1300);

    // Off it goes, to the nearer edge, in bounds, its builder after it.
    const dir = A < stage.width / 2 ? -1 : 1;
    const end = dir < 0 ? -OFF : stage.width + OFF;
    const n = Math.max(4, Math.min(24, Math.ceil(Math.abs(end - A) / 54)));
    const run = 19800;
    at(run, () => men(0, { magic: false, heads: dir }));
    for (let k = 1; k <= n; k++) at(run + (k - 1) * BOUND, () => men(0, (m) => ({ x: A + ((end - A) * k) / n, go: BOUND, bound: m.bound + 1 })));
    say(0, run + 300, "Wait! My hat!", 1600);
    walk(0, run + 300, A - STAND + dir * 120, 1000, dir);
    const gone = run + n * BOUND;
    say(1, gone + 500, "...Build another?", 1600);
    say(0, gone + 1900, "No hats this time.", 1600);
    at(gone + 3400, () => set((w) => ({ ...w, leaving: true })));
    at(gone + 4200, () => doing.done());
  });

  const y = (x: number) => stage.surface(Math.min(stage.width - 1, Math.max(0, x)));
  const alive = show.men[0];
  return (
    <div className={cx("sm-stage", show.leaving && "leaving")} aria-hidden="true">
      {show.men.map((m, s) => <Snowman key={s} man={m} rig={RIGS[s]} ground={y(m.x)} />)}
      {show.men.map((m, s) => m.roll && (
        <div key={`roll${s}`} className="sm-at sm-slide sm-roll" style={{ left: m.roll.x, bottom: y(m.roll.x), "--go": `${m.roll.go}ms` } as CSSProperties}>
          <div className="sm-art" style={{ left: -Math.round((m.roll.dia * PX) / 2) }}><Pixels rows={round(m.roll.dia)} paint={SNOW} /></div>
        </div>
      ))}
      {show.hands.map((h, i) => (
        <Visitor key={i} x={h.x} y={y(h.x)} faces={h.faces} frame={h.frame} hop={h.hop || undefined} className="sm-slide" style={{ "--go": `${h.go}ms` } as CSSProperties} paint={PAINTS[i]}>
          {h.holds && <div className="sm-held sm-pop"><Pixels rows={TOP_HAT.rows} paint={TOP_HAT.paint} /></div>}
        </Visitor>
      ))}
      {show.hands.map((h, i) => h.say && <Bubble key={`${i}${h.say}`} x={h.x} y={y(h.x) + (h.holds ? 52 : 41)} text={h.say} />)}
      {alive.say && <Bubble key={`man${alive.say}`} x={alive.x} y={y(alive.x) + 76} text={alive.say} />}
    </div>
  );
}

// A drawing placed with its left edge at x and its bottom at y.
function Spot({ art, x, y, className, style }: { art: Drawing; x: number; y: number; className?: string; style?: CSSProperties }) {
  return <div className={cx("sm-art", className)} style={{ left: x, bottom: y, ...style }}><Pixels rows={art.rows} paint={art.paint} /></div>;
}

// One snowman as far as it's built: its three balls and what it's wearing, its middle at its x and
// its feet at ground. Once it's come alive it wiggles, bounds (each bound to its next x), and leans
// the way it's going.
function Snowman({ man: m, rig, ground }: { man: Man; rig: Rig; ground: number }) {
  const lowest = m.bottom ? (m.bottom - 1) * PX : 0;             // where the middle ball's bottom is
  const highest = lowest + (m.middle ? (m.middle - 1) * PX : 0); // and the head's
  const piece = (k: string, bottom: number) => {
    const p = rig.kit[k];
    return <Spot key={k} art={p.art} x={p.x} y={bottom + p.y} className="sm-pop" />;
  };
  const ball = (n: number, bottom: number, k: string) => (
    <div key={`${k}${n}`} className="sm-art sm-pop" style={{ left: -Math.round((n * PX) / 2), bottom }}><Pixels rows={round(n)} paint={SNOW} /></div>
  );
  const wears = (on: "head" | "middle") => m.kit.filter((k) => rig.kit[k].on === on && k !== "arms");
  return (
    <div className="sm-at sm-man" style={{ left: m.x, bottom: ground, "--go": `${m.go}ms`, "--lean": `${m.heads * 7}deg` } as CSSProperties}>
      {/* (Two names for a bound, so the next one in a row starts again without drawing it afresh.) */}
      <div className={cx("sm-body", m.bound > 0 && (m.bound % 2 ? "bound-a" : "bound-b"))}>
        <div className={cx("sm-body", m.alive && !m.heads && "alive")}>
          {m.kit.includes("arms") && piece("arms", lowest)}
          {m.bottom > 0 && ball(m.bottom, 0, "b")}
          {m.middle > 0 && ball(m.middle, lowest, "m")}
          {m.head > 0 && ball(m.head, highest, "h")}
          {wears("middle").map((k) => piece(k, lowest))}
          {wears("head").map((k) => piece(k, highest))}
        </div>
      </div>
      {m.magic && SPARKLES.map(([x, y], k) => (
        <Spot key={k} art={SPARK} x={x} y={y} className="sm-sparkle" style={{ animationDelay: `${k * 130}ms` }} />
      ))}
    </div>
  );
}

export const SNOWMEN: Activity = {
  name: "snowmen",
  ms: MS,
  can: (stage) => findSpot(stage, WISH) !== null,
  View: Snowmen,
};
