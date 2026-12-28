// New Year's Eve at midnight, as the clock has it: a few of the dwarves (dwarves.ts) walk on a
// little before, count down the last ten seconds in speech bubbles, and cheer the new year in
// while the confetti (components/Decor.tsx) comes down heavier for a few seconds; then they walk off.
//
// This file is only the timing, and knows nothing of the page: what's happening at a moment, and
// how long until that changes. Midnight.tsx puts it on the page.

export const COUNT = 10;          // seconds counted down
export const GATHER_MS = 4_000;   // they walk on this long before the count starts
export const CHEER_MS = 6_000;    // and cheer for this long after midnight
export const LEAVE_MS = 3_600;    // then walk off, over this long
export const LATE_MS = 1_500;     // a page that only sees midnight later than this (asleep, or hidden) throws no confetti
const LOOK_AGAIN_MS = 60_000;     // the longest it waits before looking at the clock again (a laptop may sleep through a wait)

// The window event that throws the midnight confetti (Decor.tsx listens for it).
export const MIDNIGHT = "camp:midnight";

export type Phase =
  | { phase: "gather" }                  // walking on
  | { phase: "count"; n: number }        // calling out n (10 down to 1)
  | { phase: "cheer"; since: number }    // the new year's in: ms since midnight
  | { phase: "leave"; since: number };   // walking off: ms since they set out

// Where the evening is at, at this moment (ms, as Date.now gives it, read as this machine's
// local time), and how many ms until that changes. Only the midnight that starts a January 1st
// counts.
export function midnightAt(now: number): { at: Phase | null; next: number } {
  const day = new Date(now);
  const last = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();     // the midnight just gone
  const coming = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime(); // and the next one
  const newYear = (t: number) => { const d = new Date(t); return d.getMonth() === 0 && d.getDate() === 1; };
  const since = now - last;
  if (newYear(last) && since < CHEER_MS) return { at: { phase: "cheer", since }, next: CHEER_MS - since };
  if (newYear(last) && since < CHEER_MS + LEAVE_MS) return { at: { phase: "leave", since: since - CHEER_MS }, next: CHEER_MS + LEAVE_MS - since };
  const left = coming - now;
  if (newYear(coming)) {
    if (left <= COUNT * 1000) {
      const n = Math.ceil(left / 1000);
      return { at: { phase: "count", n }, next: left - (n - 1) * 1000 };
    }
    if (left <= COUNT * 1000 + GATHER_MS) return { at: { phase: "gather" }, next: left - COUNT * 1000 };
  }
  return { at: null, next: Math.max(1, Math.min(LOOK_AGAIN_MS, left - COUNT * 1000 - GATHER_MS)) };
}

// Whether a page that has just seen the new year come in should throw the confetti: only if it saw it on time.
export const burstsAt = (since: number) => since >= 0 && since < LATE_MS;

// To try it out early: how far to put the clock forward so it reads a moment before this year's
// New Year's Eve gathering starts (Midnight.tsx does this for the #midnight address).
export function skewToEve(now: number, lead = 1_000): number {
  const year = new Date(now).getFullYear();
  return new Date(year + 1, 0, 1).getTime() - (COUNT * 1000 + GATHER_MS + lead) - now;
}
