// Which of a scene's idle activities comes next (scene.ts says how they're run; a pack lists its own).
import type { Activity, Stage } from "./scene.ts";

// The one to do next, of those that can happen now: picked by their shares, and not the one just
// done if there's another. null when none can.
export function nextActivity(stage: Stage, last: string | null, rand: () => number, from: readonly Activity[]): Activity | null {
  const can = from.filter((a) => a.can(stage));
  const fresh = can.length > 1 ? can.filter((a) => a.name !== last) : can;
  if (!fresh.length) return null;
  let roll = rand() * fresh.reduce((sum, a) => sum + (a.share ?? 1), 0);
  return fresh.find((a) => (roll -= a.share ?? 1) < 0) ?? fresh[fresh.length - 1];
}
