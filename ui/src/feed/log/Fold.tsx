// What's under a closed row while its step works, folded away when the step ends: it closes over a
// moment (its height runs down to nothing, log.css) and is then gone, so the rows below slide up
// and the page doesn't jump. Nothing is drawn for a step that had already ended when the row was
// drawn, so a finished run opens as its one-line rows with nothing moving.

import { useEffect, useState, type ReactNode } from "react";
import { cx } from "../../utils/format.ts";

export const FOLD_MS = 280; // as long as the fold takes in log.css (.lg-fold)

export function Fold({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [kept, setKept] = useState(shown); // still drawn: shown, or folding away
  if (shown && !kept) setKept(true);
  useEffect(() => {
    if (shown || !kept) return;
    const t = setTimeout(() => setKept(false), FOLD_MS);
    return () => clearTimeout(t);
  }, [shown, kept]);
  if (!shown && !kept) return null;
  return (
    <div className={cx("lg-fold", !shown && "shut")} aria-hidden={!shown || undefined}>
      <div className="lg-fold-in">{children}</div>
    </div>
  );
}
