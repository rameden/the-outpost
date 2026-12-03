// A conga line, a party's counterpart to sledding (winter/sledding.tsx): two dwarves come in at one
// edge of the window and wind over the drift (each one up or down with it), picking up the stragglers
// who stand about on clear confetti one at a time as the tail goes by, until the line's long, then
// leave by the other edge. The one at the back is always out of step. It never stops (so never
// stands under the Composer): it's a clock, and where each dwarf is is worked out from the time.

import { useEffect, useRef, useState } from "react";
import { cx } from "../../utils/format.ts";
import { DWARF } from "../../visitors/dwarves.ts";
import type { Paint } from "../../visitors/visit.ts";
import { PX, type Activity, type Stage, type ViewProps } from "../scene.ts";
import { Bubble, Visitor } from "../bits.tsx";

const SP = 24;          // from each dwarf to the next in line (px; a dwarf's 27 across)
const START = 2;        // the line as it comes in
const MOST = 5;         // the most stragglers
const APART = 150;      // the least between two (px)
const SLOWEST = 110;    // px a second (faster on a wide window, so it's across in about 22 s)
const MS = 40_000;

const dress = (kit: Paint): Paint => ({ ...DWARF.paint, ...kit });
const KITS = [
  dress({}), dress({ P: "#35c4c9", C: "#e0409a", J: "#e0409a" }), dress({ P: "#ffd84a", C: "#7d48c4", J: "#2f9d8e" }),
  dress({ P: "#7d48c4", C: "#ffd84a", J: "#e0409a" }), dress({ P: "#5cc96b", C: "#ffd84a", J: "#3d4a94" }), dress({ P: "#ff8a3d", C: "#35c4c9", J: "#2a3566" }),
  dress({ P: "#e0409a", C: "#ffd84a", J: "#2f9d8e" }),
] as const;

const WAITING = ["Is this the conga?", "Oh good, a queue.", "I was just passing.", "Room for one?", "Wait for me!"];
const LEADER: readonly (readonly [number, number, string])[] = [[900, 2600, "Conga!"], [5200, 6800, "Hup! Two! Three!"], [9000, 10600, "Longest line yet."]];
const TAIL: readonly (readonly [number, number, string])[] = [[3200, 4800, "Left foot! Other left."], [7600, 9200, "Wrong foot. Again."], [10800, 12400, "Is it two steps or three?"]];

// Where stragglers can stand: spread along the way, on confetti with nothing over it, off the party
// stage and the barricades, in the order the line gets to them going `dir` (1: rightwards).
export function places(stage: Stage, rand: () => number, dir: 1 | -1 = 1): number[] {
  const blocks = [...(stage.build ? [[stage.build.left, stage.build.right]] : []), ...stage.forts.map((f) => [f.left, f.right])];
  const ok = (x: number) => {
    if (blocks.some(([l, r]) => x > l - 30 && x < r + 30)) return false;
    for (let c = Math.floor((x - 24) / PX); c <= Math.ceil((x + 24) / PX); c++) if (!stage.clear[c]) return false;
    return true;
  };
  const found: number[] = [];
  for (let x = 90; x <= stage.width - 90; x += 30) if (ok(x)) found.push(x);
  for (let i = found.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [found[i], found[j]] = [found[j], found[i]]; }
  const chosen: number[] = [];
  for (const x of found) if (chosen.length < MOST && chosen.every((o) => Math.abs(o - x) >= APART)) chosen.push(x);
  return chosen.sort((a, b) => (a - b) * dir);
}

// How long since it was first drawn, in ms, brought up to date every 60 ms (so it moves in steps).
function useClock(every = 60): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setT(Date.now() - t0), every);
    return () => clearInterval(id);
  }, [every]);
  return t;
}

// Which way, how fast, who's waiting where, and when each one's joined: all set when it starts.
function plan(stage: Stage, rand: () => number) {
  const dir: 1 | -1 = rand() < 0.5 ? -1 : 1;
  const spots = places(stage, rand, dir);
  const total = START + spots.length;
  const v = Math.max(SLOWEST, (stage.width + 60 + (START + MOST - 1) * SP) / 22);
  const from = dir > 0 ? -30 : stage.width + 30;
  // The tail has gone by a straggler when the head's n dwarves on from it.
  const joins = spots.map((x, k) => ((dir * (x - from) + (START + k) * SP) / v) * 1000);
  const end = ((stage.width + 60 + (total - 1) * SP) / v) * 1000;
  return { dir, spots, v, from, joins, end, total };
}

function Conga({ stage, doing, rand }: ViewProps) {
  const t = useClock();
  const [run] = useState(() => plan(stage, rand));
  const { dir, spots, v, from, joins, end, total } = run;
  const over = useRef(false);
  useEffect(() => {
    if (t >= end + 200 && !over.current) { over.current = true; doing.done(); }
  });

  const head = from + (dir * v * t) / 1000;
  const joined = (j: number) => j < START || t >= joins[j - START];
  let count = 0;
  while (count < total && joined(count)) count++;
  const xOf = (j: number) => (joined(j) ? head - dir * j * SP : spots[j - START]);
  const tail = count - 1;
  const now = (list: typeof TAIL) => list.find(([a, b]) => t >= a && t < b)?.[2];

  const bubbles: { key: string; j: number; text: string }[] = [];
  const lead = now(LEADER), back = now(TAIL);
  if (lead) bubbles.push({ key: "lead", j: 0, text: lead });
  if (back && tail > 0) bubbles.push({ key: `back${tail}`, j: tail, text: back });
  for (let j = START; j < total; j++) if (t >= joins[j - START] - 1300 && t < joins[j - START] - 150) bubbles.push({ key: `wait${j}`, j, text: WAITING[(j - START) % WAITING.length] });

  const seen = (x: number) => x > -40 && x < stage.width + 40;
  const members = Array.from({ length: total }, (_, j) => j);
  return (
    <div className="cg-stage" aria-hidden="true">
      {[...members].reverse().filter((j) => seen(xOf(j))).map((j) => {
        const x = xOf(j), waiting = !joined(j), off = j === tail && !waiting;
        const frame = (Math.floor(Math.abs(x) / 14) % 2 ^ (off ? 1 : 0)) as 0 | 1;
        return (
          <Visitor key={j} x={x} y={stage.surface(x)} faces={waiting ? (-dir as 1 | -1) : dir} frame={waiting ? 0 : frame}
            hop={j >= START && !waiting ? `join${j}` : undefined} paint={KITS[j % KITS.length]}
            className={cx(!waiting && "cg-kick", off && "cg-off")} style={{ animationDelay: `${-j * 0.11}s` }} />
        );
      })}
      {bubbles.filter((b) => seen(xOf(b.j))).map((b) => <Bubble key={b.key + b.text} x={xOf(b.j)} y={stage.surface(xOf(b.j)) + 41} text={b.text} />)}
    </div>
  );
}

export const CONGA: Activity = {
  name: "conga",
  ms: MS,
  // It crosses the whole window, so it needs one wide enough, and a couple of clear places for stragglers.
  can: (stage) => stage.width >= 640 && places(stage, stage.rand).length >= 2,
  View: Conga,
};
