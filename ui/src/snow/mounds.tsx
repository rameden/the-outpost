// What sledding, snow angels and the sculpture (sledding.tsx, angels.tsx, sculpture.tsx) share: a
// clock to run a scene by, things to do at set times, finding clear snow, the paint snow is drawn
// in, a clip that buries what's in it, and a puff of snow. Page px as in activity.ts.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { INK } from "../visitors/moves.ts";
import { PX, type Stage } from "./activity.ts";

// The paint the drawings use: the visitors' paintbox, with snow in the drift's own colours (W its
// body, L its shade).
export const SNOW = { ...INK, W: "var(--snow-body)", L: "var(--snow-rim)" };

// How long since it was first drawn, in ms, brought up to date every `every` ms (so a scene moves
// in steps, as the drift is drawn in pixels).
export function useClock(every = 80): number {
  const [t, setT] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setT(Date.now() - t0), every);
    return () => clearInterval(id);
  }, [every]);
  return t;
}

// Does each thing once, in order, when the clock gets to its time (`cues` is sorted by time).
export function useCues(t: number, cues: readonly (readonly [number, () => void])[]) {
  const next = useRef(0);
  useEffect(() => {
    while (next.current < cues.length && t >= cues[next.current][0]) cues[next.current++][1]();
  });
}

export const columnOf = (x: number) => Math.floor(x / PX);
export const depthAt = (stage: Stage, x: number) => stage.drift[Math.min(stage.columns - 1, Math.max(0, columnOf(x)))] ?? 0;

// Whether everything from `a` to `b` (px) is in the window, with `margin` to spare, and has
// nothing over it.
export function roomFor(stage: Stage, a: number, b: number, margin = 30): boolean {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  if (lo < margin || hi > stage.width - margin) return false;
  for (let c = columnOf(lo); c <= columnOf(hi); c++) if (!stage.clear[c]) return false;
  return true;
}

export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
export const share = (t: number, from: number, len: number) => Math.min(1, Math.max(0, (t - from) / len));
export const pick = <T,>(rand: () => number, from: readonly T[]): T => from[Math.min(from.length - 1, Math.floor(rand() * from.length))];

// A box whose bottom edge is the snow's top at `y`, over x ± `reach`: what's put lower than that in
// it is hidden, as if in the snow.
export function Buried({ x, y, reach = 40, children }: { x: number; y: number; reach?: number; children: ReactNode }) {
  return <div className="mound-buried" style={{ left: x - reach, bottom: y, width: reach * 2 }}><div className="mound-buried-in" style={{ left: reach }}>{children}</div></div>;
}

// A puff of snow where something landed (a new key puffs again).
export function Poof({ x, y }: { x: number; y: number }) {
  return <b className="fight-splat mound-poof" style={{ left: x, bottom: y, "--t": "0ms", "--land": "0px" } as CSSProperties} />;
}
