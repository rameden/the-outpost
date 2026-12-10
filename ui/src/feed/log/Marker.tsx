import type { RowState } from "./derive.ts";

// The mark at the end of a row: a tick when it's done, a ring with a dot while it's going, a
// clock while it waits on you, a cross or a dash when it didn't finish. The row says the same in
// words, so the mark is for the eye only. A row with no mark keeps the room, so rows line up.
const PATH: Partial<Record<RowState, string>> = {
  done: "M2.5 7.5 5.5 10.5 11.5 3.5",
  waiting: "M7 4.5V7l1.6 1.2",
  failed: "M3.5 3.5l7 7M10.5 3.5l-7 7",
  stopped: "M3.5 7h7",
};

export function Marker({ state }: { state: RowState }) {
  const ring = state === "working" || state === "waiting";
  return (
    <span className="lg-mark" aria-hidden="true">
      {(ring || PATH[state]) && (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
          {ring && <circle cx="7" cy="7" r="4.5" />}
          {state === "working" && <circle cx="7" cy="7" r="1.5" fill="currentColor" />}
          {PATH[state] && <path d={PATH[state]} />}
        </svg>
      )}
    </span>
  );
}
