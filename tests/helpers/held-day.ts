// The day a held memory change waits for your no (vetoclock.service.ts), on a clock moved by hand. A
// test shows the change (markShown at clock.at), then lets time go by with the outpost open: the outpost
// looks every minute, so the clock is never jumped in one go; that is what an outpost that was closed
// looks like. Start it from the test's own time or from now.
import type { Instant } from "../../src/services/memory/vetoclock.service.ts";

export const MINUTE = 60_000, HOUR = 60 * MINUTE;

export function handClock(wall = Date.now(), up = 10 * 24 * HOUR) {
  const at: Instant = { wall, up };
  const clock = {
    get at(): Instant { return { ...at }; },
    // Time goes by on both clocks, with nobody looking: the outpost is closed, or the machine is asleep.
    pass(ms: number) { at.wall += ms; at.up += ms; return clock.at; },
    // The wall clock is set, by this much: the machine's own count of how long it's been up doesn't move.
    set(ms: number) { at.wall += ms; return clock.at; },
    // The machine is restarted, having been off for this long, and has been up a minute.
    reboot(off: number) { at.wall += off + MINUTE; at.up = MINUTE; return clock.at; },
    // Time goes by with the outpost open: `look` is what it does every few minutes. The looks' counts, added up.
    open(ms: number, look: (at: Instant) => number, step = 4 * MINUTE): number {
      let n = 0;
      for (let left = ms; left > 0; left -= step) { clock.pass(Math.min(step, left)); n += look(clock.at); }
      return n;
    },
  };
  return clock;
}
