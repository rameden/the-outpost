// A row of a Settings page, shared by its sections.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../utils/format.ts";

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
    <>
      <p ref={text} className={open ? undefined : "help-short"}>{children}</p>
      {(long || open) && <button type="button" className="linkish help-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Less" : "More"}</button>}
    </>
  );
}

// A labelled setting: name and explanation on the left, the control on the right.
export function Row({ label, help, children, wide }: { label: string; help?: ReactNode; children?: ReactNode; wide?: boolean }) {
  return (
    <div className={cx("set-row", wide && "wide")}>
      <div className="set-label"><b>{label}</b>{help && <Help>{help}</Help>}</div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}
