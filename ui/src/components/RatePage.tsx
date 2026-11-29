// To rate: every finished run from the last two weeks with no thumb yet, one under another, to go
// down quickly. Each card is what was asked and what came back, with a thumb either way and an
// optional note. Rated, it drops off. Nothing here replies to a conversation or starts anything:
// it only records the rating (feedback.ts), the same one the thumbs under a run give.
import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { crewName, cx, plural, when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Icon } from "./bits.tsx";

export type UnratedRun = { expedition: string; thread: string; title: string; agent: string; time: string; task: string; reply: string };

export function RatePage({ S, onOpenConversation }: { S: CampState; onOpenConversation?: (id: string) => void }) {
  const [runs, setRuns] = useState<UnratedRun[] | null>(null);
  const [error, setError] = useState("");
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const load = useCallback(async () => {
    try { setRuns((await api<{ runs: UnratedRun[] }>("/api/unrated")).runs); setError(""); } catch (e) { setError(errorText(e)); }
  }, []);
  // Read again whenever the count the camp keeps moves: a run finished, or a thumb was given in another tab.
  const count = (S as CampState & { unrated?: { count: number } }).unrated?.count;
  useEffect(() => { void load(); }, [load, count]);

  const done = (id: string) => setRuns((r) => r?.filter((x) => x.expedition !== id) ?? r);
  const shown = runs?.filter((r) => !skipped.has(r.expedition)) ?? [];
  const left = runs?.length ?? 0;

  return (
    <div className="feed proj-page rate-page">
      <header className="proj-head">
        <div>
          <h2>To rate</h2>
          <div className="meta">
            {runs === null ? "Reading what's still to rate…" : left === 0 ? "Nothing left to rate." : `${left} ${plural(left, w("expedition"), w("expeditions"))} from the last two weeks with no thumb yet, newest first.`}
            {" "}A thumb here is the same as one under the answer: it shapes how the {w("crew")} works from now on. Nothing is sent to the conversation.
          </div>
        </div>
      </header>
      {error && <div className="form-error" role="alert">{error}</div>}
      {runs !== null && left > 0 && shown.length === 0 && (
        <div className="empty-feed"><div>You skipped the rest. <button type="button" className="linkish" onClick={() => setSkipped(new Set())}>Show them again</button></div></div>
      )}
      {runs !== null && left === 0 && !error && <div className="empty-feed"><div>All caught up.</div></div>}
      {shown.map((r) => (
        <RateCard key={r.expedition} run={r} onRated={() => done(r.expedition)} onSkip={() => setSkipped((s) => new Set(s).add(r.expedition))} onOpenConversation={onOpenConversation} />
      ))}
    </div>
  );
}

function RateCard({ run, onRated, onSkip, onOpenConversation }: { run: UnratedRun; onRated: () => void; onSkip: () => void; onOpenConversation?: (id: string) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [full, setFull] = useState(false);
  const long = run.reply.length > 1200;
  const rate = async (rating: "up" | "down") => {
    setBusy(true); setError("");
    try { await api("/api/feedback", { id: run.expedition, rating, note: note.trim() || undefined }); onRated(); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <article className="rate-card" aria-label={run.title || run.task}>
      <div className="rate-meta">
        <b>{run.title || "Untitled conversation"}</b>
        <span>{crewName(run.agent)} · {when(run.time)}</span>
        {onOpenConversation && <button type="button" className="linkish" title="Open the conversation this run is in" onClick={() => onOpenConversation(run.thread)}>Open</button>}
      </div>
      <div className="rate-ask">{run.task}</div>
      <div className={cx("rate-reply", long && !full && "clipped")}>
        {run.reply.trim() ? <Markdown text={run.reply} /> : <span className="meta">No answer was written.</span>}
      </div>
      {long && <button type="button" className="linkish rate-more" onClick={() => setFull((f) => !f)}>{full ? "Show less" : "Show all of it"}</button>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="rate-foot">
        <input type="text" value={note} aria-label="Note (optional)" placeholder="A note, if it needs one (optional)" maxLength={2000}
          onChange={(e) => setNote(e.target.value)} />
        <button type="button" className="icon-btn" aria-label="Good answer" title="Good: more like this" disabled={busy} onClick={() => void rate("up")}><Icon name="up" /></button>
        <button type="button" className="icon-btn" aria-label="Not what I wanted" title="Not what I wanted" disabled={busy} onClick={() => void rate("down")}><Icon name="down" /></button>
        <button type="button" className="linkish" title="Leave it for later: it stays to rate" disabled={busy} onClick={onSkip}>Skip</button>
      </div>
    </article>
  );
}
