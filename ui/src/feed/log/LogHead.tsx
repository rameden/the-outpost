// The line over the log's rows: its name and, once a plan is approved, how far along the plan is
// ("plan · 1 of 3 done"). The approved plan has no box of its own as a list: its steps are the
// log's rows, and this line is where it's counted. children: the plan's own controls (List or
// Trail, Full screen), which PlanList.tsx hands over.

import type { ReactNode } from "react";
import { w } from "../../utils/words.ts";

// bar: how much of the plan is done and how much is out, drawn beside the count.
export function LogHead({ meta, label, bar, children }: { meta?: string; label?: string; bar?: { done: number; out: number; of: number }; children?: ReactNode }) {
  return (
    <div className="lg-head" role={label ? "group" : undefined} aria-label={label}>
      <span className="lg-cap">{w("Log")}</span>
      {meta && <span className="lg-meta">{meta}</span>}
      {bar && bar.of > 0 && <span className="lg-bar" aria-hidden="true"><i className="done" style={{ width: `${(bar.done / bar.of) * 100}%` }} /><i className="out" style={{ width: `${(bar.out / bar.of) * 100}%` }} /></span>}
      {children}
    </div>
  );
}
