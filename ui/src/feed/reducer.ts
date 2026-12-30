// The live feed, as a pure function of the camp's events: (feed so far, next event) → feed.
//
// Several expeditions run at once, so nothing here assumes "the current one". Each event names
// its expedition (expeditionId) and, inside it, its quest (questId), and lands in that card.
// The same events also say what each crew member is doing, and which approvals are waiting.
//
// It never changes the state it's given, so React can skip every card an event didn't touch.

import type { AskKind, Attached, CampEvent, EventOf, JiraWrite, Workspaces } from "../types/camp.ts";
import { choicesThen, type ChoicesOffer, type ChoicesThen } from "../../../src/shared/choices.ts";
import { askOutcome, heldAnswer } from "./asks.ts";
import { askEnd, type AskEnd } from "../../../src/shared/askend.ts";
import { endedInRepo, readsPullRequest } from "../../../src/shared/inrepo.ts";

import { w, atCamp } from "../utils/words.ts";
import { leadName, shown } from "../utils/format.ts";
export type CrewStatus = { status: "idle" | "active" | "waiting"; line: string };

export type MsgNode = { kind: "msg"; id: string; who: string; emoji: string; text: string; streaming: boolean };
// time: when the call was made (absent on an event kept without one).
// tab: a browser_* call's tab in the outpost's browser, when the server said which (BrowsingRow shows it).
export type ToolNode = { kind: "tool"; id: string; who: string; tool: string; input: string; time?: string; tab?: string };
// A file the crew wrote whole: a card that opens it. It takes the place of the write_file line it came from.
export type FileNode = { kind: "file"; id: string; who: string; path: string; change: "created" | "updated"; bytes: number };
// kept: the notice as the camp wrote it, with {tokens} for the pack's words (the feed shows it with
// shown(), so it reads in whichever pack is on); text: the same filled in once, for anything that
// reads it as it is (Orbit).
// opens: the line its run opens with, kept first in the run (placeOpening).
export type NoticeNode = { kind: "notice"; id: string; text: string; kept?: string; opens?: true };
// Auto chose a model for a crew member, or switched part-way: which, under what preference, and why.
export type RouteNode = { kind: "route"; id: string; who: string; model: string; effort?: string; choice: string; reason: string; switched: boolean; time?: string };
// The camp once began a notice with an emoji ("🗺️ One step…"); conversations kept from then still have them,
// so one at the front is dropped here and every notice reads the same, old or new.
const LEAD_MARK = /^\p{Extended_Pictographic}\uFE0F?\s+/u;
const notice = (id: string, said: string): NoticeNode => { const kept = said.replace(LEAD_MARK, ""); return { kind: "notice", id, text: shown(kept), kept }; };
export type SysNode = { kind: "sys"; id: string; text: string };
export type SteerNode = { kind: "steer"; id: string; text: string }; // what you said to it while it worked
// listed: an approved plan whose steps are shown as the live list under it (so the card itself folds its text away).
// held: a plan you approved to start later. started: the run it was started as, once you have.
// waiting: plans from its conversation already waiting to start, when it was asked. aside: a held
// plan set aside unstarted ("replaced" by a newer plan, or "removed").
export type AskNode = { kind: "ask"; id: string; askId: string; askKind: AskKind; title: string; body: string; who: string; outcome: string | null; listed?: boolean; plain?: string; // plain: what it does, in plain words
  held?: boolean; started?: string; waiting?: { ask: string; held: string }[]; aside?: "replaced" | "removed";
  ended?: Exclude<AskEnd, "you">; // ended: how it ended without your answer (its run stopped, the camp closing…): the card says so in the pack that's on now
  like?: string; // like: on a shell command, the pattern "Always allow commands like this" offers
  jira?: JiraWrite }; // jira: a post or a describe that goes to Jira, and which write it is (asks.ts words it)
// The plan you approved, as a list that fills in: each numbered step, and the quests carrying it out.
// ended: how the run finished, once it has (a step still out then was cut short).
// exp: the run the quest is in, where that isn't the plan's own (a conversation's trail on the trail map, trail/Ground.tsx).
// unfinished: it came back done, and the step still isn't finished: why (a check still fails, its work isn't in the folder).
export type PlanQuest = { node: string; who: string; emoji: string; status: string | null; exp?: string; unfinished?: string };
// after: the steps this one waits for, when the plan said so (the trail map, trail/Trail.tsx, draws them as its edges).
// ended: how this step's own run finished, where a step is a run of its own (a conversation's trail), not one plan's step.
// before: it finished before its run was picked up again (after a restart), so no quest of this run carries it out.
// left: it came back before its run was picked up again and isn't finished: why.
export type PlanStep = { n: number; text: string; after?: number[]; quests: PlanQuest[]; ended?: string; before?: boolean; left?: string };
export type PlanNode = { kind: "plan"; id: string; steps: PlanStep[]; ended?: string };
export type StepState = "todo" | "out" | "done" | "failed" | "stopped";
// How a step stands. With no quest of its own it's the Quartermaster's to do: done when the run finishes well.
// A step whose last quest came back done but unfinished (a check still fails, its work isn't in the
// folder) is failed, not done; so is one that came back that way before the run was picked up.
export function stepState(step: PlanStep, planEnded?: string): StepState {
  const ended = step.ended ?? planEnded;
  if (!step.quests.length) return step.left ? "failed" : step.before || ended === "done" ? "done" : ended ? "stopped" : "todo";
  if (step.quests.some((q) => q.status === null)) return ended ? "stopped" : "out";
  return step.quests.every((q) => q.status === "done") && !step.quests.at(-1)!.unfinished ? "done" : "failed";
}
// status null: still out. brief: the quest in a line. started: when it set out. ended: when it
// came back, however it came back (or its run ended with it still out); none while it is out.
// trees: where it works when others write in the same repository at once: its own worktree, on
// its own branch, and what became of its changes. helper: it was sent by another quest, not by whoever leads.
export type QuestTree = { link: string; branch: string; state: "working" | "merged" | "kept" | "unchanged"; reason?: string; files?: number };
export type QuestNode = { kind: "quest"; id: string; who: string; emoji: string; status: string | null; nodes: FeedNode[]; brief?: string; started?: string; ended?: string; step?: number;
  trees?: QuestTree[]; helper?: boolean; procs?: ProcChip[];
  unfinished?: string }; // it came back done, and what it was sent for still isn't finished: why
