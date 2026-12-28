// What sledding, skiing and the sculpture (sledding.tsx, skiing.tsx, sculpture.tsx) share: things
// to do at set times (by the scenes' clock, ../clock.ts), finding clear snow, the paint snow is drawn
// in, a clip that buries what's in it, and a puff of snow. Page px as in scene.ts.

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { INK } from "../../visitors/moves.ts";
import { placed } from "../bits.tsx";
import { PX, type Stage } from "../scene.ts";

// The paint the drawings use: the visitors' paintbox, with snow in the drift's own colours (W its
// body, L its shade).
export const SNOW = { ...INK, W: "var(--snow-body)", L: "var(--snow-rim)" };

// Does each thing once, in order, when the clock gets to its time (`cues` is sorted by time).
export function useCues(t: number, cues: readonly (readonly [number, () => void])[]) {
  const next = useRef(0);
  useEffect(() => {
    while (next.current < cues.length && t >= cues[next.current][0]) cues[next.current++][1]();
  });
}

// What's said in a scene: the ms it's said at, which elf says it, the words, and how long they stay up.
export type Line = readonly [at: number, who: number, text: string, ms?: number];

// The line up at `t` (`lines` is sorted by time): the last one to have started, until its time's up or
// the next one starts. So no line waits for the one before it, and none is cut to a flash.
export function lineAt(lines: readonly Line[], t: number): Line | null {
  const i = lines.findLastIndex(([at]) => t >= at);
  if (i < 0) return null;
  const [at, , , ms = 1700] = lines[i];
  return t < Math.min(at + ms, lines[i + 1]?.[0] ?? Infinity) ? lines[i] : null;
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
// One of `from`, at random: each as likely as the next, or as likely as its weight says (`weights`,
// one for each, adding up to anything).
export function pick<T>(rand: () => number, from: readonly T[], weights?: readonly number[]): T {
  if (!weights) return from[Math.min(from.length - 1, Math.floor(rand() * from.length))];
  let roll = rand() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < from.length; i++) if ((roll -= weights[i]) < 0) return from[i];
  return from[from.length - 1];
}

// A box whose bottom edge is the snow's top at `y`, over x ± `reach`: what's put lower than that in
// it is hidden, as if in the snow.
export function Buried({ x, y, reach = 40, children }: { x: number; y: number; reach?: number; children: ReactNode }) {
  return <div className="mound-buried" style={{ ...placed(x - reach, y), width: reach * 2 }}><div className="mound-buried-in" style={{ left: reach }}>{children}</div></div>;
}

// A puff of snow where something landed (a new key puffs again).
export function Poof({ x, y }: { x: number; y: number }) {
  return <b className="fight-splat mound-poof" style={{ left: x, bottom: y, "--t": "0ms", "--land": "0px" } as CSSProperties} />;
}
