// To rate: every finished run from the last two weeks with no thumb yet, one under another, to go
// down quickly. Each card is what was asked and what came back, with a thumb either way and an
// optional note. Rated, it drops off. Skip is for one that was neither good nor bad: it drops off
// too, for good, with no thumb either way. Nothing here replies to a conversation or starts
// anything: it only records the rating (feedback.ts), the same one the thumbs under a run give.
import { useCallback, useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { crewName, cx, plural, when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { CampState } from "../types/camp.ts";
import { w } from "../utils/words.ts";
import { Banner, Button, EmptyState, IconButton, Input, LinkButton, Plate, PlateBody, Toggle } from "../parts/parts.tsx";
// What only this page draws, out of the page's first stylesheet (styles/index.css says why).
import "../styles/rate.css";

export type UnratedRun = { expedition: string; thread: string; title: string; agent: string; time: string; task: string; reply: string };
type AutoRated = { expedition: string; title: string; task: string; rating: "up" | "down" | "skip"; why: string; by: "rules" | "model" };
type AutoResult = { rated: AutoRated[]; left: number };

// What Auto-rate would do, or did, in one line: "4 👍, 1 👎, 2 skipped; 3 left for you."
export function autoSummary(r: AutoResult): string {
  const n = (k: AutoRated["rating"]) => r.rated.filter((x) => x.rating === k).length;
  const parts = [n("up") && `${n("up")} good`, n("down") && `${n("down")} bad`, n("skip") && `${n("skip")} skipped`].filter(Boolean);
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
      const r = await sendOnce<AutoResult>("/api/unrated/auto", preview ? { preview } : { preview, leave: [...unticked] }, SAME_TWICE);
      if (preview) { setAuto({ preview: r }); setUnticked(new Set()); }
      else { setAuto({ done: `Auto-rated: ${autoSummary(r)}` }); await load(); }
    } catch (e) { setError(errorText(e)); }
    setAutoBusy(false);
  };

  return (
    <div className="feed pc-dock-feed proj-page rate-page">
      <header className="proj-head">
        <div>
          <h2>To rate</h2>
          <div className="meta">
            {runs === null ? "Reading what's still to rate…" : left === 0 ? "Nothing left to rate." : `${left} ${plural(left, w("expedition"), w("expeditions"))} from the last two weeks with no thumb yet, newest first.`}
            {" "}A thumb here is the same as one under the answer: it shapes how the {w("crew")} works from now on. Nothing is sent to the conversation.
          </div>
        </div>
        {left > 0 && !(auto && "preview" in auto) && (
          <Button disabled={autoBusy} title="Plain rules skip the stopped and failed runs; the small model reviews the rest, and what it isn't sure of stays for you. You see what it would do first."
            onClick={() => void runAuto(true)}>{autoBusy ? "Reviewing…" : "Auto-rate…"}</Button>
        )}
      </header>
      {auto && "preview" in auto && (
        <div className="rate-auto" role="status">
          <span>Auto-rate would give {autoSummary(auto.preview)}</span>
          {auto.preview.rated.length > 0 && <Button disabled={autoBusy} onClick={() => void runAuto(false)}>Do it</Button>}
          <LinkButton icon={false} disabled={autoBusy} onClick={() => setAuto(null)}>Cancel</LinkButton>
          {/* The thumbs-down and skips, each with its reason, to look over before Do it: untick one to leave it for you. */}
          {auto.preview.rated.some((x) => x.rating !== "up") && (
            <ul className="rate-auto-list">
              {auto.preview.rated.filter((x) => x.rating !== "up").map((x) => (
                <li key={x.expedition}>
                  <Toggle checked={!unticked.has(x.expedition)} disabled={autoBusy}
                    onChange={(e) => setUnticked((u) => { const n = new Set(u); if (e.target.checked) n.delete(x.expedition); else n.add(x.expedition); return n; })}
                    label={<>{x.rating === "down" ? "Bad" : "Skip"} <b>{x.title || x.task}</b>: {x.why}</>} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {auto && "done" in auto && <div className="rate-auto" role="status"><span>{auto.done}</span></div>}
      {error && <Banner tone="bad" title={error} />}
      {runs !== null && left === 0 && !error && <EmptyState quiet title="All caught up." />}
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
    <article className="rate-item" aria-label={run.title || run.task}>
      <Plate title={run.title || "Untitled conversation"} no={`${crewName(run.agent)} · ${when(run.time)}`}
        action={onOpenConversation && <Button small title="Open the conversation this run is in" onClick={() => onOpenConversation(run.thread)}>Open</Button>}
        foot={<>
          <Input type="text" value={note} aria-label="Note (optional)" placeholder="A note, if it needs one (optional)" maxLength={2000}
            onChange={(e) => setNote(e.target.value)} />
          <IconButton icon="up" label="Good answer" title="Good: more like this" disabled={busy} onClick={() => void rate("up")} />
          <IconButton icon="down" label="Not what I wanted" disabled={busy} onClick={() => void rate("down")} />
          <LinkButton icon={false} title="Neither good nor bad: take it off the list without a thumb" disabled={busy} onClick={() => void skip()}>Skip</LinkButton>
        </>}>
        <PlateBody>
          <div className="rate-ask">{run.task}</div>
          <div className={cx("rate-reply", long && !full && "clipped")}>
            {run.reply.trim() ? <Markdown text={run.reply} /> : <span className="pc-meta">No answer was written.</span>}
          </div>
          {long && <LinkButton icon={false} className="rate-more" onClick={() => setFull((f) => !f)}>{full ? "Show less" : "Show all of it"}</LinkButton>}
          {error && <Banner tone="bad" title={error} />}
        </PlateBody>
      </Plate>
    </article>
  );
}
