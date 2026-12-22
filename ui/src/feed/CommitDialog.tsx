// Committing a worktree's changes: the message, yours to write. It starts from the conversation's
// title and ticket (the same from every Commit button), and the Scribe is sent in to write the real
// one from the diff (useScribeDraft.tsx), which takes its place unless you've started typing.
// Everything in the worktree is committed to its branch; nothing is pushed.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { sayRepoChanged } from "../services/bus.service.ts";
import { Layer } from "../components/Dialog.tsx";
import { Button, Dialog, Field, TextArea } from "../parts/parts.tsx";
import { ScribeNote, useScribeDraft } from "./hooks/useScribeDraft.tsx";

// expId: the run this work is from (which conversation, so which title and ticket, and where the Scribe writes).
// paths: commit only these files (from the top of the worktree), as the files view picks them; all of them when left out.
export function CommitDialog({ w, expId, branch, changed, paths, onClose, onDone }: {
  w: { link: string; path: string }; expId?: string; branch: string; changed: number; paths?: string[]; onClose: () => void; onDone: (commit: string) => void;
}) {
  const [message, setMessage] = useState("");
  const [quick, setQuick] = useState<{ message: string } | null>(null);
  const [edited, setEdited] = useState(false);
  const [used, setUsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    sendOnce<{ message: string }>("/api/repo/commit/draft", { link: w.link, path: w.path, expedition: expId }, SAME_TWICE)
      .then((d) => typeof d?.message === "string" ? d.message : "", () => "")
      .then((start) => { if (gone) return; setQuick({ message: start }); setMessage((m) => m || start); });
    return () => { gone = true; };
  }, [w.link, w.path, expId]);
  const scribe = useScribeDraft("commit", { expId, w, branch, quick });
  const take = (m: string) => { setMessage(m); setUsed(true); setEdited(false); };
  useEffect(() => { if (scribe.stage === "ready" && !edited) take(scribe.draft.message); }, [scribe.stage]); // eslint-disable-line react-hooks/exhaustive-deps

  async function go() {
    setBusy(true); setError("");
    try { const r = await sendOnce<{ commit: string }>("/api/repo/commit", { link: w.link, path: w.path, message, ...(paths ? { paths } : {}) }, SAME_TWICE); sayRepoChanged(w.path); onDone(r.commit); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  }
  const what = paths ? (paths.length === 1 ? "The 1 file you picked" : `The ${paths.length} files you picked`) : changed === 1 ? "The 1 changed file" : `All ${changed} changed files`;
  const commit = () => { if (message.trim() && !busy) void go(); };
  return createPortal(
    <Layer className="git-layer">
      <Dialog wide title={`Commit to ${branch}`} sub={`${what}, to this worktree's branch`} onClose={onClose} onSubmit={commit}
        foot={<>
          {error && <p className="pc-wizard__error" role="alert">{error}</p>}
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" kbd="⌘↵" disabled={busy || !message.trim()} onClick={(ev) => { ev.preventDefault(); commit(); }}>{busy ? "Committing…" : "Commit"}</Button>
        </>}>
        <Field label="Message" hint="The first line is the summary. Your own git hooks run as usual, and nothing is pushed.">
          <TextArea data-autofocus className="pc-mono-area" value={message} rows={9} onChange={(ev) => { setMessage(ev.target.value); setEdited(true); setUsed(false); }}
            onKeyDown={(ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); commit(); } }} />
        </Field>
        <ScribeNote state={scribe} used={used} onUse={() => scribe.stage === "ready" && take(scribe.draft.message)} />
      </Dialog>
    </Layer>, document.body);
}
