// Run context: which expedition and which quest a piece of work belongs to, carried
// automatically through async calls. That's what lets quests (and whole expeditions) run in
// parallel: each event and approval knows its expedition and quest, every agent in an
// expedition adds to one shared spending tally, one Stop cancels that expedition and its
// quests, and a scheduled job's "nobody is at the keyboard" mode stays with that job.

import { AsyncLocalStorage } from "node:async_hooks";

export type Ledger = { spent: number; budget?: number };
// Where an expedition works inside a linked repo: its own worktree and branch instead of the
// folder that was linked. Keyed by link name; the file tools and the shell follow it.
// ready: the camp has run the link's setup commands in this (new) worktree, so a follow-up doesn't run them again.
export type Workspace = { link: string; path: string; branch: string; base?: string; created?: boolean; ready?: boolean };
// Messages the user sends to an expedition while it runs. Every agent working in it sees them.
// to: said to one of them alone (by crew id), as a step sent again from the page answers the
// Quartermaster. holds: by crew id, how many things are out that will say something to them when
// they're back: they wait for it rather than finish (hold).
export type Steering = { messages: { text: string; at: number; to?: string }[]; waiters: Set<() => void>; holds?: Map<string, number> };
// project: the project this run's conversation is filed under.
// scope: the linked folders this run may see and use (by name). Undefined means all of them (the
// terminal camp, and jobs that don't belong to a project); mission control always sets it.
type RunContext = { ledger: Ledger; expeditionId?: string; questId?: string; signal?: AbortSignal; unattended?: boolean;
  workspaces?: Record<string, Workspace>; steering?: Steering; project?: string; scope?: string[];
  without?: string[];   // folders the user left out of this conversation, or took out of it part-way
  model?: string;       // the model you picked for this conversation: whoever you're talking to answers on it (the quests they send keep their own)
  thread?: string;      // the conversation this run is part of (its first run's id): a task that's picked up again keeps it
  replyTo?: string;     // the run this one replies to, if any
  carries?: string[];   // the runs whose unfinished work it may pick up (oplog.service.ts): the one it replies to, then the ones that one carried on when it broke off (runchain.store.ts)
  side?: boolean;       // a side question's run (side.service.ts): it reads the conversation and says nothing in the feed
  beside?: boolean;     // it wasn't a message of yours that started this run (a job, a trigger, a goal's round, someone stepping in for a turn): what its crew does is beside what earlier runs left to be carried on, not after it (oplog.service.ts, openRuns)
  outside?: string[];   // files and folders outside the outpost that you attached to this run by their own path: it may read exactly those (tools.tool.ts)
  depth?: number;       // how far from you this work is: 1 for a quest, 2 for a helper that quest sent (the Quartermaster's own work has none)
  claims?: FolderClaims; // how this quest takes a linked folder at its first change there (folderclaims.service.ts)
  work?: Work;
  folders?: Map<string, string> }; // the branch each repository was on when this run came to it (atwork.service.ts): one map for the whole run, its quests' too

// A writing quest's way of taking the linked folders it changes, as it comes to change them
// (folderclaims.service.ts): claim(names) before a call that changes those folders. It gives back
// what the call should say first (the quest moved into a worktree of its own), or throws to refuse it.
export type FolderClaims = { claim: (links: string[]) => Promise<string> };        // what this quest is for, in words that still hold after a restart (see Work)

// What a quest is for, said so that it still holds after a restart, when every run and quest has a
// new id: the plan step it carries out ("step:2"), a quest sent without one ("quest"), or a helper
// one of those sent ("step:2>helper"). brief: its brief, hashed, which tells two quests of one kind
// apart when they are sent again word for word. It is how a saved transcript and the journal find
// the quest they were saved for (oplog.service.ts, savedFor).
export type Work = { key: string; brief?: string };

const store = new AsyncLocalStorage<RunContext>();

export const currentExpeditionId = () => store.getStore()?.expeditionId;
export const currentQuestId = () => store.getStore()?.questId;
export const currentLedger = () => store.getStore()?.ledger;
export const currentSignal = () => store.getStore()?.signal;

