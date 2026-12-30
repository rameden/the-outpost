// How Play knows a stop has been said, so it can walk on to the next.
//
// The page (Walkthrough.tsx) asks this, and nothing else, when it arrives at a stop while playing:
// "say stop n, and tell me when you've finished". With narration off nothing is said, so a stop is
// finished when its time is up (byTheClock). With it on, the Saying is voice.ts's narrator: it reads
// the stop's script aloud and calls `done` when the voice has ended, so Play waits for the voice.

/** Say a stop (from 0) and call `done` once it has been said. `done("cut")`: it wasn't said to its
 *  end, because something else took the voice (the microphone opening, another read), and Play
 *  pauses where it would have walked on. Returns what stops it early: Pause, a move to another
 *  stop, or the page closing. After that, `done` must not be called. */
export type Saying = (stop: number, done: (cut?: "cut") => void) => () => void;

/** How long Play stays at a stop while nothing is read aloud. */
export const STOP_MS = 4200;

export const byTheClock: Saying = (_stop, done) => {
  const t = setTimeout(() => done(), STOP_MS);
  return () => clearTimeout(t);
};
