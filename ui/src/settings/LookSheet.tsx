// The looks in Settings → Appearance: each setting is one line that shows what's on, and Change
// opens a sheet of cards to choose from. A card says what it does, so nothing hides in a hover.
import { useId, type ReactNode } from "react";
import { Dialog } from "../components/Dialog.tsx";
import { cx } from "../utils/format.ts";

// What's on now: a little picture of it, its name and a line about it, and Change.
export function LookNow({ art, name, about, change, onChange }: {
  art?: ReactNode; name: string; about?: ReactNode; change: string; onChange: () => void;
}) {
  return (
    <div className="look-now">
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <span className="look-text"><b>{name}</b>{about && <small>{about}</small>}</span>
      <button type="button" className="btn small" aria-label={change} onClick={onChange}>Change</button>
    </div>
  );
}

// The sheet of choices. What you pick goes on at once, so the page behind it shows it; Done
// (or Escape, or the backdrop) closes it.
export function LookSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <Dialog className="dialog look-sheet" labelledBy={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      {children}
      <div className="dialog-actions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

// A group of cards in the sheet, with its own small heading when the sheet has more than one.
export function LookGroup({ label, heading, children }: { label: string; heading?: string; children: ReactNode }) {
  return (
    <section className="look-group">
      {heading && <h3>{heading}</h3>}
      <div className="look-cards" role="group" aria-label={label}>{children}</div>
    </section>
  );
}

// One card: the picture, the name and a line about it. The one that's on has the accent border.
export function LookCard({ art, name, about, on, className, title, onPick }: {
  art?: ReactNode; name: string; about?: ReactNode; on: boolean; className?: string; title?: string; onPick: () => void;
}) {
  return (
    <button type="button" className={cx("look-card", className)} aria-pressed={on} title={title} onClick={onPick}>
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <b>{name}</b>
      {about && <small>{about}</small>}
    </button>
  );
}
