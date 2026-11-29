import { useContext, useEffect, useState } from "react";
import { titleOf, useNotes } from "../stores/notes.store.ts";
import { Icon } from "./bits.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { readAloud, spokenLines } from "../services/readaloud.service.ts";

// Text selected in the thread gets a small bar beside it: add it to the note you have open,
// start a new note with it, or (with a voice connected) have it read aloud. within: the id of the element whose text can be picked.
// target: the note open in the panel right now (nothing, when the panel is closed or on its list).
export function PickToNote({ within = "feed", active, onAdd }: { within?: string; active: boolean; onAdd: (text: string, fresh: boolean) => void }) {
  const { notes, open } = useNotes();
  const target = active ? notes.find((n) => n.id === open) : undefined;
  const voice = useContext(VoiceOn);
  const [at, setAt] = useState<{ text: string; left: number; top: number } | null>(null);
  useEffect(() => {
    const look = () => {
      const sel = document.getSelection();
      const text = sel?.toString().trim() ?? "";
      const focused = document.activeElement?.tagName;
      const range = text && sel?.rangeCount ? sel.getRangeAt(0) : null;
      if (!range || focused === "INPUT" || focused === "TEXTAREA" || !document.getElementById(within)?.contains(range.commonAncestorContainer)) return setAt(null);
      const r = range.getBoundingClientRect?.() ?? { top: 0, bottom: 0, left: 0, width: 0 };
      setAt({ text, left: Math.max(8, Math.min(r.left + r.width / 2, innerWidth - 8)), top: r.top > 52 ? r.top - 8 : r.bottom + 44 });
    };
    // Shown once the selection is made (not while it's being dragged out); gone as soon as it is.
    const made = () => setTimeout(look, 0);
    const changed = () => { if (!document.getSelection()?.toString().trim()) setAt(null); };
    const moved = () => setAt(null);
    document.addEventListener("pointerup", made);
    document.addEventListener("keyup", made);
    document.addEventListener("selectionchange", changed);
    document.addEventListener("scroll", moved, true);
    return () => {
      document.removeEventListener("pointerup", made);
      document.removeEventListener("keyup", made);
      document.removeEventListener("selectionchange", changed);
      document.removeEventListener("scroll", moved, true);
    };
  }, [within]);
  if (!at) return null;
  const add = (fresh: boolean) => { onAdd(at.text, fresh); document.getSelection()?.removeAllRanges(); setAt(null); };
  // (The selection stays, so you can see what's being read.)
  const read = () => { readAloud(spokenLines(at.text), { what: "Selected text" }); setAt(null); };
  return (
    // (mousedown is kept from taking the selection away before the click lands)
    <div className="note-pick" role="toolbar" aria-label="For the selected text" style={{ left: at.left, top: at.top }} onMouseDown={(ev) => ev.preventDefault()}>
      {target && <button type="button" title={`Add the selected text to the end of “${titleOf(target)}”`} onClick={() => add(false)}><Icon name="note" /><span>Add to “{titleOf(target)}”</span></button>}
      <button type="button" title="Start a new note with the selected text" onClick={() => add(true)}>{!target && <Icon name="note" />}<span>{target ? "New note" : "Add to a note"}</span></button>
      {voice && <button type="button" title="Read the selected text aloud. It goes to ElevenLabs to be spoken." onClick={read}><Icon name="speaker" /><span>Read aloud</span></button>}
    </div>
  );
}
