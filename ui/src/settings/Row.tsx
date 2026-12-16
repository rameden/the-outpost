// A row of a Settings page, shared by its sections: the catalog's settings row (its SettingsScreen),
// a mono label on the left, the control on the right with what it does under it.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../utils/format.ts";
import { Button } from "../parts/parts.tsx";

// A setting's explanation: two lines of it, and "More" for the rest when there is a rest, so a
// page of settings reads as a list of settings.
function Help({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = text.current;
    if (el && !open) setLong(el.scrollHeight > el.clientHeight + 1);
  }, [children, open]);
  return (
    <div className="set-help">
      <p ref={text} className={cx("pc-hint", !open && "help-short")}>{children}</p>
      {(long || open) && <Button variant="quiet" small className="help-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Less" : "More"}</Button>}
    </div>
  );
}

// A labelled setting: its name on the left; the control on the right, and what it does under it.
export function Row({ label, help, children, wide, className }: { label: string; help?: ReactNode; children?: ReactNode; wide?: boolean; className?: string }) {
  return (
    <div className={cx("set-row", wide && "wide", className)}>
      <div className="set-label"><span className="pc-label">{label}</span></div>
      <div className="set-right">
        {children && <div className="set-control">{children}</div>}
        {help && <Help>{help}</Help>}
      </div>
    </div>
  );
}
