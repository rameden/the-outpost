// The Scribe's turn at a commit message or a pull request's text (src/shared/drafts.ts). Once the
// dialog has its quick draft, the Scribe is sent into the conversation as a turn of its own (you
// see it there working). Its draft is kept for the worktree (scribedrafts.store.ts): close the
// dialog and open it again and the draft is there, or still on its way, without a second turn.
// Not without a run to follow (expId): the Scribe would have no conversation, and so no worktree, to read.

import { useEffect } from "react";
import { scribeAsk, type CommitDraft, type DraftKind, type PrText } from "../../../../src/shared/drafts.ts";
import { startScribe, useScribeEntry } from "../../stores/scribedrafts.store.ts";
import { LinkButton } from "../../parts/parts.tsx";

type DraftOf<K extends DraftKind> = K extends "commit" ? CommitDraft : PrText;
export type ScribeState<K extends DraftKind> =
  | { stage: "off" }
  | { stage: "writing"; queued: boolean }
  | { stage: "ready"; draft: DraftOf<K> }
  | { stage: "failed"; why: string };

export function useScribeDraft<K extends DraftKind>(kind: K, o: {
  expId?: string; w: { link: string; path: string }; branch?: string; quick: DraftOf<K> | null; existing?: number;
}): ScribeState<K> {
  const entry = useScribeEntry(kind, o.w.path);
  // Sent once the quick draft is in, unless this worktree's draft is written or being written already.
  const brief = o.expId && o.quick && o.branch ? scribeAsk(kind, { branch: o.branch, link: o.w.link, path: o.w.path, draft: o.quick, existing: o.existing }) : null;
  const ready = !!brief;
  useEffect(() => { if (brief && o.expId) startScribe(kind, o.w.path, brief, o.expId); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!entry) return { stage: "off" };
  if (entry.stage === "writing") return { stage: "writing", queued: entry.queued };
  if (entry.stage === "ready") return { stage: "ready", draft: entry.draft as DraftOf<K> };
  return entry;
}

// Beside a Commit or Pull request button: where the Scribe's draft for that worktree stands.
export function ScribeMark({ kind, path }: { kind: DraftKind; path: string }) {
  const e = useScribeEntry(kind, path);
  if (!e || e.stage === "failed") return null;
  // The dot is drawn by the stylesheet; a screen reader hears "Commit…, the Scribe is writing".
  return e.stage === "writing"
    ? <span className="scribe-mark writing"><span className="sr-only">, </span>🪶 writing</span>
    : <span className="scribe-mark ready"><span className="sr-only">, </span>🪶 draft ready</span>;
}

// The line under a dialog's fields: what the Scribe is doing, and its draft to take if you've
// already changed the text yourself.
export function ScribeNote({ state, used, onUse }: { state: ScribeState<DraftKind>; used: boolean; onUse: () => void }) {
  if (state.stage === "off") return null;
  if (state.stage === "writing") return <div className="meta scribe-note" role="status">🪶 The Scribe is {state.queued ? "waiting its turn to write" : "writing"} this from the diff and your skills. You can see it in the conversation; this text changes when it's done, unless you've edited it.</div>;
  if (state.stage === "failed") return <div className="meta scribe-note" role="status">🪶 {state.why} The first draft stands.</div>;
  if (used) return <div className="meta scribe-note" role="status">🪶 Written by the Scribe from the diff. Read it over.</div>;
  return <div className="meta scribe-note" role="status">🪶 The Scribe's draft is ready. You've edited this one, so it wasn't swapped in. <LinkButton onClick={onUse}>Use the Scribe's draft</LinkButton></div>;
}