// A background process a crew member started (the "process" event): its chip under the quest (or
// the run, when no quest started it). ready: found serving on port. end: how it ended, in a few words.
export type ProcChip = { id: string; command: string; state: "running" | "ready" | "exited"; port?: number; end?: string };
// A quest that's out right now: whose it is, what it's for, and what it's doing this moment. Two
// quests by the same crew member are two of these, which the crew's own status (one per member) can't show.
export type QuestOut = { id: string; expId: string; node: string; who: string; emoji: string; brief: string; started: number; line: string; waiting: boolean; step?: number;
  last: number }; // last: when it last did anything (a quest that goes a while without is shown as quiet)
export type ExpNode = {
  kind: "exp"; id: string; expId: string; task: string; source: "user" | "direct" | "job"; job?: string; followUp: boolean;
  thread?: string; // the conversation it belongs to (jobs have none)
  attachments: Attached[]; time: string; nodes: FeedNode[];
  end: { status: string; seconds: number; changed: number; workspaces: Workspaces; repo?: boolean; provisional?: boolean; next?: NextStepOffer; toWalk?: WalkOffer[]; choices?: ChoicesOffer; then?: ChoicesThen } | null; // null: still running. repo: it had a linked git repository with a remote to work in; provisional: closed synthetically by closeRuns and may be superseded by an authoritative end; next: the next step it offered, sent with a button, until the conversation moves on; toWalk: the branches it left to walk through, until then too
  carriedOnBy?: string; // the later run that took it up where it ended: there's nothing left of it to resume
  feedback?: { rating: "up" | "down"; note?: string; kept?: string }; // what you said about it once it finished
  adhd?: boolean; // written with ADHD-style replies on: its answer is badged ADHD'ed
  procs?: ProcChip[]; // background processes started at the top of the run, not by a quest
};
export type NextStepOffer = NonNullable<EventOf<"expedition_end">["next"]>;
export type WalkOffer = NonNullable<EventOf<"expedition_end">["toWalk"]>[number];
export type FeedNode = MsgNode | ToolNode | FileNode | PlanNode | NoticeNode | RouteNode | SysNode | SteerNode | AskNode | QuestNode | ExpNode;

// A running expedition: where its card is, its quests by id, and who is working in it.
type OpenExpedition = { node: string; started: number; members: string[]; quests: Record<string, { node: string; who: string }>; plan?: string };
export type OpenAsk = { id: string; node: string; who: string; expId?: string; questId?: string };

export type FeedState = {
  lastSeq: number;                        // events at or below this were already applied (replay after a reconnect)
  items: FeedNode[];                      // the feed, top to bottom
  open: Record<string, OpenExpedition>;   // running expeditions by id
  live: Record<string, string>;           // replies streaming in right now: expedition + quest (or + "top:<who>") → message
  asks: OpenAsk[];                        // approvals waiting for you, oldest first
  crew: Record<string, CrewStatus>;       // by name
  quests: QuestOut[];                     // every quest that's out right now, in the order they set out
  localSeq: number;                       // for lines the page adds itself ("Queued (#2)…")
  older?: number;                         // finished cards were let go to bound memory: the ones started below this seq are read back on demand
  pinned?: string;                        // the conversation on screen: its runs are never let go (pinThread)
};

// What one of the crew is doing, in a line: their quests if several are out, else what they're on, else where they are.
export function statusLine(st: CrewStatus, out: QuestOut[]): string {
  if (out.length > 1) return `${out.length} ${w("quests")} out${out.some((q) => q.waiting) ? " · one needs your OK" : ""}`;
  return st.status === "active" ? (st.line || "Working…") : st.status === "waiting" ? "Waiting for your OK" : (st.line ? `Last: ${st.line}` : atCamp());
}

export const emptyFeed: FeedState = { lastSeq: 0, items: [], open: {}, live: {}, asks: [], crew: {}, quests: [], localSeq: 0 };

export const liveKey = (e: { expeditionId?: string; questId?: string; who: string }) => `${e.expeditionId ?? ""}|${e.questId || `top:${e.who}`}`;
export const runningCount = (s: FeedState) => Object.keys(s.open).length;

// ---------- Building the next state ----------

function isBranch(n: FeedNode): n is ExpNode | QuestNode { return n.kind === "exp" || n.kind === "quest"; }

// A copy of `nodes` with the node called `id` replaced (wherever it sits); only the path down
// to it is copied. Returns `nodes` itself when there's no such node.
function replaceNode(nodes: FeedNode[], id: string, fn: (n: FeedNode) => FeedNode): FeedNode[] {
  const at = nodes.findLastIndex((n) => n.id === id);
  if (at >= 0) return nodes.with(at, fn(nodes[at]));
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (!isBranch(n)) continue;
    const inner = replaceNode(n.nodes, id, fn);
    if (inner !== n.nodes) return nodes.with(i, { ...n, nodes: inner });
  }
  return nodes;
}

