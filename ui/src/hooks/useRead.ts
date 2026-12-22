// A read a view needs before it has anything to show: what came back, why it failed if it did,
// and trying again. A view that read once and kept quiet about a failure stayed on "Loading…" for
// good, or said "nothing here" about something it never learned. So a failure is kept and said, and
// the read is tried again: by itself after a wait that grows while the view is open (5 s, 10 s, 20 s…
// up to a minute), and at once when asked (`again`, for a Try again button).
//
// What was read before stays while a later read fails or is under way (the view can show it, with
// the error beside it); it's dropped when what's asked for changes (`deps`).

import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "../services/api.service.ts";

export const TRY_AGAIN_FIRST_MS = 5000;
export const TRY_AGAIN_MAX_MS = 60_000;
// How long to wait before the next try, after this many failures in a row.
export const tryAgainIn = (fails: number) => Math.min(TRY_AGAIN_FIRST_MS * 2 ** Math.max(0, fails - 1), TRY_AGAIN_MAX_MS);

export interface Read<T> {
  value: T | null;
  error: string;     // why the last read failed ("" once one goes through)
  asking: boolean;   // a read is out
  again: () => void; // read now
}

export function useRead<T>(ask: () => Promise<T>, deps: readonly unknown[]): Read<T> {
  const [state, setState] = useState<{ value: T | null; error: string; asking: boolean }>({ value: null, error: "", asking: true });
  const asked = useRef(ask);
  asked.current = ask;
  const go = useRef<() => void>(() => {});
  useEffect(() => {
    let gone = false;
    let fails = 0;
    let turn = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      clearTimeout(timer);
      const mine = ++turn;
      setState((s) => (s.asking ? s : { ...s, asking: true }));
      asked.current().then(
        (value) => { if (gone || mine !== turn) return; fails = 0; setState({ value, error: "", asking: false }); },
        (e) => {
          if (gone || mine !== turn) return;
          fails++;
          setState((s) => ({ value: s.value, error: errorText(e), asking: false }));
          timer = setTimeout(read, tryAgainIn(fails));
        },
      );
    };
    go.current = read;
    setState({ value: null, error: "", asking: true });
    read();
    return () => { gone = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const again = useCallback(() => go.current(), []);
  return { ...state, again };
}
