// The elves' snowball fight in Winter's drift (components/Snowdrift.tsx starts and stops it): one
// elf behind each snow fort, lobbing snowballs at the other fort, turn and turn about more often than
// not, each hopping as it throws; a ball bursts where it lands. Only for looks, like the drift: it
// takes no clicks and screen readers skip it. It's never started for anyone who's asked for less motion.

import { useEffect, useState, type CSSProperties } from "react";
import { ELF } from "../visitors/elves.ts";
import { Pixels } from "../visitors/Visitors.tsx";

// One side of the fight: where its elf stands (its middle, and its feet, in page px from the
// window's left and bottom), which way it faces, and the top of its fort (where balls aimed at it land).
export interface Side { x: number; y: number; faces: -1 | 1; fortX: number; fortTop: number }
interface Ball { id: number; from: 0 | 1; off: number; ms: number }

const FIRST_MS = 500;
const BETWEEN_MS = [600, 1300] as const; // from one throw to the next
const FLIGHT_MS = [750, 950] as const;
const HAND = { ahead: 10, up: 20 };       // where a ball leaves the thrower, from its middle and feet
const KEPT = 6;                           // balls kept on the page (the older have landed by then)

export function SnowballFight({ sides, rand = Math.random }: { sides: readonly [Side, Side]; rand?: () => number }) {
  const [balls, setBalls] = useState<readonly Ball[]>([]);
  useEffect(() => {
    let n = 0, turn: 0 | 1 = rand() < 0.5 ? 0 : 1, timer: ReturnType<typeof setTimeout>;
    const lerp = ([a, b]: readonly [number, number]) => a + (b - a) * rand();
    const one = () => {
      turn = rand() < 0.75 ? (turn === 0 ? 1 : 0) : turn; // mostly turn about; now and then twice running
      const ball: Ball = { id: ++n, from: turn, off: Math.round((rand() - 0.5) * 26), ms: Math.round(lerp(FLIGHT_MS)) };
      setBalls((was) => [...was.slice(-(KEPT - 1)), ball]);
      timer = setTimeout(one, lerp(BETWEEN_MS));
    };
    timer = setTimeout(one, FIRST_MS);
    return () => clearTimeout(timer);
  }, [rand]);

  // The last ball each side threw: its elf hops for it (a new key starts the hop again).
  const last = [0, 1].map((s) => balls.filter((b) => b.from === s).at(-1)?.id ?? 0);
  return (
    <div className="snow-fight" aria-hidden="true">
      {sides.map((side, s) => (
        <div key={s} className="fight-elf" style={{ left: side.x, bottom: side.y, transform: side.faces < 0 ? "scaleX(-1)" : undefined }}>
          <div key={last[s]} className={last[s] ? "fight-body hop" : "fight-body"}>
            <Pixels rows={ELF.frames[0]} paint={ELF.paint} />
          </div>
        </div>
      ))}
      {balls.map((b) => {
        const from = sides[b.from], to = sides[b.from === 0 ? 1 : 0];
        const x0 = from.x + from.faces * HAND.ahead, y0 = from.y + HAND.up;
        const x1 = to.fortX + b.off, y1 = to.fortTop;
        const peak = y0 - Math.max(y0, y1) - 40 - Math.abs(x1 - x0) * 0.12; // above the higher end (up is negative)
        const vars = { left: x0, bottom: y0, "--dx": `${x1 - x0}px`, "--peak": `${peak}px`, "--land": `${y0 - y1}px`, "--t": `${b.ms}ms` } as CSSProperties;
        return (
          <div key={b.id} className="fight-ball" style={vars}>
            <i />
            <b className="fight-splat" />
          </div>
        );
      })}
    </div>
  );
}
