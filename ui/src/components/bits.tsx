// Small pieces used across the panels.

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EmptyState, Icon as PartIcon, LinkButton, Rail, type ICONS } from "../parts/parts.tsx";

// One set of line icons, so the chrome doesn't mix emoji and odd glyphs: the Parts Catalog's Icon.
// It keeps the .icon class too, which the places that size an icon (a smaller one in a chip, say)
// still go by. Decorative: the button around it carries the label.
export type IconName = keyof typeof ICONS;
export function Icon({ name }: { name: IconName }) {
  return <PartIcon name={name} className="icon" />;
}

// "Nothing here yet", with a title and a line of explanation: the catalog's EmptyState.
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <EmptyState title={title}>{children}</EmptyState>;
}

// Two lines of text that open up. A click on the words does it, as it always did; the button under
// them is the way there from the keyboard and for a screen reader, and is only drawn while there is
// more than the two lines (or once it's open, to fold it again). The button is the catalog's Show
// more, which is a list's: its look is borrowed here for words (LinkButton with the same chevron).
export function Clamp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, children]);
  return (
    <div className="clamp-box">
      <div ref={box} id={id} className={open ? "clamp open" : "clamp"} onClick={() => setOpen((v) => !v)}>{children}</div>
      {(more || open) && (
        <LinkButton icon={false} className="clamp-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
          {open ? "Show less" : "Show more"}<PartIcon name={open ? "chevronUp" : "chevron"} />
        </LinkButton>
      )}
    </div>
  );
}

// The top of a drawer (History, Files, the terminal): the same icon and name as the rail that
// opens it, and clicking the name, or any empty part of the header, closes it again. Controls in
// the header (tabs, buttons) keep their own clicks. The name is the catalog's Rail, lying flat.
export function DrawerHead({ icon, label, hideLabel, hideTitle, onHide, className, children }: {
  icon: IconName; label: string; hideLabel: string; hideTitle: string; onHide?: () => void; className?: string; children?: ReactNode;
}) {
  return (
    <header className={["pane-head", onHide && "closable", className].filter(Boolean).join(" ")}
      onClick={onHide && ((e) => { if (!(e.target as Element).closest("button, a, input, select, textarea, [role=tab]")) onHide(); })}>
      {onHide
        ? <Rail side="flat" icon={icon} label={label} className="pane-label" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide} />
        : <span className="pane-label"><Icon name={icon} /><span>{label}</span></span>}
      {children}
    </header>
  );
}

// An open side drawer (History, Files): the rail that opened it stays on its outer edge, and
// clicking the rail (anywhere but its own buttons) closes the drawer again. tools: small buttons
// that sit on the rail, under the name. In a zone along the top or bottom the rail lies flat
// across the top instead (styles/notes.css).
export function Drawer({ icon, label, hideLabel, hideTitle, onHide, tools, children }: {
  icon: IconName; label: string; hideLabel: string; hideTitle: string; onHide: () => void; tools?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="side-drawer">
      <div className="zone-rail open" onClick={(e) => { if (!(e.target as Element).closest("button, a, input")) onHide(); }}>
        <Rail side="start" icon={icon} label={label} className="rail-main" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide} />
        {tools && <div className="rail-tools">{tools}</div>}
      </div>
      {children}
    </div>
  );
}
