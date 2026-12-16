// The looks in Settings → Appearance: each setting is one line that shows what's on, and Change
// opens a sheet of cards to choose from. A card says what it does, so nothing hides in a hover.
import type { ReactNode } from "react";
import { Dialog } from "../components/Dialog.tsx";
import { cx } from "../utils/format.ts";

// What's on now: a little picture of it, its name and a line about it, and Change. The whole card
// opens the sheet; Change is still the button a keyboard or screen reader reaches, and its click
// bubbles up to the card, so it opens once.
export function LookNow({ art, name, about, change, onChange }: {
  art?: ReactNode; name: string; about?: ReactNode; change: string; onChange: () => void;
}) {
  return (
    <div className="look-now" onClick={onChange}>
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <span className="look-text"><b>{name}</b>{about && <small>{about}</small>}</span>
      <button type="button" className="btn small" aria-label={change}>Change</button>
    </div>
  );
}

// The sheet of choices. What you pick goes on at once, so the page behind it shows it; Done
// (or Escape, or the backdrop) closes it.
// One is open at a time, so its heading's id is fixed.
export function LookSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog className="dialog look-sheet" labelledBy="look-sheet-title" onClose={onClose}>
      <h2 id="look-sheet-title">{title}</h2>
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

// One card: the picture, the name and a line about it. The one that's on has the accent border;
// marks, if any, sit in its top corner (the colours say which side wears them).
export function LookCard({ art, name, about, on, className, title, marks, onPick }: {
  art?: ReactNode; name: string; about?: ReactNode; on: boolean; className?: string; title?: string; marks?: ReactNode; onPick: () => void;
}) {
  return (
    <button type="button" className={cx("look-card", className)} aria-pressed={on} title={title} onClick={onPick}>
      {marks && <span className="look-marks">{marks}</span>}
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <b>{name}</b>
      {about && <small>{about}</small>}
    </button>
  );
}
