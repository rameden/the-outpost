// Helpers for the elves' idle activities in Winter's drift (activity.ts): finding a place in the
// snow for one, and running one as a list of things that happen at set times.

import { useEffect, useRef } from "react";
import { PX, type Stage } from "./activity.ts";

// ---------- Finding a place ----------

// What a place needs: how wide (px), the least snow under it (drift pixels), how uneven the snow may
// be there (the deepest less the shallowest), and whether the lowest stretch is wanted (a pond in a
// dip) rather than the flattest.
export interface Wish { span: number; minDepth: number; maxRange: number; lowest?: boolean }

// The middle (px) of a stretch that suits the wish: every column clear to the sky, and clear of the
// castle and the forts. Of the best ones, one picked by `rand`. null when there's none.
export function findSpot(stage: Stage, wish: Wish, rand: () => number = () => 0): number | null {
  const half = wish.span / 2;
  const first = Math.ceil(half / PX), last = stage.columns - first;
  const blocks = [...(stage.castle ? [[stage.castle.left, stage.castle.right]] : []), ...stage.forts.map((f) => [f.left, f.right])];
  const found: { x: number; score: number }[] = [];
  for (let c = first; c < last; c += 2) {
    const x = c * PX;
    if (blocks.some(([l, r]) => x + half > l - 12 && x - half < r + 12)) continue;
    let min = Infinity, max = -Infinity, sum = 0, n = 0, ok = true;
    for (let i = Math.floor((x - half) / PX); i <= Math.ceil((x + half) / PX); i++) {
      const deep = stage.drift[i];
      if (!stage.clear[i] || deep === undefined) { ok = false; break; }
      min = Math.min(min, deep); max = Math.max(max, deep); sum += deep; n++;
    }
    if (!ok || min < wish.minDepth || max - min > wish.maxRange) continue;
    found.push({ x, score: wish.lowest ? sum / n : max - min });
  }
  if (!found.length) return null;
  const best = Math.min(...found.map((f) => f.score));
  const near = found.filter((f) => f.score <= best + (wish.lowest ? 0.25 : 1));
  return near[Math.min(near.length - 1, Math.floor(rand() * near.length))].x;
}

// ---------- Running a scene ----------

// A scene is a list of things that happen at set times (ms from the start). `build` is called once,
// when the scene's first shown, and says when with `at`; what's left waiting is cancelled when it goes.
export type At = (ms: number, run: () => void) => void;
export function useScript(build: (at: At) => void) {
  const latest = useRef(build);
  latest.current = build;
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    latest.current((ms, run) => { timers.push(setTimeout(run, ms)); });
    return () => timers.forEach(clearTimeout);
  }, []);
}
