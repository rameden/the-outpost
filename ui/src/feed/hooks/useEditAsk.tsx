// Change an earlier message and send it again. The conversation is forked just before that
// message (with the fork machinery, Fork.tsx), and the changed message is sent in the copy, so
// the original conversation stays as it was. Optionally the files go back too: what that run and
// every later one changed is put back first, so the new answer starts from the files as they were.

import { useContext, useState, type KeyboardEvent } from "react";
import { Resend } from "../context/Resend.tsx";
import { errorText, statusOf } from "../../services/api.service.ts";
import { SURE_FOR_MS, sendOnce } from "../../services/sendonce.service.ts";
import { say } from "../../services/bus.service.ts";
import { Confirm } from "../../components/Confirm.tsx";
import { plural } from "../../utils/format.ts";
import { w } from "../../utils/words.ts";
import { Banner, Button, LinkButton, TextArea, Toggle } from "../../parts/parts.tsx";
import type { Attached, SendResult } from "../../types/camp.ts";
import type { ExpNode } from "../reducer.ts";

type ForkResult = { ok: true; thread: string; expedition: string; restored: string[]; skipped: string[] };
// The copy made for an edit whose send hasn't gone through yet, by the run it was taken at and
// whether the files went back with it. Kept in the page until the send lands.
const forks = new Map<string, { f: ForkResult; at: number }>();
// For tests: forget them.
export function forgetEditForks() { forks.clear(); }

// What can be sent again: files, folders and links attached to it (not a pasted note's text, say,
// which the message itself carries).
const again = (a: Attached[]) => a.filter((x) => x.path || x.url).map(({ kind, name, path, url }) => ({ kind, name, path, url }));

// The plan for a resend, worked out from where the run sits in its conversation.
// gaps: the runs on the page whose predecessor isn't (a long conversation is read a part at a
// time): the run before each, which is what's forked from, and how many runs lie between.
export function resendPlan(runs: string[], expId: string, gaps?: ReadonlyMap<string, { run: string; skipped: number }>) {
  const at = runs.indexOf(expId);
  if (at < 0) return { before: null, later: 0 };
  const unseen = runs.slice(at + 1).reduce((n, r) => n + (gaps?.get(r)?.skipped ?? 0), 0);
  return { before: gaps?.get(expId)?.run ?? (at > 0 ? runs[at - 1] : null), later: runs.length - at - 1 + unseen };
}

// The Edit button under your message, and the box that opens in its place.
export function useEditAsk(exp: ExpNode) {
  const from = useContext(Resend);
  const [text, setText] = useState<string | null>(null);
  const [rewind, setRewind] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only a message you sent, in a conversation, once its run (and every run in the conversation) has finished.
  const can = !!from && exp.source !== "job" && !!exp.end && !from.busy && from.runs.includes(exp.expId);
  const { before, later } = from ? resendPlan(from.runs, exp.expId, from.gaps) : { before: null, later: 0 };

  async function resend() {
    if (text === null || !from) return;
    const said = text.trim();
    if (!said) return setError("Nothing to send.");
    setBusy(true); setError("");
    try {
      const attachments = again(exp.attachments);
      let thread: string;
      if (before) {
        // The copy is made once: if the send into it fails, the next try goes into the same copy
        // instead of leaving a spare conversation behind for every try.
        // The same words into the same copy only, and not long after: other words go into a copy of their
        // own (the first may have been taken, its answer lost), and an old copy's files may have moved on.
        const slot = `${before}\u0000${rewind}\u0000${said}`;
        for (const [k, v] of forks) if (Date.now() - v.at > SURE_FOR_MS) forks.delete(k); // (old ones aren't used again, so they go)
        const kept = forks.get(slot);
        const had = kept && Date.now() - kept.at <= SURE_FOR_MS ? kept.f : undefined;
        const f = had ?? await sendOnce<ForkResult>("/api/fork", { id: before, rewind });
        if (!had) forks.set(slot, { f, at: Date.now() });
        try {
          const r = await sendOnce<SendResult>("/api/send", { text: said, attachments, replyTo: f.expedition });
          thread = r.thread;
        } catch (e) {
          // A copy from an earlier try that the camp no longer has (it was deleted meanwhile) isn't tried again.
          if (had && statusOf(e) === 404) forks.delete(slot);
          throw e;
        }
        forks.delete(slot);
      } else {
        const r = await sendOnce<SendResult>("/api/send", { text: said, attachments, ...(from.project ? { project: from.project } : {}) });
        thread = r.thread;
      }
      setText(null); setAsking(false);
      say({ do: "open-conversation", id: thread });
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setText(null); setError(""); }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); if (rewind) setAsking(true); else void resend(); }
  };
  const runs = later + 1; // this run and the ones after it

  const button = can && text === null
    ? <LinkButton title="Change this message and send it again, in a copy of the conversation from just before it" onClick={() => { setText(exp.task); setRewind(false); setError(""); }}>Edit</LinkButton>
    : null;

  const editor = text === null ? null : (
    <div className="ask-editor">
      <TextArea autoFocus aria-label="Your message, changed" value={text} rows={Math.min(10, Math.max(3, text.split("\n").length + 1))} onChange={(ev) => setText(ev.target.value)} onKeyDown={onKey} />
      <p className="ask-editor-note">
        {before
          ? "It's sent in a new conversation: a copy of this one up to the message before, then yours as you've changed it. This conversation stays as it is."
          : "This is the first message, so it starts a new conversation. This one stays as it is."}
      </p>
      {before && (
        <fieldset className="ask-editor-files">
          <legend>Files</legend>
          <Toggle kind="radio" name={`files-${exp.expId}`} checked={!rewind} onChange={() => setRewind(false)} label="Leave them as they are now" />
          <Toggle kind="radio" name={`files-${exp.expId}`} checked={rewind} onChange={() => setRewind(true)}
            label={`Put back what ${runs === 1 ? "this run" : `this run and the ${later} after it`} changed`} />
        </fieldset>
      )}
      {error && <Banner tone="bad" title={error} />}
      <div className="ask-editor-actions">
        <Button small disabled={busy} onClick={() => { setText(null); setError(""); }} title="Leave it as it was (Esc)">Cancel</Button>
        <Button small variant="primary" disabled={busy || !text.trim()} title="Send it (⌘Enter)" onClick={() => (rewind ? setAsking(true) : void resend())}>{busy ? "Sending…" : "Send"}</Button>
      </div>
      {asking && (
        <Confirm title="Put the files back and send?" action="Put back and send" danger busy={busy} onConfirm={() => void resend()} onCancel={() => setAsking(false)}>
          <p>{`Every file that ${runs === 1 ? "this run" : `this run and the ${later} ${plural(later, "run")} after it`} changed is put back to how it was before this message, then your changed message is sent in a new conversation.`}</p>
          <p>{`This conversation stays in your history as it is. A file someone has changed since a run ended is left alone. The ${w("crew")} starts from the files as they were.`}</p>
        </Confirm>
      )}
    </div>
  );
  return { button, editor };
}
