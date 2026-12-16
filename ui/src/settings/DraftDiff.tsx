// A draft that rewrites what's already kept (a tidy, an update to a note, a merge, a reworded rule),
// shown as a diff against what's there now and drawn as the Files view draws one (DiffTable), split
// or unified by the same remembered choice. The draft opens to edit above it, and the diff follows
// the edits. ProposalCard.tsx and RuleCard.tsx use it.

import { useMemo, useState } from "react";
import { diffLayout } from "../stores/prefs.store.ts";
import { compareTexts, rowCounts } from "../utils/diff.ts";
import { DiffCounts, DiffLayoutTabs, DiffTable } from "../components/DiffTable.tsx";

// before: the lines as they are. name: whose they are, for the box's head. field: the editor's label.
// open: start with the editor open (when the draft lost something you may want to put back).
export function DraftDiff({ before, text, onText, name, field, rows = 4, open = false }: {
  before: string; text: string; onText: (text: string) => void; name: string; field: string; rows?: number; open?: boolean;
}) {
  const [editing, setEditing] = useState(open);
  const diff = useMemo(() => compareTexts(before, text), [before, text]);
  const layout = diffLayout.use();
  return (
    <>
      {editing && <textarea rows={rows} value={text} aria-label={field} spellCheck={false} onChange={(ev) => onText(ev.target.value)} />}
      <section className="mem-diff" aria-label={`What changes in ${name}`}>
        <div className="file-head fv-file-head">
          <b>{name}</b>
          <DiffCounts {...rowCounts(diff)} />
          <small />
          <button type="button" className="linkish" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Done editing" : "Edit the draft"}</button>
          <DiffLayoutTabs layout={layout} />
        </div>
        <div className="file-body">
          {diff.length ? <DiffTable rows={diff} layout={layout} label={`Changes in ${name}, ${layout === "split" ? "old beside new" : "in one column"}`} />
            : <div className="ft-note">The draft is empty: approving it would take every line away.</div>}
        </div>
      </section>
    </>
  );
}