// The call a piece of work is done for, when a CLI (Claude Code, an ACP runner) asked for it
// through the camp's tools (camptools.provider.ts): aborted once nobody waits for that call any
// more (the CLI exited, crashed or gave up on it, or its run ended). A question asked for it is
// withdrawn then (ask.service.ts). Kept apart from the run's context, which a CLI's calls run in
// as it was when the run began; a call inside a call (a quest a CLI sent, on a CLI of its own)
// is gone when either one is.
const forCall = new AsyncLocalStorage<AbortSignal>();
export function askingFor<R>(gone: AbortSignal, fn: () => R): R {
  const outer = forCall.getStore();
  return forCall.run(outer ? AbortSignal.any([outer, gone]) : gone, fn);
}
export const currentCallGone = () => forCall.getStore();
// Work that stops with the call it was asked for, as well as with the run's own Stop: a quest a
// CLI sent through dispatch. Under the camp's own loop a run can't end while a quest of its is out
// (dispatch is awaited); a CLI's run can (it crashed, or gave up and finished), and the quest
// then stops as Stop would stop it, rather than working on for a run that is gone.
// The signal such work gets is a new one, made of the run's and the call's. Which run it is of is
// kept here (runSignal): Stop is pressed, and a lapsed card is said, on the run's own signal, and
// what the work leaves is decided by that (kept.service.ts), not by the call having gone.
export function stopsWithCall<T>(fn: () => Promise<T>): Promise<T> {
  const gone = forCall.getStore(), ctx = store.getStore();
  if (!gone || !ctx) return fn();
  const signal = AbortSignal.any(ctx.signal ? [ctx.signal, gone] : [gone]);
  runOf.set(signal, ctx.signal ? runSignal(ctx.signal) : NOBODYS);
  return store.run({ ...ctx, signal }, fn);
}
const runOf = new WeakMap<AbortSignal, AbortSignal>();
const NOBODYS = new AbortController().signal; // of a run nobody can stop: never aborted
// The run's own signal behind one made for work a CLI's call asked for; any other signal is its own.
export const runSignal = (signal: AbortSignal): AbortSignal => runOf.get(signal) ?? signal;
export const isUnattended = () => store.getStore()?.unattended ?? false;
// One key per running agent: its quest, else its expedition. Used to tell quests apart when they touch the same file.
export const currentRunKey = () => store.getStore()?.questId ?? store.getStore()?.expeditionId ?? "solo";

// 0: the run's own agent. 1: a quest. 2: a helper a quest sent (helpers send nobody).
export const currentDepth = () => store.getStore()?.depth ?? 0;
export const currentWork = () => store.getStore()?.work;

export const currentWorkspaces = () => store.getStore()?.workspaces ?? {};
export const currentClaims = () => store.getStore()?.claims;
export const currentSteering = () => store.getStore()?.steering;
export const currentProjectId = () => store.getStore()?.project;
export const inScope = (link: string) => { const s = store.getStore()?.scope; return !s || s.includes(link); };
// A folder the run itself linked part-way (a project the Quartermaster started: newproject.service.ts) is
// part of it from then on: for this run's agents and every quest it sends after. The run's scope
// is one list shared by everything that runs inside it, so it is changed where it is, not copied.
export function bringIntoScope(link: string) {
  const ctx = store.getStore();
  if (!ctx) return;
  if (ctx.scope && !ctx.scope.includes(link)) ctx.scope.push(link);
  const out = ctx.without?.indexOf(link) ?? -1;
  if (out >= 0) ctx.without!.splice(out, 1);
}
// The folders the user left or took out of this conversation (so the crew can be told it was on purpose).
export const leftOutHere = () => store.getStore()?.without ?? [];
// The model picked for this conversation, for whoever it's with (not for the quests they send out).
export const conversationModel = () => store.getStore()?.model;
export const currentOutside = () => store.getStore()?.outside ?? [];
export const currentThread = () => store.getStore()?.thread;
export const currentCarries = (): string[] => { const c = store.getStore(); return c?.carries ?? (c?.replyTo ? [c.replyTo] : []); };
// A side question's run: what it does stays out of the feed (events.service.ts).
export const inSideRun = () => store.getStore()?.side ?? false;
// A run that wasn't a message of yours: its crew's runs overtake nothing in the journal (oplog.service.ts).
export const runsBeside = () => store.getStore()?.beside ?? false;

export type ExpeditionOpts = { id?: string; budget?: number; signal?: AbortSignal; unattended?: boolean;
  workspaces?: Record<string, Workspace>; steering?: Steering; project?: string; scope?: string[]; without?: string[]; model?: string; thread?: string; replyTo?: string; carries?: string[]; outside?: string[]; side?: boolean; beside?: boolean };

