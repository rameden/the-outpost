// Confetti angels: a dwarf (or two, side by side) flops back into deep, flat confetti, waves its arms
// and legs, gets up, says something dry about what it's left: a dent in the drift that stays after.
// (scenes/Ground.tsx shows and stops it.) Only for looks: it
// takes no clicks (styles/newyear-party.css).

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { PX, type Activity, type Doing, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Pixels, placed } from "../bits.tsx";
import { useSceneClock } from "../clock.ts";
import { DWARF } from "../../visitors/dwarves.ts";
import { d } from "../../visitors/moves.ts";
import { depthAt, lerp, pick, roomFor, share, useCues } from "../winter/mounds.tsx";

// Where they lie: the middle of each one's dent, and the end it stands at (1: its right).
export interface Spot { x: number; side: 1 | -1 }

const REACH = 16;      // half a lying dwarf's length, and how far its dent reaches
const APART = 42;      // between a pair's dents
const WALK = 34;       // from a dent's middle to where its dwarf stands after
const DEEP = 4;        // confetti at least this deep (drift pixels) under all of it
const FLAT = 4;        // and no more than this much higher in one place than another

// Where they could lie: a pair if it can, one alone if not, or null.
export function spots(stage: Stage): Spot[] | null {
  const flat = (a: number, b: number) => {
    const depths: number[] = [];
    for (let x = a; x <= b; x += PX) depths.push(depthAt(stage, x));
    return Math.min(...depths) >= DEEP && Math.max(...depths) - Math.min(...depths) <= FLAT;
  };
  const found = (half: number, make: (x: number) => Spot[]) => {
    const at: number[] = [];
    for (let x = half + 30; x <= stage.width - half - 30; x += PX * 2) {
      if (roomFor(stage, x - half, x + half) && flat(x - half, x + half)) at.push(x);
    }
    return at.length ? make(at[Math.floor(stage.rand() * at.length)]) : null;
  };
  const pair = REACH + APART / 2 + WALK;
  return found(pair, (x) => [{ x: x - APART / 2, side: -1 }, { x: x + APART / 2, side: 1 }])
    ?? found(REACH + WALK, (x) => [{ x, side: stage.rand() < 0.5 ? 1 : -1 }]);
}

// ---------- The scene, in ms (the second dwarf starts a little after the first) ----------
const STAND = 1200, FLOP = 500, FLAP = 4000, UP = 600, ADMIRE = 4200;
const LAG = 800;
const ALL = STAND + FLOP + FLAP + UP + ADMIRE;
export const ANGELS_MS = 14_000;

// The angel left in the confetti, seen from above, in its dent (11 pixels wide; L is the dent's shade).
const ANGEL = d("....LLL....", "....LLL....", "..LLLLLLL..", ".LL.LLL.LL.", "LL..LLL..LL", "...LLLLL...", "..LLLLLLL..", "..LL...LL..", ".LL.....LL.");
const PRINT = { L: "var(--ny-dent)" };
const ARM = d("J", "J", "J", "J", "S");
const LEG = d("T", "T", "T", "F");
// The dwarf without its own legs, for the one that lies with legs of its own that wave.
const BARE = { ...DWARF.paint, T: "", F: "" };
const PAPER = ["#e0409a", "#35c4c9", "#ffd84a", "#7d48c4", "#5cc96b", "#ff8a3d"];

const SAYS = {
  start: [["Watch. Learn.", "Don't judge. Just watch."], ["Me too. Somehow.", "Wait for me. Please."]],
  admire: [["It's a moth. A good moth.", "Art. Mostly a stain."], ["Looks like a map.", "Glitter in my ear. Again."]],
};

// A burst of paper where it landed.
function Puff({ x, y }: { x: number; y: number }) {
  return (
    <b className="ca-puff" style={{ ...placed(x, y) }}>
      {PAPER.map((c, k) => <i key={k} style={{ "--dx": `${(k - 2.5) * 9}px`, "--up": `${22 + (k % 3) * 8}px`, background: c } as CSSProperties} />)}
    </b>
  );
}

