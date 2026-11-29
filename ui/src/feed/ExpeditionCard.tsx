// One run in the feed: what you asked (a message on the right) and the crew's answer under it,
// with its footer once it's done (feedback, changes, asides, note, copy, read aloud, fork, reply)
// and, while it runs, its own Stop when the message box doesn't have it.

import { useContext, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { AttachmentChip } from "../components/AttachmentChip.tsx";
import { clock, cx, handlesNow, nameNow, plural, spaced } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { CopyButton } from "../components/CopyButton.tsx";
import { Changes } from "./Changes.tsx";
import { WorkspaceBox } from "./Workspaces.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { StopInBox } from "./context/StopInBox.tsx";
import { AsideButton } from "./Aside.tsx";
import { ForkButton } from "./Fork.tsx";
import { useEditAsk } from "./hooks/useEditAsk.tsx";
import { useFeedback } from "./hooks/useFeedback.tsx";
import { useEvalForm } from "./hooks/useEvalForm.tsx";
import type { ExpNode } from "./reducer.ts";
import { Nodes, type OnReply } from "./Nodes.tsx";
import { complain } from "../components/StatusLine.tsx";
import { w } from "../utils/words.ts";

// Your side of the exchange: what you asked, set as a message. It's formatted the way the message
// box showed it as you typed (code, bold, lists), and a very long one (a ticket's brief, say) is
// folded until you ask for the rest. Under it: when, and what kind of request it was if that isn't plain.
const LONG_ASK = { chars: 900, lines: 14 };
function Ask({ exp }: { exp: ExpNode }) {
  const [whole, setWhole] = useState(false);
  const long = exp.task.length > LONG_ASK.chars || exp.task.split("\n").length > LONG_ASK.lines;
  // In a conversation, a message you sent can be changed and sent again (hooks/useEditAsk.tsx).
  const edit = useEditAsk(exp);
  return (
    <div className="exp-ask">
      {exp.attachments.length > 0 && <div className="exp-atts">{exp.attachments.map((a, i) => <AttachmentChip key={i} a={a} big />)}</div>}
      {/* Still the run's heading, so it can be found and jumped to like one. */}
      <div className={cx("ask-bubble", long && !whole && "folded")} role="heading" aria-level={3}><Markdown text={handlesNow(exp.task)} /></div>
      {long && <button type="button" className="linkish" aria-expanded={whole} onClick={() => setWhole((v) => !v)}>{whole ? "Show less" : "Show all of it"}</button>}
      {edit.editor}
      <div className="ask-meta">
        {exp.source === "job" && <span title="Sent by a scheduled job, not typed just now">Scheduled job · {exp.job}</span>}
        {exp.followUp && <span title="Carries the earlier conversation"><Icon name="reply" /> Follow-up</span>}
        {edit.button}
        {/* How long the answer took lives here, on hover, not under the answer. */}
        <time title={exp.end ? `Answered in ${took(exp.end.seconds)}` : undefined}>{clock(exp.time)}</time>
      </div>
    </div>
  );
}

const took = (s: number) => s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;

// While an expedition runs, its Stop is the message box's button. A run whose Stop isn't there (one
// in All runs, or an earlier run still going beside the newest) gets a small one under its corner.
// A scheduled job has nobody to talk to, and says so.
function RunFoot({ stop, job }: { stop: ReactNode; job: boolean }) {
  return <div className="run-stop">{job && <span className="steer-note">A scheduled job is running.</span>}{stop}</div>;
}

export function ExpeditionCard({ exp, onReply }: { exp: ExpNode; onReply: OnReply }) {
  const [stop, setStop] = useState<"idle" | "stopping" | "gone">("idle");
  const stopInBox = useContext(StopInBox) === exp.expId;
  const [showChanges, setShowChanges] = useState(false);
  const [resuming, setResuming] = useState(false);
  const end = exp.end;
  const ok = end?.status === "done";
  const answeredBy = exp.source === "direct" ? exp.task.match(/^@(\w+)/)?.[1] : undefined; // a direct chat's own crew member
  // The answer itself: the last thing said at the top of the run (after the quests and the tool calls).
  const answer = exp.nodes.findLast((n) => n.kind === "msg");
  const rated = exp.source !== "job"; // a scheduled job has nobody to rate it
  const feedback = useFeedback(exp.expId, exp.feedback);
  const evalForm = useEvalForm(exp.expId, feedback.given);

  // Stop just this expedition (its id goes along), leaving the others running.
  async function stopIt() {
    setStop("stopping");
    try { await api("/api/stop", { id: exp.expId }); } catch { setStop("gone"); } // already finished
  }

  // Cut off, stopped, failed, or out of turns: start again from what it had done.
  async function resume() {
    setResuming(true);
    try { await api("/api/send", { resume: exp.expId }); } catch (e) { setResuming(false); complain(errorText(e)); }
  }

  return (
    <article className="exp" data-id={exp.expId}>
      <Ask exp={exp} />
      <div className="exp-reply">
        <div className="exp-body">
          {/* Nothing back yet: say so, so the answer's place isn't an empty box. */}
          {!end && exp.nodes.length === 0 ? <div className="exp-wait" role="status">{exp.source === "job" ? "Starting…" : "Reading your message…"}</div> : <RunOf.Provider value={exp}><Nodes nodes={exp.nodes} onReply={onReply} live={!end} /></RunOf.Provider>}
        </div>
        {end && showChanges && <Changes expId={exp.expId} />}
        {end && end.workspaces.length > 0 && <WorkspaceBox workspaces={end.workspaces} task={exp.task} expId={exp.expId} />}
        {end && (
          <footer className="exp-foot">
            {rated && feedback.thumbs}
            {rated && evalForm.button}
            {!ok && <span className={cx("pill", "bad")}>{spaced(end.status)}</span>}
            {!ok && exp.source !== "job" && (
              <button type="button" className="btn small primary" title={`Start again from what this ${w("expedition")} had done, without redoing finished work`} disabled={resuming} onClick={resume}>Resume</button>
            )}
            <span className="foot-actions">
              {end.changed > 0 && (
                <button type="button" className={cx("icon-btn", "foot-changes", showChanges && "on")} aria-pressed={showChanges}
                  aria-label={showChanges ? "Hide changes" : "View changes"} title={`${end.changed} ${plural(end.changed, "file")} changed`} onClick={() => setShowChanges((v) => !v)}>
                  <Icon name="diff" /><span>{end.changed}</span>
                </button>
              )}
              {ok && exp.source !== "job" && (end.changed > 0 || end.workspaces.length > 0) && <AsideButton expId={exp.expId} kind="review" answeredBy={answeredBy} />}
              {ok && exp.source !== "job" && <AsideButton expId={exp.expId} kind="opinion" answeredBy={answeredBy} />}
              {answer?.kind === "msg" && answer.text.trim() && (
                <button type="button" className="icon-btn" aria-label="Note" title="Keep this answer in a note: the one you have open, or a new one" onClick={() => say({ do: "note", text: answer.text })}><Icon name="note" /></button>
              )}
              {answer?.kind === "msg" && answer.text.trim() && <CopyButton text={answer.text} label="Copy" title="Copy this answer, as Markdown" />}
              {answer?.kind === "msg" && answer.text.trim() && <ReadAloud icon text={answer.text} markdown what={exp.source === "job" ? `Job report · ${exp.job}` : `${nameNow(answer.who)}'s answer`} />}
              {exp.source !== "job" && <ForkButton expId={exp.expId} />}
              {exp.source !== "job" && (
                <button type="button" className="icon-btn" aria-label="Reply" title="Follow up, carrying this whole conversation over" onClick={() => onReply(exp.expId, exp.task)}><Icon name="reply" /></button>
              )}
            </span>
          </footer>
        )}
        {end && rated && feedback.below}
        {end && rated && evalForm.below}
      </div>
      {!end && !stopInBox && <RunFoot job={exp.source === "job"} stop={stop !== "gone" && (
        <button type="button" className="stop-btn" aria-label={stop === "stopping" ? "Stopping…" : "Stop"}
          title={stop === "stopping" ? "Stopping…" : `Stop this ${w("expedition")} and every ${w("quest")} in it`} disabled={stop === "stopping"} onClick={stopIt}>
          <Icon name="stop" />
        </button>
      )} />}
    </article>
  );
}
