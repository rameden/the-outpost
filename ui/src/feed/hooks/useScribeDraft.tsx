// The Scribe's turn at a commit message or a pull request's text (src/shared/drafts.ts). Once the
// dialog has its quick draft, the Scribe is sent into the conversation as a turn of its own (you
// see it there working), and its draft comes back here when it ends. Not without a run to follow
// (expId): the Scribe would have no conversation, and so no worktree, to read.

import { useEffect, useRef, useState } from "react";
import { api, errorText } from "../../services/api.service.ts";
import { RUN_ENDED, type RunEnded } from "../../services/bus.service.ts";
import { draftFromReply, scribeAsk, type CommitDraft, type DraftKind, type PrText } from "../../../../src/shared/drafts.ts";
import type { SendResult } from "../../types/camp.ts";

type DraftOf<K extends DraftKind> = K extends "commit" ? CommitDraft : PrText;
export type ScribeState<K extends DraftKind> =
  | { stage: "off" }
  | { stage: "writing"; queued: boolean }
  | { stage: "ready"; draft: DraftOf<K> }
  | { stage: "failed"; why: string };

export function useScribeDraft<K extends DraftKind>(kind: K, o: {
  expId?: string; w: { link: string; path: string }; branch?: string; quick: DraftOf<K> | null; existing?: number;
}): ScribeState<K> {
  const [state, setState] = useState<ScribeState<K>>({ stage: "off" });
  const started = useRef(false);
  const id = useRef<string | null>(null);
  const ended = useRef(new Map<string, RunEnded>()); // heard before the send's answer came back
  const finish = useRef((e: RunEnded) => {
    if (e.status !== "done") return setState({ stage: "failed", why: `The Scribe's turn ended (${e.status}) without a draft.` });
    const draft = kind === "commit" ? draftFromReply("commit", e.text) : draftFromReply("pr", e.text);
    setState(draft ? { stage: "ready", draft: draft as DraftOf<K> } : { stage: "failed", why: "The Scribe answered without a draft in the shape asked for: its reply is in the conversation." });
  });
  // Listening the whole time the dialog is open, so a run that ends quickly isn't missed.
  useEffect(() => {
    const hear = (ev: Event) => {
      const e = (ev as CustomEvent<RunEnded>).detail;
      if (id.current === null) ended.current.set(e.id, e);
      else if (e.id === id.current) finish.current(e);
    };
    window.addEventListener(RUN_ENDED, hear);
    return () => window.removeEventListener(RUN_ENDED, hear);
  }, []);
  // Sent once, when the quick draft is in: later edits to it are yours, not the Scribe's brief.
  const brief = o.expId && o.quick && o.branch ? scribeAsk(kind, { branch: o.branch, link: o.w.link, path: o.w.path, draft: o.quick, existing: o.existing }) : null;
  const ready = !!brief;
  useEffect(() => {
    if (!brief || started.current) return;
    started.current = true;
    setState({ stage: "writing", queued: false });
    api<SendResult>("/api/send", { text: brief, replyTo: o.expId, aside: true }).then((r) => {
      id.current = r.id;
      const early = ended.current.get(r.id);
      if (early) finish.current(early);
      else setState({ stage: "writing", queued: r.position > 0 });
    }, (e) => setState({ stage: "failed", why: `The Scribe couldn't be sent: ${errorText(e)}` }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return state;
}

// The line under a dialog's fields: what the Scribe is doing, and its draft to take if you've
// already changed the text yourself.
export function ScribeNote({ state, used, onUse }: { state: ScribeState<DraftKind>; used: boolean; onUse: () => void }) {
  if (state.stage === "off") return null;
  if (state.stage === "writing") return <div className="meta scribe-note" role="status">🪶 The Scribe is {state.queued ? "waiting its turn to write" : "writing"} this from the diff and your skills. You can see it in the conversation; this text changes when it's done, unless you've edited it.</div>;
  if (state.stage === "failed") return <div className="meta scribe-note" role="status">🪶 {state.why} The first draft stands.</div>;
  if (used) return <div className="meta scribe-note" role="status">🪶 Written by the Scribe from the diff. Read it over.</div>;
  return <div className="meta scribe-note" role="status">🪶 The Scribe's draft is ready. You've edited this one, so it wasn't swapped in. <button type="button" className="linkish" onClick={onUse}>Use the Scribe's draft</button></div>;
}
