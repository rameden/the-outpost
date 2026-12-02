// Hidden finds: now and then one odd piece comes down with a decoration's falling (a bigger,
// brighter snowflake, an orange bat, a gold leaf…), and it's the one thing in the falling you can
// click. Catch three in one decoration and its rare visitor walks on (visitors/rares.ts).
//
// This file is what each odd piece is, when the next one comes, and the count of catches, kept
// per decoration in this browser. Finds.tsx puts the piece on the page.

import { storeGet, storeSet } from "../services/api.service.ts";
import type { Effect } from "../utils/seasons.ts";

export const KEY = "camp-finds";
export const TO_CATCH = 3;
// The first comes a little after the page opens, then one about every minute (ms, least and most).
export const FIRST_MS = [20_000, 40_000] as const;
export const EVERY_MS = [50_000, 75_000] as const;
// How fast it comes down (or, a bat, across): a little slower than the rest, px a second.
export const SPEED = 26;

export interface Find {
  name: string;    // what it's called, for the label and the line after a catch
  across?: boolean; // it flies across the window rather than falling down it
}
export const FINDS: Record<Effect, Find> = {
  snow: { name: "a bright snowflake" },
  bats: { name: "an orange bat", across: true },
  confetti: { name: "a gold confetti piece" },
  leaves: { name: "a gold leaf" },
  petals: { name: "a pink petal" },
  pixels: { name: "a coin" },
};

export const between = (range: readonly [number, number], roll: number) => range[0] + (range[1] - range[0]) * roll;

// How long one takes to cross a window this big (ms): its height falling, its width flying.
export const crossing = (find: Find, width: number, height: number) => Math.round(((find.across ? width : height) + 120) / SPEED * 1000);

function kept(): Record<string, number> {
  try {
    const all = JSON.parse(storeGet(KEY) ?? "{}");
    return all && typeof all === "object" ? all : {};
  } catch { return {}; }
}

// How many of this decoration's have been caught towards the next rare visitor.
export function caught(season: string): number {
  const n = kept()[season];
  return Number.isInteger(n) && n > 0 ? Math.min(n, TO_CATCH - 1) : 0;
}

// One more caught: the count now (1 to 3), and whether that brings the rare visitor. The third
// starts the count again.
export function catchOne(season: string): { count: number; rare: boolean } {
  const count = caught(season) + 1;
  const rare = count >= TO_CATCH;
  storeSet(KEY, JSON.stringify({ ...kept(), [season]: rare ? 0 : count }));
  return { count, rare };
}
