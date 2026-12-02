// How hard a decoration's falling comes down (components/Decor.tsx): lighter while the crew is at
// rest, heavier the more of them are busy. Kept apart from the drawing so it can be tested on its own.

import type { CrewStatus } from "../feed/reducer.ts";

// From this many crew members busy at once, it's as heavy as it gets.
export const BUSIEST = 4;
// How much of the most a decoration ever shows falls while nobody's working.
export const IDLE_SHARE = 0.6;
// How long it takes to get most of the way there, in seconds: it builds up quickly when work
// starts and settles back slowly once everyone's idle, as weather does.
const RISE = 2.5, FALL = 8;

// How many of the crew are working this moment (waiting on you doesn't count).
export const busyCrew = (crew: Record<string, CrewStatus>): number => Object.values(crew).filter((c) => c.status === "active").length;

// How heavy the falling should be with this many busy: 0 at rest, 1 at its heaviest.
export function intensity(busy: number): number {
  if (!(busy > 0)) return 0;
  return Math.min(1, busy / BUSIEST);
}

// One step of the way from where it is now to where it's headed, after dt seconds.
export function settle(now: number, target: number, dt: number): number {
  if (!(dt > 0)) return now;
  const tau = target > now ? RISE : FALL;
  const next = now + (target - now) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < 0.001 ? target : next;
}

// How many pieces to keep falling, out of the most this window takes, at this intensity.
export const howMany = (most: number, k: number): number => Math.round(most * (IDLE_SHARE + (1 - IDLE_SHARE) * Math.min(1, Math.max(0, k))));

// How much faster everything moves at this intensity (a brisker wind, a quicker blink).
export const pace = (k: number): number => 1 + 0.6 * Math.min(1, Math.max(0, k));
