// A text file in the file viewer (FileViewer.tsx), on the catalog's CodeEditor: line numbers, and the
// box you type in laid exactly over the same text coloured by its language, so what you type takes its
// colours as you go. The box's own letters are clear and the coloured copy shows through; a file too
// long to colour again at every key shows the box's letters instead. Read only, it's how a file that
// isn't edited here is shown.
//
// Tab and Shift-Tab move the caret's line, or every selected line, in and out a step (the file's own
// step: a tab, or its spaces); Enter keeps the line's indentation; both are taken back by undo. Escape
// lets Tab leave the box. Saving and its keys belong to the viewer.

import { useMemo, type KeyboardEvent } from "react";
import { CodeEditor } from "../parts/parts.tsx";
import { indentEdit, indentUnit, newlineEdit, type Edit } from "../utils/editkeys.ts";

const MAX_COLOUR = 3000; // lines coloured as you type; a longer file is edited plain

type Highlight = { colourCode: (text: string, fileName: string) => string | null } | null;

// One replacement, made the way typing is where the browser lets us, so undo takes it back.
function apply(box: HTMLTextAreaElement, edit: Edit, onChange: (text: string) => void) {
  box.setSelectionRange(edit.from, edit.to);
  let typed = false;
  try { typed = !!document.execCommand?.(edit.text ? "insertText" : "delete", false, edit.text); } catch { /* not offered here */ }
  if (!typed) { box.setRangeText(edit.text, edit.from, edit.to, "end"); onChange(box.value); }
  box.setSelectionRange(edit.select[0], edit.select[1]);
}

// marked: a line to mark (from 1), the one an answer pointed at. onChange: leave it out for a file
// that's only read.
export function FileEditor({ rel, text, onChange, highlighter, marked = 0 }: {
  rel: string; text: string; onChange?: (text: string) => void; highlighter: Highlight; marked?: number;
}) {
  const readOnly = !onChange;
  const count = useMemo(() => text.split("\n").length, [text]);
  const plain = !readOnly && count > MAX_COLOUR;
  const coloured = useMemo(() => (plain || !highlighter ? null : highlighter.colourCode(text, rel)), [text, rel, highlighter, plain]);

  function keys(ev: KeyboardEvent<HTMLTextAreaElement>) {
    if (!onChange || ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing) return;
    const el = ev.currentTarget;
    const edit = ev.key === "Tab" ? indentEdit(el.value, el.selectionStart, el.selectionEnd, indentUnit(el.value), ev.shiftKey)
      : ev.key === "Enter" && !ev.shiftKey ? newlineEdit(el.value, el.selectionStart, el.selectionEnd)
      : null;
    if (!edit) return;
    ev.preventDefault();
    if (edit.text !== el.value.slice(edit.from, edit.to)) apply(el, edit, onChange);
  }

  return (
    <CodeEditor bare value={text} onChange={onChange} readOnly={readOnly} label={readOnly ? rel : `Edit ${rel}`}
      colour={coloured} keys={keys} mark={marked || undefined} rows={1} />
  );
}