// One dwarf: how far along it is (ms since it began) says what it does.
function Angel({ stage, spot, t, lines }: { stage: Stage; spot: Spot; t: number; lines: [string, string] }) {
  const { x, side } = spot;
  const ground = stage.surface(x);
  const pivot = x + side * REACH;               // its heels, where it stands to flop and where it gets up
  const flop = share(t, STAND, FLOP), up = share(t, STAND + FLOP + FLAP, UP);
  const q = Math.round((t < STAND + FLOP + FLAP ? flop : 1 - up) * 5) / 5;   // how far down (0 standing, 1 flat), in fifths
  const limbs = t >= STAND;
  const flapping = t >= STAND + FLOP && t < STAND + FLOP + FLAP;
  const rows = Math.max(1, Math.min(ANGEL.rows.length, Math.floor((depthAt(stage, x) * PX - 2) / PX)));
  const out = share(t, STAND + FLOP + FLAP + UP, 500);
  const gone = t >= STAND + FLOP + FLAP + UP;

  const at = gone ? lerp(pivot, x + side * WALK, Math.round(out * 3) / 3) : pivot;
  const faces = (gone ? -side : side) as 1 | -1;
  const style: CSSProperties | undefined = q ? { transform: `rotate(${-side * 90 * q}deg)` } : undefined;
  const y = gone ? stage.surface(at) : ground + 13.5 * q;
  const say = t < STAND ? lines[0] : gone && out >= 1 ? lines[1] : null;
  return (
    <>
      {gone && (
        <div className="ca-print" style={{ ...placed(x, ground - 2 - rows * PX) }}>
          <Pixels rows={ANGEL.rows.slice(0, rows)} paint={PRINT} />
        </div>
      )}
      <Visitor x={at} y={y} faces={faces} frame={gone && out < 1 ? (Math.floor(t / 200) % 2) as 0 | 1 : 0} paint={limbs && !gone ? BARE : undefined} style={style}>
        {limbs && !gone && (
          <>
            {[-1, 1].map((s) => (
              <span key={`a${s}`} className={flapping ? "ca-arm flap" : "ca-arm"} style={{ ...placed(s * 13, 10), "--s": s } as CSSProperties}><Pixels rows={ARM.rows} paint={DWARF.paint} /></span>
            ))}
            {[-1, 1].map((s) => (
              <span key={`l${s}`} className={flapping ? "ca-leg flap" : "ca-leg"} style={{ ...placed(s * 3, 8), "--s": s } as CSSProperties}><Pixels rows={LEG.rows} paint={DWARF.paint} /></span>
            ))}
          </>
        )}
      </Visitor>
      {t >= STAND + FLOP && t < STAND + FLOP + 700 && <Puff x={x} y={ground} />}
      {say && <Bubble x={at} y={y + 41} text={say} />}
    </>
  );
}

export function ConfettiAngelScene({ stage, doing, spots: found, rand }: { stage: Stage; doing: Doing; spots: readonly Spot[]; rand: () => number }) {
  const t = useSceneClock();
  const [lines] = useState(() => found.map((_, i) => [pick(rand, SAYS.start[i]), pick(rand, SAYS.admire[i])] as [string, string]));
  // Each dent is dug as its dwarf lands (down to four drift pixels lower than the confetti was).
  const dent = (i: number) => () => { const s = found[i]; doing.dig(s.x, REACH, Math.max(3, depthAt(stage, s.x) - 4)); };
  const cues: [number, () => void][] = found.map((_, i) => [i * LAG + STAND + FLOP, dent(i)]);
  cues.push([(found.length - 1) * LAG + ALL + 600, () => doing.done()]);
  useCues(t, cues);
  return (
    <div className="ca-scene" aria-hidden="true">
      {found.map((spot, i) => <Angel key={i} stage={stage} spot={spot} t={t - i * LAG} lines={lines[i]} />)}
    </div>
  );
}

export const CONFETTI_ANGELS: Activity = {
  name: "confetti-angels",
  ms: ANGELS_MS,
  can: (stage) => spots(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [found] = useState(() => spots(stage));
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!found) live.current.done(); }, [found]); // (no room for it after all: it's over at once)
    return found ? <ConfettiAngelScene stage={stage} doing={doing} spots={found} rand={rand} /> : null;
  },
};
