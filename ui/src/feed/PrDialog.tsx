// A pull request before it's opened: its title and description, drafted by the camp from the
// record (the ticket and its acceptance criteria, what changed, how your checks came out, what
// the crew reported, and what you changed by hand since) for you to read and change. Nothing is
// pushed until you press the button. The Scribe is sent in to write it properly from the diff and the
// pr-description skill (useScribeDraft.tsx); its text takes the draft's place unless you've edited it.
// If the branch has a pull request already, the button updates that one instead.
// It says which GitHub account it goes out as: this outpost's, which can differ from the one your
// terminal uses. If that account is signed out, it says so and the button stays off.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../services/api.service.ts";
import type { PrDraft } from "../types/camp.ts";
import { Dialog } from "../components/Dialog.tsx";
import { sayRepoChanged } from "../services/bus.service.ts";
import { ScribeNote, useScribeDraft } from "./hooks/useScribeDraft.tsx";
import { scribeEntry } from "../stores/scribedrafts.store.ts";

// jira / linear: what its ticket's tracker was told, when write-back is on.
export type PrDone = { url: string; updated?: boolean; jira?: string; linear?: string };

export function PrDialog({ w, expId, onClose, onDone }: {
  w: { link: string; path: string; base?: string }; expId?: string; onClose: () => void; onDone: (r: PrDone) => void;
}) {
  const [draft, setDraft] = useState<PrDraft | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // What's in the fields before you touch them: the camp's draft, then the Scribe's.
  const [placed, setPlaced] = useState<{ title: string; body: string } | null>(null);
  const [quick, setQuick] = useState<{ title: string; body: string } | null>(null);
  // The draft is asked for once per branch.
  useEffect(() => {
    let gone = false;
    api<PrDraft>("/api/repo/pr/draft", { link: w.link, path: w.path, base: w.base, expedition: expId })
      .then((d) => {
        if (gone) return;
        setDraft(d); setQuick({ title: d.title, body: d.body });
        // The Scribe wrote this worktree's text already (the dialog was open before): that's what's shown.
        const kept = scribeEntry("pr", w.path);
        const shown = kept?.stage === "ready" ? kept.draft as { title: string; body: string } : d;
        setTitle(shown.title); setBody(shown.body); setPlaced({ title: shown.title, body: shown.body });
      }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
  }, [w.link, w.path, w.base, expId]);

  const existing = draft?.existing ?? null;
  const who = draft?.as ?? null;
  const as = who ? <> as <b>{who.login}</b>, this outpost's GitHub account</> : null;
  // A click outside closes it, but not once you've changed something: that would throw your
  // wording away on a stray click. Cancel and Escape still close it.
  const edited = !!placed && (title !== placed.title || body !== placed.body);
  const scribe = useScribeDraft("pr", { expId, w, branch: draft?.branch, quick, existing: draft?.existing?.number });
  const take = (t: { title: string; body: string }) => { setTitle(t.title); setBody(t.body); setPlaced(t); };
  useEffect(() => { if (scribe.stage === "ready" && !edited) take(scribe.draft); }, [scribe.stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const used = scribe.stage === "ready" && !!placed && placed.title === scribe.draft.title && placed.body === scribe.draft.body && !edited;
  async function go() {
    if (who?.problem) return; // its account is signed out: said above, and nothing is sent
    setBusy(true); setError("");
    try { const r = await api<PrDone>("/api/repo/pr", { link: w.link, path: w.path, title, body, expedition: expId, ...(existing ? { update: true } : {}) }); sayRepoChanged(w.path); onDone(r); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return createPortal(
    <Dialog as="form" className="dialog pr-dialog" label={existing ? `Update pull request #${existing.number}` : "Open a pull request"} onClose={onClose} onBackdrop={() => { if (!edited) onClose(); }}
      onSubmit={(ev) => { ev.preventDefault(); void go(); }}>
        <h2>{existing ? `Update pull request #${existing.number}` : "Open a pull request"}</h2>
        {!draft && !error && <div className="meta">Reading what changed…</div>}
        {draft && (
          <>
            <div className="meta">{existing
              ? <>The branch <code>{draft.branch}</code> already has a pull request. This changes its title and description{as}; nothing is pushed.</>
              : <>This pushes <code>{draft.branch}</code> to origin and opens a pull request with the GitHub CLI{as}.</>} The description was drafted from the record: change anything that's off.</div>
            <ScribeNote state={scribe} used={used} onUse={() => scribe.stage === "ready" && take(scribe.draft)} />
            {draft.handEdits && <div className="meta" role="note">You changed {draft.handEdits.files} {draft.handEdits.files === 1 ? "file" : "files"} by hand after the run. {draft.handEdits.files === 1 ? "It's" : "They're"} listed in the description, and the run's notes {draft.handEdits.rewritten
              ? "were rewritten to match: read them over."
              : "couldn't be rewritten to match, so they're marked as older than your edits."}</div>}
            <label className="field">Title<input value={title} maxLength={200} autoFocus onChange={(ev) => setTitle(ev.target.value)} /></label>
            <label className="field">Description<textarea className="pr-body" value={body} rows={16} spellCheck={false} onChange={(ev) => setBody(ev.target.value)} /></label>
          </>
        )}
        {who?.problem && <div className="form-error" role="alert">{who.problem}</div>}
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!draft || busy || !title.trim() || !!who?.problem}>{busy ? "Working…" : existing ? "Update the pull request" : "Push and open it"}</button>
        </div>
    </Dialog>, document.body);
}
