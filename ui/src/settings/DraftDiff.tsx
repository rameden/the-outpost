// A draft that rewrites what's already kept (a tidy, an update to a note, a merge, a reworded rule),
// shown as a diff against what's there now and drawn as the catalog's Diff, split or unified by the
// same remembered choice as the Files view. The draft opens to edit above it, and the diff follows
// the edits. ProposalCard.tsx and RuleCard.tsx use it.

import { useMemo, useState } from "react";
import { diffLayout } from "../stores/prefs.store.ts";
import { compareTexts, unified } from "../utils/diff.ts";
import { Button, Changed, Diff, Segmented, TextArea, type DiffLine } from "../parts/parts.tsx";

// before: the lines as they are. name: whose they are, for the box's head. field: the editor's label.
// open: start with the editor open (when the draft lost something you may want to put back).
export function DraftDiff({ before, text, onText, name, field, rows = 4, open = false }: {
  before: string; text: string; onText: (text: string) => void; name: string; field: string; rows?: number; open?: boolean;
}) {
  const [editing, setEditing] = useState(open);
  const diff = useMemo(() => compareTexts(before, text), [before, text]);
  const layout = diffLayout.use();
  // A reworded line carries its changed words, marked.
  const lines = useMemo<DiffLine[]>(() => unified(diff).map((l) => ({
    kind: l.kind, old: l.old, new: l.now,
    text: l.pieces ? <>{l.pieces.map((x, k) => x.changed ? <Changed key={k}>{x.text}</Changed> : x.text)}</> : l.text,
  })), [diff]);
  return (
    <>
      {editing && <TextArea className="mem-draft" rows={rows} value={text} aria-label={field} spellCheck={false} onChange={(ev) => onText(ev.target.value)} />}
      <div role="group" aria-label={`What changes in ${name}`}>
        <Diff path={name} lines={lines} view={layout}
          actions={<>
            <Button variant="quiet" small aria-expanded={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Done editing" : "Edit the draft"}</Button>
            <Segmented label="Diff layout" value={layout} onChange={(v) => diffLayout.set(v)} options={[{ value: "unified", label: "Unified" }, { value: "split", label: "Split" }]} />
          </>} />
        {!diff.length && <p className="pc-hint">The draft is empty: approving it would take every line away.</p>}
      </div>
    </>
  );
}
