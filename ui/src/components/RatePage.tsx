// To rate: every finished run from the last two weeks with no thumb yet, one under another, to go
// down quickly. Each card is what was asked and what came back, with a thumb either way and an
// optional note. Rated, it drops off. Skip is for one that was neither good nor bad: it drops off
// too, for good, with no thumb either way. Nothing here replies to a conversation or starts
// anything: it only records the rating (feedback.ts), the same one the thumbs under a run give.
import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { crewName, cx, plural, when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Icon } from "./bits.tsx";

export type UnratedRun = { expedition: string; thread: string; title: string; agent: string; time: string; task: string; reply: string };
type AutoRated = { expedition: string; title: string; task: string; rating: "up" | "down" | "skip"; why: string; by: "rules" | "model" };
type AutoResult = { rated: AutoRated[]; left: number };

// What Auto-rate would do, or did, in one line: "4 👍, 1 👎, 2 skipped; 3 left for you."
export function autoSummary(r: AutoResult): string {
  const n = (k: AutoRated["rating"]) => r.rated.filter((x) => x.rating === k).length;
  const parts = [n("up") && `${n("up")} 👍`, n("down") && `${n("down")} 👎`, n("skip") && `${n("skip")} skipped`].filter(Boolean);
  return `${parts.length ? parts.join(", ") : "Nothing it can call"}; ${r.left} left for you.`;
}

export function RatePage({ S, onOpenConversation }: { S: CampState; onOpenConversation?: (id: string) => void }) {
  const [runs, setRuns] = useState<UnratedRun[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setRuns((await api<{ runs: UnratedRun[] }>("/api/unrated")).runs); setError(""); } catch (e) { setError(errorText(e)); }
  }, []);
  // Read again whenever the count the camp keeps moves: a run finished, or a thumb was given in another tab.
  const count = (S as CampState & { unrated?: { count: number } }).unrated?.count;
  useEffect(() => { void load(); }, [load, count]);

  const done = (id: string) => setRuns((r) => r?.filter((x) => x.expedition !== id) ?? r);
  const left = runs?.length ?? 0;

  // Auto-rate (autorate.service.ts): first what it would do (the model's reviews take a moment),
  // then, on a second click, doing it.
  const [auto, setAuto] = useState<{ preview: AutoResult } | { done: string } | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [unticked, setUnticked] = useState<Set<string>>(new Set()); // left for you on Do it
  const runAuto = async (preview: boolean) => {
    setAutoBusy(true); setError("");
    try {
      const r = await api<AutoResult>("/api/unrated/auto", preview ? { preview } : { preview, leave: [...unticked] });
      if (preview) { setAuto({ preview: r }); setUnticked(new Set()); }
      else { setAuto({ done: `Auto-rated: ${autoSummary(r)}` }); await load(); }
    } catch (e) { setError(errorText(e)); }
    setAutoBusy(false);
  };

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
        {left > 0 && !(auto && "preview" in auto) && (
          <button type="button" className="btn" disabled={autoBusy} title="Plain rules skip the stopped and failed runs; the small model reviews the rest, and what it isn't sure of stays for you. You see what it would do first."
            onClick={() => void runAuto(true)}>{autoBusy ? "Reviewing…" : "Auto-rate…"}</button>
        )}
      </header>
      {auto && "preview" in auto && (
        <div className="rate-auto" role="status">
          <span>Auto-rate would give {autoSummary(auto.preview)}</span>
          {auto.preview.rated.length > 0 && <button type="button" className="btn" disabled={autoBusy} onClick={() => void runAuto(false)}>Do it</button>}
          <button type="button" className="linkish" disabled={autoBusy} onClick={() => setAuto(null)}>Cancel</button>
          {/* The thumbs-down and skips, each with its reason, to look over before Do it: untick one to leave it for you. */}
          {auto.preview.rated.some((x) => x.rating !== "up") && (
            <ul className="rate-auto-list">
              {auto.preview.rated.filter((x) => x.rating !== "up").map((x) => (
                <li key={x.expedition}><label>
                  <input type="checkbox" checked={!unticked.has(x.expedition)} disabled={autoBusy}
                    onChange={(e) => setUnticked((u) => { const n = new Set(u); if (e.target.checked) n.delete(x.expedition); else n.add(x.expedition); return n; })} />
                  {" "}{x.rating === "down" ? "👎" : "Skip"} <b>{x.title || x.task}</b>: {x.why}
                </label></li>
              ))}
            </ul>
          )}
        </div>
      )}
      {auto && "done" in auto && <div className="rate-auto" role="status"><span>{auto.done}</span></div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      {runs !== null && left === 0 && !error && <div className="empty-feed"><div>All caught up.</div></div>}
      {runs?.map((r) => (
        <RateCard key={r.expedition} run={r} onRated={() => done(r.expedition)} onOpenConversation={onOpenConversation} />
      ))}
    </div>
  );
}

function RateCard({ run, onRated, onOpenConversation }: { run: UnratedRun; onRated: () => void; onOpenConversation?: (id: string) => void }) {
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
  // Neither good nor bad: off the list for good, and no thumb either way.
  const skip = async () => {
    setBusy(true); setError("");
    try { await api("/api/unrated/skip", { id: run.expedition }); onRated(); }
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
        <button type="button" className="linkish" title="Neither good nor bad: take it off the list without a thumb" disabled={busy} onClick={() => void skip()}>Skip</button>
      </div>
    </article>
  );
}
