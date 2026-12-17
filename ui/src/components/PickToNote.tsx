import { useContext, useEffect, useState } from "react";
import { titleOf, useNotes } from "../stores/notes.store.ts";
import { Button, SelectionBar } from "../parts/parts.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { readAloud, spokenLines } from "../services/readaloud.service.ts";

// Text selected in the thread gets a small bar beside it: add it to the note you have open,
// start a new note with it, or (with a voice connected) have it read aloud. within: the id of the element whose text can be picked.
// target: the note open in the panel right now (nothing, when the panel is closed or on its list).
export function PickToNote({ within = "feed", active, onAdd }: { within?: string; active: boolean; onAdd: (text: string, fresh: boolean) => void }) {
  const { notes, open } = useNotes();
  const target = active ? notes.find((n) => n.id === open) : undefined;
  const voice = useContext(VoiceOn);
  const [at, setAt] = useState<{ text: string; rect: { x: number; y: number; width: number; height: number } } | null>(null);
  useEffect(() => {
    const look = () => {
      const sel = document.getSelection();
      const text = sel?.toString().trim() ?? "";
      const focused = document.activeElement?.tagName;
      const range = text && sel?.rangeCount ? sel.getRangeAt(0) : null;
      if (!range || focused === "INPUT" || focused === "TEXTAREA" || !document.getElementById(within)?.contains(range.commonAncestorContainer)) return setAt(null);
      const r = range.getBoundingClientRect?.() ?? { top: 0, left: 0, width: 0, height: 0 };
      setAt({ text, rect: { x: r.left, y: r.top, width: r.width, height: r.height } });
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
  const clear = () => { document.getSelection()?.removeAllRanges(); setAt(null); };
  const add = (fresh: boolean) => { onAdd(at.text, fresh); document.getSelection()?.removeAllRanges(); setAt(null); };
  // (The selection stays, so you can see what's being read.)
  const read = () => { readAloud(spokenLines(at.text), { what: "Selected text" }); setAt(null); };
  return (
    // (a press on the bar is kept from taking the selection away before the click lands)
    <SelectionBar at={at.rect} label="For the selected text" onEscape={clear}>
      {target && <Button variant="quiet" small icon="note" title={`Add the selected text to the end of “${titleOf(target)}”`} onClick={() => add(false)}><span>Add to “{titleOf(target)}”</span></Button>}
      <Button variant="quiet" small icon={target ? undefined : "note"} title="Start a new note with the selected text" onClick={() => add(true)}><span>{target ? "New note" : "Add to a note"}</span></Button>
      {voice && <Button variant="quiet" small icon="speaker" title="Read the selected text aloud. It goes to ElevenLabs to be spoken." onClick={read}><span>Read aloud</span></Button>}
    </SelectionBar>
  );
}