const appendTo = (id: string, child: FeedNode) => (nodes: FeedNode[]) =>
  replaceNode(nodes, id, (n) => (isBranch(n) ? { ...n, nodes: [...n.nodes, child] } : n));

// Put a node where it belongs: in its quest, else in its expedition, else at the end of the feed
// (an event for an expedition that already ended, or whose start fell out of the replay buffer).
function place(s: FeedState, node: FeedNode, questId?: string, expeditionId?: string) {
  const exp = expeditionId ? s.open[expeditionId] : undefined;
  if (!exp) { s.items = [...s.items, node]; return; }
  const quest = questId ? exp.quests[questId] : undefined;
  s.items = appendTo(quest?.node ?? exp.node, node)(s.items);
}

// The line a run opens with goes first in it, above the steps the lead took before saying it
// (reading up, handing in the plan), so the run reads from what it set out to do. Only a run's
// first: a later one (a new plan after you steered it) stays where it was said, like any notice.
// Runs kept before the camp marked that line are known by how it reads.
const OPENED = /^(?:🗺️ )?One step, so started without asking: /; // with the mark, as kept conversations have it, or without
const opens = (e: EventOf<"notice">) => !e.questId && (!!e.opens || OPENED.test(e.text));
function placeOpening(s: FeedState, node: NoticeNode, expeditionId?: string) {
  const exp = expeditionId ? s.open[expeditionId] : undefined;
  if (!exp) return place(s, node, undefined, expeditionId);
  s.items = replaceNode(s.items, exp.node, (h) => {
    if (!isBranch(h)) return h;
    return h.nodes.some((n) => n.kind === "notice" && n.opens) ? { ...h, nodes: [...h.nodes, node] } : { ...h, nodes: [{ ...node, opens: true }, ...h.nodes] };
  });
}

// The card for a written file goes where its write_file line was (the newest of that crew member's
// that names it), so it reads as what that call made; failing that, at the end, like anything else.
function addFile(s: FeedState, e: EventOf<"file">) {
  const node: FileNode = { kind: "file", id: `f${e.seq}`, who: e.who, path: e.path, change: e.change, bytes: e.bytes };
  const exp = e.expeditionId ? s.open[e.expeditionId] : undefined;
  const home = exp && ((e.questId ? exp.quests[e.questId]?.node : undefined) ?? exp.node);
  const name = JSON.stringify(e.path.split("/").pop()).slice(1, -1);
  const itsCall = (n: FeedNode) => n.kind === "tool" && n.tool === "write_file" && n.who === e.who && n.input.includes(name);
  if (home) {
    let swapped = false;
    s.items = replaceNode(s.items, home, (h) => {
      if (!isBranch(h)) return h;
      const at = h.nodes.findLastIndex(itsCall);
      if (at < 0) return h;
      swapped = true;
      return { ...h, nodes: h.nodes.with(at, node) };
    });
    if (swapped) return;
  }
  place(s, node, e.questId, e.expeditionId);
}

function setCrew(s: FeedState, name: string, status: CrewStatus["status"], line?: string) {
  s.crew = { ...s.crew, [name]: { status, line: line ?? s.crew[name]?.line ?? "" } };
}

