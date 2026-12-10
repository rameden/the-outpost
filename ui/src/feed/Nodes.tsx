// What a run or a quest holds, drawn item by item: the crew's messages and tool calls, the quests
// sent out, the plan, approvals, files and notices. A run and a quest draw their own items with
// Nodes, so the tree goes as deep as the quests do. That's why the run's card and the quest's block
// are in this file too: each draws the other, and in files of their own they'd import in a circle.

import { memo, useContext, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { ItemBoundary } from "../components/ErrorBoundary.tsx";
import { AttachmentChip } from "../components/AttachmentChip.tsx";
import { autoName, cClass, clock, cx, emojiNow, handlesNow, nameNow, plural, shortModel, shown, spaced } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { CopyButton } from "../components/CopyButton.tsx";
import { complain } from "../components/StatusLine.tsx";
import { w } from "../utils/words.ts";
import { goingWord } from "../utils/seasonwords.ts";
import { useLook, useSeason } from "../stores/themes.store.ts";
import { AskCard } from "./AskCard.tsx";
import { FileCard } from "./FileCard.tsx";
import { Changes } from "./Changes.tsx";
import { WorkspaceBox } from "./Workspaces.tsx";
import { AsideButton } from "./Aside.tsx";
import { AskOnSide, SideNotes } from "./Side.tsx";
import { ForkButton } from "./Fork.tsx";
import { PlanList } from "./PlanList.tsx";
import { ProcChips } from "./ProcChips.tsx";
import { BrowsingRow, browsingOf } from "./BrowsingRow.tsx";
import { Detail } from "./context/Detail.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { StopInBox } from "./context/StopInBox.tsx";
import { Restyled } from "./context/Restyled.tsx";
import { AdhdBadge, useAdhdVersion } from "./AdhdVersion.tsx";
import { useEditAsk } from "./hooks/useEditAsk.tsx";
import { useFeedback } from "./hooks/useFeedback.tsx";
import { useEvalForm } from "./hooks/useEvalForm.tsx";
import { condense, summarize, type StepsNode } from "./condense.ts";
import type { ExpNode, FeedNode, QuestNode, QuestTree } from "./reducer.ts";
import { Log } from "./ledger/Log.tsx";
import { LogRow } from "./ledger/LogRow.tsx";

export type OnReply = (expId: string, task: string) => void;

// Each item is drawn on its own: one that can't be (a reply the page fails to lay out) leaves a
// line saying so, and everything around it stays.
// Condensed (the default) folds the behind-the-scenes lines into one per stretch (condense.ts);
// detailed shows every one (context/Detail.tsx). live: the run or quest these are in is still
// going, so the newest stretch says what it's doing right now.
export const Nodes = ({ nodes, onReply, live }: { nodes: FeedNode[]; onReply: OnReply; live?: boolean }) => {
  const detail = useContext(Detail);
  // The Ledger look reads the same items as a log (ledger/Log.tsx), and hands back to NodeView whatever it has no form of its own for.
  const { ledger } = useLook();
  if (ledger) return <Log nodes={nodes} live={live} view={(n) => <NodeView node={n} onReply={onReply} />} />;
  const shown = condense(nodes);
  if (detail === "detailed") {
    // Every line is shown; a stretch that ends on a page in the browser still gets its picture, under its last line.
    const rows = new Map<string, { id: string; tab: string; who: string; running: boolean }>();
    shown.forEach((s, i) => {
      const on = s.kind === "steps" ? browsingOf(s.nodes) : null;
      if (s.kind === "steps" && on) rows.set(s.nodes.at(-1)!.id, { id: s.id, ...on, running: !!live && i === shown.length - 1 });
    });
    return <>{nodes.flatMap((n) => {
      const on = rows.get(n.id);
      return [
        <ItemBoundary key={n.id}><NodeView node={n} onReply={onReply} /></ItemBoundary>,
        ...(on ? [<ItemBoundary key={`browsing-${on.id}`}><BrowsingRow tab={on.tab} who={on.who} running={on.running} /></ItemBoundary>] : []),
      ];
    })}</>;
  }
  return <>{shown.map((n, i) => (
    <ItemBoundary key={n.id}>
      {n.kind === "steps" ? <Steps steps={n} onReply={onReply} now={live && i === shown.length - 1} /> : <NodeView node={n} onReply={onReply} />}
    </ItemBoundary>
  ))}</>;
};

// A stretch of behind-the-scenes work as one line, which opens to every call in it.
const Steps = memo(function Steps({ steps, onReply, now }: { steps: StepsNode; onReply: OnReply; now?: boolean }) {
  const [open, setOpen] = useState(false);
  const sum = summarize(steps.nodes);
  const n = steps.nodes.length;
  const browsing = browsingOf(steps.nodes);
  return (
    <div className={cx("steps", open && "open", now && "now")}>
      <button type="button" className="steps-head" aria-expanded={open} title={open ? "Hide these steps" : "Show every step"} onClick={() => setOpen((o) => !o)}>
        <span className="steps-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
        <span className="steps-text">{sum.text}</span>
        {sum.allowed > 0 && <span className="steps-tag">{sum.allowed} approved</span>}
        {sum.declined > 0 && <span className="steps-tag bad">{sum.declined} declined</span>}
        <span className="steps-count">{n} {plural(n, "step")}{sum.who.length > 1 ? ` · ${sum.who.map(nameNow).join(", ")}` : ""}</span>
        {now && !open && sum.last && <code className="steps-last" title={sum.last}>{sum.last}</code>}
      </button>
      {open && <div className="steps-body">{steps.nodes.map((x) => <ItemBoundary key={x.id}><NodeView node={x} onReply={onReply} /></ItemBoundary>)}</div>}
      {browsing && <BrowsingRow tab={browsing.tab} who={browsing.who} running={!!now} />}
    </div>
  );
});

// A message: what a crew member said. The run's answer may be shown in another version instead:
// its ADHD one, or the regular one of an answer written ADHD-style (AdhdVersion.tsx).
function MsgView({ node }: { node: Extract<FeedNode, { kind: "msg" }> }) {
  const restyled = useContext(Restyled);
  const mine = restyled?.id === node.id;
  const other = mine && !node.streaming ? restyled.text : null;
  const adhd = mine && restyled.adhd;
  return (
    <div className={cx("msg", cClass(node.who))}>
      <div className="avatar" aria-hidden="true">{emojiNow(node.who, node.emoji)}</div>
      <div style={{ minWidth: 0 }}>
        <div className="msg-who">{nameNow(node.who)}{adhd && <AdhdBadge rewritten={other !== null} />}</div>
        {/* Text arriving as it's written is shown plain, then formatted once it's whole. */}
        {node.streaming ? <div className="md streaming">{node.text}</div> : <Markdown text={other ?? node.text} />}
      </div>
    </div>
  );
}

const NodeView = memo(function NodeView({ node, onReply }: { node: FeedNode; onReply: OnReply }) {
  switch (node.kind) {
    case "exp": return <ExpeditionCard exp={node} onReply={onReply} />;
    case "quest": return <QuestCard quest={node} onReply={onReply} />;
    case "ask": return <AskCard ask={node} />;
    case "plan": return <PlanList plan={node} />;
    case "msg": return <MsgView node={node} />;
    case "tool": return <div className={cx("tool", cClass(node.who))}><b>{node.tool}</b><code title={node.input}>{node.input}</code></div>;
    case "file": return <FileCard file={node} />;
    case "notice": return <div className="notice">{shown(node.kept ?? node.text)}</div>;
    case "route": return (
      <div className="notice route" title={`${autoName(node.choice)}: ${node.reason}`}>
        🧭 {nameNow(node.who)} {node.switched ? "switched to" : "is on"} <b>{shortModel(node.model)}{node.effort ? ` · ${node.effort}` : ""}</b> ({autoName(node.choice)}). {node.reason}
      </div>
    );
    case "sys": return <div className="sys">{shown(node.text)}</div>;
    case "steer": return <div className="steer-msg"><small>You, while it was working</small>{node.text}</div>;
  }
});

// A quest's own block in a run: who was sent, what for, which step of the plan, where it works,
// how it stands, and everything it did (drawn with Nodes, so its own quests nest inside it).

// Where a quest works when others change the same repository at once, and what became of it.
const TREE_SAYS = { working: "own worktree", merged: "merged back", kept: "kept on branch", unchanged: "no changes" } as const;
// With one repository the chip names the branch; with several they all share it, so each names its repository.
function TreeChip({ tree, several }: { tree: QuestTree; several: boolean }) {
  const title = tree.state === "working" ? `Working in its own worktree of links/${tree.link}, on the branch ${tree.branch}`
    : tree.state === "merged" ? `Its changes to links/${tree.link} are merged back into the folder${tree.files ? ` (${tree.files} file${tree.files === 1 ? "" : "s"})` : ""}. The worktree and branch are gone.`
    : tree.state === "kept" ? `Not merged into links/${tree.link}: ${tree.reason ?? "see the note below"}. Its changes are on the branch ${tree.branch}.`
    : `It changed nothing in links/${tree.link}. The worktree and branch are gone.`;
  return <span className={cx("quest-tree", tree.state)} title={title}><code>{several || tree.state === "merged" || tree.state === "unchanged" ? `links/${tree.link}` : tree.branch}</code> {TREE_SAYS[tree.state]}</span>;
}

function QuestCard({ quest, onReply }: { quest: QuestNode; onReply: OnReply }) {
  const ok = quest.status === "done";
  const season = useSeason();
  const { ledger } = useLook();
  // In the Ledger look a quest is a row of the log, which opens to the same items (ledger/LogRow.tsx).
  if (ledger) return (
    <LogRow quest={quest} trees={quest.trees?.map((t) => <TreeChip key={t.link} tree={t} several={quest.trees!.length > 1} />)} procs={quest.procs && <ProcChips procs={quest.procs} />}>
      <Nodes nodes={quest.nodes} onReply={onReply} live={quest.status === null} />
    </LogRow>
  );
  return (
    <section className={cx("quest", cClass(quest.who))} id={`quest-${quest.id}`}>
      <div className="quest-head">
        <span className="quest-who">{emojiNow(quest.who, quest.emoji)} {nameNow(quest.who)} {goingWord(season, ok ? "back" : "depart", `${quest.who}@${quest.started ?? quest.id}`)}</span>
        {quest.step && <span className="quest-step" title={`Step ${quest.step} of the plan`}>Step {quest.step}</span>}
        {quest.helper && <span className="quest-step" title={`Sent by another ${w("quest")} as its helper`}>Helper</span>}
        {quest.brief && <span className="quest-brief" title={quest.brief}>{quest.brief}</span>}
        {quest.trees?.map((t) => <TreeChip key={t.link} tree={t} several={quest.trees!.length > 1} />)}
        {quest.status === null ? <span className="pill live">On {w("quest")}</span> : <span className={cx("pill", ok ? "done" : "bad")}>{ok ? "Returned" : spaced(quest.status)}</span>}
      </div>
      {quest.procs && <ProcChips procs={quest.procs} />}
      <div className="quest-body"><Nodes nodes={quest.nodes} onReply={onReply} live={quest.status === null} /></div>
    </section>
  );
}

// One run in the feed: what you asked (a message on the right) and the crew's answer under it,
// with its footer once it's done (feedback, changes, asides, note, copy, read aloud, fork, reply)
// and, while it runs, its own Stop when the message box doesn't have it.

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

function ExpeditionCard({ exp, onReply }: { exp: ExpNode; onReply: OnReply }) {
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
  const reply = answer?.kind === "msg" && answer.text.trim() ? { id: answer.id, text: answer.text } : undefined;
  const adhd = useAdhdVersion(end ? reply : undefined, !!exp.adhd); // written ADHD-style: the other version is the regular one
  const restyled = adhd.shown ? { ...adhd.shown, adhd: !exp.adhd } : exp.adhd && reply ? { id: reply.id, text: null, adhd: true } : null;
  const answerText = adhd.shown?.text ?? reply?.text ?? ""; // what Note, Copy and Read aloud take: the version on screen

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
          {!end && exp.nodes.length === 0 ? <div className="exp-wait" role="status">{exp.source === "job" ? "Starting…" : "Reading your message…"}</div> : <RunOf.Provider value={exp}><Restyled.Provider value={restyled}><Nodes nodes={exp.nodes} onReply={onReply} live={!end} /></Restyled.Provider></RunOf.Provider>}
        </div>
        {exp.procs && <ProcChips procs={exp.procs} />}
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
              {reply && adhd.button}
              {reply && (
                <button type="button" className="icon-btn" aria-label="Note" title="Keep this answer in a note: the one you have open, or a new one" onClick={() => say({ do: "note", text: answerText })}><Icon name="note" /></button>
              )}
              {reply && <CopyButton text={answerText} label="Copy" title="Copy this answer, as Markdown" />}
              {reply && answer?.kind === "msg" && <ReadAloud icon text={answerText} markdown what={exp.source === "job" ? `Job report · ${exp.job}` : `${nameNow(answer.who)}'s answer`} />}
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
      {exp.thread && <SideNotes thread={exp.thread} after={exp.expId} />}
      {!end && exp.thread && exp.source !== "job" && <AskOnSide thread={exp.thread} />}
      {!end && !stopInBox && <RunFoot job={exp.source === "job"} stop={stop !== "gone" && (
        <button type="button" className="stop-btn" aria-label={stop === "stopping" ? "Stopping…" : "Stop"}
          title={stop === "stopping" ? "Stopping…" : `Stop this ${w("expedition")} and every ${w("quest")} in it`} disabled={stop === "stopping"} onClick={stopIt}>
          <Icon name="stop" />
        </button>
      )} />}
    </article>
  );
}
