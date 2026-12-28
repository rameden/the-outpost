// The dance-off, a party's counterpart to skating (winter/skating.tsx): a patch of the confetti is
// swept level and lights up in coloured tiles, two dwarves take turns on it (a shimmy, a disco point,
// a spin, the worm, the robot) in front of a judge with a score card, who is not consistent. Found and
// run as skating.tsx's is (findSpot, useScript), on a stretch about 240 px across.

import { useRef, useState, type CSSProperties } from "react";
import { cx } from "../../utils/format.ts";
import { d } from "../../visitors/moves.ts";
import { DWARF } from "../../visitors/dwarves.ts";
import type { Drawing, Paint } from "../../visitors/visit.ts";
import { PX, type Activity, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { findSpot, useScript, type Wish } from "../script.ts";
import { depthAt } from "../winter/mounds.tsx";

const TILE = 18;          // a tile's width (px), and how many make the floor
const TILES = 11;
const FLOOR = TILE * TILES;
const REACH = 110;        // how far out from the middle the confetti's swept level
const UP = 3;             // how far the floor's top is over the confetti beside it
const SPAN = 240;
const WISH: Wish = { span: SPAN, minDepth: 1, maxRange: 14 }; // (the floor is swept flat, so the mounds can rise and fall a good deal)
const MS = 24_000;

// ---------- The drawings ----------

const DIGITS: Record<string, readonly string[]> = {
  "0": ["KKK", "K.K", "K.K", "K.K", "KKK"], "1": [".K.", "KK.", ".K.", ".K.", "KKK"], "2": ["KKK", "..K", "KKK", "K..", "KKK"],
  "3": ["KKK", "..K", "KKK", "..K", "KKK"], "4": ["K.K", "K.K", "KKK", "..K", "..K"], "5": ["KKK", "K..", "KKK", "..K", "KKK"],
  "6": ["KKK", "K..", "KKK", "K.K", "KKK"], "7": ["KKK", "..K", "..K", ".K.", ".K."], "8": ["KKK", "K.K", "KKK", "K.K", "KKK"],
  "9": ["KKK", "K.K", "KKK", "..K", "KKK"],
};
// A score card: a white card with a number (one or two digits) on it.
export function card(text: string): Drawing {
  const row = (r: number) => `SW${[...text].map((ch) => DIGITS[ch][r]).join("W").replace(/\./g, "W")}WS`;
  const wide = 4 + text.length * 3 + (text.length - 1);
  return d("S".repeat(wide), ...[0, 1, 2, 3, 4].map(row), "S".repeat(wide));
}
const CLIP = d(".SSS.", "NNNNN", "NWWWN", "NWKWN", "NWWWN", "NWKWN", "NNNNN");

const dress = (kit: Paint): Paint => ({ ...DWARF.paint, ...kit });
const PAINTS = [dress({}), dress({ P: "#35c4c9", C: "#e0409a", J: "#2f9d8e" }), dress({ J: "#1f2537", P: "#14181f", C: "#ffd84a" })] as const;

// ---------- The scene ----------

type Move = "stand" | "shimmy" | "disco" | "worm" | "robot";
interface Dancer { x: number; faces: -1 | 1; frame: 0 | 1; go: number; hop: number; say: string | null; move: Move }
interface Show {
  hands: readonly Dancer[];   // the two dancers, then the judge
  floor: number | null;
  card: string | null;
  leaving: boolean;
}

const WAIT = 70;     // from the middle to where each dancer waits their turn
const SPOT = 38;     // and to where each dances, beside the judge

const dancer = (x: number, faces: -1 | 1): Dancer => ({ x, faces, frame: 0, go: 0, hop: 0, say: null, move: "stand" });
const start = (c: number): Show => ({ hands: [dancer(c - 100, 1), dancer(c + 100, -1), dancer(c, 1)], floor: null, card: null, leaving: false });

// How deep the shallowest column is within reach of x, in drift pixels (where the confetti's swept to).
const lowest = (drift: readonly number[], x: number) => {
  const from = Math.max(0, Math.floor((x - REACH) / PX)), to = Math.min(drift.length - 1, Math.ceil((x + REACH) / PX));
  return Math.floor(Math.min(...drift.slice(from, to + 1), Infinity));
};

function DanceOff({ stage, doing, rand }: ViewProps) {
  const [c] = useState(() => findSpot(stage, WISH, rand) ?? stage.width / 2);
  const [show, set] = useState(() => start(c));
  const now = useRef(stage);
  now.current = stage;

  useScript((at) => {
    const hands = (i: number, p: Partial<Dancer> | ((h: Dancer) => Partial<Dancer>)) =>
      set((w) => ({ ...w, hands: w.hands.map((h, j) => j === i ? { ...h, ...(typeof p === "function" ? p(h) : p) } : h) }));
    const hop = (i: number) => hands(i, (h) => ({ hop: h.hop + 1 }));
    const say = (i: number, t: number, text: string, ms = 1500) => {
      at(t, () => hands(i, { say: text }));
      at(t + ms, () => set((w) => w.hands[i].say === text ? { ...w, hands: w.hands.map((h, j) => j === i ? { ...h, say: null } : h) } : w));
    };
    const walk = (i: number, t: number, x: number, ms: number) => {
      at(t, () => hands(i, (h) => ({ x, faces: x > h.x ? 1 : -1, go: ms, frame: 1 })));
      for (let k = 1; k * 240 < ms; k++) at(t + k * 240, () => hands(i, { frame: k % 2 ? 0 : 1 }));
      at(t + ms, () => hands(i, { frame: 0, go: 0 }));
    };
    // A move, legs going to the beat, for ms.
    const dance = (i: number, t: number, move: Move, ms: number) => {
      at(t, () => hands(i, { move }));
      for (let k = 1; k * 200 < ms; k++) at(t + k * 200, () => hands(i, { frame: k % 2 ? 1 : 0 }));
      at(t + ms, () => hands(i, { move: "stand", frame: 0 }));
    };
    // Facing one way then the other quickly, hopping up: a spin.
    const spin = (i: number, t: number, ms: number, faces: -1 | 1) => {
      at(t, () => hop(i));
      for (let k = 0; k * 100 < ms; k++) at(t + k * 100, () => hands(i, (h) => ({ faces: h.faces === 1 ? -1 : 1 })));
      at(t + ms, () => hands(i, { faces }));
    };
    const turn = (i: number, t: number, faces: -1 | 1) => at(t, () => hands(i, { faces }));
    // The judge holds up a card (for ms) and says what it is.
    const mark = (t: number, text: string, line: string, ms = 1000) => {
      at(t, () => set((w) => ({ ...w, card: text })));
      say(2, t + 100, line, ms - 100);
    };

    // The confetti's swept level and the floor lights up.
    at(100, () => {
      const level = Math.max(1, lowest(now.current.drift, c));
      doing.dig(c, REACH, level);
      set((w) => ({ ...w, floor: level }));
    });
    say(2, 700, "Dance-off! Mind the floor.", 1800);
    walk(0, 1300, c - WAIT, 600);
    walk(1, 1300, c + WAIT, 600);

    // The first: a shimmy, a disco point, a spin.
    turn(2, 1900, -1);
    walk(0, 2000, c - SPOT, 700);
    say(0, 2800, "Behold.", 1200);
    dance(0, 2900, "shimmy", 1400);
    dance(0, 4300, "disco", 1400);
    say(0, 4400, "Disco.", 1000);
    spin(0, 5700, 1000, 1);
    at(6700, () => hop(0));
    say(0, 6700, "Ta-da.", 1100);
    mark(7200, "9", "Nine.");
    mark(8200, "3", "…Three.");
    mark(9200, "10", "Ten! The shimmy.", 1300);
    at(10500, () => set((w) => ({ ...w, card: null })));
    walk(0, 10300, c - WAIT, 700);

    // The second: the worm, the robot.
    turn(2, 10800, 1);
    walk(1, 10900, c + SPOT, 700);
    say(1, 11600, "Watch and weep.", 1400);
    dance(1, 11800, "worm", 1800);
    dance(1, 13600, "robot", 1200);
    say(1, 13700, "Beep.", 1000);
    at(14800, () => hop(1));
    say(1, 14800, "Ta-da?", 1100);
    mark(15300, "2", "Two.");
    mark(16300, "11", "Eleven. Why not.", 1000);
    mark(17300, "4", "Four. Mood.", 1100);
    at(18600, () => set((w) => ({ ...w, card: null })));
    say(2, 18700, "Tie. Obviously.", 1600);
    walk(1, 18800, c + WAIT, 700);
    at(19000, () => { hop(0); hop(1); });
    say(0, 19300, "Rematch.", 1100);
    at(20400, () => { doing.pile(c, REACH, 2); set((w) => ({ ...w, floor: null, leaving: true })); });
    at(21200, () => doing.done());
  });

  // The floor's top, where the dancers' feet are: over the confetti as it was swept, whatever lands on it after.
  const swept = show.floor == null ? 0 : depthAt(stage, c) - show.floor;
  const top = stage.surface(c) - swept * PX + UP;
  const left = c - FLOOR / 2;
  const yOf = (x: number) => (Math.abs(x - c) < FLOOR / 2 - 4 ? top : stage.surface(x));
  const judge = show.hands[2];
  return (
    <div className={cx("dc-stage", show.leaving && "leaving")} aria-hidden="true">
      {show.floor != null && (
        <div className="dc-floor" style={{ left, bottom: top - UP - 3, width: FLOOR }}>
          {Array.from({ length: TILES }, (_, i) => <i key={i} className="dc-tile" style={{ "--i": i } as CSSProperties} />)}
        </div>
      )}
      {show.hands.map((h, i) => (
        <Visitor key={i} x={h.x} y={yOf(h.x)} faces={h.faces} frame={h.frame} hop={h.hop || undefined} paint={PAINTS[i]}
          className={cx("dc-dancer", "dc-slide", h.move !== "stand" ? `dc-${h.move}` : i < 2 && "dc-bob")} style={{ "--go": `${h.go}ms` } as CSSProperties}>
          {i === 2 && <div className="dc-clip"><Pixels rows={CLIP.rows} paint={CLIP.paint} /></div>}
        </Visitor>
      ))}
      {show.card && (() => {
        const art = card(show.card);
        return <div key={show.card} className="dc-card" style={{ left: judge.x - (art.rows[0].length * PX) / 2, bottom: yOf(judge.x) + 36 }}><Pixels rows={art.rows} paint={art.paint} /></div>;
      })()}
      {show.hands.map((h, i) => h.say && <Bubble key={`${i}${h.say}`} x={h.x} y={yOf(h.x) + (i === 2 && show.card ? 62 : 41)} text={h.say} />)}
    </div>
  );
}

export const DANCE_OFF: Activity = {
  name: "dance-off",
  ms: MS,
  can: (stage) => findSpot(stage, WISH) !== null,
  View: DanceOff,
};
