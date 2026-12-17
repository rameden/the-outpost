// One aligned row of the log: time, who, what, how it stands, how long it took, and a mark.
// Every cell is always there, so a row with no time or no duration still lines up with the rest.
// A row that opens is a button that says whether it's open; one that can't (a step nobody has
// been sent on, the run's total) is plain.

import type { ReactNode } from "react";
import { cClass, cx, nameNow, took } from "../../utils/format.ts";
import { Marker } from "./Marker.tsx";
import type { RowState } from "./derive.ts";

export type RowProps = {
  state: RowState;
  time?: string;        // as it's shown: "9:54 PM", or "next" on a step that's waiting its turn
  who?: string;
  what: ReactNode;
  says?: string;        // how it stands, in words. Done is said for screen readers only: the tick shows it.
  seconds?: number;
  open?: boolean;
  onToggle?: () => void;
  title?: string;
  className?: string;
  aside?: ReactNode;    // a control of the row's own beside it, outside the button (a failed step's retry)
};

export function Row({ state, time, who, what, says, seconds, open, onToggle, title, className, aside }: RowProps) {
  const cells = (
    <>
      <span className="lg-time">{time}</span>
      <span className={cx("lg-who", cClass(who))}>{who ? nameNow(who) : ""}</span>
      <span className="lg-what">{what}</span>
      <span className="lg-status">{state === "done" && !says ? <span className="sr-only">done</span> : says}</span>
      <span className="lg-took">{seconds === undefined ? "" : took(seconds)}</span>
      <Marker state={state} />
    </>
  );
  const cls = cx("lg-row", state, className);
  const row = onToggle
    ? <button type="button" className={cls} aria-expanded={!!open} title={title} onClick={onToggle}>{cells}</button>
    : <div className={cls} title={title}>{cells}</div>;
  return aside ? <div className="lg-line">{row}{aside}</div> : row;
}