export const newSteering = (): Steering => ({ messages: [], waiters: new Set() });
export function steer(s: Steering, text: string, to?: string) {
  s.messages.push({ text, at: Date.now(), ...(to ? { to } : {}) });
  for (const wake of [...s.waiters]) wake();
}
// What has been said since `seen` that is for `who`: to everyone, or to them alone. seen: where the next look starts.
export function steersSince(s: Steering | undefined, seen: number, who?: string): { texts: string[]; seen: number } {
  if (!s) return { texts: [], seen };
  return { texts: s.messages.slice(seen).filter((m) => !m.to || m.to === who).map((m) => m.text), seen: s.messages.length };
}
// Something is out that will speak to `who` when it's back: hold(+1) as it goes, and hold(-1) once
// what it said is in (steer first, then let go), so whoever waits on it reads it before finishing.
export function hold(s: Steering, who: string, by: 1 | -1) {
  const holds = (s.holds ??= new Map());
  const n = Math.max(0, (holds.get(who) ?? 0) + by);
  if (n) holds.set(who, n); else holds.delete(who);
  for (const wake of [...s.waiters]) wake();
}
export const holding = (s: Steering | undefined, who: string | undefined) => !!who && (s?.holds?.get(who) ?? 0) > 0;
// Until something more is said, a hold is let go, or the run is stopped.
export function steerChanges(s: Steering, signal?: AbortSignal): Promise<void> {
  return new Promise((ok) => {
    if (signal?.aborted) return ok();
    const wake = () => { s.waiters.delete(wake); signal?.removeEventListener("abort", wake); ok(); };
    s.waiters.add(wake);
    signal?.addEventListener("abort", wake, { once: true });
  });
}

// The runs going in this process, for whoever is about to do something to a folder they work in
// (atwork.service.ts). A side question's isn't one: it only reads.
export type RunGoing = Pick<RunContext, "workspaces" | "scope" | "folders"> & { id?: string };
const going = new Set<RunContext>();
export const runsGoing = (): RunGoing[] => [...going].map((c) => ({ id: c.expeditionId, workspaces: c.workspaces, scope: c.scope, folders: c.folders }));
export const currentFolders = () => store.getStore()?.folders;
// Called inside each run as it starts, before anything in it has run.
let atStart: (() => void) | null = null;
export const onRunStart = (fn: () => void) => { atStart = fn; };

// A new expedition: fresh tally, optional budget in dollars, stop signal, and unattended mode.
export function withExpedition<T>(opts: ExpeditionOpts, fn: () => Promise<T>): Promise<T> {
  const ctx: RunContext = { ledger: { spent: 0, budget: opts.budget }, expeditionId: opts.id, signal: opts.signal, unattended: opts.unattended,
    workspaces: opts.workspaces, steering: opts.steering, project: opts.project, scope: opts.scope, without: opts.without, model: opts.model, thread: opts.thread, replyTo: opts.replyTo, ...(opts.carries ? { carries: opts.carries } : {}), outside: opts.outside, ...(opts.side ? { side: true } : {}), ...(opts.beside ? { beside: true } : {}), folders: new Map() };
  return store.run(ctx, async () => {
    if (!opts.side) going.add(ctx);
    try {
      atStart?.();
      return await fn();
    } finally {
      going.delete(ctx);
    }
  });
}

// A quest inside the current expedition (same tally, stop signal, and mode; its own id).
// lead: this quest is whoever you're talking to yourself (a direct chat), so the model you picked
// for the conversation is theirs. A quest the Quartermaster sends out isn't: it keeps its own model.
// depth: 1 for a quest; a helper sent by a quest is one further out than whoever sent it.
// work: what it is for (see Work). Left out, it is a quest sent without a plan step.
export function withQuest<T>(questId: string, fn: () => Promise<T>, lead = false, depth = 1, work?: Work): Promise<T> {
  const parent = store.getStore();
  return store.run({ ...parent, ledger: parent?.ledger ?? { spent: 0 }, questId, model: lead ? parent?.model : undefined, depth, work }, fn);
}

// The same run, working somewhere else in these linked folders: a quest in its own worktree
// (questtrees.service.ts). The file tools, the shell, the checks and the checkpoints all follow it.
export function withWorkspaces<T>(extra: Record<string, Workspace>, fn: () => Promise<T>): Promise<T> {
  const parent = store.getStore();
  if (!Object.keys(extra).length) return fn();
  return store.run({ ...parent, ledger: parent?.ledger ?? { spent: 0 }, workspaces: { ...parent?.workspaces, ...extra } }, fn);
}
// A quest at work: where it works in the linked folders is `view` itself, not a copy, so a folder
// it moves into a worktree of part-way (a key it sets there) is where every call after works, and
// claims is how it takes the folders it changes (none: it takes nothing as it goes).
export function withQuestFolders<T>(view: Record<string, Workspace>, claims: FolderClaims | undefined, fn: () => Promise<T>): Promise<T> {
  const parent = store.getStore();
  return store.run({ ...parent, ledger: parent?.ledger ?? { spent: 0 }, workspaces: view, claims }, fn);
}
