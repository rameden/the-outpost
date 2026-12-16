// The room a scene's drift has (Ground.tsx): how far into its season it is, how wide the window is in
// the drift's columns, how deep each column may get, what it must stay out from under and what it
// settles on. Nothing here knows what the drift is made of.

import { useEffect, useState } from "react";
import { DRIFT_PX, floors, keepClear, type Clear, type Ledge } from "../utils/snowdrift.ts";
import { clearColumns } from "../utils/buildspot.ts";
import { ceilingRows, moundCaps } from "./drift.ts";
import type { Pack } from "./scene.ts";

// What the drift must stay out from under: the Composer's box (and the wizard's, which is one too).
export const KEEP_CLEAR = ".composer-box";
// What it settles on top of: a folded-away zone's rail, when it lies along the window's bottom.
const LEDGES = ".zone-rail, .pc-rail";

// Today's depth, taken again when the page is looked at after a while (it may be another day).
export function useDepth(of: Pack["depth"]): number | null {
  const [depth, setDepth] = useState(() => of(new Date()));
  useEffect(() => {
    const again = () => { if (!document.hidden) setDepth(of(new Date())); };
    document.addEventListener("visibilitychange", again);
    const hourly = setInterval(again, 3_600_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(hourly); };
  }, [of]);
  return depth;
}

// Whether two lists of places are the same, place by place.
const samePlaces = <T extends object>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((x, i) => (Object.keys(x) as (keyof T)[]).every((k) => x[k] === b[i][k]));

// The window's width, where the boxes to keep clear of are, and the rails to settle on. They're
// measured again when the window changes size and when one of them does: the Composer grows and
// moves as panels open (its box changes size as it does), a rail comes when a zone folds away (and
// the zone beside it changes size). Only what's measured is watched, and what's gone is let go.
// (The arcade's stack, arcade/Stack.tsx, keeps out of the same way.)
export function useMeasured(): { width: number; boxes: Clear[]; ledges: Ledge[] } {
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, boxes: [] as Clear[], ledges: [] as Ledge[] }));
  useEffect(() => {
    let frame = 0;
    const watched = new Set<Element>();
    const measure = () => {
      frame = 0;
      const h = window.innerHeight, found = new Set<Element>();
      const watch = (el: Element) => { found.add(el); return el.getBoundingClientRect(); };
      const boxes = [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): Clear[] => {
        const r = watch(el);
        return r.width && r.height ? [{ left: r.left, right: r.right, above: h - r.bottom }] : [];
      });
      // Only a rail lying along the bottom edge (one beside a zone stands on the floor too, but is
      // taller than it is wide and is left out: the drift sits at its foot).
      const ledges = [...document.querySelectorAll(LEDGES)].flatMap((el): Ledge[] => {
        const r = watch(el);
        return r.width > r.height && r.height && r.bottom >= h - 1 ? [{ left: r.left, right: r.right, top: Math.ceil(h - r.top) }] : [];
      });
      for (const el of found) if (!watched.has(el)) { watched.add(el); sizes?.observe(el); }
      for (const el of watched) if (!found.has(el)) { watched.delete(el); sizes?.unobserve(el); }
      setRoom((was) => (was.width === window.innerWidth && samePlaces(was.boxes, boxes) && samePlaces(was.ledges, ledges) ? was : { width: window.innerWidth, boxes, ledges }));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    window.addEventListener("resize", soon);
    measure();
    return () => { sizes?.disconnect(); window.removeEventListener("resize", soon); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return room;
}

export interface Room {
  width: number;                 // the window's, in page px
  columns: number;               // the drift's, DRIFT_PX wide each
  rows: number;                  // how deep it may get at the top of a mound, today
  under: number[];               // what each column stands on, in page px up from the window's bottom (a rail's top, or 0)
  lift: number;                  // the highest of those
  tall: number;                  // how tall what it's drawn in is (its deepest, on its highest floor)
  caps: number[];                // how deep each column may get: the mounds, kept low under the Composer
  clear: boolean[];              // the columns with nothing over them all the way up
}

// The room, for today's depth. While it's here the visitors stand where the drift's floor is
// (--ground-floor: the top of a rail along the bottom). A running activity, laid out for the room it
// started in, is ended by useDrift when the columns change.
export function useRoom(depth: number | null): Room {
  const { width, boxes, ledges } = useMeasured();
  const columns = Math.ceil(width / DRIFT_PX), rows = ceilingRows(depth);
  const under = floors(columns, DRIFT_PX, ledges), lift = Math.max(0, ...under), tall = rows * DRIFT_PX + lift;
  const caps = keepClear(moundCaps(columns, rows), DRIFT_PX, boxes, undefined, under);
  const clear = clearColumns(columns, DRIFT_PX, boxes);
  useEffect(() => {
    document.documentElement.style.setProperty("--ground-floor", `${lift}px`);
    return () => { document.documentElement.style.removeProperty("--ground-floor"); };
  }, [lift]);
  return { width, columns, rows, under, lift, tall, caps, clear };
}
