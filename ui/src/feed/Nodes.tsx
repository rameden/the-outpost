// What a run or a quest holds, drawn item by item: the crew's messages and tool calls, the quests
// sent out, the plan, approvals, files and notices. A run and a quest draw their own items with
// Nodes, so the tree goes as deep as the quests do. That's why the run's card and the quest's block
// are in this file too: each draws the other, and in files of their own they'd import in a circle.

import { memo, useCallback, useContext, useState, type ReactNode } from "react";
import { errorText, refused, statusOf } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { say } from "../services/bus.service.ts";
import { AttachmentChip } from "../components/AttachmentChip.tsx";
import { autoName, clock, crewName, cx, handlesNow, leadName, nameNow, plural, shortModel, shown, spaced } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { ReadAloud } from "../components/ReadAloud.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { CopyButton } from "../components/CopyButton.tsx";
import { complain } from "../components/StatusLine.tsx";
import { w, wordsNow } from "../utils/words.ts";
import { Bubble, Button, IconButton, LinkButton, Notice, Pill, QuestTag, SendButton, Tag, ToolLine } from "../parts/parts.tsx";
import { AskCard } from "./AskCard.tsx";
import { FileCard } from "./FileCard.tsx";
import { Changes } from "./Changes.tsx";
import { WorkspaceBox } from "./Workspaces.tsx";
import { AsideButton } from "./Aside.tsx";
import { AskOnSide, SideNotes } from "./Side.tsx";
import { WalkButtons, WalkCards } from "../walkthrough/InFeed.tsx";
import { ForkButton } from "./Fork.tsx";
import { PlanList } from "./PlanList.tsx";
import { ProcChips } from "./ProcChips.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { StopInBox } from "./context/StopInBox.tsx";
import { Restyled } from "./context/Restyled.tsx";
import { AdhdBadge, useAdhdVersion } from "./AdhdVersion.tsx";
import { useEditAsk } from "./hooks/useEditAsk.tsx";
import { SlackPost } from "./context/SlackPost.tsx";
import { useFeedback } from "./hooks/useFeedback.tsx";
import { useEvalForm } from "./hooks/useEvalForm.tsx";
import type { ExpNode, FeedNode, NextStepOffer, QuestNode, QuestTree } from "./reducer.ts";
import { ChoicesCard } from "./ChoicesCard.tsx";
import { Log } from "./log/Log.tsx";
import { crewOf, said } from "./said.tsx";
import { LogRow } from "./log/LogRow.tsx";

export type OnReply = (expId: string, task: string) => void;

// Each item is drawn on its own: one that can't be (a reply the page fails to lay out) leaves a
// line saying so, and everything around it stays.
// The items are read as a log (log/Log.tsx): quests and stretches of behind-the-scenes work are
// its rows, and whatever the log has no form of its own for comes back to NodeView. A row is shut
// until you open it, and an open one keeps to its last few calls, with a line that opens the rest.
// live: the run or quest these are in is still going, so the newest stretch says what it's doing right now.
// Drawn again only when the items change, and then only the items that did: an item that hasn't
// changed is the same object (reducer.ts), and `view` is the same function from one draw to the next.
export const Nodes = memo(function Nodes({ nodes, onReply, live }: { nodes: FeedNode[]; onReply: OnReply; live?: boolean }) {
  return <Log nodes={nodes} live={live} view={useView(onReply)} />;
});
const useView = (onReply: OnReply) => useCallback((n: FeedNode) => <NodeView node={n} onReply={onReply} />, [onReply]);

// A message: what a crew member said. The run's answer may be shown in another version instead:
// its ADHD one, or the regular one of an answer written ADHD-style (AdhdVersion.tsx).
function MsgView({ node }: { node: Extract<FeedNode, { kind: "msg" }> }) {
  const restyled = useContext(Restyled);
  const mine = restyled?.id === node.id;
  const other = mine && !node.streaming ? restyled.text : null;
  const adhd = mine && restyled.adhd;
  return said(node, { text: other, aside: adhd && <AdhdBadge rewritten={other !== null} /> });
}

