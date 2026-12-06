import { useEffect, useState } from "react";
import { errorText } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState, OutpostTicket, TicketDraft } from "../types/camp.ts";
import { closeDrafting, createTickets, draftTickets, type DraftAsk } from "../stores/tickets.store.ts";
import { Dialog } from "./Dialog.tsx";

// Turn a note or a plan into tickets: the small model splits it into pieces of work, you choose
// which to keep (and can retitle them), and they're filed together.
export function DraftTicketsDialog({ S, ask, onFiled }: { S: CampState; ask: DraftAsk; onFiled?: (made: OutpostTicket[]) => void }) {
  const [drafts, setDrafts] = useState<(TicketDraft & { keep: boolean })[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const [project, setProject] = useState(ask.project && ask.project !== "general" ? ask.project : "");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    setDrafts(null); setError("");
    draftTickets(ask.text, ask.kind, ask.title, project || undefined)
      .then((d) => { if (!gone) setDrafts(d.map((x) => ({ ...x, keep: true }))); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
    // Drafted once per ask (and on Try again): changing the project afterwards only says where they're filed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, tries]);
  const kept = drafts?.filter((d) => d.keep && d.title.trim()) ?? [];
  async function file() {
    setBusy(true); setError("");
    try {
      const made = await createTickets(kept.map(({ keep: _k, ...d }) => d), project || undefined, ask.from);
      closeDrafting();
      onFiled?.(made);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  const change = (i: number, d: Partial<TicketDraft & { keep: boolean }>) => setDrafts((all) => all && all.map((x, j) => (j === i ? { ...x, ...d } : x)));
  const what = ask.kind === "plan" ? "the plan" : "the note";
  return (
    <Dialog className="dialog file-view jira-ticket draft-tickets" label="Turn into tickets" onClose={closeDrafting}>
        <header className="file-head">
          <b>Turn {ask.title ? <>“{ask.title}”</> : what} into tickets</b>
          <button type="button" className="hist-icon" aria-label="Close" title="Close (Esc)" onClick={closeDrafting}>×</button>
        </header>
        <div className="file-body">
          {error && <div className="form-error" role="alert">{error} <button type="button" className="linkish" onClick={() => setTries((n) => n + 1)}>Try again</button></div>}
          {!drafts && !error && <div className="ft-note">Reading {what} and splitting it into pieces of work…</div>}
          {drafts && (
            <>
              <div className="meta">Untick any you don't want, and change a title if it's off. Nothing is filed until you say.</div>
              <ul className="draft-list">
                {drafts.map((d, i) => (
                  <li key={i} className={cx("draft", !d.keep && "off")}>
                    <input type="checkbox" aria-label={`File “${d.title}”`} checked={d.keep} onChange={(ev) => change(i, { keep: ev.target.checked })} />
                    <div className="draft-main">
                      <input className="draft-title" aria-label="Title" value={d.title} maxLength={200} onChange={(ev) => change(i, { title: ev.target.value })} />
                      <button type="button" className="linkish" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                        {d.criteria.length ? `${d.criteria.length} ${d.criteria.length === 1 ? "criterion" : "criteria"}` : "No criteria"}{d.description ? " · description" : ""}
                      </button>
                      {open === i && (
                        <div className="draft-more">
                          {d.criteria.length > 0 && <ul className="jira-criteria">{d.criteria.map((c, j) => <li key={j}>{c}</li>)}</ul>}
                          {d.description && <Markdown text={d.description} />}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="dialog-actions">
          {projects.length > 0 && (
            <label className="draft-project"><span className="meta">File under</span>
              <select value={project} onChange={(ev) => setProject(ev.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          <button type="button" className="btn" onClick={closeDrafting}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy || !kept.length} onClick={file}>
            {busy ? "Filing…" : kept.length ? `File ${kept.length} ${kept.length === 1 ? "ticket" : "tickets"}` : "File tickets"}
          </button>
        </div>
    </Dialog>
  );
}
