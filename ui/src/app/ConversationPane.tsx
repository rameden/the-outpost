// The middle of the page while it shows a conversation (or a new one, or All runs): its heading with
// what it belongs to, where its branch stands, and its thread (or its figures, on Status).

import { Suspense, useCallback, useRef, useState } from "react";
import { Button, Segmented, Tag } from "../parts/parts.tsx";
import { complain } from "../components/StatusLine.tsx";
import type { Past, View } from "../feed/conversation.ts";
import { Feed } from "../feed/Feed.tsx";
import { WorkStrip, type Place } from "../feed/NextStep.tsx";
import { SlackPost } from "../feed/context/SlackPost.tsx";
import type { FeedStore } from "../feed/store.ts";
import { api, errorText } from "../services/api.service.ts";
import { lazyView } from "../services/build.service.ts";
import { showTicket } from "../stores/tickets.store.ts";
import type { CampState, Conversation, History as HistoryData, Project, SlackLinked, SlackRef } from "../types/camp.ts";
import { handleOf, leadName } from "../utils/format.ts";
import { TRACKERS, type TicketAt } from "../utils/tracker.ts";
import { w, a as an } from "../utils/words.ts";

// A conversation's linked Slack threads, as chips: fetched when one that has any is opened.
// A conversation's Status tab: fetched when it's first opened (it asks the outpost for its figures then anyway).
const ThreadStatus = lazyView(() => import("../feed/ThreadStatus.tsx").then((m) => ({ default: m.ThreadStatus })));
const SlackLinks = lazyView(() => import("../components/SlackLinks.tsx").then((m) => ({ default: m.SlackLinks })));
// The dialog that posts a reply to one of them, as you: fetched when it's first opened.
const SlackPostDialog = lazyView(() => import("../components/SlackPost.tsx").then((m) => ({ default: m.SlackPost })));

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
  showStatus: boolean; // its figures in place of its thread
  onStatus: (conversation: string | null) => void; // null: back to its log
  worktrees: Place[];
  mergedPaths: Set<string>;
  running: boolean; // the conversation has a run out right now
  stepLooks: number;
  stepChanged: () => void;
  onShowRepos: () => void;
  onReply: (expId: string, task: string) => void;
  onExample: (text: string) => void;
  onOpenTicket: (t: TicketAt) => void;
  onSlackBring: (ref: SlackRef) => void; // a linked Slack thread's new replies, into the message box
};

export function ConversationPane({ S, store, view, setView, patch, project, conversation, past, liveRun, showStatus, onStatus, worktrees, mergedPaths, running, stepLooks, stepChanged, onShowRepos, onReply, onExample, onOpenTicket, onSlackBring }: ConversationPaneProps) {
  // A reply being posted to a linked Slack thread: from a chip's menu (its thread, no text yet) or
  // from under an answer (that answer, and the dialog picks the thread when there are several).
  // posted: counts the replies posted, so the chips read their links afresh.
  const [posting, setPosting] = useState<{ conversation: string; text: string; thread?: SlackLinked; n: number } | null>(null);
  const opened = useRef(0); // each opening is a dialog of its own, so one opened while the last one's notice still shows starts clean
  const [posted, setPosted] = useState(0);
  const convId = conversation?.id, hasSlack = !!conversation?.slack?.length;
  const postAnswer = useCallback((text: string) => { if (convId) setPosting({ conversation: convId, text, n: ++opened.current }); }, [convId]);
  const postTo = useCallback((thread: SlackLinked) => { if (convId) setPosting({ conversation: convId, text: "", thread, n: ++opened.current }); }, [convId]);
  const afterPost = useCallback(() => setPosted((n) => n + 1), []);
  const donePosting = useCallback(() => setPosting(null), []);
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
          <Tag title={`Open the project ${project.name}`} onClick={() => setView({ kind: "project", id: project.id })}>{project.name}</Tag>
        )}
        {theirs && (S?.[theirs.tracker]?.connected
          ? <Tag title={`This conversation is working on ${theirs.key}, in ${TRACKERS[theirs.tracker].name}. Open it.`} onClick={() => onOpenTicket(theirs)}>{theirs.key}</Tag>
          : <Tag title={`This conversation is working on ${theirs.key}, in ${TRACKERS[theirs.tracker].name}`}>{theirs.key}</Tag>)}
        {conversation?.ticket && (
          <Tag title={`This conversation is working on ${conversation.ticket}. Open the ticket.`} onClick={() => showTicket(conversation.ticket!)}>{conversation.ticket}</Tag>
        )}
        {conversation && (conversation.slack?.length || conversation.via === "slack") && (
          <Suspense fallback={null}><SlackLinks key={conversation.id} conversation={conversation} onBring={onSlackBring} onPost={postTo} looks={posted} /></Suspense>
        )}
        {conversation?.suggest && suggested && (
          <span className="conv-suggest">It used {suggested.name}'s folder.
            <Button small variant="quiet" onClick={() => moveTo(conversation.id, suggested.id)}>Move it to {suggested.name}</Button>
          </span>
        )}
        {conversation && (
          <Segmented links label="What to show of this conversation" value={showStatus ? "status" : "log"}
            onChange={(v: "log" | "status") => onStatus(v === "status" ? conversation.id : null)}
            options={[
              { value: "log", label: <span title={`What was said and what the ${w("crew")} did`}>Log</span> },
              { value: "status", label: <span title="This conversation's cost, time, tokens and what fills its context">Status</span> },
            ]} />
        )}
      </div>
      {/* Where its branch stands and the next step: one strip, however many repositories it worked in
          (each repository's own is on its row in Files); none while it has nothing to step through. */}
      {conversation && (
        <WorkStrip conversation={conversation.id} worktrees={worktrees} prs={S?.prs ?? []} running={running} status={conversation.status}
          title={conversation.title} ticket={theirs?.key} lastRun={conversation.expeditions.at(-1)}
          refresh={stepLooks} onChanged={stepChanged} onShowRepos={onShowRepos} />
      )}
      {showStatus && conversation ? <Suspense fallback={null}><ThreadStatus thread={conversation.id} version={`${conversation.expeditions.length}:${conversation.status}`} /></Suspense> :
      <SlackPost.Provider value={hasSlack ? postAnswer : null}>
      <Feed key={S?.pack /* its cards are memoised: a new pack draws them again in its words */} store={store} onReply={onReply} onExample={onExample} view={view} past={past.items} reading={past} waiting={waiting} plain={plainPage} stopInBox={view.kind === "conversation" ? liveRun : undefined}
        project={project && project.id !== "general" ? project.id : undefined} merged={mergedPaths} />
      </SlackPost.Provider>}
      {posting && posting.conversation === convId && (
        <Suspense fallback={null}>
          <SlackPostDialog key={posting.n} conversation={posting.conversation} thread={posting.thread} from={posting.text}
            threads={conversation?.slack} onPosted={afterPost} onClose={donePosting} />
        </Suspense>
      )}
    </>
  );
}
