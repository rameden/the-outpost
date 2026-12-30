// How Play knows a stop has been said, so it can walk on to the next.
//
// The page (Walkthrough.tsx) asks this, and nothing else, when it arrives at a stop while playing:
// "say stop n, and tell me when you've finished". Today nothing is said, so a stop is finished when
// its time is up. Narration takes this one place: a Saying that reads the stop's script aloud and
// calls `done` when the voice ends, and the page needs no other change to wait for it.

/** Say a stop (from 0) and call `done` once it has been said. Returns what stops it early: Pause,
 *  a move to another stop, or the page closing. After that, `done` must not be called. */
export type Saying = (stop: number, done: () => void) => () => void;

/** How long Play stays at a stop while nothing is read aloud. */
export const STOP_MS = 4200;

export const byTheClock: Saying = (_stop, done) => {
  const t = setTimeout(done, STOP_MS);
  return () => clearTimeout(t);
};
