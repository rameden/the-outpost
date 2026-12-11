// The middle of the page while it shows a conversation (or a new one, or All runs): its heading with
// what it belongs to, where its branch stands, and its thread (or its figures, on Status).

import { useCallback } from "react";
import { complain } from "../components/StatusLine.tsx";
import type { FeedDetail } from "../feed/condense.ts";
import type { Past, View } from "../feed/conversation.ts";
import { Feed } from "../feed/Feed.tsx";
import { WorkStrip, type Place } from "../feed/NextStep.tsx";
import type { FeedStore } from "../feed/store.ts";
import { ThreadStatus } from "../feed/ThreadStatus.tsx";
import { api, errorText } from "../services/api.service.ts";
import { showTicket } from "../stores/tickets.store.ts";
import type { CampState, Conversation, History as HistoryData, Project } from "../types/camp.ts";
import { handleOf, leadName } from "../utils/format.ts";
import { TRACKERS, type TicketAt } from "../utils/tracker.ts";
import { w, a as an } from "../utils/words.ts";

export type ConversationPaneProps = {
  S: CampState | null;
  store: FeedStore;
  view: View;
  setView: (v: View) => void;
  patch: (fn: (s: CampState) => CampState) => void;
  project: Project | undefined;
  conversation: Conversation | undefined;
  past: Past; // its earlier runs, read back from history, and how that read is going
  liveRun: string | undefined;
  detail: FeedDetail;
  setDetail: (d: FeedDetail) => void;
  showStatus: boolean; // its figures in place of its thread
  onStatus: (conversation: string) => void;
  worktrees: Place[];
  mergedPaths: Set<string>;
  running: boolean; // the conversation has a run out right now
  stepLooks: number;
  stepChanged: () => void;
  onShowRepos: () => void;
  onReply: (expId: string, task: string) => void;
  onExample: (text: string) => void;
  onOpenTicket: (t: TicketAt) => void;
};

export function ConversationPane({ S, store, view, setView, patch, project, conversation, past, liveRun, detail, setDetail, showStatus, onStatus, worktrees, mergedPaths, running, stepLooks, stepChanged, onShowRepos, onReply, onExample, onOpenTicket }: ConversationPaneProps) {
  // The ticket it's working on in Jira or Linear, if it was started from one.
  const theirs: TicketAt | null = conversation?.jira ? { key: conversation.jira, tracker: "jira" } : conversation?.linear ? { key: conversation.linear, tracker: "linear" } : null;
  const heading = view.kind === "all" ? "All runs" : view.kind === "new" ? "New conversation" : conversation?.title ?? "Conversation";
  const waiting = view.kind === "conversation" && S && !conversation ? "This one is waiting its turn. It shows up here when it starts."
    : view.kind === "new" && project && view.project && project.id !== "general" ? `It will be filed under ${project.name}. Ask the ${leadName()} for something, or @ ${an("crew")} member directly.`
    : view.kind === "new" ? `Outside a project this is a plain chat: what you ask goes straight to the model named beside the message box, with nobody from the ${w("crew")} involved. To put the ${w("crew")} on it, start your message with @ (for example @${handleOf({ id: "quartermaster", name: leadName() })}), or work in a project.`
    : undefined;
  // What a blank page offers to start from: a plain question outside a project, crew work inside one.
  const plainPage = view.kind === "new" && !(project && view.project && project.id !== "general");
  // A conversation in General that used one project's folder: offer to file it there.
  const suggested = conversation?.suggest ? S?.history.projects.find((p) => p.id === conversation.suggest) : undefined;
  const moveTo = useCallback(async (id: string, to: string) => {
    try {
      const r = await api<{ history: HistoryData }>("/api/history", { action: "conversation.move", id, project: to });
      patch((s) => ({ ...s, history: r.history }));
    } catch (e) { complain(errorText(e)); }
  }, [patch]);

  return (
    <>
      <div className="conv-head">
        <h2>{heading}</h2>
        {project && project.id !== "general" && (
          <button type="button" className="pill pill-link" title={`Open the project ${project.name}`} onClick={() => setView({ kind: "project", id: project.id })}>{project.name}</button>
        )}
        {theirs && (S?.[theirs.tracker]?.connected
          ? <button type="button" className="pill pill-link jira-key" title={`This conversation is working on ${theirs.key}, in ${TRACKERS[theirs.tracker].name}. Open it.`} onClick={() => onOpenTicket(theirs)}>{theirs.key}</button>
          : <span className="pill jira-key" title={`This conversation is working on ${theirs.key}, in ${TRACKERS[theirs.tracker].name}`}>{theirs.key}</span>)}
        {conversation?.ticket && (
          <button type="button" className="pill pill-link jira-key" title={`This conversation is working on ${conversation.ticket}. Open the ticket.`} onClick={() => showTicket(conversation.ticket!)}>{conversation.ticket}</button>
        )}
        {conversation && (
          <span className="detail-switch" role="group" aria-label="How much of the work to show">
            <button type="button" aria-pressed={!showStatus && detail === "condensed"} title="Fold tool calls and answered commands into one line each" onClick={() => setDetail("condensed")}>Condensed</button>
            <button type="button" aria-pressed={!showStatus && detail === "detailed"} title="Show every tool call, command and approval" onClick={() => setDetail("detailed")}>Detailed</button>
            <button type="button" aria-pressed={showStatus} title="This conversation's cost, time, tokens and what fills its context" onClick={() => onStatus(conversation.id)}>Status</button>
          </span>
        )}
        {conversation?.suggest && suggested && (
          <span className="conv-suggest">It used {suggested.name}'s folder.
            <button type="button" className="linkish" onClick={() => moveTo(conversation.id, suggested.id)}>Move it to {suggested.name}</button>
          </span>
        )}
      </div>
      {/* Where its branch stands and the next step: one strip, however many repositories it worked in
          (each repository's own is on its row in Files); none while it has nothing to step through. */}
      {conversation && (
        <WorkStrip worktrees={worktrees} prs={S?.prs ?? []} running={running} status={conversation.status}
          title={conversation.title} ticket={theirs?.key} lastRun={conversation.expeditions.at(-1)}
          refresh={stepLooks} onChanged={stepChanged} onShowRepos={onShowRepos} />
      )}
      {showStatus && conversation ? <ThreadStatus thread={conversation.id} version={`${conversation.expeditions.length}:${conversation.status}`} /> :
      <Feed key={S?.pack /* its cards are memoised: a new pack draws them again in its words */} store={store} onReply={onReply} onExample={onExample} view={view} past={past.items} reading={past} waiting={waiting} plain={plainPage} stopInBox={view.kind === "conversation" ? liveRun : undefined} detail={detail}
        project={project && project.id !== "general" ? project.id : undefined} merged={mergedPaths} />}
    </>
  );
}
