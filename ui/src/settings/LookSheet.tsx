// The looks in Settings → Appearance: each setting is one line that shows what's on, and Change
// opens a sheet of picture cards to choose from (the catalog's LookSheet card). A card says what it
// does, so nothing hides in a hover.
import type { ReactNode } from "react";
import { Layer } from "../components/Dialog.tsx";
import { cx } from "../utils/format.ts";
import { Button, Dialog } from "../parts/parts.tsx";

// What's on now: a little picture of it, its name and a line about it, and Change. The whole line
// opens the sheet; Change is still the button a keyboard or screen reader reaches, and its click
// bubbles up to the line, so it opens once.
export function LookNow({ art, name, about, change, onChange }: {
  art?: ReactNode; name: string; about?: ReactNode; change: string; onChange: () => void;
}) {
  return (
    <div className="look-now" onClick={onChange}>
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <span className="look-text"><b>{name}</b>{about && <small>{about}</small>}</span>
      <Button small aria-label={change}>Change</Button>
    </div>
  );
}

// The sheet of choices: the catalog's wide Dialog with one primary Done. What you pick goes on at
// once, so the page behind it shows it; Done (or Escape, or the backdrop) closes it.
export function LookSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Layer className="look-sheet">
      <Dialog wide title={title} onClose={onClose}
        foot={<Button variant="primary" data-autofocus onClick={onClose}>Done</Button>}>
        {children}
      </Dialog>
    </Layer>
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

// One card: the picture, the name and a line about it, and small marks in its corner (which side
// wears a palette). The one that's on has a solid 2px accent border.
export function LookCard({ art, name, about, on, marks, className, title, onPick }: {
  art?: ReactNode; name: string; about?: ReactNode; on: boolean; marks?: ReactNode; className?: string; title?: string; onPick: () => void;
}) {
  return (
    <Button className={cx("look-card", className)} aria-pressed={on} title={title} onClick={onPick}>
      {art && <span className="look-art" aria-hidden="true">{art}</span>}
      <b>{name}</b>
      {about && <small>{about}</small>}
      {marks && <span className="look-mark">{marks}</span>}
    </Button>
  );
}
