// A diff as the Files view draws it, on the catalog's Diff: old beside new (split), or in one column as
// git prints it (unified), every line with its numbers and a reworded line's changed words marked. The
// Files view (FilesView.tsx) and a file's Changes tab (FileViewer.tsx) draw theirs with it, so they look
// the same. Which layout is a choice remembered for all of them (diffLayout).

import { useMemo, type ReactNode } from "react";
import { Changed, Diff, Segmented, type DiffLine } from "../parts/parts.tsx";
import { diffLayout } from "../stores/prefs.store.ts";
import { unified, type DiffRow, type Piece } from "../utils/diff.ts";

export type DiffLayout = "split" | "unified";

// The switch between the two layouts, as quiet words in a Diff's head.
export function DiffLayoutTabs({ layout }: { layout: DiffLayout }) {
  return (
    <Segmented<DiffLayout> label="Diff layout" links value={layout} onChange={(v) => diffLayout.set(v)}
      options={[
        { value: "unified", label: <span title="One column, as git prints it">Unified</span> },
        { value: "split", label: <span title="Old beside new">Split</span> },
      ]} />
  );
}

// A line's text: a reworded line with its changed words marked, otherwise as show draws it
// (coloured as code, say), or plain.
function text(t: string, pieces: Piece[] | undefined, show?: (text: string) => ReactNode): ReactNode {
  if (pieces) return pieces.map((x, k) => (x.changed ? <Changed key={k}>{x.text}</Changed> : x.text));
  return show ? show(t) : t;
}

// path: the file, in the head. actions: buttons at the head's right. children: shown in place of the
// lines, when there are none to show (and rows is empty).
export function DiffTable({ path, rows, layout, label, show, actions, children }: {
  path: string; rows: DiffRow[]; layout: DiffLayout; label: string; show?: (text: string) => ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  // The part pairs a run of removed lines with the added run after it for the split view itself, the
  // same way sideBySide does, so both layouts are drawn from one column.
  const lines = useMemo((): DiffLine[] => unified(rows).map((l) => (
    l.kind === "hunk" ? { kind: "hunk", text: l.text } : { kind: l.kind, old: l.old, new: l.now, text: text(l.text, l.pieces, show) }
  )), [rows, show]);
  return <Diff path={path} lines={lines} view={layout} label={label} actions={actions}>{children}</Diff>;
}
