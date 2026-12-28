// A party-popper fight between the two crate barricades: a dwarf behind each fires poppers and
// confetti cannons at the other's crates, with streamers arcing over, and now and then one points
// the wrong end at itself. Each shot's a burst of paper where it lands. About sixteen seconds (the
// counterpart of Winter's snowball fight). Only for looks: it takes no clicks (styles/newyear-party.css).

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { DWARF } from "../../visitors/dwarves.ts";
import { Bubble, Lob, Visitor } from "../bits.tsx";
import type { Activity, FortAt, Stage, ViewProps } from "../scene.ts";

// One side: where its dwarf stands (its middle and feet, in page px), the way it faces, and the top
// of its barricade (where shots aimed at it land).
export interface Side { x: number; y: number; faces: -1 | 1; fortX: number; fortTop: number }
type Kind = "popper" | "cannon" | "streamer" | "misfire";
interface Shot { id: number; from: 0 | 1; kind: Kind; off: number; ms: number; hue: number; say?: string }

const BEHIND = 12;                          // px from a barricade's back edge to the dwarf behind it
const FIRST_MS = 500;
const BETWEEN_MS = [550, 1250] as const;    // from one shot to the next
const FLIGHT_MS = [800, 1000] as const;
const STOP_MS = 14_500;                     // no new shots after this
const RUN_MS = 16_000;                      // and it's done
const KEPT = 6;                             // shots kept on the page (the older have landed by then)
const HAND = { ahead: 10, up: 22 };
// The second team wears its hat the other way round (pink and cyan swapped).
const TEAMS = [DWARF.paint, { ...DWARF.paint, P: DWARF.paint.C, C: DWARF.paint.P }] as const;

const MISFIRES = ["Wrong end.", "It points at me. Noted.", "Instructions were on the box.", "I'm fine. I'm confetti."];
const TAUNTS = ["Bad aim.", "That was a warm-up.", "Is that all you've got?", "My crates are fine."];

export function sideOf(f: FortAt, stage: Stage): Side {
  const x = f.faces > 0 ? f.left - BEHIND : f.right + BEHIND;
  return { x, y: stage.surface(x), faces: f.faces, fortX: (f.left + f.right) / 2, fortTop: f.top };
}

export function Poppers({ sides, rand = Math.random, doing }: { sides: readonly [Side, Side]; rand?: () => number; doing: ViewProps["doing"] }) {
  const [shots, setShots] = useState<readonly Shot[]>([]);
  const live = useRef(doing);
  live.current = doing;
  useEffect(() => {
    let n = 0, turn: 0 | 1 = rand() < 0.5 ? 0 : 1, at = FIRST_MS, timer: ReturnType<typeof setTimeout>;
    const between = ([a, b]: readonly [number, number]) => a + (b - a) * rand();
    const pick = <T,>(list: readonly T[]) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
    const one = () => {
      turn = rand() < 0.75 ? (turn === 0 ? 1 : 0) : turn;   // mostly turn about
      const r = rand();
      const kind: Kind = r < 0.14 ? "misfire" : r < 0.4 ? "cannon" : r < 0.7 ? "streamer" : "popper";
      const say = kind === "misfire" ? pick(MISFIRES) : rand() < 0.15 ? pick(TAUNTS) : undefined;
      const shot: Shot = { id: ++n, from: turn, kind, off: Math.round((rand() - 0.5) * 26), ms: Math.round(between(FLIGHT_MS) * (kind === "cannon" ? 1.1 : 1)), hue: Math.floor(rand() * 6), say };
      setShots((was) => [...was.slice(-(KEPT - 1)), shot]);
      const wait = between(BETWEEN_MS);
      at += wait;
      if (at < STOP_MS) timer = setTimeout(one, wait);
    };
    timer = setTimeout(one, FIRST_MS);
    const end = setTimeout(() => live.current.done(), RUN_MS);
    return () => { clearTimeout(timer); clearTimeout(end); };
  }, [rand]);

  const last = [0, 1].map((s) => shots.filter((b) => b.from === s).at(-1)?.id ?? 0);
  return (
    <div className="pop-scene" aria-hidden="true">
      {sides.map((side, s) => (
        <Visitor key={s} x={side.x} y={side.y} faces={side.faces} hop={last[s] || undefined} paint={TEAMS[s]}>
          <span className="pop-tube" />
          {last[s] > 0 && <i key={last[s]} className="pop-muzzle" />}
        </Visitor>
      ))}
      {shots.map((b) => {
        const from = sides[b.from], to = sides[b.from === 0 ? 1 : 0];
        const x0 = from.x + from.faces * HAND.ahead, y0 = from.y + HAND.up;
        const bubble = b.say ? <div className="pop-say"><Bubble x={from.x} y={from.y + 41} text={b.say} /></div> : null;
        if (b.kind === "misfire") {
          return <div key={b.id}><b className="pop-burst big" style={{ left: x0, bottom: y0 + 4 }} />{bubble}</div>;
        }
        const x1 = to.fortX + b.off, y1 = to.fortTop;
        const peak = 40 + Math.abs(x1 - x0) * 0.12;
        return (
          <div key={b.id}>
            <Lob from={[x0, y0]} to={[x1, y1]} ms={b.ms} peak={peak} className={`pop-${b.kind}`}>
              <i className={`pop-piece c${b.hue}`} />
            </Lob>
            <b className={b.kind === "cannon" ? "pop-burst big" : "pop-burst"} style={{ left: x1, bottom: y1, "--after": `${b.ms}ms` } as CSSProperties} />
            {bubble}
          </div>
        );
      })}
    </div>
  );
}

export const POPPERS: Activity = {
  name: "poppers",
  ms: 18_000,
  can: (stage) => stage.forts.length === 2,
  View: ({ stage, doing, rand }: ViewProps) => {
    const both = stage.forts.length === 2;
    const live = useRef(doing);
    live.current = doing;
    useEffect(() => { if (!both) live.current.done(); }, [both]); // (a fort gone, before it starts or under them: it's over at once)
    return both ? <Poppers sides={[sideOf(stage.forts[0], stage), sideOf(stage.forts[1], stage)]} rand={rand} doing={doing} /> : null;
  },
};
