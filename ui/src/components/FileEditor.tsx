// A text file to edit, in the file viewer (FileViewer.tsx): line numbers, and a plain text box
// laid exactly over the same text coloured by its language, so what you type takes its colours as
// you go. The box's own letters are clear and the coloured copy shows through; a file too long to
// colour again at every key shows the box's letters instead.
//
// Tab and Shift-Tab move the caret's line, or every selected line, in and out a step; Enter keeps
// the line's indentation. Saving and its keys belong to the viewer.

import { useMemo, useRef, type KeyboardEvent } from "react";
import { cx } from "../utils/format.ts";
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

export function FileEditor({ rel, text, onChange, highlighter, marked = 0, lineHeight }: {
  rel: string; text: string; onChange: (text: string) => void; highlighter: Highlight; marked?: number; lineHeight: number;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const count = useMemo(() => text.split("\n").length, [text]);
  const plain = count > MAX_COLOUR;
  const coloured = useMemo(() => (plain || !highlighter ? null : highlighter.colourCode(text, rel)), [text, rel, highlighter, plain]);
  const nums = useMemo(() => Array.from({ length: count }, (_, i) => i + 1).join("\n"), [count]);

  function keys(ev: KeyboardEvent<HTMLTextAreaElement>) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.nativeEvent.isComposing) return;
    const el = ev.currentTarget;
    const edit = ev.key === "Tab" ? indentEdit(el.value, el.selectionStart, el.selectionEnd, indentUnit(el.value), ev.shiftKey)
      : ev.key === "Enter" && !ev.shiftKey ? newlineEdit(el.value, el.selectionStart, el.selectionEnd)
      : null;
    if (!edit) return;
    ev.preventDefault();
    if (edit.text !== el.value.slice(edit.from, edit.to)) apply(el, edit, onChange);
  }

  return (
    <div className="file-text file-edit">
      {marked > 0 && <div className="file-mark" style={{ top: 10 + (marked - 1) * lineHeight }} aria-hidden="true" />}
      <pre className="file-nums" aria-hidden="true">{nums}</pre>
      <div className={cx("file-edit-pane", plain && "plain")}>
        {coloured !== null
          ? <pre className="file-code hljs" aria-hidden="true" dangerouslySetInnerHTML={{ __html: coloured }} />
          : <pre className="file-code" aria-hidden="true">{text}</pre>}
        <textarea ref={box} className="file-input" aria-label={`Edit ${rel}`} value={text} wrap="off" spellCheck={false}
          autoCapitalize="off" autoCorrect="off" autoComplete="off" onChange={(ev) => onChange(ev.target.value)} onKeyDown={keys} />
      </div>
    </div>
  );
}
