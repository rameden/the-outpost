// Small pieces used across the panels.

import { useState, type ReactNode } from "react";
import { EmptyState, Icon as PartIcon, type ICONS } from "../parts/parts.tsx";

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

// Two lines of text that open up when clicked.
export function Clamp({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className={open ? "clamp open" : "clamp"} onClick={() => setOpen((v) => !v)}>{children}</div>;
}

// The top of a drawer (History, Files, the terminal): the same icon and name as the rail that
// opens it, and clicking the name, or any empty part of the header, closes it again. Controls in
// the header (tabs, buttons) keep their own clicks.
export function DrawerHead({ icon, label, hideLabel, hideTitle, onHide, className, children }: {
  icon: IconName; label: string; hideLabel: string; hideTitle: string; onHide?: () => void; className?: string; children?: ReactNode;
}) {
  const name = <><Icon name={icon} /><span>{label}</span></>;
  return (
    <header className={["pane-head", onHide && "closable", className].filter(Boolean).join(" ")}
      onClick={onHide && ((e) => { if (!(e.target as Element).closest("button, a, input, select, textarea, [role=tab]")) onHide(); })}>
      {onHide
        ? <button type="button" className="pane-label" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide}>{name}</button>
        : <span className="pane-label">{name}</span>}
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
        <button type="button" className="rail-main" aria-label={hideLabel} aria-expanded="true" title={hideTitle} onClick={onHide}>
          <Icon name={icon} /><span>{label}</span>
        </button>
        {tools && <div className="rail-tools">{tools}</div>}
      </div>
      {children}
    </div>
  );
}
