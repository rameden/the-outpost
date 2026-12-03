// Snow angels: an elf (or two, side by side) flops back into deep, flat snow, waves its arms and
// legs, gets up, and admires what it's left: a dent in the drift that stays after (components/
// scenes/Ground.tsx shows and stops it). Only for looks: it takes no clicks.

import { useState, type CSSProperties } from "react";
import { PX, type Activity, type Doing, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { ELF } from "../../visitors/elves.ts";
import { Poof, depthAt, lerp, pick, roomFor, share, useClock, useCues } from "./mounds.tsx";
import { d } from "../../visitors/moves.ts";

// Where they lie: the middle of each one's dent, and the way it faces (1: stands at its right end,
// -1: its left), so a pair stand at the outer ends.
export interface Spot { x: number; side: 1 | -1 }

const REACH = 16;      // half a lying elf's length, and how far its dent reaches
const APART = 42;      // between a pair's dents
const WALK = 34;       // from a dent's middle to where its elf stands after
const DEEP = 4;        // snow at least this deep (drift pixels) under all of it
const FLAT = 4;        // and no more than this much higher in one place than another

// Where they could lie on the stage: a pair if it can, and a single elf if not, or null.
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

// ---------- The scene, in ms (the second elf starts a little after the first) ----------
const STAND = 1200, FLOP = 500, FLAP = 4000, UP = 600, ADMIRE = 4200;
const LAG = 800;
const ALL = STAND + FLOP + FLAP + UP + ADMIRE;
export const ANGELS_MS = 13_000;

// The angel left in the snow: seen from above, in the dent (11 pixels wide, as long as the snow's deep).
const ANGEL = d("....LLL....", "....LLL....", "..LLLLLLL..", ".LL.LLL.LL.", "LL..LLL..LL", "...LLLLL...", "..LLLLLLL..", "..LL...LL..", ".LL.....LL.");
const ARM = d("T", "T", "T", "T", "T", "S");
const LEG = d("L", "L", "L", "F");
// The elf without its own legs, for the one that lies with legs of its own that wave.
const BARE = { ...ELF.paint, L: "", F: "" };

const SAYS = {
  start: [["Watch and learn.", "Don't laugh."], ["Me too!", "Wait for me!"]],
  admire: [["Look at that. Art.", "A bit moth-like."], ["Ten out of ten.", "Mine's better."]],
};

// One elf: how far along it is (ms since it began) says what it does.
function Angel({ stage, spot, who, t, lines }: { stage: Stage; spot: Spot; who: 0 | 1; t: number; lines: [string, string] }) {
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

  // Standing: where it began, then out beyond the end of its dent, looking back at it.
  const at = gone ? lerp(pivot, x + side * WALK, Math.round(out * 3) / 3) : pivot;
  const faces = (gone ? -side : side) as 1 | -1;
  const style: CSSProperties | undefined = q ? { transform: `rotate(${-side * 90 * q}deg)` } : undefined;
  const y = gone ? stage.surface(at) : ground + 13.5 * q;
  const say = t < STAND ? lines[0] : gone && out >= 1 ? lines[1] : null;
  return (
    <>
      {gone && (
        <div className="angel-print" style={{ left: x, bottom: ground - 2 - rows * PX }}>
          <Pixels rows={ANGEL.rows.slice(0, rows)} paint={ANGEL.paint} />
        </div>
      )}
      <Visitor x={at} y={y} faces={faces} frame={gone && out < 1 ? (Math.floor(t / 200) % 2) as 0 | 1 : 0} paint={limbs && !gone ? BARE : undefined} style={style}>
        {limbs && !gone && (
          <>
            {[-1, 1].map((s) => (
              <span key={`a${s}`} className={flapping ? "angel-arm flap" : "angel-arm"} style={{ left: s * 13, bottom: 10, "--s": s } as CSSProperties}><Pixels rows={ARM.rows} paint={ARM.paint} /></span>
            ))}
            {[-1, 1].map((s) => (
              <span key={`l${s}`} className={flapping ? "angel-leg flap" : "angel-leg"} style={{ left: s * 3, bottom: 8, "--s": s } as CSSProperties}><Pixels rows={LEG.rows} paint={LEG.paint} /></span>
            ))}
          </>
        )}
      </Visitor>
      {t >= STAND + FLOP && t < STAND + FLOP + 500 && <Poof key={who} x={x} y={ground} />}
      {say && <Bubble x={at} y={y + 41} text={say} />}
    </>
  );
}

export function AngelScene({ stage, doing, spots: found, rand }: { stage: Stage; doing: Doing; spots: readonly Spot[]; rand: () => number }) {
  const t = useClock();
  const [lines] = useState(() => found.map((_, i) => [pick(rand, SAYS.start[i]), pick(rand, SAYS.admire[i])] as [string, string]));
  // Each dent is dug as its elf lands (down to four drift pixels lower than the snow was).
  const dent = (i: number) => () => { const s = found[i]; doing.dig(s.x, REACH, Math.max(3, depthAt(stage, s.x) - 4)); };
  const cues: [number, () => void][] = found.map((_, i) => [i * LAG + STAND + FLOP, dent(i)]);
  cues.push([(found.length - 1) * LAG + ALL + 600, () => doing.done()]);
  useCues(t, cues);
  return (
    <div className="angel-scene">
      {found.map((spot, i) => <Angel key={i} stage={stage} spot={spot} who={i as 0 | 1} t={t - i * LAG} lines={lines[i]} />)}
    </div>
  );
}

export const ANGELS: Activity = {
  name: "angels",
  ms: ANGELS_MS,
  can: (stage) => spots(stage) != null,
  View: ({ stage, doing, rand }: ViewProps) => {
    const [found] = useState(() => spots(stage));
    return found ? <AngelScene stage={stage} doing={doing} spots={found} rand={rand} /> : null;
  },
};