const NodeView = memo(function NodeView({ node, onReply }: { node: FeedNode; onReply: OnReply }) {
  switch (node.kind) {
    case "exp": return <ExpeditionCard exp={node} onReply={onReply} />;
    case "quest": return <QuestCard quest={node} onReply={onReply} />;
    case "ask": return <AskCard ask={node} />;
    case "plan": return <PlanList plan={node} />;
    case "msg": return <MsgView node={node} />;
    case "tool": return <ToolLine tool={node.tool} input={node.input} crew={crewOf(node.who).crew} />;
    case "file": return <FileCard file={node} />;
    case "notice": return <Notice>{shown(node.kept ?? node.text)}</Notice>;
    case "route": return (
      <Notice kind="route" title={`${autoName(node.choice)}: ${node.reason}`}>
        {nameNow(node.who)} {node.switched ? "switched to" : "is on"} <b>{shortModel(node.model)}{node.effort ? ` · ${node.effort}` : ""}</b> ({autoName(node.choice)}). {node.reason}
      </Notice>
    );
    case "sys": return <Notice kind="sys">{shown(node.text)}</Notice>;
    case "steer": return <Bubble from="you" meta="You, while it was working">{node.text}</Bubble>;
  }
});

// A quest in a run: one row of the log (log/LogRow.tsx) that says who was sent, what for, which
// step of the plan, where it works and how it stands, and opens to everything it did (drawn with
// Nodes, so its own quests nest inside it).

// Where a quest works when others change the same repository at once, and what became of it.
const TREE_SAYS = { working: "own worktree", merged: "merged back", kept: "kept on branch", unchanged: "no changes" } as const;
// The Tag's dot: how it stands, beside the words that say so. One that changed nothing has none.
const TREE_DOT = { working: "var(--accent)", merged: "var(--good)", kept: "var(--bad)", unchanged: undefined } as const;
// With one repository the chip names the branch; with several they all share it, so each names its repository.
function TreeChip({ tree, several }: { tree: QuestTree; several: boolean }) {
  const title = tree.state === "working" ? `Working in its own worktree of links/${tree.link}, on the branch ${tree.branch}`
    : tree.state === "merged" ? `Its changes to links/${tree.link} are merged back into the folder${tree.files ? ` (${tree.files} file${tree.files === 1 ? "" : "s"})` : ""}. The worktree and branch are gone.`
    : tree.state === "kept" ? `Not merged into links/${tree.link}: ${tree.reason ?? "see the note below"}. Its changes are on the branch ${tree.branch}.`
    : `It changed nothing in links/${tree.link}. The worktree and branch are gone.`;
  return <Tag color={TREE_DOT[tree.state]} title={title}><code>{several || tree.state === "merged" || tree.state === "unchanged" ? `links/${tree.link}` : tree.branch}</code> {TREE_SAYS[tree.state]}</Tag>;
}

// Its background processes are part of what it did, shown with their Output and Stop when the row
// is open. Under every closed row they were boxes of commands between the steps; the row says how
// many are still going and how many are over, so one left running isn't out of mind.
const procsWord = (n: number) => (n === 1 ? "process" : "processes");
function QuestCard({ quest, onReply }: { quest: QuestNode; onReply: OnReply }) {
  const going = quest.procs?.filter((p) => p.state !== "exited").length ?? 0;
  const over = (quest.procs?.length ?? 0) - going;
  const view = useView(onReply);
  return (
    <LogRow quest={quest}
      trees={<>
        {quest.trees?.map((t) => <TreeChip key={t.link} tree={t} several={quest.trees!.length > 1} />)}
        {going > 0 && <QuestTag going title={`${going === 1 ? "A background process it started is" : `${going} background processes it started are`} still going. Open the row for ${going === 1 ? "its" : "their"} output, or to stop ${going === 1 ? "it" : "them"}.`}>{going} {procsWord(going)} running</QuestTag>}
        {over > 0 && <QuestTag title={`${over === 1 ? "A background process it started has" : `${over} background processes it started have`} ended. Open the row for ${over === 1 ? "its" : "their"} output.`}>{over} ended {procsWord(over)}</QuestTag>}
      </>}
      procs={quest.procs && quest.procs.length > 0 && <ProcChips procs={quest.procs} />} view={view} />
  );
}

// One run in the feed: what you asked (a message on the right) and the crew's answer under it,
// with its footer once it's done (feedback, changes, asides, note, copy, read aloud, fork, reply)
// and, while it runs, its own Stop when the message box doesn't have it.

