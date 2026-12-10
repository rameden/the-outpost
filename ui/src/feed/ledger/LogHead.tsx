// The line over the log's rows: its name and, once a plan is approved, how far along the plan is
// ("plan · 1 of 3 done"). The approved plan has no box of its own in this look: its steps are the
// log's rows, and this line is where it's counted. children: the plan's own controls (List or
// Trail, Full screen), which PlanList.tsx hands over.

import type { ReactNode } from "react";
import { w } from "../../utils/words.ts";

export function LogHead({ meta, label, children }: { meta?: string; label?: string; children?: ReactNode }) {
  return (
    <div className="lg-head" role={label ? "group" : undefined} aria-label={label}>
      <span className="lg-cap">{w("Log")}</span>
      {meta && <span className="lg-meta">{meta}</span>}
      {children}
    </div>
  );
}
