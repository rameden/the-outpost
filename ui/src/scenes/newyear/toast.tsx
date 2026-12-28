// A toast on the finished stage: four dwarves sit along its top and in its windows with glasses of
// sparkling cider, say their resolutions, and clink. One is always a little late to the clink. About
// seventeen seconds, run by a clock of half-second beats; the counterpart of Winter's cocoa break.
// Only for looks: it takes no clicks (styles/newyear-party.css).

import { useEffect, useRef } from "react";
import { d } from "../../visitors/moves.ts";
import { cx } from "../../utils/format.ts";
import { Bubble, Visitor, Pixels } from "../bits.tsx";
import { useSceneBeat } from "../clock.ts";
import type { Activity, BuildAt, Stage, ViewProps } from "../scene.ts";

const BEAT_MS = 500;
const END = 34;       // the beat it's done on
const LATE = 3;       // the one who's late to the clink
const CLINK = 20;     // the beat the others clink on; the late one's two beats after

const FLUTE = d("L.L", "LYL", "LYL", ".L.", ".L.", "LLL");

// Where they sit along the stage's top, as a share of its width, when there's no window to sit in.
const ROOFS = [0.22, 0.78, 0.4, 0.6] as const;

// What each says, and on which beat (len: how many beats it stays up).
const SAYS: readonly { t: number; who: number; text: string; len: number }[] = [
  { t: 1, who: 0, text: "Right. Resolutions.", len: 3 },
  { t: 4, who: 1, text: "This year: fewer ladders.", len: 3 },
  { t: 7, who: 2, text: "Less glitter. Impossible.", len: 3 },
  { t: 10, who: 3, text: "Learn what a deadline is.", len: 3 },
  { t: 13, who: 0, text: "Drink more water.", len: 2 },
  { t: 15, who: 1, text: "Water? In this economy?", len: 3 },
  { t: 18, who: 2, text: "Everyone ready?", len: 2 },
  { t: 20, who: 0, text: "Cheers!", len: 2 },
  { t: 21, who: 3, text: "Wait for me!", len: 2 },
  { t: 23, who: 3, text: "Ting.", len: 2 },
  { t: 26, who: 1, text: "Bubbles up my nose.", len: 3 },
  { t: 29, who: 2, text: "Same time next year?", len: 3 },
  { t: 31, who: 3, text: "I'll be on time.", len: 2 },
];
// When each hops (a line said with feeling, a clink).
const HOPS: readonly (readonly number[])[] = [[1, 20], [4, 20], [7, 20], [10, 22]];

interface Spot { x: number; y: number; faces: -1 | 1 }

// Where the four sit on the stage as it is now: one in the top window of the tower at each end, if it has
// them (two in one tower would stand over each other: a dwarf's taller than the gap between its windows),
// the rest along its top.
function spots(c: BuildAt): Spot[] {
  const w = c.right - c.left, mid = (c.left + c.right) / 2;
  const end = (way: 1 | -1) => [...c.windows].sort((a, b) => way * (b.x - a.x) || b.y - a.y).slice(0, 1);
  const [l, r] = [end(-1), end(1)];
  const win = [...l, ...(l[0]?.x === r[0]?.x ? [] : r)].map((o) => ({ x: o.x + o.w / 2, y: o.y }));
  const roofs = ROOFS.slice(0, 4 - win.length).map((share) => { const x = c.left + w * share; return { x, y: c.roof(x) }; });
  return [...win, ...roofs].map((p): Spot => ({ ...p, faces: p.x < mid ? 1 : -1 }));
}

const last = (list: readonly number[], t: number) => list.filter((n) => n <= t).at(-1);

export function Toast({ stage, doing }: ViewProps) {
  const beat = useSceneBeat(BEAT_MS);
  const live = useRef({ doing });
  live.current = { doing };
  // Done when they've had their say, or the stage has gone from under them (dug or blown off).
  const c = stage.build, over = beat >= END || !c;
  useEffect(() => { if (over) live.current.doing.done(); }, [over]);
  if (!c) return null;

  const sat = spots(c);
  const raised = (i: number) => (i === LATE ? beat >= CLINK + 2 && beat < CLINK + 5 : beat >= CLINK && beat < CLINK + 3);
  const sipping = (i: number) => (i === 1 && beat >= 26 && beat < 28) || (i === 2 && beat >= 24 && beat < 26) || (i === 0 && beat >= 12 && beat < 14);
  const empty = (i: number) => (i === 0 && beat >= 14) || (i === 1 && beat >= 28);
  return (
    <div className="toast-scene" aria-hidden="true">
      {sat.map((s, i) => (
        <Visitor key={i} x={s.x} y={s.y} faces={s.faces} hop={last(HOPS[i], beat)}>
          <div className={cx("toast-glass", raised(i) && "up", sipping(i) && "sip")}>
            <Pixels rows={FLUTE.rows} paint={FLUTE.paint} />
            {!empty(i) && <span className="toast-fizz"><i /><i /><i /></span>}
          </div>
        </Visitor>
      ))}
      {sat.map((s, i) => {
        const at = i === LATE ? CLINK + 2 : CLINK;
        return beat >= at && beat < at + 2 && (
          <i key={`ting${i}`} className="toast-ting" style={{ left: s.x + s.faces * 18, bottom: s.y + 38 }} />
        );
      })}
      {SAYS.filter((s) => beat >= s.t && beat < s.t + s.len).map((s) => (
        <Bubble key={s.t} x={sat[s.who].x} y={sat[s.who].y + 41} text={s.text} />
      ))}
    </div>
  );
}

export const TOAST: Activity = {
  name: "toast",
  ms: 18_000,
  onBuild: true,
  can: (stage: Stage) => !!stage.build?.done,
  View: Toast,
};