// Your side of the exchange: what you asked, set as a message. It's formatted the way the message
// box showed it as you typed (code, bold, lists), and a very long one (a ticket's brief, say) is
// folded until you ask for the rest. In the bubble's foot, as the Bubble card has it: when, and what kind of
// request it was if that isn't plain. Under it, Edit.
const LONG_ASK = { chars: 900, lines: 14 };
function Ask({ exp }: { exp: ExpNode }) {
  const [whole, setWhole] = useState(false);
  const long = exp.task.length > LONG_ASK.chars || exp.task.split("\n").length > LONG_ASK.lines;
  return (
    <div className="exp-ask">
      {exp.attachments.length > 0 && <div className="exp-atts">{exp.attachments.map((a, i) => <AttachmentChip key={i} a={a} big />)}</div>}
      <div className="ask-bubble">
        <Bubble from="you" meta={<>
          {exp.source === "job" && <span title="Sent by a scheduled job, not typed just now">Scheduled job · {exp.job} · </span>}
          {exp.followUp && <span title="Carries the earlier conversation"><Icon name="reply" /> Follow-up · </span>}
          {/* How long the answer took lives here, on hover, not under the answer. */}
          <time title={exp.end ? `Answered in ${took(exp.end.seconds)}` : undefined}>{clock(exp.time)}</time>
        </>}>
          {/* Still the run's heading, so it can be found and jumped to like one. */}
          <div className={cx("ask-text", long && !whole && "folded")} role="heading" aria-level={3}><Markdown text={handlesNow(exp.task)} /></div>
        </Bubble>
      </div>
      {long && <LinkButton icon={false} aria-expanded={whole} onClick={() => setWhole((v) => !v)}>{whole ? "Show less" : "Show all of it"}</LinkButton>}
      <EditAsk exp={exp} />
    </div>
  );
}

// In a conversation, a message you sent can be changed and sent again (hooks/useEditAsk.tsx). On its
// own, so that a run starting or ending, which takes every Edit away or gives it back, draws the
// buttons again and not the messages.
function EditAsk({ exp }: { exp: ExpNode }) {
  const edit = useEditAsk(exp);
  return <>
    {edit.editor}
    {edit.button && <div className="ask-meta">{edit.button}</div>}
  </>;
}

const took = (s: number) => s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;

// While an expedition runs, its Stop is the message box's button. A run whose Stop isn't there (one
// in All runs, or an earlier run still going beside the newest) gets a small one under its corner.
// The next step the reply offered, sent with one press: straight to whoever it's for, briefed as
// it was written, with no turn of the lead's to read the yes first (nextstep.service.ts). Gone once
// sent, or once the conversation has moved on (the server says so if the page hadn't caught up).
// passedOn: the offer is a crew member's you wrote to yourself, who said the request was a
// teammate's: the button puts the same request to that teammate, in this conversation.
function NextStepButton({ next, passedOn }: { next: NextStepOffer; passedOn?: boolean }) {
  const [state, setState] = useState<"idle" | "sending" | "gone">("idle");
  if (state === "gone") return null;
  async function send() {
    setState("sending");
    try { await sendOnce("/api/send", { next: next.id }, CAMP_SAYS); setState("gone"); }
    catch (e) {
      // Only the camp's refusal says it's gone (it was sent already, or the conversation has moved
      // on). With no answer it may not have been taken: the button stays, and pressing it again is
      // the same attempt, so it isn't sent twice.
      setState(refused(e) ? "gone" : "idle");
      complain(errorText(e));
    }
  }
  return (
    <Button small variant="primary" disabled={state === "sending"} onClick={send}
      title={passedOn ? `Send the same request to ${crewName(next.who)}, who steps into this conversation to answer it`
        : `Send this to ${crewName(next.who)} as offered, without another turn of the ${leadName()}'s`}>
      {state === "sending" ? "Sending…" : next.label}
    </Button>
  );
}

// A scheduled job has nobody to talk to, and says so. Whether the message box has this run's Stop is
// read here and not in the card, so that a run starting doesn't draw every card in the conversation.
function RunFoot({ expId, stop, job }: { expId: string; stop: ReactNode; job: boolean }) {
  if (useContext(StopInBox) === expId) return null;
  return <div className="run-stop">{job && <span className="steer-note">A scheduled job is running.</span>}{stop}</div>;
}

// Under an answer in a conversation with a linked Slack thread: the dialog that posts it there, as
// you, opens with the answer in it. Read here and not in the card, so linking a thread doesn't
// draw every card in the conversation.
function PostToSlack({ text }: { text: string }) {
  const post = useContext(SlackPost);
  if (!post) return null;
  return <IconButton icon="at" label="Post to Slack" title="Post this answer to a Slack thread linked to this conversation, as you. You see and can change the text first." onClick={() => post(text)} />;
}

