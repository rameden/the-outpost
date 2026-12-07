// Which of a scene's idle activities comes next (scene.ts says how they're run; a pack lists its own),
// and when the ones on a clock (Activity.every) and a build on one (Build.everyMs) come round.
import type { Activity, Every, Stage } from "./scene.ts";

// The one to do next, of those that can happen now: picked by their shares, and not the one just
// done if there's another. null when none can. One on a clock waits till its time in `dueAt` (by
// name; not there, it isn't due), and once it's due it goes before those that aren't on one.
export function nextActivity(
  stage: Stage, last: string | null, rand: () => number, from: readonly Activity[],
  dueAt: ReadonlyMap<string, number> = new Map(), now = 0,
): Activity | null {
  const can = from.filter((a) => a.can(stage) && (!a.every || now >= (dueAt.get(a.name) ?? Infinity)));
  const timed = can.filter((a) => a.every);
  const pool = timed.length ? timed : can;
  const fresh = pool.length > 1 ? pool.filter((a) => a.name !== last) : pool;
  if (!fresh.length) return null;
  let roll = rand() * fresh.reduce((sum, a) => sum + (a.share ?? 1), 0);
  return fresh.find((a) => (roll -= a.share ?? 1) < 0) ?? fresh[fresh.length - 1];
}

// How long from now till one on a clock comes round again: at random between its two times.
export const drawEvery = (every: Every, rand: () => number): number => every[0] + rand() * (every[1] - every[0]);

// How long after a build was last started from the ground up it may be started again (Build.everyMs):
// a set time, or one drawn between two from when it was started, so a reload draws the same.
export function buildWait(every: number | Every | undefined, begun: number): number {
  if (every == null) return 0;
  if (typeof every === "number") return every;
  if (!Number.isFinite(begun)) return 0;
  const r = (Math.imul(Math.floor(begun) % 2_147_483_647, 2_654_435_761) >>> 0) / 4_294_967_296;
  return every[0] + r * (every[1] - every[0]);
}
