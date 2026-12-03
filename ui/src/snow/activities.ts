// Everything the elves do in Winter's drift when the camp's idle (activity.ts says how they're run).
// The castle's building isn't one of these: it comes first, whenever there's no castle
// (components/Snowdrift.tsx); the siege is how it comes down again.
import type { Activity } from "./activity.ts";
import { ANGELS } from "./angels.tsx";
import { COCOA } from "./cocoa.tsx";
import { FIGHT } from "./fight.tsx";
import { SCULPTURE } from "./sculpture.tsx";
import { SIEGE } from "./siege.tsx";
import { SKATING } from "./skating.tsx";
import { SLEDDING } from "./sledding.tsx";
import { SNOWMEN } from "./snowmen.tsx";

export const ACTIVITIES: readonly Activity[] = [FIGHT, SLEDDING, ANGELS, SNOWMEN, SKATING, COCOA, SCULPTURE, SIEGE];

// The one to do next, of those that can happen now: picked by their shares, and not the one just
// done if there's another. null when none can.
export function nextActivity(stage: Parameters<Activity["can"]>[0], last: string | null, rand: () => number, from: readonly Activity[] = ACTIVITIES): Activity | null {
  const can = from.filter((a) => a.can(stage));
  const fresh = can.length > 1 ? can.filter((a) => a.name !== last) : can;
  if (!fresh.length) return null;
  let roll = rand() * fresh.reduce((sum, a) => sum + (a.share ?? 1), 0);
  return fresh.find((a) => (roll -= a.share ?? 1) < 0) ?? fresh[fresh.length - 1];
}
