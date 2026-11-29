import { useEffect, useRef } from "react";

// How a game is made pausable: its own loop fills in the two things to do (stop where it is;
// carry on), and they're called whenever `paused` changes.
export function usePause(paused: boolean) {
  const ctl = useRef({ pause() {}, resume() {} });
  useEffect(() => { if (paused) ctl.current.pause(); else ctl.current.resume(); }, [paused]);
  return ctl;
}
