// Who answers a signal that would end the process (SIGINT, SIGTERM, SIGHUP).
//
// Something that ends the process in its own way when one comes (a server's shut-down, a run's
// Ctrl+C) says so here, and anything else that would end the process on that signal stands
// back while it does. It's said, not worked out: a count of the signal's listeners can't tell, since
// a runner may keep one of its own out of the count (tsx does), and taking a listener off because
// "nobody else is listening" then leaves the signal with no listener Node knows of.
import { constants as osConstants } from "node:os";

const taken = new Map<string, number>();

/** This signal is seen to here, until what's given back is called. */
export function takesSignal(signal: NodeJS.Signals): () => void {
  taken.set(signal, (taken.get(signal) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    taken.set(signal, (taken.get(signal) ?? 1) - 1);
  };
}

/** Whether something in this process has said it sees to this signal. */
export const signalTaken = (signal: NodeJS.Signals): boolean => (taken.get(signal) ?? 0) > 0;

/**
 * How long after a signal another one is still the same Ctrl+C. A terminal signals every program in
 * front of it, and npm (and ui-dev.ts and outpost.ts, for the outpost they run) passes on the one it got
 * as well, so one press comes two or three times: usually under a millisecond apart, 33 ms at the most
 * seen. This is about nine times that, for a busy machine, and still sooner than someone who has seen
 * the first press not be enough presses again.
 */
export const SAME_PRESS_MS = 300;

/** Whether a signal at `next` is the same press as the one seen to at `first` (null: still being seen to). */
export const samePress = (first: number | null, next: number): boolean => first === null || next - first < SAME_PRESS_MS;

/**
 * Takes these signals for the life of the process: `first` for the first press, `again` for one that
 * comes once it's clearly another (a turn later: see endOnSignals). Repeats of the first are dropped,
 * whichever of the signals they come as. What's given back is a press from elsewhere (readline, which
 * reads Ctrl+C as a key).
 */
export function onPress(signals: NodeJS.Signals[], first: (signal: NodeJS.Signals) => void, again: () => void): (signal: NodeJS.Signals) => void {
  let pressed = false;
  let seen: number | null = null;
  const press = (signal: NodeJS.Signals) => {
    if (pressed) { if (!samePress(seen, performance.now())) setImmediate(again); return; }
    pressed = true;
    // Counted from when the stopping has had its turn, ahead of the next look at what has come in: a
    // repeat that waited while `first` was busy is no second press, however long that took.
    setImmediate(() => { seen = performance.now(); });
    first(signal);
  };
  for (const signal of signals) { takesSignal(signal); process.on(signal, press); }
  return press;
}

/**
 * Makes SIGTERM, SIGINT and SIGHUP end the process through process.exit, so its "exit" hooks run
 * (Node's own ending on a signal runs none of them), unless something has taken the signal
 * (takesSignal: the server's shut-down, a headless run's Ctrl+C). Once per process.
 */
let ending = false;
export function endOnSignals(): void {
  if (ending) return;
  ending = true;
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    // First in line, so whose signal it is is read before a listener that hears one and lets go.
    // The ending waits a turn: a runner's own listener (tsx tells its parent the signal arrived,
    // and the parent kills a child that doesn't say so) is heard first. Never taken off: tsx keeps
    // its own listener out of the count, so Node would stop watching the signal.
    const ended = () => { if (!signalTaken(sig)) setImmediate(() => process.exit(128 + (osConstants.signals[sig] ?? 0))); };
    try { process.prependListener(sig, ended); } catch { /* a signal this system doesn't have */ }
  }
}
