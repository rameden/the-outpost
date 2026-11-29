import { useEffect, useState } from "react";

// The time, ticking, for as long as there's something to time. clock: what time it is (a replay has its own).
export function useNow(on: boolean, clock: () => number = Date.now) {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    if (!on) return;
    setNow(clock());
    const t = setInterval(() => setNow(clock()), 1000);
    return () => clearInterval(t);
  }, [on, clock]);
  return now;
}
