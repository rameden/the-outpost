// Winter's drift as the top bar's Clear and Melt see it (components/SnowControls.tsx): whether there's
// a drift on the page at all, whether there's any snow in it, and what's being done about it. The
// drift (components/Snowdrift.tsx) keeps it up to date and does what's asked; nothing is kept on disk.

import { useSyncExternalStore } from "react";

export type SnowJob = "clear" | "melt";
export interface Snow {
  on: boolean;            // a drift is showing (Winter)
  any: boolean;           // there's snow in it
  doing: SnowJob | null;  // being cleared by the elves, or melting
}

const OFF: Snow = { on: false, any: false, doing: null };
let now: Snow = OFF;
const seen = new Set<() => void>();

export const snow = {
  get: () => now,
  set(next: Partial<Snow>) {
    const was = now;
    now = { ...now, ...next };
    if (now.on !== was.on || now.any !== was.any || now.doing !== was.doing) seen.forEach((fn) => fn());
  },
  reset() { snow.set(OFF); },
  use: () => useSyncExternalStore(subscribe, snow.get),
};
function subscribe(fn: () => void) { seen.add(fn); return () => { seen.delete(fn); }; }

// Asked for from the top bar: the drift hears it (SNOW_ASKED, its detail the job).
export const SNOW_ASKED = "camp:snow";
export const askSnow = (job: SnowJob) => window.dispatchEvent(new CustomEvent<SnowJob>(SNOW_ASKED, { detail: job }));