function ExpeditionCard({ exp, onReply }: { exp: ExpNode; onReply: OnReply }) {
  const [stop, setStop] = useState<"idle" | "stopping" | "gone">("idle");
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
    try { await sendOnce("/api/stop", { id: exp.expId }, CAMP_SAYS); }
    catch (e) {
      // 409: there was nothing left to stop, so it has finished and its ending is on the way. Any
      // other failure and Stop comes back: turned down, it's still running; with no answer, it may
      // have stopped all the same, and the run's own ending says so if it did.
      if (statusOf(e) === 409) setStop("gone");
      else {
        setStop("idle");
        complain(statusOf(e) !== undefined ? `That didn't stop it: ${errorText(e)}` : `No answer came back to Stop (${errorText(e)}), so it may or may not have stopped. If it's still working in a moment, stop it again.`);
      }
    }
  }

  // Cut off, stopped, failed, or out of turns: start again from what it had done.
  async function resume() {
    setResuming(true);
    try { await sendOnce("/api/send", { resume: exp.expId }, CAMP_SAYS); } catch (e) { setResuming(false); complain(errorText(e)); }
  }

  // The next step the reply offered: under the reply, and on its walkthrough's full-screen page.
  const step = ok && end?.next && <NextStepButton key={end.next.id} next={end.next} passedOn={exp.source === "direct"} />;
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
        {ok && end.choices && <ChoicesCard key={end.choices.id} expId={exp.expId} offer={end.choices} then={end.then} />}
        {end && (
          <footer className="exp-foot">
            {rated && feedback.thumbs}
            {rated && evalForm.button}
            {!ok && <Pill tone="bad">{spaced(end.status)}</Pill>}
            {step}
            {/* The branches it left commits on, each explained for whoever wants it, whatever step is offered.
                (A run from before they were listed has the one its Push or Open a PR was for.) */}
            {ok && exp.thread && <WalkButtons thread={exp.thread} after={exp.expId} of={end.toWalk ?? (end.next?.walk ? [end.next.walk] : [])} />}
            {/* Once: a run a later one has taken up has nothing left to resume (its own Resume is the later one's). */}
            {!ok && exp.source !== "job" && !exp.carriedOnBy && (
              <Button small variant="primary" title={`Start again from what this ${w("expedition")} had done, without redoing finished work`} disabled={resuming} onClick={resume}>Resume</Button>
            )}
            <span className="foot-actions">
              {end.changed > 0 && (
                <IconButton icon="diff" on={showChanges} aria-pressed={showChanges}
                  label={showChanges ? "Hide changes" : "View changes"} title={`${end.changed} ${plural(end.changed, "file")} changed`} onClick={() => setShowChanges((v) => !v)}>
                  {end.changed}
                </IconButton>
              )}
              {ok && exp.source !== "job" && (end.changed > 0 || end.workspaces.length > 0) && <AsideButton expId={exp.expId} kind="review" answeredBy={answeredBy} />}
              {ok && exp.source !== "job" && <AsideButton expId={exp.expId} kind="opinion" answeredBy={answeredBy} />}
              {reply && adhd.button}
              {reply && (
                <IconButton icon="note" label="Note" title="Keep this answer in a note: the one you have open, or a new one" onClick={() => say({ do: "note", text: answerText })} />
              )}
              {reply && <CopyButton text={answerText} label="Copy" title="Copy this answer, as Markdown" />}
              {reply && <PostToSlack text={answerText} />}
              {reply && answer?.kind === "msg" && <ReadAloud icon text={answerText} markdown what={exp.source === "job" ? `Job report · ${exp.job}` : `${nameNow(answer.who)}'s answer`} />}
              {exp.source !== "job" && <ForkButton expId={exp.expId} />}
              {exp.source !== "job" && (
                <IconButton icon="reply" label="Reply" title="Follow up, carrying this whole conversation over" onClick={() => onReply(exp.expId, exp.task)} />
              )}
            </span>
          </footer>
        )}
        {end && rated && feedback.below}
        {end && rated && evalForm.below}
      </div>
      {exp.thread && <WalkCards thread={exp.thread} after={exp.expId} step={step && { at: end?.next?.walk, button: step }} />}
      {exp.thread && <SideNotes thread={exp.thread} after={exp.expId} />}
      {!end && exp.thread && exp.source !== "job" && <AskOnSide thread={exp.thread} />}
      {!end && <RunFoot expId={exp.expId} job={exp.source === "job"} stop={stop !== "gone" && (
        <SendButton round stopping={stop === "stopping"} onStop={stopIt} words={wordsNow()} />
      )} />}
    </article>
  );
}
