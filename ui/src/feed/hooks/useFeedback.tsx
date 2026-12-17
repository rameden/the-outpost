// Your say on a finished run: a thumb, and optionally a note. The thumb is saved the moment you
// click it; a note is saved when you press Save, and (unless you untick it) kept as a standing
// note so later runs start with it. The thumbs sit in the answer's row of icons; the note's box,
// and the note once saved, go under that row.

import { useEffect, useState } from "react";
import { api, errorText } from "../../services/api.service.ts";
import { complain } from "../../components/StatusLine.tsx";
import { Button, IconButton, LinkButton, Pill, TextArea, Toggle } from "../../parts/parts.tsx";
import type { ExpNode } from "../reducer.ts";

export type Given = NonNullable<ExpNode["feedback"]>;
export function useFeedback(expId: string, given?: Given) {
  const [mine, setMine] = useState<Given | undefined>(given);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(given?.note ?? "");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  // A rating that arrives from elsewhere (another tab, the saved feed) shows here too.
  useEffect(() => { if (given) { setMine(given); setNote(given.note ?? ""); } }, [given]);

  async function send(rating: "up" | "down", withNote: boolean) {
    setBusy(true);
    try {
      const r = await api<{ rating: "up" | "down"; note: string; kept: string | null }>("/api/feedback", { id: expId, rating, ...(withNote ? { note, keep } : { note: mine?.note ?? "" }) });
      setMine({ rating: r.rating, note: r.note || undefined, kept: r.kept ?? undefined });
      if (withNote) setOpen(false);
    } catch (e) { complain(errorText(e)); }
    setBusy(false);
  }
  // A thumb (again, to change the note) opens the note's box.
  const rate = (rating: "up" | "down") => { setOpen(true); void send(rating, false); };

  const thumbs = (
    <span className="fb-row" role="group" aria-label={mine ? "Your feedback" : "How was this?"}>
      <IconButton icon="up" label="Good answer" title="Good: more like this" on={mine?.rating === "up"} aria-pressed={mine?.rating === "up"} disabled={busy} onClick={() => rate("up")} />
      <IconButton icon="down" label="Not what I wanted" on={mine?.rating === "down"} aria-pressed={mine?.rating === "down"} disabled={busy} onClick={() => rate("down")} />
    </span>
  );
  const below = open && mine ? (
    <form className="fb-form" onSubmit={(ev) => { ev.preventDefault(); void send(mine.rating, true); }}>
      <TextArea value={note} rows={2} autoFocus aria-label="Feedback note"
        placeholder={mine.rating === "up" ? "What worked? (optional)" : "What should it do differently next time? (optional)"}
        onChange={(ev) => setNote(ev.target.value)} />
      <div className="fb-form-row">
        <Toggle className="fb-keep" checked={keep} onChange={(ev) => setKeep(ev.target.checked)} label="Keep this as a standing note for future work" />
        <Button small variant="quiet" onClick={() => setOpen(false)}>Close</Button>
        <Button type="submit" small variant="primary" disabled={busy || !note.trim()}>Save note</Button>
      </div>
    </form>
  ) : mine && (mine.note || mine.kept) ? (
    <div className="fb-saved">
      {mine.note && <span className="fb-note" title={mine.note}>“{mine.note}”</span>}
      {mine.kept && <Pill tone="done">Kept in {mine.kept}</Pill>}
      <LinkButton onClick={() => setOpen(true)}>Edit note</LinkButton>
    </div>
  ) : null;
  return { thumbs, below, given: mine };
}
