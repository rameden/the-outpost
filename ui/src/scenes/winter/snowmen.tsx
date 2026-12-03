// A snowman contest on a flat stretch of the drift: two elves each roll three snowballs (they grow as
// they roll), stack them and dress their snowman, one grand and one lopsided; a judge with a clipboard
// goes from one to the other, pondering, holds up score cards and gives a ribbon; then the loser's head
// falls off and a snowball finds the judge. Also here, for skating.tsx too: how a flat or low stretch
// is found (findSpot) and how a scene is run on a clock of its own (useScript).

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { d } from "../../visitors/moves.ts";
import type { Drawing } from "../../visitors/visit.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Lob, Pixels } from "../bits.tsx";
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

const CLIP = d(".SSS.", "NNNNN", "NWWWN", "NWKWN", "NWWWN", "NWKWN", "NNNNN");
const SPLAT = d(".w.w.", "wwwww", ".www.", "w.w.w");
const ROSETTE = d("..BBB..", ".BYYYB.", ".BYWYB.", ".BYYYB.", "..BBB..", "..B.B..", ".BB.BB.");
const DIGITS: Record<string, readonly string[]> = {
  "2": ["KKK", "..K", "KKK", "K..", "KKK"],
  "3": ["KKK", "..K", "KKK", "..K", "KKK"],
  "9": ["KKK", "K.K", "KKK", "..K", "KKK"],
};
// A score card: a white card with a number on it.
const card = (n: keyof typeof DIGITS): Drawing => d("SSSSS", ...DIGITS[n].map((row) => `S${row.replace(/\./g, "W")}S`), "SSSSS");

// How each snowman is dressed. Each piece is a drawing and where it goes: from the middle of the
// head, the middle ball or the ground (x its left edge, y its bottom edge, in px).
interface Piece { art: Drawing; on: "head" | "middle"; x: number; y: number }
interface Rig {
  sizes: readonly [number, number, number]; // the ball, the middle and the head, in pixels across
  lean: readonly [number, number];          // how far the middle and the head sit off to the right (pixels)
  kit: Record<string, Piece>;
  order: readonly string[];                 // the order the elf puts them on
}
const GRAND: Rig = {
  sizes: [9, 7, 5], lean: [0, 0], order: ["hat", "scarf", "nose", "eyes", "buttons", "arms"],
  kit: {
    hat: { art: d("..KKK..", "..KRK..", "..KKK..", "KKKKKKK"), on: "head", x: -10, y: 12 },
    scarf: { art: d("RRRRRRR", "rr..RR.", "....RR."), on: "middle", x: -10, y: 12 },
    nose: { art: d("OOO"), on: "head", x: -3, y: 6 },
    eyes: { art: d(".K.K.", ".....", "K...K", ".KKK."), on: "head", x: -7, y: 0 },
    buttons: { art: d("K", ".", "K", ".", "K"), on: "middle", x: -1, y: 3 },
    arms: { art: d("R...........R", "N...........N", ".NN.......NN.", "...N.....N..."), on: "middle", x: -19, y: 4 },
  },
};
const SILLY: Rig = {
  sizes: [7, 8, 6], lean: [1, -1], order: ["nose", "hat", "eyes", "scarf", "arms", "buttons"],
  kit: {
    hat: { art: d(".SsSsS.", "SSSSSSS"), on: "head", x: -10, y: 15 },
    scarf: { art: d("GWGWGWG", "..GWG..", "..GWG..", "..GWG..", "..GWG.."), on: "middle", x: -10, y: 9 },
    nose: { art: d("OOOO", "...O"), on: "head", x: -3, y: 6 },
    eyes: { art: d("KK..K.", "......", ".K....", "..KKKK"), on: "head", x: -9, y: 3 },
    buttons: { art: d("K.", "..", ".K", "..", "K."), on: "middle", x: -3, y: 3 },
    arms: { art: d("..........N.N", "..........NN.", "..........N.."), on: "middle", x: -19, y: 6 },
  },
};
const RIGS = [GRAND, SILLY] as const;
const PAINTS = [ELF.paint, { ...ELF.paint, G: "#3b6ea8", T: "#2d6a8f" }, { ...ELF.paint, G: "#6b3fa0", R: "#ffd84a", T: "#3a2c5a" }] as const;

// ---------- The scene ----------

interface Hand { x: number; faces: -1 | 1; frame: 0 | 1; go: number; hop: number; say: string | null }
interface Man {
  bottom: number; middle: number; head: number; // what's stacked, in pixels across (0: not yet)
  roll: { dia: number; x: number; go: number } | null; // the ball being rolled along the ground
  kit: readonly string[];                       // what's on it, in the order put on
  fell: boolean;                                // its head's come off
}
interface Throw { id: number; from: 0 | 1 | 2; to: 0 | 1 | 2 }
interface Show {
  hands: readonly [Hand, Hand, Hand];  // the two builders, then the judge
  men: readonly [Man, Man];
  cards: boolean; prize: boolean; hit: boolean; leaving: boolean;
  throws: readonly Throw[];
}

