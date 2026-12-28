// A decoration's drift as the top bar's two buttons see it (scenes/GroundControls.tsx): whether
// there's a drift on the page at all (and so what the buttons are called), whether there's anything in
// it, and what's being done about it. The drift (scenes/Ground.tsx) keeps it up to date and does
// what's asked; nothing is kept on disk.

import { useSyncExternalStore } from "react";
import type { Pack } from "../scenes/scene.ts";

// The top bar's two jobs: the visitors clear it ("clear"), or it goes of itself ("away": Winter's
// melts, New Year's blows away). Never kept: the drift hears them as they're asked.
export type GroundJob = "clear" | "away";
export interface GroundState {
  words: Pack["words"] | null; // a drift is showing: its pack's words for the buttons
  any: boolean;                // there's something in it
  loose?: boolean;             // there's something for the visitors to clear (Autumn's: leaves lying, not yet in piles); `any` unless said
  doing: GroundJob | null;     // being cleared by the visitors, or going of itself
}

const OFF: GroundState = { words: null, any: false, loose: undefined, doing: null };
let now: GroundState = OFF;
const seen = new Set<() => void>();

export const ground = {
  get: () => now,
  set(next: Partial<GroundState>) {
    const was = now;
    now = { ...now, ...next };
    if (now.words !== was.words || now.any !== was.any || now.loose !== was.loose || now.doing !== was.doing) seen.forEach((fn) => fn());
  },
  reset() { ground.set(OFF); },
  use: () => useSyncExternalStore(subscribe, ground.get),
};
function subscribe(fn: () => void) { seen.add(fn); return () => { seen.delete(fn); }; }

// How high the top of the drift is at x (page px from the window's left; the answer, px up from its
// bottom), for what stands on the drift without being of its scene: Halloween's row of pumpkins
// (visitors/Pumpkins.tsx). Kept apart from the buttons' state above, since it changes with every
// pixel that lands: the drift says it afresh each time it's drawn. null: there's no drift.
export type DriftTop = (x: number) => number;
let top: DriftTop | null = null;
const standing = new Set<() => void>();
export const driftTop = {
  get: () => top,
  set(next: DriftTop | null) { if (next === top) return; top = next; standing.forEach((fn) => fn()); },
  subscribe(fn: () => void) { standing.add(fn); return () => { standing.delete(fn); }; },
};

// Asked for from the top bar: the drift hears it (GROUND_ASKED, its detail the job).
export const GROUND_ASKED = "camp:ground";
export const askGround = (job: GroundJob) => window.dispatchEvent(new CustomEvent<GroundJob>(GROUND_ASKED, { detail: job }));
