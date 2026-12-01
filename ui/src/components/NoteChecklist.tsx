// A note as a checklist (NoteEditor.tsx's checklist view): its "- [ ]" lines as boxes you tick,
// the rest of its words around them, and a box to add an item. The note stays plain Markdown
// (checklist.ts): ticking an item changes its "[ ]" to "[x]", and nothing else.
//
// "Uncheck every night" hands the reset to the night shift (nightshift.service.ts), so the list starts
// each day afresh; without it, it's a checklist that stays as you leave it.

import { useRef, useState } from "react";
import { addItem, checklistLines, checklistOf, setItem, toItems, uncheckAll } from "../../../src/shared/checklist.ts";
import { editNote } from "../stores/notes.store.ts";
import type { Note } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { MarkdownLine } from "./Markdown.tsx";
import { w } from "../utils/words.ts";

export function NoteChecklist({ note, nightShift }: { note: Note; nightShift: boolean }) {
  const [adding, setAdding] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const lines = checklistLines(note.text);
  const { done, total } = checklistOf(note.text);
  const set = (text: string) => editNote(note.id, { text });
  function add() {
    if (!adding.trim()) return;
    set(addItem(note.text, adding));
    setAdding("");
    box.current?.focus();
  }

  return (
    <div className="note-read note-list">
      {total === 0 && (
        <div className="note-list-none">
          <span>{note.text.trim() ? "This note has no checklist yet." : "Add the first item below."}</span>
          {note.text.trim() && <button type="button" className="linkish" title="Make each line of the note an item you can tick" onClick={() => set(toItems(note.text))}>Turn its lines into items</button>}
        </div>
      )}
      <ul className="note-items" aria-label="Checklist">
        {lines.map((l, i) => {
          if (l.kind === "item") return (
            <li key={i} className={cx("note-item", l.done && "done")} style={l.indent ? { paddingLeft: Math.min(l.indent, 8) * 8 } : undefined}>
              <label>
                <input type="checkbox" checked={l.done} onChange={(ev) => set(setItem(note.text, l.line, ev.target.checked))} />
                <span>{l.text ? <MarkdownLine text={l.text} /> : <i className="meta">(empty)</i>}</span>
              </label>
            </li>
          );
          // The note's other words, around the items: a heading as one, the rest as lines. Blank lines and code fences don't show.
          if (!l.text.trim() || /^\s*```/.test(l.text)) return null;
          if (l.code) return <li key={i} className="note-line code"><code>{l.text}</code></li>;
          return <li key={i} className={cx("note-line", /^\s*#/.test(l.text) && "head")}><MarkdownLine text={l.text} /></li>;
        })}
      </ul>
      <form className="note-add" onSubmit={(ev) => { ev.preventDefault(); add(); }}>
        <input ref={box} aria-label="Add an item" placeholder="Add an item…" maxLength={500} value={adding} onChange={(ev) => setAdding(ev.target.value)} />
        <button type="submit" className="btn small" disabled={!adding.trim()}>Add</button>
      </form>
      {total > 0 && (
        <div className="note-list-foot">
          <span className="meta" role="status">{done} of {total} done</span>
          <button type="button" className="linkish" disabled={!done} onClick={() => set(uncheckAll(note.text))}>Uncheck all</button>
          <label className="switch" title={`The night shift unchecks every item once a night, so the list starts each day afresh. Off, the list stays as you leave it.`}>
            <input type="checkbox" checked={!!note.nightly} onChange={(ev) => editNote(note.id, { nightly: ev.target.checked })} /> Uncheck every night
          </label>
        </div>
      )}
      {total > 0 && note.nightly && !nightShift && (
        <p className="note-list-hint" role="note">The night shift is off, so nothing is unchecked yet. Turn it on in Settings → Automatic work, and the {w("camp")} unchecks this list once a night while it sits idle.</p>
      )}
    </div>
  );
}
