// A visit planned (visit.ts) and then sent another way: to a stretch it was asked to work, clear of
// the Composer, or back off before its work has started. It's a file of its own because the page's
// first load has all of visit.ts in it (the settings read the paces there), and this is only wanted
// once a visitor's about.

import { OFF, pick, type Visit } from "./visit.ts";

const HALF = 14; // half a figure's width (px), to either side of where it stands

// The same visit, sent to work a stretch it was asked to: from x (where it stops and starts) back
// to to, coming in from the edge nearer to (so it works back towards that edge, as travel does),
// and straight to work: whoever asked is waiting for it.
export function placeVisit(v: Visit, x: number, to: number): Visit {
  const side = to < x ? -1 : 1;
  return { ...v, side, x: Math.round(x), to: Math.round(to), start: side < 0 ? -OFF : v.width + OFF, straight: true };
}

// The same visit, stopped and worked clear of what stands on the window's bottom edge (the
// Composer: each of blocked is its left and right), where it would be in front of it. Only one
// walking the bottom is moved, and only when it's in the way; with no room anywhere else it stays.
export function keepOff(v: Visit, blocked: readonly (readonly [number, number])[], rand: () => number): Visit {
  const free = (x: number, to: number) => blocked.every(([left, right]) => Math.max(x, to) + HALF <= left || Math.min(x, to) - HALF >= right);
  if (v.rise > 0 || free(v.x, v.to)) return v;
  const places: Pick<Visit, "side" | "start" | "x" | "to">[] = [];
  for (const side of [-1, 1] as const) {
    const edge = side < 0 ? 0 : v.width;
    for (let depth = 110; depth <= Math.max(140, v.width - 240); depth += 10) {
      const to = Math.round(edge - side * depth);
      // Work done on the move needs its whole stretch clear: half of it will do, if all of it won't fit.
      const span = v.job.travel ? Math.min(v.job.travel.span, Math.max(60, v.width - depth - 60)) : 0;
      const x = [span, span / 2].map((far) => Math.round(to - side * far)).find((at) => free(at, to));
      if (x !== undefined) places.push({ side, to, x, start: edge + side * OFF });
    }
  }
  return places.length ? { ...v, ...pick(places, rand()) } : v;
}

// The same visit, sent off before its work has started: it turns back from where it stopped, with
// nothing of the job to leave behind (what the work puts on the floor, or in its hands, never came to be).
export function turnBack(v: Visit): Visit {
  const { held } = v.job;
  return { ...v, to: v.x, job: { ...v.job, parts: undefined, held: held && ((of) => held(of).filter((thing) => !thing.on || thing.on.includes("hello") || !thing.on.includes("out"))) } };
}
