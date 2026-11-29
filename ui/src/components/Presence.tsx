import { useEffect, useRef, useState, type ReactNode } from "react";
import { LEAVE_MS, motionOK } from "../utils/motion.ts";

// Keeps what it holds on the page for a moment after it's gone, marked "leaving", so it can
// fade or slide away. Give it `condition && <Thing />`, as you'd write it without this.
export function Presence({ children, ms = LEAVE_MS }: { children: ReactNode; ms?: number }) {
  const shown = children !== null && children !== undefined && children !== false;
  const last = useRef<ReactNode>(null);
  if (shown) last.current = children;
  const [wasShown, setWasShown] = useState(shown);
  const [leaving, setLeaving] = useState(false);
  const cameFrom = useRef<HTMLElement | null>(null);
  let going = leaving;
  if (shown !== wasShown) { // it just appeared, or just went
    // Where the keyboard was when it appeared (the button that opened it, usually): it goes back there.
    if (shown && typeof document !== "undefined") cameFrom.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    going = !shown && motionOK();
    setWasShown(shown);
    setLeaving(going);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => { last.current = null; setLeaving(false); }, ms);
    return () => clearTimeout(t);
  }, [leaving, ms]);
  // Once it's off the page, the keyboard returns to where it came from, unless you've already
  // put it somewhere else: closing a dialog shouldn't leave the next Tab starting from the top.
  const present = shown || going;
  useEffect(() => {
    if (!present) return;
    return () => {
      const back = cameFrom.current;
      cameFrom.current = null;
      const now = document.activeElement;
      if (back?.isConnected && (!now || now === document.body)) back.focus({ preventScroll: true });
    };
  }, [present]);
  if (!shown && !going) return null;
  // While it's on its way out it can't be clicked or focused.
  return <div className={going ? "presence leaving" : "presence"} inert={going || undefined}>{shown ? children : last.current}</div>;
}
