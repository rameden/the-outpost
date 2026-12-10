import { useEffect, useState } from "react";

// The time now, moving once a second while `on` (a step that's out counts up from when it set
// out). Off, nothing ticks.
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}
