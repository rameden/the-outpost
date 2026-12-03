// Who answers a signal that would end the process (SIGINT, SIGTERM, SIGHUP).
//
// Something that ends the process in its own way when one comes (a server's shut-down, a run's
// first Ctrl+C) says so here, and anything else that would end the process on that signal stands
// back while it does. It's said, not worked out: a count of the signal's listeners can't tell, since
// a runner may keep one of its own out of the count (tsx does), and taking a listener off because
// "nobody else is listening" then leaves the signal with no listener Node knows of.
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