// What a quest that's out is doing now (or that it's waiting on you).
function touchQuest(s: FeedState, e: { expeditionId?: string; questId?: string; time?: string }, change: Partial<Pick<QuestOut, "line" | "waiting">>) {
  if (!e.questId || !s.quests.some((q) => q.id === e.questId && q.expId === e.expeditionId)) return;
  const last = e.time ? new Date(e.time).getTime() : NaN;
  s.quests = s.quests.map((q) => (q.id === e.questId && q.expId === e.expeditionId ? { ...q, ...change, ...(last > q.last ? { last } : {}) } : q));
}
const snippet = (text: string) => text.replace(/[#*`>|]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);

// A reply cut off mid-stream (Stop, budget, error) never gets its final text: close it out as it is.
function finishLive(s: FeedState, match: (key: string) => boolean) {
  const keys = Object.keys(s.live).filter(match);
  if (!keys.length) return;
  const live = { ...s.live };
  for (const key of keys) {
    s.items = replaceNode(s.items, live[key], (n) => (n.kind === "msg" ? { ...n, streaming: false } : n));
    delete live[key];
  }
  s.live = live;
}

// What an event does to the reply its speaker has streaming. "close": it ends where it is, and the
// next words start a new message (a tool call between them, or the run coming back). "drop": it
// broke off and is asked again, by the same model after a retry notice or by another under Auto
// (a route line only comes mid-turn when the reply before it broke): its words are never kept, so
// they're taken away and the retry's start a new message below. The feed and a crew member's
// drawer both go by this.
export function liveEnd(e: CampEvent): "close" | "drop" | null {
  if (e.type === "tool" || e.type === "return") return "close";
  if (e.type === "notice") return e.retry ? "drop" : null;
  if (e.type === "route") return "drop";
  return null;
}

function endLive(s: FeedState, e: Extract<CampEvent, { who: string }>) {
  const end = liveEnd(e);
  if (end === "drop") dropLive(s, liveKey(e));
  else if (end === "close") finishLive(s, (k) => k === liveKey(e));
}

// A reply cut off and asked again: what had streamed of it is taken away, so the retry's words
// start a new message below the notice.
function dropLive(s: FeedState, key: string) {
  const id = s.live[key];
  if (!id) return;
  const drop = (nodes: FeedNode[]): FeedNode[] => {
    const at = nodes.findLastIndex((n) => n.id === id);
    if (at >= 0) return nodes.toSpliced(at, 1);
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (!isBranch(n)) continue;
      const inner = drop(n.nodes);
      if (inner !== n.nodes) return nodes.with(i, { ...n, nodes: inner });
    }
    return nodes;
  };
  s.items = drop(s.items);
  const { [key]: _gone, ...live } = s.live;
  s.live = live;
}

function startExpedition(s: FeedState, e: EventOf<"expedition_start">) {
  const node: ExpNode = {
    kind: "exp", id: `x${e.seq}`, expId: e.id, task: e.task, source: e.source, job: e.job, followUp: !!e.replyTo, thread: e.thread,
    attachments: e.attachments ?? [], time: e.time, nodes: [], end: null, ...(e.adhd ? { adhd: true } : {}),
  };
  // The conversation moves on: a next step an earlier run offered can't be sent from its button any
  // more, nor its branches walked through from there, and choices it offered can't be picked (the
  // card stays, saying what became of them).
  if (e.thread) s.items = s.items.map((n) => (n.kind === "exp" && n.thread === e.thread && (n.end?.next || n.end?.toWalk || (n.end?.choices && !n.end.then))
    ? { ...n, end: { ...n.end, next: undefined, toWalk: undefined, ...(n.end.choices && !n.end.then ? { then: choicesThen(e.task) } : {}) } } : n));
  s.items = [...s.items, node];
  // A plain chat has nobody from the crew in it: the Quartermaster isn't planning anything.
  const crewless = e.source === "direct" || !!e.chat;
  s.open = { ...s.open, [e.id]: { node: node.id, started: new Date(e.time).getTime(), members: crewless ? [] : [e.lead ?? leadName()], quests: {} } };
  if (!crewless) setCrew(s, e.lead ?? leadName(), "active", `Planning the ${w("expedition")}`);
}

// The restart line as older camps kept it, with the place already written in ("The camp was
// restarted…"), back to the token, so it reads in the pack that's on now like the ones kept since.
const RESTARTED = /^The [\w' -]{1,40} was restarted while this was running\.$/;
export const keptEnd = (text: string) => (RESTARTED.test(text) ? "The {camp} was restarted while this was running." : text);
const PROVISIONAL_END_TEXT = "This stopped while the page was away, and its ending wasn't kept.";

// A plan's list once its run has ended. A step that never started because one before it isn't
// finished (held) is not the Quartermaster's own, done with the run: it is marked as left.
const planEnded = (n: PlanNode, e: EventOf<"expedition_end">): PlanNode => ({ ...n, ended: e.status,
  ...(e.heldSteps?.length ? { steps: n.steps.map((st) => (e.heldSteps!.includes(st.n) && !st.quests.length ? { ...st, left: "it comes after a step that isn't finished" } : st)) } : {}) });
function endExpedition(s: FeedState, e: EventOf<"expedition_end">, provisional = false) {
  const exp = s.open[e.id];
  if (!exp) {
    // If closeRuns provisionally closed this card, an authoritative end still supersedes it.
    if (provisional) return;
    const at = s.items.findLastIndex((n) => n.kind === "exp" && n.expId === e.id && n.end?.provisional);
    if (at < 0) return;
    const card = s.items[at] as ExpNode;
    const seconds = Math.max(1, Math.round((new Date(e.time).getTime() - new Date(card.time).getTime()) / 1000));
    const failed = e.status === "error" || e.status === "interrupted";
    const cleaned = card.nodes
      .filter((n) => !(n.kind === "notice" && n.kept === PROVISIONAL_END_TEXT))
      .map((n) => (n.kind === "plan" ? planEnded(n, e) : n));
    s.items = s.items.with(at, {
      ...card,
      nodes: failed ? [...cleaned, notice(`n${e.seq}`, keptEnd(e.text))] : cleaned,
      end: { status: e.status, seconds, changed: e.changed ?? 0, workspaces: e.workspaces ?? [], ...(typeof e.repo === "boolean" ? { repo: e.repo } : {}) },
    });
    return;
  }
  const seconds = Math.max(1, Math.round((new Date(e.time).getTime() - exp.started) / 1000));
  const failed = e.status === "error" || e.status === "interrupted";
  s.items = replaceNode(s.items, exp.node, (n) => n.kind !== "exp" ? n : {
    ...n,
    nodes: failed ? [...n.nodes, notice(`n${e.seq}`, keptEnd(e.text))] : n.nodes,
    end: { status: e.status, seconds, changed: e.changed ?? 0, workspaces: e.workspaces ?? [], ...(typeof e.repo === "boolean" ? { repo: e.repo } : {}), ...(provisional ? { provisional: true } : {}), ...(e.next ? { next: e.next } : {}), ...(e.toWalk?.length ? { toWalk: e.toWalk } : {}), ...(e.choices ? { choices: e.choices } : {}) },
  });
  // A step that never started because one before it isn't finished is not the Quartermaster's own, done with the run.
  if (exp.plan) s.items = replaceNode(s.items, exp.plan, (n) => (n.kind === "plan" ? planEnded(n, e) : n));
  // Nothing it started outlives it (procs.service.ts stops them all), though their own "exited" may not have come.
  s.items = replaceNode(s.items, exp.node, (n) => endProcs(n));
  // A quest still out when its run ends (its "return" never came) ended then too.
  if (e.time) s.items = replaceNode(s.items, exp.node, (n) => n.kind !== "exp" ? n
    : { ...n, nodes: n.nodes.map((q) => (q.kind === "quest" && q.status === null && !q.ended ? { ...q, ended: e.time } : q)) });
  const { [e.id]: _ended, ...stillOpen } = s.open;
  s.open = stillOpen;
  if (s.quests.some((q) => q.expId === e.id)) s.quests = s.quests.filter((q) => q.expId !== e.id); // stopped mid-quest: nobody's out any more
  finishLive(s, (key) => key.startsWith(`${e.id}|`));
  // Crew who worked here go back to camp, unless they're still busy in another expedition.
  const elsewhere = new Set(Object.values(s.open).flatMap((o) => o.members));
  const crew = { ...s.crew };
  for (const name of exp.members) if (!elsewhere.has(name) && crew[name] && crew[name].status !== "idle") crew[name] = { ...crew[name], status: "idle" };
  s.crew = crew;
}

// A process's chip goes under the quest that started it, else its run. Later news of it finds the
// chip wherever it is (its quest may have come back by the time it ends).
function addProcess(s: FeedState, e: EventOf<"process">) {
  const chip: ProcChip = { id: e.id, command: e.command, state: e.state === "started" ? "running" : e.state === "ready" ? "ready" : "exited", ...(e.port !== undefined ? { port: e.port } : {}), ...(e.end ? { end: e.end } : {}) };
  let found = false;
  const update = (n: FeedNode): FeedNode => {
    if (n.kind !== "quest" && n.kind !== "exp") return n;
    const procs = n.procs?.some((p) => p.id === e.id) ? (found = true, n.procs.map((p) => (p.id === e.id ? { ...p, ...chip, port: chip.port ?? p.port } : p))) : n.procs;
    const nodes = n.nodes.map(update);
    return procs === n.procs && nodes.every((x, i) => x === n.nodes[i]) ? n : { ...n, ...(procs ? { procs } : {}), nodes };
  };
  const open = e.expeditionId ? s.open[e.expeditionId] : undefined;
  const at = open ? (e.questId && open.quests[e.questId]?.node) || open.node : undefined;
  if (at) s.items = replaceNode(s.items, at, update);
  if (!found && at && e.state !== "exited") s.items = replaceNode(s.items, at, (n) => (n.kind === "quest" || n.kind === "exp" ? { ...n, procs: [...(n.procs ?? []), chip] } : n));
}
function endProcs(n: FeedNode): FeedNode {
  if (n.kind !== "quest" && n.kind !== "exp") return n;
  const procs = n.procs?.map((p) => (p.state === "exited" ? p : { ...p, state: "exited" as const, end: "stopped when its run ended" }));
  return { ...n, ...(procs ? { procs } : {}), nodes: n.nodes.map(endProcs) };
}

function addDelta(s: FeedState, e: EventOf<"text_delta">) {
  const key = liveKey(e);
  const id = s.live[key];
  if (id) {
    s.items = replaceNode(s.items, id, (n) => (n.kind === "msg" ? { ...n, text: n.text + e.delta } : n));
  } else {
    const node: MsgNode = { kind: "msg", id: `m${e.seq}`, who: e.who, emoji: e.emoji, text: e.delta, streaming: true };
    place(s, node, e.questId, e.expeditionId);
    s.live = { ...s.live, [key]: node.id };
    touchQuest(s, e, { line: "Writing…" });
  }
  if (s.crew[e.who]?.status !== "active") setCrew(s, e.who, "active", "Writing…");
}

// The finished reply: it replaces what streamed in (or arrives whole, on replay).
function addText(s: FeedState, e: EventOf<"text">) {
  const key = liveKey(e);
  const id = s.live[key];
  if (id) {
    s.items = replaceNode(s.items, id, (n) => (n.kind === "msg" ? { ...n, text: e.text, streaming: false } : n));
    const { [key]: _done, ...live } = s.live;
    s.live = live;
  } else {
    place(s, { kind: "msg", id: `m${e.seq}`, who: e.who, emoji: e.emoji, text: e.text, streaming: false }, e.questId, e.expeditionId);
  }
  setCrew(s, e.who, "active", snippet(e.text));
  touchQuest(s, e, { line: snippet(e.text) });
}

function addDispatch(s: FeedState, e: EventOf<"dispatch">) {
  const exp = e.expeditionId ? s.open[e.expeditionId] : undefined;
  if (exp && e.expeditionId) {
    const node: QuestNode = { kind: "quest", id: `q${e.seq}`, who: e.who, emoji: e.emoji, status: null, nodes: [], ...(e.brief ? { brief: e.brief } : {}), started: e.time, ...(e.step ? { step: e.step } : {}), ...(e.helperOf ? { helper: true } : {}) };
    // It's carrying out a step of the plan: the plan's list shows it against that step.
    if (e.step && exp.plan) {
      s.items = replaceNode(s.items, exp.plan, (n) => n.kind !== "plan" ? n
        : { ...n, steps: n.steps.map((st) => (st.n === e.step ? { ...st, quests: [...st.quests, { node: node.id, who: e.who, emoji: e.emoji, status: null }] } : st)) });
    }
    s.items = appendTo(exp.node, node)(s.items); // quests sit side by side in the expedition, never inside each other
    const questId = e.questId ?? `q${Object.keys(exp.quests).length}`;
    s.quests = [...s.quests, { id: questId, expId: e.expeditionId, node: node.id, who: e.who, emoji: e.emoji, brief: e.brief ?? "", started: new Date(e.time).getTime(), last: new Date(e.time).getTime(), line: "Setting out", waiting: false, ...(e.step ? { step: e.step } : {}) }];
    s.open = { ...s.open, [e.expeditionId]: { ...exp, quests: { ...exp.quests, [questId]: { node: node.id, who: e.who } } } };
  }
  setCrew(s, e.who, "active", "Setting out");
}

function addReturn(s: FeedState, e: EventOf<"return">) {
  endLive(s, e);
  const quest = e.expeditionId && e.questId ? s.open[e.expeditionId]?.quests[e.questId] : undefined;
  if (quest) s.items = replaceNode(s.items, quest.node, (n) => (n.kind === "quest" ? { ...n, status: e.status, ...(e.time ? { ended: e.time } : {}), ...(e.unfinished ? { unfinished: e.unfinished } : {}) } : n));
  const plan = quest && e.expeditionId ? s.open[e.expeditionId]?.plan : undefined;
  if (quest && plan) {
    s.items = replaceNode(s.items, plan, (n) => n.kind !== "plan" ? n
      : { ...n, steps: n.steps.map((st) => (st.quests.some((q) => q.node === quest.node) ? { ...st, quests: st.quests.map((q) => (q.node === quest.node ? { ...q, status: e.status, ...(e.unfinished ? { unfinished: e.unfinished } : {}) } : q)) } : st)) });
  }
  if (e.questId) s.quests = s.quests.filter((q) => !(q.id === e.questId && q.expId === e.expeditionId));
  // Back from this one, but still out on another: they aren't at camp yet.
  const still = s.quests.find((q) => q.who === e.who);
  if (still) return setCrew(s, e.who, still.waiting ? "waiting" : "active", still.line);
  setCrew(s, e.who, "idle", e.status === "done" ? "Returned with a report" : `Returned (${e.status.replace(/_/g, " ")})`);
}

// Steps that came back unfinished are finished after all (a check that failed after them passes
// now): neither the list nor the quest's own row says "not finished" any more.
function stepsFinished(s: FeedState, e: EventOf<"step_finished">) {
  const plan = e.expeditionId ? s.open[e.expeditionId]?.plan : undefined;
  if (!plan) return;
  const rows = new Set<string>();
  s.items = replaceNode(s.items, plan, (n) => n.kind !== "plan" ? n : { ...n, steps: n.steps.map((st) => {
    if (!e.steps.includes(st.n)) return st;
    for (const q of st.quests) rows.add(q.node);
    const { left: _left, ...rest } = st;
    return { ...rest, quests: st.quests.map(({ unfinished: _was, ...q }) => q) };
  }) });
  for (const row of rows) s.items = replaceNode(s.items, row, (n) => { if (n.kind !== "quest") return n; const { unfinished: _was, ...rest } = n; return rest; });
}

// The plan stands: its steps become a list in the run, right where the approved plan's card is.
// A plan submitted again (after changes) replaces the list, keeping the quests already sent against their steps.
function addPlan(s: FeedState, e: EventOf<"plan">) {
  const exp = e.expeditionId ? s.open[e.expeditionId] : undefined;
  if (!exp || !e.expeditionId) return;
  let before: PlanStep[] = [];
  s.items = replaceNode(s.items, exp.node, (x) => {
    if (x.kind !== "exp") return x;
    const old = x.nodes.find((n): n is PlanNode => n.kind === "plan");
    before = old?.steps ?? [];
    // A step that finished before the run was picked up (after a restart) has no quest here: it is listed as done.
    const node: PlanNode = { kind: "plan", id: `p${e.seq}`, steps: e.steps.map((st) => ({ n: st.n, text: st.text, ...(st.after?.length ? { after: st.after } : {}), quests: before.find((b) => b.n === st.n)?.quests ?? [],
      ...(e.done?.includes(st.n) ? { before: true } : {}), ...(e.unfinished?.some((u) => u.n === st.n) ? { left: e.unfinished.find((u) => u.n === st.n)!.why } : {}) })) };
    // The card it was approved on folds its text away: the list says it now. (The newest approved plan card.)
    const card = x.nodes.findLastIndex((n) => n.kind === "ask" && n.askKind === "plan" && n.outcome !== null);
    const approved = card >= 0 ? x.nodes[card] : null;
    const nodes = x.nodes.filter((n) => n.kind !== "plan").map((n) => (n === approved && n.kind === "ask" ? { ...n, listed: true } : n));
    return { ...x, nodes: [...nodes, node] };
  });
  s.open = { ...s.open, [e.expeditionId]: { ...s.open[e.expeditionId], plan: `p${e.seq}` } };
}

function addAsk(s: FeedState, e: EventOf<"ask">) {
  // Whoever is asking: the Quartermaster for plans and jobs, otherwise the quest's adventurer.
  const questOwner = e.expeditionId && e.questId ? s.open[e.expeditionId]?.quests[e.questId]?.who : undefined;
  const lead = e.lead ?? leadName(); // what the lead was called when it asked (theme packs rename them)
  const who = e.kind === "plan" || e.kind === "job" ? lead : questOwner ?? lead;
  const node: AskNode = { kind: "ask", id: `a${e.seq}`, askId: e.id, askKind: e.kind, title: e.title, body: e.body, who, outcome: null, ...(e.waiting?.length ? { waiting: e.waiting } : {}), ...(e.kind === "shell" && e.like ? { like: e.like } : {}), ...(e.jira ? { jira: e.jira } : {}) };
  place(s, node, e.questId, e.expeditionId);
  s.asks = [...s.asks, { id: e.id, node: node.id, who, expId: e.expeditionId, questId: e.questId }];
  setCrew(s, who, "waiting");
  touchQuest(s, e, { waiting: true });
}

// The summary arrives a moment after its card. One that arrives after you've answered is dropped: the decision is made.
function explainAsk(s: FeedState, e: EventOf<"explained">) {
  const open = s.asks.find((a) => a.id === e.id);
  if (open) s.items = replaceNode(s.items, open.node, (n) => (n.kind === "ask" ? { ...n, plain: e.text } : n));
}

function resolveAsk(s: FeedState, e: EventOf<"answered">) {
  const ask = s.asks.find((a) => a.id === e.id);
  if (!ask) return;
  const why = askEnd(e);
  const held = why === "you" && heldAnswer(e.answer);
  s.items = replaceNode(s.items, ask.node, (n) => (n.kind === "ask" ? { ...n, outcome: askOutcome(n.askKind, e.answer, why, n.jira), ...(why !== "you" ? { ended: why } : {}), ...(held && n.askKind === "plan" ? { held: true } : {}) } : n));
  s.asks = s.asks.filter((a) => a.id !== e.id);
  setCrew(s, ask.who, "active");
  // Still waiting only if another of its questions is open.
  if (!s.asks.some((a) => a.questId === ask.questId && a.expId === ask.expId)) touchQuest(s, { expeditionId: ask.expId, questId: ask.questId, time: e.time }, { waiting: false });
}

const JOB_LINES = {
  running: (e: EventOf<"job">) => `Scheduled job "${e.name}" is running`,
  quiet: (e: EventOf<"job">) => (e.text ? `"${e.name}" stayed quiet: ${e.text}` : `"${e.name}" found nothing new`),
  reported: (e: EventOf<"job">) => `"${e.name}" left a report in the inbox`,
  failed: (e: EventOf<"job">) => `"${e.name}" failed: ${e.text ?? ""}`,
};

export function applyEvent(state: FeedState, e: CampEvent): FeedState {
  if (e.seq <= state.lastSeq) return state; // already seen (the feed is replayed on every reconnect)
  const s: FeedState = { ...state, lastSeq: e.seq };

  if ("who" in e && e.expeditionId && s.open[e.expeditionId] && !s.open[e.expeditionId].members.includes(e.who)) {
    const exp = s.open[e.expeditionId];
    s.open = { ...s.open, [e.expeditionId]: { ...exp, members: [...exp.members, e.who] } };
  }

  switch (e.type) {
    case "expedition_start": startExpedition(s, e); break;
    case "expedition_end": endExpedition(s, e); break;
    case "text_delta": addDelta(s, e); break;
    case "text": addText(s, e); break;
    case "tool":
      endLive(s, e); // the next words after a tool call start a new message
      place(s, { kind: "tool", id: `t${e.seq}`, who: e.who, tool: e.tool, input: e.input, ...(e.time ? { time: e.time } : {}), ...(e.tab ? { tab: e.tab } : {}) }, e.questId, e.expeditionId);
      setCrew(s, e.who, "active", `Using ${e.tool}`);
      touchQuest(s, e, { line: `Using ${e.tool}` });
      break;
    case "file": addFile(s, e); break;
    case "notice":
      endLive(s, e);
      if (opens(e)) placeOpening(s, notice(`n${e.seq}`, e.text), e.expeditionId);
      else place(s, notice(`n${e.seq}`, e.text), e.questId, e.expeditionId);
      break;
    case "route":
      endLive(s, e); // a new model's words start a new message, and a broken reply's go
      place(s, { kind: "route", id: `r${e.seq}`, who: e.who, model: e.model, ...(e.effort ? { effort: e.effort } : {}), choice: e.choice, reason: e.reason, switched: e.switched, ...(e.time ? { time: e.time } : {}) }, e.questId, e.expeditionId);
      break;
    case "dispatch": addDispatch(s, e); break;
    case "quest_tree": {
      const quest = e.expeditionId ? s.open[e.expeditionId]?.quests[e.questId] : undefined;
      const tree: QuestTree = { link: e.link, branch: e.branch, state: e.state, ...(e.reason ? { reason: e.reason } : {}), ...(e.files !== undefined ? { files: e.files } : {}) };
      if (quest) s.items = replaceNode(s.items, quest.node, (n) => (n.kind === "quest" ? { ...n, trees: [...(n.trees ?? []).filter((t) => t.link !== e.link), tree] } : n));
      break;
    }
    case "process": addProcess(s, e); break;
    case "plan": addPlan(s, e); break;
    case "step_finished": stepsFinished(s, e); break;
    case "return": addReturn(s, e); break;
    case "ask": addAsk(s, e); break;
    case "explained": explainAsk(s, e); break;
    case "answered": resolveAsk(s, e); break;
    case "plan_started": {
      // On a finished run (the one that planned it), so its card is found by its question's id.
      const card = findNodes(s.items, "ask").find((n) => n.askId === e.ask);
      if (card) s.items = replaceNode(s.items, card.id, (n) => (n.kind === "ask" ? { ...n, started: e.run } : n));
      break;
    }
    case "plan_aside": {
      const card = findNodes(s.items, "ask").find((n) => n.askId === e.ask);
      if (card) s.items = replaceNode(s.items, card.id, (n) => (n.kind === "ask" ? { ...n, aside: e.by ? "replaced" : "removed" } : n));
      break;
    }
    case "steer": place(s, { kind: "steer", id: `s${e.seq}`, text: e.text }, undefined, e.id); break;
    case "feedback": {
      // On a finished run, so it's found by its expedition id rather than among the open ones.
      const at = s.items.findLastIndex((n) => n.kind === "exp" && n.expId === e.id);
      if (at >= 0) s.items = s.items.with(at, { ...(s.items[at] as ExpNode), feedback: { rating: e.rating, note: e.note, kept: e.kept } });
      break;
    }
    case "carried_on": {
      const at = s.items.findLastIndex((n) => n.kind === "exp" && n.expId === e.id);
      if (at >= 0) s.items = s.items.with(at, { ...(s.items[at] as ExpNode), carriedOnBy: e.by });
      break;
    }
    case "job": s.items = [...s.items, { kind: "sys", id: `j${e.seq}`, text: JOB_LINES[e.outcome](e) }]; break;
    case "changed": break; // "refresh the panels": nothing for the feed
  }
  return s;
}

// The live feed: applyEvent, then kept within its bounds (trimFeed). History read back uses
// applyEvent alone: what's read of a conversation's past is bounded by how much is asked for (past.ts).
// Only a card finishing or a new card at the top can take the feed past its bounds: words
// streaming into a card that's already there never trim (so they cost nothing extra).
export function applyLive(state: FeedState, e: CampEvent): FeedState {
  const s = applyEvent(state, e);
  return s !== state && (e.type === "expedition_end" || s.items.length > state.items.length) ? trimFeed(s) : s;
}

// ---------- Bounding memory ----------
// A tab left open for weeks would otherwise keep every run it ever saw. The newest finished
// cards are kept, by count and by an approximate size; older ones are let go, and the feed
// remembers where they were (older) so they can be read back from the camp's history on demand.
// Never let go: a run still going, anything with an approval waiting or a reply streaming in it,
// a quest that's out, or a run of the conversation on screen (pinned).
export const FEED_KEEP_DONE = 100;          // finished top-level cards kept, newest first
export const FEED_DONE_BYTES = 4_000_000;   // and at most about this much of them (JSON length), whatever the count

const weights = new WeakMap<FeedNode, number>(); // nodes are never changed in place, so a node's size is worked out once
function weightOf(n: FeedNode): number {
  let size = weights.get(n);
  if (size === undefined) { size = JSON.stringify(n).length; weights.set(n, size); }
  return size;
}
const holds = (n: FeedNode, ids: ReadonlySet<string>): boolean => ids.has(n.id) || (isBranch(n) && n.nodes.some((c) => holds(c, ids)));
// The camp's seq a top-level card was made at (`x123` → 123); none for a line the page added itself.
const seqOf = (n: FeedNode): number | undefined => {
  const m = /^(?!local)[a-z]+(\d+)/.exec(n.id);
  return m ? Number(m[1]) : undefined;
};

export function trimFeed(state: FeedState, keep = FEED_KEEP_DONE, maxBytes = FEED_DONE_BYTES): FeedState {
  const { items } = state;
  let guard: Set<string> | null = null; // what mustn't be let go, worked out only when something might be
  const drop = new Set<number>();
  let done = 0, bytes = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const n = items[i];
    if (n.kind === "exp" && (n.end === null || (state.pinned && n.thread === state.pinned))) continue; // running, or on screen
    done++;
    bytes += weightOf(n);
    if (done <= keep && (bytes <= maxBytes || done === 1)) continue; // the newest card stays, however big
    guard ??= new Set([
      ...Object.values(state.open).map((o) => o.node), ...state.asks.map((a) => a.node),
      ...Object.values(state.live), ...state.quests.map((q) => q.node),
    ]);
    if (!holds(n, guard)) drop.add(i);
  }
  if (!drop.size) return state;
  let older = state.older ?? 0;
  for (const i of drop) { const seq = seqOf(items[i]); if (seq !== undefined && seq + 1 > older) older = seq + 1; }
  return { ...state, items: items.filter((_, i) => !drop.has(i)), ...(older ? { older } : {}) };
}

// The conversation on screen (or none): its runs stay in the feed however many others finish.
export function pinThread(state: FeedState, thread: string | null): FeedState {
  if ((state.pinned ?? null) === thread) return state;
  const { pinned: _was, ...rest } = state;
  return thread ? { ...rest, pinned: thread } : rest;
}

// Close the runs in `ids` that are still open here, because the camp says they aren't running. A page
// that was away longer than the camp's replay reaches never gets their end, so they'd show as
// running for good. What happened to them isn't known, so they're shown as stopped, not as done.
export function closeRuns(state: FeedState, ids: readonly string[]): { state: FeedState; closed: string[] } {
  const closed = ids.filter((id) => state.open[id]);
  if (!closed.length) return { state, closed };
  const s: FeedState = { ...state };
  closed.forEach((id, i) => endExpedition(s, {
    type: "expedition_end", id, status: "interrupted", text: PROVISIONAL_END_TEXT,
    time: new Date().toISOString(), seq: state.lastSeq + 0.5 + i / 1000, // only names the notice; the page's place in the feed (lastSeq) is unchanged
  } as EventOf<"expedition_end">, true));
  return { state: trimFeed(s), closed };
}

// A line the page adds on its own, like "Queued (#2)…" after you send a request.
export function addSysLine(state: FeedState, text: string): FeedState {
  const localSeq = state.localSeq + 1;
  return { ...state, localSeq, items: [...state.items, { kind: "sys", id: `local${localSeq}`, text }] };
}

// Whether a conversation could have a pull request to post on, going by the runs drawn here. The
// rule is the camp's too, for the runs of a long conversation it hasn't sent: src/shared/inrepo.ts.
export function worksInRepo(nodes: FeedNode[]): boolean {
  return findNodes(nodes, "exp").some((x) => !!x.end && endedInRepo(x.end)) ||
    findNodes(nodes, "tool").some((t) => readsPullRequest(t.tool));
}

// Every ask node in the feed, in order (for tests and for finding a card on screen).
export function findNodes<K extends FeedNode["kind"]>(nodes: FeedNode[], kind: K): Extract<FeedNode, { kind: K }>[] {
  return nodes.flatMap((n) => [
    ...(n.kind === kind ? [n as Extract<FeedNode, { kind: K }>] : []),
    ...(isBranch(n) ? findNodes(n.nodes, kind) : []),
  ]);
}
