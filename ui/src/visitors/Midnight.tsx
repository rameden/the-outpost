// New Year's Eve on the page (the timing is midnight.ts): three dwarves walk on at the bottom of
// the window a few seconds before midnight, call out the last ten seconds in speech bubbles, and
// cheer the new year in, then walk off the way they came; the moment it comes, it asks Decor.tsx
// for the midnight confetti. Only for looks, like the other visitors: screen readers skip it and it takes no clicks.
//
// Unlike them it still comes for anyone who has asked for less motion (Decor.tsx says `still`):
// the dwarves are simply there, nothing hops, and they're gone once they've cheered, and Decor.tsx draws no confetti for them.
//
// To try it out on any day, with the New Year decoration on: add #midnight to the page's address.
// The clock is put forward to a moment before 23:59:46 on December 31st, for this page only, and
// the address is put back as it was.

import { useEffect, useState, type CSSProperties } from "react";
import { cx } from "../utils/format.ts";
import { DWARF, year } from "./dwarves.ts";
import { GATHER_MS, MIDNIGHT, burstsAt, midnightAt, skewToEve, type Phase } from "./midnight.ts";
import { Pixels } from "./Visitors.tsx";

export const TRY_IT = "#midnight";
const LATE_TIMER_MS = 10; // a timer may fire a hair early: look a hair after the change instead

// Where each stands, from the middle of the window (px), and where it walks on from.
const SPOTS = [{ at: -115, from: "-60vw" }, { at: 0, from: "-55vw" }, { at: 115, from: "60vw" }] as const;

export function Midnight({ still = false }: { still?: boolean }) {
  const [now, setNow] = useState<{ at: Phase | null; t: number; next: number }>({ at: null, t: 0, next: 0 });
  useEffect(() => {
    let skew = 0, timer: ReturnType<typeof setTimeout> | undefined, thrown = NaN;
    const look = () => {
      clearTimeout(timer);
      const t = Date.now() + skew;
      const { at, next } = midnightAt(t);
      setNow({ at, t, next });
      // The new year's in: confetti, once, and only if this page saw it on time (not a tab that slept through it).
      if (at?.phase === "cheer" && t - at.since !== thrown) {
        thrown = t - at.since;
        if (burstsAt(at.since) && !document.hidden) window.dispatchEvent(new Event(MIDNIGHT));
      }
      timer = setTimeout(look, next + LATE_TIMER_MS);
    };
    const tryIt = () => {
      if (location.hash !== TRY_IT) return;
      skew = skewToEve(Date.now());
      thrown = NaN;
      history.replaceState(history.state, "", location.pathname + location.search);
      look();
    };
    // A hidden tab's timers run late: look again as soon as it's back.
    const onVisible = () => { if (!document.hidden) look(); };
    look();
    tryIt();
    window.addEventListener("hashchange", tryIt);
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(timer); window.removeEventListener("hashchange", tryIt); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  const { at, t, next } = now;
  const leaving = at?.phase === "leave";
  if (!at || (leaving && still)) return null; // (nothing walks for less motion)
  const lines = at.phase === "count" ? Array(3).fill(String(at.n)) : at.phase === "cheer" ? ["Hooray!", "Happy New Year!", `${year(new Date(t))}!`] : ["", "", ""];
  // (A page opened part way through the walk on, or off, picks it up from there.)
  const ago = at.phase === "gather" ? GATHER_MS - next : at.phase === "leave" ? at.since : 0;
  return (
    <div className={cx("midnight", `m-${at.phase}`, still && "still")} aria-hidden="true" data-phase={at.phase} style={{ "--ago": `${-ago}ms` } as CSSProperties}>
      {SPOTS.map((spot, i) => (
        // (Looked at again part way off, a tab just back, it starts afresh from there: a new place in a walk already going would jump.)
        <div key={leaving ? `${i}:${ago}` : i} className={cx("midnight-dwarf", (at.phase === "gather" || leaving) && !still && "walking", leaving && "leaving")} style={{ "--at": `${spot.at}px`, "--from": spot.from } as CSSProperties}>
          {/* (Keyed by what's said, so each number pops up afresh.) */}
          {lines[i] && <div key={lines[i]} className={cx("midnight-bubble", i === 1 && "middle")}>{lines[i]}</div>}
          <div className={cx("midnight-body", (i === 2) !== leaving && "flip")}>
            <div key={at.phase === "count" ? at.n : at.phase} className="midnight-sprite">
              <Pixels className="v-a" rows={DWARF.frames[0]} paint={DWARF.paint} />
              <Pixels className="v-b" rows={DWARF.frames[1]} paint={DWARF.paint} />
              {DWARF.glitter?.map((glint, g) => <Pixels key={g} className={cx("v-glit", g > 0 && "g1")} rows={glint.rows} paint={glint.paint} />)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
