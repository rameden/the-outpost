// A place's archived notes, under its notes on the Memory page: stale, unused ones the night shift
// moved out of the prompt (recall still searches them). Closed until you open it, and only then
// asked for; each line can be put back among the notes.

import { useState } from "react";
import { archivedNotes, errorText, restoreNote } from "../services/api.service.ts";
import { Banner, Button, Disclosure } from "../parts/parts.tsx";
import { date, dayOrText } from "../utils/format.ts";
import type { ArchivedNote } from "../types/camp.ts";

// When it was archived: a day ("2026-11-02") or a time; either way month first.
const when = (s: string) => { try { return /^\d{4}-\d{2}-\d{2}$/.test(s) ? dayOrText(s) : date(s); } catch { return s; } };

// count: how many the place has archived, when the camp's state says (then an empty archive shows
// nothing at all); without it the fold says "Archived" and finds out when opened.
export function MemoryArchive({ where, count, refresh }: { where: string; count?: number; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<ArchivedNote[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = async () => {
    setLoading(true); setError("");
    try { setLines((await archivedNotes(where)).lines); } catch (e) { setError(errorText(e)); }
    setLoading(false);
  };
  const toggle = (next: boolean) => { setOpen(next); if (next && !lines && !loading) void load(); };
  const restore = async (line: ArchivedNote) => {
    setBusy(line.text); setError("");
    try {
      await restoreNote(where, line.text);
      setLines((ls) => (ls ?? []).filter((l) => l !== line));
      refresh(); // the note is back in the place's notes
    } catch (e) { setError(`Couldn't restore "${line.text}": ${errorText(e)}`); }
    setBusy("");
  };
  if (count === 0 || (lines && !lines.length)) return null;
  const n = lines?.length ?? count;
  return (
    <div className="mem-archive">
      <Disclosure summary={n === undefined ? "Archived" : `Archived (${n})`} open={open} onToggle={toggle}>
        {open && (
        <>
          {loading && <div className="meta" role="status">Looking…</div>}
          {lines && (
            <ul className="mem-lines archived" aria-label="Archived notes">
              {lines.map((l, i) => (
                <li key={`${l.archived}|${l.text}|${i}`}>
                  <div>
                    <span>{l.text}</span>
                    <small>
                      {l.date && <time dateTime={l.date}>{dayOrText(l.date)}</time>}
                      <span>archived <time dateTime={l.archived}>{when(l.archived)}</time></span>
                      {l.why && <span>{l.why}</span>}
                    </small>
                  </div>
                  <Button variant="quiet" small className="mem-restore" aria-label={`Restore: ${l.text}`} title="Put this note back among the notes" disabled={!!busy} onClick={() => restore(l)}>{busy === l.text ? "Restoring…" : "Restore"}</Button>
                </li>
              ))}
            </ul>
          )}
          {error && <Banner tone="bad" title={error} />}
        </>
        )}
      </Disclosure>
    </div>
  );
}