const SPAN = 270;       // the width of the stretch it needs (px)
const WISH: Wish = { span: SPAN, minDepth: 2, maxRange: 8 }; // (the mounds rise and fall: each snowman stands on the snow where it is)
const APART = 52;       // from the middle to each snowman
const BEHIND = 44;      // from a snowman to where its next ball starts rolling
const PUSH = 22;        // from a ball to the elf rolling it
const STAND = 34;       // from a snowman to where its builder stands
const MS = 30_000;

const hand = (x: number, faces: -1 | 1): Hand => ({ x, faces, frame: 0, go: 0, hop: 0, say: null });
const man = (): Man => ({ bottom: 0, middle: 0, head: 0, roll: null, kit: [], fell: false });
const start = (c: number): Show => ({
  hands: [hand(c - APART - BEHIND - PUSH, 1), hand(c + APART + BEHIND + PUSH, -1), hand(c, 1)],
  men: [man(), man()], cards: false, prize: false, hit: false, leaving: false, throws: [],
});

function Snowmen({ stage, doing, rand }: ViewProps) {
  const [c] = useState(() => findSpot(stage, WISH, rand) ?? stage.width / 2);
  const [show, set] = useState(() => start(c));
  const now = useRef(stage);
  now.current = stage;

  useScript((at) => {
    const hands = (i: 0 | 1 | 2, p: Partial<Hand> | ((h: Hand) => Partial<Hand>)) =>
      set((w) => ({ ...w, hands: w.hands.map((h, j) => j === i ? { ...h, ...(typeof p === "function" ? p(h) : p) } : h) as unknown as Show["hands"] }));
    const men = (i: 0 | 1, p: Partial<Man> | ((m: Man) => Partial<Man>)) =>
      set((w) => ({ ...w, men: w.men.map((m, j) => j === i ? { ...m, ...(typeof p === "function" ? p(m) : p) } : m) as unknown as Show["men"] }));
    const hop = (i: 0 | 1 | 2) => hands(i, (h) => ({ hop: h.hop + 1 }));
    const say = (i: 0 | 1 | 2, t: number, text: string, ms = 1800) => {
      at(t, () => hands(i, { say: text }));
      at(t + ms, () => set((w) => w.hands[i].say === text ? { ...w, hands: w.hands.map((h, j) => j === i ? { ...h, say: null } : h) as unknown as Show["hands"] } : w));
    };
    // An elf goes to x over ms, legs going.
    const walk = (i: 0 | 1 | 2, t: number, x: number, ms: number, faces: -1 | 1) => {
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
    build(0, A, 1, { roll: [600, 3700, 6000], len: [2300, 1600, 1000], kit: [7700, 8600, 9400, 10200, 11000, 11800] },
      [[3, 5, 7, 9], [3, 5, 7], [3, 5]],
      [[1000, "Roll, roll, roll!"], [4000, "Rounder. ROUNDER."], [7700, "Top hat. Obviously."], [9400, "Carrot. Reindeer-approved."], [11800, "Chef's kiss."]]);
    build(1, B, -1, { roll: [900, 4200, 6800], len: [2600, 1800, 1200], kit: [8900, 9600, 10300, 11200, 12000, 12600] },
      [[3, 5, 6, 7], [3, 5, 7, 8], [3, 4, 6]],
      [[1400, "Mine'll be bigger."], [5000, "Round-ish. Round enough."], [9000, "Nose first. Trust me."], [10400, "Where's my other eye?"], [12600, "Done! It's... done."]]);

    // The judge goes round.
    say(2, 300, "Ready, steady, snow!", 2200);
    walk(2, 12800, A + 40, 900, -1);
    say(2, 13900, "Hmm.");
    at(14600, () => hop(2));
    say(2, 14800, "Solid. Dapper.", 1500);
    walk(2, 15000, B - 40, 900, 1);
    say(2, 16100, "...Is that a colander?", 2300);
    say(1, 17000, "Avant-garde!", 1600);
    say(2, 18000, "Hmmmm.", 1500);
    walk(2, 18800, c, 800, 1);
    at(20000, () => set((w) => ({ ...w, cards: true })));
    say(2, 20100, "Nine! And a three.", 2000);
    at(22000, () => { set((w) => ({ ...w, cards: false, prize: true })); hop(0); });
    say(0, 22200, "Yes!!", 1600);
    at(22800, () => men(1, { fell: true }));
    say(2, 23600, "He's lost his head.", 1700);
    say(1, 24000, "RIGGED!", 1400);
    at(24400, () => { set((w) => ({ ...w, throws: [...w.throws, { id: 1, from: 1, to: 2 }] })); hop(1); });
    at(25300, () => { set((w) => ({ ...w, hit: true })); hop(2); });
    say(2, 25400, "I'll allow it.", 1700);
    at(26200, () => { set((w) => ({ ...w, throws: [...w.throws, { id: 2, from: 0, to: 1 }] })); hop(0); });
    at(27000, () => set((w) => ({ ...w, leaving: true })));
    at(27800, () => doing.done());
  });

  const y = (x: number) => stage.surface(x);
  return (
    <div className={cx("sm-stage", show.leaving && "leaving")} aria-hidden="true">
      {show.men.map((m, s) => <Snowman key={s} man={m} rig={RIGS[s]} x={s === 0 ? c - APART : c + APART} ground={y(s === 0 ? c - APART : c + APART)} />)}
      {show.men.map((m, s) => m.roll && (
        <div key={`roll${s}`} className="sm-at sm-slide sm-roll" style={{ left: m.roll.x, bottom: y(m.roll.x), "--go": `${m.roll.go}ms` } as CSSProperties}>
          <div className="sm-art" style={{ left: -Math.round((m.roll.dia * PX) / 2) }}><Pixels rows={round(m.roll.dia)} paint={SNOW} /></div>
        </div>
      ))}
      {show.prize && <Spot art={ROSETTE} x={c - APART - 10} y={y(c - APART) + (GRAND.sizes[0] - 1) * PX + 6} className="sm-pop sm-ribbon" />}
      {show.hands.map((h, i) => (
        <Visitor key={i} x={h.x} y={y(h.x)} faces={h.faces} frame={h.frame} hop={h.hop || undefined} className="sm-slide" style={{ "--go": `${h.go}ms` } as CSSProperties} paint={PAINTS[i]}>
          {i === 2 && <div className="sm-clip"><Pixels rows={CLIP.rows} paint={CLIP.paint} /></div>}
          {i === 2 && show.hit && <div className="sm-hit"><Pixels rows={SPLAT.rows} paint={SNOW} /></div>}
        </Visitor>
      ))}
      {show.cards && [["9", -22], ["3", 8]].map(([n, off]) => {
        const j = show.hands[2], art = card(n as "9" | "3");
        return <Spot key={n} art={art} x={j.x + (off as number)} y={y(j.x) + 36} className="sm-pop" />;
      })}
      {show.throws.slice(-3).map((t) => {
        const a = show.hands[t.from], b = show.hands[t.to];
        return <Lob key={t.id} from={[a.x + a.faces * 10, y(a.x) + 20]} to={[b.x, y(b.x) + 22]} ms={900} peak={50} splat />;
      })}
      {show.hands.map((h, i) => h.say && <Bubble key={`${i}${h.say}`} x={h.x} y={y(h.x) + (i === 2 && show.cards ? 62 : 41)} text={h.say} />)}
    </div>
  );
}

// A drawing placed with its left edge at x and its bottom at y.
function Spot({ art, x, y, className }: { art: Drawing; x: number; y: number; className?: string }) {
  return <div className={cx("sm-art", className)} style={{ left: x, bottom: y }}><Pixels rows={art.rows} paint={art.paint} /></div>;
}

// One snowman as far as it's built: its three balls, what it's wearing, and (once it falls) its head
// rolling off. Its middle's at x and its feet at ground.
function Snowman({ man: m, rig, x, ground }: { man: Man; rig: Rig; x: number; ground: number }) {
  const lowest = m.bottom ? (m.bottom - 1) * PX : 0;             // where the middle ball's bottom is
  const highest = lowest + (m.middle ? (m.middle - 1) * PX : 0); // and the head's
  const midX = rig.lean[0] * PX, headX = rig.lean[1] * PX + midX;
  const piece = (k: string, left: number, bottom: number) => {
    const p = rig.kit[k];
    return <div key={k} className="sm-art sm-pop" style={{ left: left + p.x, bottom: bottom + p.y }}><Pixels rows={p.art.rows} paint={p.art.paint} /></div>;
  };
  const ball = (n: number, left: number, bottom: number, k: string) => (
    <div key={`${k}${n}`} className="sm-art sm-pop" style={{ left: left - Math.round((n * PX) / 2), bottom }}><Pixels rows={round(n)} paint={SNOW} /></div>
  );
  const wears = (on: "head" | "middle") => m.kit.filter((k) => rig.kit[k].on === on && k !== "arms");
  return (
    <div className="sm-at" style={{ left: x, bottom: ground }}>
      {m.kit.includes("arms") && piece("arms", midX, lowest)}
      {m.bottom > 0 && ball(m.bottom, 0, 0, "b")}
      {m.middle > 0 && ball(m.middle, midX, lowest, "m")}
      {m.head > 0 && (
        <div className={cx("sm-head", m.fell && "fell")} style={{ left: headX, bottom: highest, transformOrigin: `0 ${-Math.round((rig.sizes[2] * PX) / 2)}px`, "--drop": `${highest}px`, "--away": `${rig === GRAND ? -40 : 40}px` } as CSSProperties}>
          {ball(m.head, 0, 0, "h")}
          {wears("head").map((k) => piece(k, 0, 0))}
        </div>
      )}
      {wears("middle").map((k) => piece(k, midX, lowest))}
    </div>
  );
}

export const SNOWMEN: Activity = {
  name: "snowmen",
  ms: MS,
  can: (stage) => findSpot(stage, WISH) !== null,
  View: Snowmen,
};
