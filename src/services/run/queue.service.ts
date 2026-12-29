import { legacyOnly } from "../chatgpt/scope.service.js";
// The work queue: several expeditions at once and, past the limit, work waiting its turn. It holds
// what's waiting and what's running, makes a message sent from the page into a piece of work, keeps
// the queue on disk across a restart, stops work, and sends a goal's next round (which goes
// through the same queue, so the two live in one file). Mission control (server.ts) calls it.
import { randomUUID } from "node:crypto";
import { emit, onEvent } from "./events.service.js";
import { campClosing, markCampClosing } from "./oplog.service.js";
import { cardLapsed, lapsedRun, leftBy, stoppedBeforeItClosed, youStopped } from "./kept.service.js";
import { stopProcs } from "./procs.service.js";
import { declineAsksOf, onCardLapsed } from "./ask.service.js";
import { markRead, newSteering, unkeptIn, unreadIn, type Steering } from "./context.service.js";
import { runExpedition, runDirect, runChat, CHAT } from "./quartermaster.service.js";
import { afterRound, checkOwed, clearGoal, continuationPrompt, goalFor, goalWaits, loadGoals, needsYou, nextRound, runEndsGoal, setGoal, stopGoal, type Goal } from "./goals.service.js";
import { chainNote, chainReady, unchain } from "./chains.service.js";
import { buildRequest, type Attachment, type RequestContent } from "./attachments.service.js";
import { titleConversation } from "./titles.service.js";
import { recentEvents } from "./livefeed.service.js";
import { findCrew } from "../crew/crew.service.js";
import { parallelLimit, pickUpMode } from "../outposts/settings.service.js";
import { GENERAL, projectOf } from "../projects/conversations.service.js";
import { loadLinks } from "../projects/links.service.js";
import { afterRun } from "../memory/keeping.service.js";
import { runFinished } from "../integrations/jiramoments.service.js";
import { isPaused } from "../../stores/pause.store.js";
import { pausedUntil, pauseMessage } from "../../stores/limits.store.js";
import { modelFor } from "../../providers/models.provider.js";
import { specOf } from "../../config/roster.js";
import { allQuests, isSmall } from "../../stores/questlog.store.js";
import { allTurns, carriedOnBy, cutOffStatus, threadFor, turnOf, turnsOf } from "../../stores/threads.store.js";
import { followResume, loadQueue, planRestore, RESTARTED, saveQueue, type PickUp, type SavedTrigger, type SavedWork, type SentRequest } from "../../stores/queuefile.store.js";
import { failed } from "../../stores/errlog.store.js";
import { runsSettled } from "../../stores/runstore.store.js";
import { stoppedByYou } from "../../stores/runchain.store.js";
import type { JobSlot } from "../jobs/jobs.service.js";

// Plans held for later that have been started this time the camp is up (a run records it as it starts,
// and this covers one still waiting in the queue), so a second click doesn't start one twice.
const startedPlans = new Set<string>();
export const planStarted = (ask: string) => startedPlans.has(ask);
export const markPlanStarted = (ask: string) => { startedPlans.add(ask); };

// ---------- Several expeditions at once; past the limit, work waits its turn ----------
// Each piece of work has its own expedition id and stop signal, so its events, approvals, and
// Stop button stay its own. The limit (settings "parallel", default 3) keeps a subscription's
// usage limits (or API spend) from draining all at once.
// steering: what you say to it while it runs (the Steer box on its card) reaches the agents working in it.
// task: the request's opening words, for the page's list of what's running and waiting.
// after: a chained request, held until that run has finished. held: the run it waited on didn't
// finish cleanly (how it ended), so it stays put until you start it anyway or take it off.
// said: a message's words in full, and retext: change them while it waits (null if they can't be).
export type Work = { id: string; label: string; run: (signal: AbortSignal, id: string, steering: Steering) => Promise<unknown>; controller?: AbortController; steering: Steering;
  task?: string; after?: string; held?: string; said?: string; retext?: (said: string) => string | null;
  shut?: boolean; // the outpost closed under it: what it leaves is the next start's to deal with, however long it takes to wind down
  thread?: string; // the conversation it's a turn of, when it's one a goal could be set on (goals.service.ts)
  request?: SentRequest; // a message sent from the page, as asked: what's kept on disk to start it after a restart
  trigger?: SavedTrigger; // a trigger's run, as asked for: the same, for work a trigger started (trigger-work.service.ts)
  job?: JobSlot; // a scheduled job's run: the slot it was handed, given back if the outpost closes or goes down under it
  // The model it runs on, as things are set when it's asked: a weekly limit on that one model holds
  // this and nothing else. Left out (or undefined), only the limits on the whole plan do.
  model?: () => string | undefined;
  toldWaiting?: number; // the reset it was last said to be waiting for
  // A run the outpost picked up by itself after a restart cut one off (queuefile.store.ts says what each is).
  resumedFrom?: number; resumedAt?: number; restored?: number };
const queue: Work[] = [];
const running = new Map<string, Work>();
// What's waiting (in order) and what's running, to read: the queue is changed only by the functions here.
export const queuedWork = (): readonly Work[] => queue;
export const runningWork = (): ReadonlyMap<string, Work> => running;

// The queue is kept on disk (queuefile.store.ts), with the runs that are going, so a restart loses
// nothing that was waiting. Written on every change: not before what was kept has been brought
// back (restoreQueue), and not once the camp is closing, when what's left is what the next start picks up.
let queueKept = false;
const keptAs = (w: Work): SavedWork => ({ id: w.id, label: w.label, ...(w.task ? { task: w.task } : {}), ...(w.after ? { after: w.after } : {}),
  ...(w.held ? { held: w.held } : {}), ...(w.thread ? { thread: w.thread } : {}), ...(w.request ? { request: w.request } : {}), ...(w.trigger ? { trigger: w.trigger } : {}), ...(w.job ? { job: w.job } : {}),
  // Winding down: from your Stop, or from a card of it that lapsed, which isn't you stopping it
  // (kept.service.ts says who may carry each on). The outpost's own closing stops them after this is written.
  ...(w.controller?.signal.aborted && leftBy("stopped", w.controller.signal) === "stopped" ? { stopped: true } : {}),
  ...(w.controller && lapsedRun(w.controller.signal) ? { lapsed: true } : {}),
  ...(w.resumedFrom ? { resumedFrom: w.resumedFrom, resumedAt: w.resumedAt, ...(w.restored ? { restored: w.restored } : {}) } : {}),
  ...(unkeptIn(w.steering).length ? { unread: unkeptIn(w.steering) } : {}) });
// Whether the queue as it is now is on disk: false when the save failed (said in the terminal),
// which a send goes by (send.service.ts). again: written even if nothing changed since the last save.
let unsaved: string | undefined;
export function keepQueue(again = false): boolean {
  if (!queueKept) return true;
  try { saveQueue({ queued: queue.map(keptAs), running: [...running.values()].map(keptAs) }, undefined, again); unsaved = undefined; return true; }
  catch (e: any) { unsaved = String(e?.message ?? e); console.error(`💥 saving the queue: ${unsaved}`); return false; }
}
// Why the queue's last save failed, if it did: what's waiting now isn't all on disk.
export const queueUnsaved = (): string | undefined => (queueKept ? unsaved : undefined);
// Asked before a message is taken (send.service.ts): why it can't be kept on disk just now, if it
// can't. The queue's file couldn't be read as the outpost started (it's up all the same, so the
// page can say what's wrong): read again here, and once that works what it holds is brought back
// as a start would have. Or it can't be written: tried now, changed or not.
let unrestored: string | undefined;
export function queueTakesNothing(): string | undefined {
  if (unrestored) { try { restoreQueue(); } catch { /* still can't be read: said below */ } }
  if (unrestored) return unrestored;
  return keepQueue(true) ? undefined : unsaved;
}

// When each run ended (since this start): a conversation's record keeps when a run began, not
// when it finished, and a follow-up signal says how long after the answer you wrote back.
const endedAt = new Map<string, number>();
function noteEnded(id: string) {
  endedAt.set(id, Date.now());
  if (endedAt.size > 500) endedAt.delete(endedAt.keys().next().value!); // the oldest: long past being followed up
}
// The same for a run from before this start, as near as the quest log says: its last piece of work, and how long that took.
export function endOf(id: string): number | undefined {
  const known = endedAt.get(id);
  if (known) return known;
  let end = 0;
  for (const q of allQuests()) if (q.expedition === id && !isSmall(q)) end = Math.max(end, Date.parse(q.time) + (q.seconds || 0) * 1000 || 0);
  return end || undefined;
}
// The run a signal recorded here is about (signals.store.ts): its conversation and project and, where
// its label says, who it was with.
export const aboutWork = (w: Work) => ({
  expedition: w.id,
  ...(w.thread ? { thread: w.thread, project: projectOf(w.thread).id } : {}),
  ...(w.label === "expedition" ? { agent: "quartermaster" } : w.label === "chat" ? { agent: CHAT } : w.label.startsWith("@") ? { agent: w.label.slice(1) } : {}),
});

export function enqueue(work: Omit<Work, "id" | "steering">): Work {
  legacyOnly();
  const w = { ...work, id: randomUUID(), steering: heardSteering() };
  queue.push(w);
  drain();
  return w;
}
// What's said to a piece of work is in the queue's file from the moment it's taken until whoever
// leads the run has read it (context.service.ts, listener): written as either happens.
// What's said is written before it's answered as taken. That it was read is written once the
// transcript it went into is on disk ("read" is said when that save has been queued, and the
// file follows when the write has landed): killed in between, the file still has it unread, and
// it is carried on rather than lost.
function heardSteering(): Steering {
  const s = newSteering();
  s.changed = (what, which) => {
    if (what === "said") return keepQueue();
    void runsSettled().then(() => { for (const m of which ?? []) if (m.read) m.kept = true; keepQueue(); });
  };
  return s;
}

// ---------- What you said to a run that it never read ----------
// A message is taken for a run while it's in the list of what's running, and read by whoever leads
// it at their next step (context.service.ts, listener). One they can no longer read is never
// dropped: it goes to the next turn, as a reply to that run in its conversation, waiting behind it
// in the queue like a message you had queued yourself. So it starts when the run has ended cleanly,
// is held for your say if the run didn't (chains.service.ts), can be reworded or taken off while it
// waits, and is in the queue's file across a restart. That happens here in two places: as the
// message arrives, when the lead has already had its last look (the closing review is running,
// the changes are being sealed); and as the run ends, for anything said earlier that the lead
// never got to (it ran out of turns, failed or was stopped first).
// Several are a line, in the order they were said, behind whatever was already waiting in that
// conversation: each starts when the one before it has finished, never two at once.
// null: the run has no conversation to reply in (a scheduled job that keeps none).
function carriedWork(run: string, text: string): Omit<Work, "id" | "steering"> | null {
  const found = threadFor(run, isRunning);
  if (!found) return null;
  const kind = found.agent === CHAT ? "chat" : found.direct ? "direct" : "expedition";
  const where = { project: projectOf(found.thread).id, links: found.links ?? [], ...(found.without?.length ? { without: found.without } : {}),
    ...(found.jira ? { jira: found.jira } : {}), ...(found.linear ? { linear: found.linear } : {}), ...(found.ticket ? { ticket: found.ticket } : {}), ...(found.model ? { model: found.model } : {}) };
  const after = queue.filter((x) => x.thread === found.thread && x.id !== run).at(-1)?.id ?? run;
  const request: SentRequest = { kind, ...(kind === "direct" ? { to: found.agent } : {}), text, attachments: [], replyTo: run, after, inThread: found.thread, isNew: false, where, editable: true };
  return { ...sentWork(request), thread: found.thread };
}
export function carryOver(run: string, text: string): Work | null {
  const made = carriedWork(run, text);
  if (!made) return null;
  const w = enqueue(made);
  emit({ type: "notice", who: "Queue", emoji: "📨", depth: 0, expeditionId: run,
    text: `What you said came too late for this {expedition} to read, so it goes next, as a reply: "${text.replace(/\s+/g, " ").slice(0, 120)}${text.length > 120 ? "…" : ""}"` });
  return w;
}
// A run has ended: nothing said to it from here is read in it, and what it never read is carried on.
function carryUnread(w: Work) {
  w.steering.over = true;
  // The outpost is closing: the queue's file has what's unread with the run, as the next start finds it (restoreQueue).
  if (closed || w.shut) return;
  const left = unreadIn(w.steering);
  if (!left.length) return;
  markRead(w.steering);
  for (const text of left) {
    if (carryOver(w.id, text)) continue;
    // (No conversation to carry it into: said where you'll see it, since nothing more can be done with it.)
    emit({ type: "notice", who: "Queue", emoji: "📨", depth: 0, expeditionId: w.id,
      text: `What you said came too late for this {expedition} to read, and it has no conversation to carry it on in, so nothing was done with it: "${text.replace(/\s+/g, " ").slice(0, 120)}${text.length > 120 ? "…" : ""}"` });
  }
}

// While your plan's usage limit is used up, nothing new starts; the queue picks up at the reset.
// The same while everything is paused (camp/PAUSE, pause.store.ts): what's queued, chained or sent
// meanwhile waits here, what's running runs on, and it all starts when you resume.
let resumeTimer: NodeJS.Timeout | null = null;
const LOOK_AGAIN = 60_000;
// Until when one piece of work waits for your plan (null: it can start). A model that can't be
// worked out leaves it to the whole plan's limits, and to the run itself to say what it met.
function waitsUntil(w: Work): number | null {
  return pausedUntil(Date.now(), modelOf(w));
}
function modelOf(w: Work): string | undefined {
  try { return w.model?.(); } catch { return undefined; }
}
// Work held back by its own model's limit is passed over, and what's behind it goes on. Nothing on
// the page says so by itself (the pause it shows is the whole plan's), so it's said here, once.
function sayWaitsForModel(w: Work, until: number) {
  if (w.toldWaiting === until) return;
  w.toldWaiting = until;
  emit({ type: "notice", who: "Queue", emoji: "⏳", depth: 0,
    text: `"${w.task ?? w.label}" is waiting: ${pauseMessage(until, modelOf(w))} It starts by itself after that. For sooner, give whoever it's for another model, or take it off the queue and send it again on one.` });
}
export function drain() {
  if (closed) return; // the camp is closing: nothing new starts, and the queue file stays as the next start should find it
  const paused = pausedUntil();
  if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
  if (paused) {
    resumeTimer = setTimeout(drain, Math.min(paused - Date.now() + 1000, 2_000_000_000));
    resumeTimer.unref();
  }
  while (!paused && !isPaused() && running.size + beside.size < parallelLimit()) {
    const at = queue.findIndex((w) => ready(w) && !waitsUntil(w));
    if (at < 0) break;
    const w = queue.splice(at, 1)[0];
    w.controller = new AbortController();
    running.set(w.id, w);
    const said = w.resumedFrom ? sayPickedUp(w) : undefined;
    w.run(w.controller.signal, w.id, w.steering)
      .then((r) => { carryUnread(w); return w.thread ? goalAfter(w, r) : undefined; }, async (err: any) => {
        carryUnread(w);
        // (A run that failed outright ended too: its goal is settled as after any run, and doesn't stay active with nothing to move it.)
        if (w.thread) await goalAfter(w, { status: w.controller?.signal.aborted ? "stopped" : "error", text: "" }).catch((e: any) => failed("goal", e));
        throw err;
      })
      .catch((err: any) => failed(w.label, err, { expedition: w.id }))
      .finally(() => {
        said?.();
        running.delete(w.id);
        noteEnded(w.id);
        emit({ type: "changed", what: "queue" });
        drain();
      });
  }
  if (!paused && !isPaused()) {
    // What's left waiting for its own model. Looked at again each minute as well as at the reset:
    // you may have given it another model meanwhile.
    const waits = queue.filter(ready).flatMap((w) => { const until = waitsUntil(w); return until ? [{ w, until }] : []; });
    for (const { w, until } of waits) sayWaitsForModel(w, until);
    if (waits.length) {
      resumeTimer = setTimeout(drain, Math.min(...waits.map(({ until }) => until - Date.now() + 1000), LOOK_AGAIN));
      resumeTimer.unref();
    }
  }
  keepQueue();
  emit({ type: "changed", what: "queue" });
}

// ---------- A side question (side.service.ts) ----------
// It starts at once: it doesn't wait behind the conversation it asks about, or in the queue at all.
// While it runs it takes one of the parallel places, so work that's waiting sees one fewer free.
// It's kept apart from the runs: it isn't a turn of any conversation, the page doesn't list it as
// work under way, and a restart has nothing of it to pick up. Stop reaches it by its id.
const beside = new Map<string, AbortController>();
export const besideWork = (): ReadonlySet<string> => new Set(beside.keys());
export function startBeside(run: (signal: AbortSignal, id: string) => Promise<unknown>, id: string = randomUUID()): string {
  legacyOnly();
  const controller = new AbortController();
  beside.set(id, controller);
  void run(controller.signal, id)
    .catch((err: any) => failed("side question", err, { expedition: id }))
    .finally(() => { beside.delete(id); drain(); });
  return id;
}
export function stopBeside(id: string): boolean {
  const c = beside.get(id);
  if (!c || c.signal.aborted) return false;
  c.abort();
  return true;
}

// A run the outpost picked up by itself says so on its card, once it has one. It's also when
// the clock starts for telling a restart that keeps cutting it off (queuefile.store.ts).
function sayPickedUp(w: Work): () => void {
  w.resumedAt = Date.now();
  const off = onEvent((e) => {
    if (e.type !== "expedition_start" || e.id !== w.id) return;
    off();
    emit({ type: "notice", who: "Restart", emoji: "⏪", depth: 0, expeditionId: w.id,
      text: `Picked up after the restart${w.restored ? ` (⏪ ${w.restored} message${w.restored === 1 ? "" : "s"})` : ""}` });
  });
  return off;
}

// A chained request waits for the run it follows (chains.service.ts).
export const inFlight = (id: string) => running.has(id) || queue.some((q) => q.id === id);
const ready = (w: Work) => chainReady(w, inFlight);

// Which model a run led by this crew member is on (Work.model): the conversation's own, else as that
// member is set in the project. Someone who isn't on the crew any more has none to wait for.
export const ledBy = (who: string, project?: string | null, run?: string) => (): string | undefined => {
  const spec = who === CHAT || who === "quartermaster" ? { id: who } : specOf(who);
  return run ?? (spec && modelFor(spec, { project }));
};

// A message sent from the page, as a piece of work, made from what was asked: so it starts the
// same way whether it was sent just now or brought back from camp/queue.json after a restart.
// built: what it says, as read when it was sent; left out, it's read when it starts.
export function sentWork(r: SentRequest, built?: { content: RequestContent; attached: Attachment[] }): Omit<Work, "id" | "steering"> {
  const words = (said: string) => (r.named ? said.match(/^@\w+\s+([\s\S]+)$/)?.[1] ?? "Take a look at what I attached." : said);
  const whom = { agent: r.named ? findCrew(r.named)?.id : undefined, project: r.where.project };
  const request = () => (built ??= buildRequest(words(r.text), r.attachments, undefined, whom));
  const where = r.where;
  // Worked out when it starts, not now: a chained request follows what its predecessor ended up doing.
  const chained = () => {
    const c = chainedWork();
    return r.hookContext ? { ...c, extraSystem: [r.hookContext, c.extraSystem].filter(Boolean).join("\n\n") } : c;
  };
  const chainedWork = () => {
    if (!r.after) return { workspaces: r.workspaces, links: where.links, extraSystem: undefined as string | undefined };
    const before = turnOf(r.after);
    const named = new Set(loadLinks().map((l) => l.name));
    return {
      workspaces: r.workspaces ?? (r.replyTo ? undefined : before?.workspaces),
      links: [...new Set([...where.links, ...(before?.links ?? []), ...Object.keys(before?.workspaces ?? {})])].filter((l) => named.has(l) && !(where.without ?? []).includes(l)),
      extraSystem: chainNote(before, !!r.inThread && before?.thread === r.inThread),
    };
  };
  // While it waits its turn, what you wrote can be changed (the status stack's Edit). Who it's
  // for and what's attached stay as they were; a goal it set is reworded with it.
  const retext = r.editable ? (said: string) => {
    const to = said.match(/^@(\w+)\s+([\s\S]+)$/);
    // (A panel's words are its brief, whoever they begin with: who it goes to was said beside them.)
    if (r.panel ? false : r.named ? to?.[1].toLowerCase() !== r.named.toLowerCase() : to && findCrew(to[1])) return "It stays with whoever it was for. To send it to someone else, take it off and send a new one.";
    r.text = said;
    built = { content: buildRequest(words(said), r.attachments, undefined, whom).content, attached: request().attached };
    const goal = r.goal && goalFor(r.goal.thread);
    if (r.goal && goal?.set === r.goal.set) r.goal = { thread: r.goal.thread, set: setGoal(r.goal.thread, r.named ? said.replace(/^@\w+\s+/, "") : said, goal.maxRounds).set };
    return null;
  } : undefined;
  const task = (r.named ? r.text.match(/^@\w+\s+([\s\S]+)$/)?.[1] ?? r.text : r.text).replace(/\s+/g, " ").slice(0, 90);
  const base = { task, after: r.after, said: r.text, retext, request: r };
  // A Resume of a run a trigger or a job started: on record as theirs, and unattended as it was (send.service.ts).
  const startedBy = { ...(r.by ? { by: r.by } : {}), ...(r.unattended ? { unattended: true } : {}) };
  // (A next step goes straight to the member it names, on the model that member is set to.)
  const model = r.kind === "chat" ? ledBy(CHAT, GENERAL, where.model) : r.kind === "direct" ? ledBy(r.to!, where.project, where.model)
    : r.step ? ledBy(r.step.who, where.project) : ledBy("quartermaster", where.project, where.model);
  if (r.kind === "chat") return { ...base, model, label: "chat", run: async (signal, id, steering) => {
    const c = chained();
    const res = await runChat(request().content, { attached: request().attached, signal, id, replyTo: r.replyTo, resume: r.resume, steering, stillRunning: inFlight, links: c.links, without: where.without, model: where.model, extraSystem: c.extraSystem });
    if (r.isNew) void titleConversation(id, r.text, res.text);
    return res;
  } };
  if (r.kind === "direct") return { ...base, model, label: `@${r.to}`, run: async (signal, id, steering) => {
    const c = chained();
    const res = await runDirect(r.to!, request().content, "direct", request().attached, signal, id, r.replyTo, { workspaces: c.workspaces, steering, stillRunning: inFlight, ...where, links: c.links, extraSystem: c.extraSystem, aside: !!r.aside, resume: r.resume, ...(r.handed ? { carriedOut: r.handed } : {}), ...startedBy });
    if (r.isNew && res) void titleConversation(id, r.text, res.text);
    if (res && !r.aside) void afterRun({ run: id, who: r.to!, project: where.project, task: r.text, reply: res.text });
    if (res && !r.aside) void runFinished(id, res.status).catch(() => { /* the ticket goes without */ });
    return res;
  } };
  return { ...base, model, label: "expedition", run: async (signal, id, steering) => {
    const c = chained();
    // review: have this run's changes reviewed before it reports, whatever the project and camp are set to.
    const res = await runExpedition(request().content, { attached: request().attached, signal, id, replyTo: r.replyTo, resume: r.resume, workspaces: c.workspaces, steering, stillRunning: inFlight, ...where, links: c.links, extraSystem: c.extraSystem,
      ...(typeof r.review === "boolean" ? { review: r.review } : {}), ...(r.plan ? { approvedPlan: r.plan } : {}), ...(r.step ? { nextStep: r.step } : {}), ...(r.panel ? { panel: r.panel } : {}), ...startedBy });
    if (r.isNew) void titleConversation(id, r.text, res.text);
    void afterRun({ run: id, who: "quartermaster", project: where.project, task: r.text, reply: res.text });
    void runFinished(id, res.status).catch(() => { /* the ticket goes without */ });
    return res;
  } };
}

// What was waiting when the camp last went down goes back on the queue, as it was: the same ids,
// the same order, what was attached. What waited behind a run the restart cut off is held until
// that run is resumed (or you start it anyway); the rest carries on by itself (queuefile.store.ts).
export function restoreQueue() {
  if (closed) return;
  let saved: ReturnType<typeof loadQueue>;
  // (Can't be read: nothing is kept from here, since a file that wasn't read is never saved over (atomic.ts), and sends are refused until it can be.)
  try { saved = loadQueue(); unrestored = undefined; } catch (e: any) { unrestored = String(e?.message ?? e); throw e; }
  queueKept = true;
  if (!saved.queued.length && !saved.running.length) { keepQueue(); settleGoals(true); return; }
  const all = allTurns();
  const turns = new Map(all.map((t) => [t.expedition, t.status]));
  const began = (id: string) => turns.has(id) || recentEvents().some((e) => e.type === "expedition_start" && e.id === id);
  const plan = planRestore(saved, { began, endedAs: (id) => turns.get(id) });
  const mode = pickUpMode();
  let back = 0;
  for (const s of plan.queue) {
    // A trigger's run is made again by the trigger's side (trigger-work.service.ts), which this file can't import.
    let built: Omit<Work, "id" | "steering"> | null | undefined;
    try { built = s.request ? sentWork(s.request) : triggerWork?.(s.trigger!); }
    catch (e: any) { failed(s.label, e); }
    if (!built) { console.log(`   Not brought back after the restart: ${s.task || s.label} (it couldn't be made again; ask for it again).`); continue; }
    const w: Work = { ...built, id: s.id, label: s.label, steering: heardSteering(), after: s.after, held: s.held, thread: s.thread };
    // (Taken off the queue with something already said to it, and it never began: it reads that as it starts.)
    for (const text of s.unread ?? []) w.steering.messages.push({ text, at: Date.now() });
    if (s.task) w.task = s.task;
    if (s.resumedFrom) Object.assign(w, { resumedFrom: s.resumedFrom, resumedAt: s.resumedAt, restored: s.restored });
    if (s.request?.plan) startedPlans.add(s.request.plan.ask); // a plan already on its way isn't started a second time
    queue.push(w);
    back++;
  }
  if (back) console.log(`   ${back} waiting request${back === 1 ? " is" : "s are"} back in the queue from before the restart.`);
  // What you had said to a run that was going, which whoever led it hadn't read: each is a reply
  // behind that run now (carriedWork). Behind one the restart cut off it waits as anything queued
  // there does: until that run is resumed, or you start it anyway.
  const cut = new Set(plan.cutOff);
  let said = 0;
  for (const r of saved.running) {
    if (!r.unread?.length || !began(r.id)) continue; // (one that never began is back in the queue, and reads them as it starts)
    for (const text of r.unread) {
      const made = carriedWork(r.id, text);
      if (!made) { console.log(`   Said to ${r.task || r.label} before the restart, and not read: it has no conversation to carry it on in ("${text.replace(/\s+/g, " ").slice(0, 80)}").`); continue; }
      // (Straight behind the run the restart cut off, it is held as anything queued there is; behind another that waits, it waits for that one.)
      queue.push({ ...made, id: randomUUID(), steering: heardSteering(), ...(made.after === r.id && cut.has(r.id) ? { held: RESTARTED } : {}) });
      said++;
    }
  }
  if (said) console.log(`   ${said} message${said === 1 ? "" : "s"} said to a run the restart cut off ${said === 1 ? "waits" : "wait"} behind it, as ${said === 1 ? "a reply" : "replies"}.`);
  for (const d of plan.dropped) if (!d.request && !d.job && !d.trigger) console.log(`   Not brought back after the restart: ${d.task || d.label} (it starts again by its own means, or you can ask for it again).`);
  // A scheduled job the camp closed (or went down) under, waiting or part-way: its slot was
  // stamped as run when it was handed out, so without this it would be skipped until the next one.
  // The scheduler hands the slot back and the next tick runs the job, once. A job you stopped
  // yourself had left the queue by then, so it isn't here and stays stopped.
  const wasRunning = new Set(saved.running.map((r) => r.id));
  for (const s of [...saved.running, ...saved.queued]) {
    if (!s.job) continue;
    try { lostSlot?.(s.job, wasRunning.has(s.id)); } catch (e: any) { failed(s.label, e); }
  }
  // A run you had stopped, which the outpost closed or was killed under before it had wound down:
  // it isn't picked up (planRestore), and what it left is marked as a stopped run's, so that only
  // Resume carries it on and a new message in its conversation starts clean.
  const threadOf = new Map(all.map((t) => [t.expedition, t.thread]));
  for (const r of saved.running) {
    const thread = threadOf.get(r.id) ?? r.thread;
    if (r.stopped && thread && ["running", "interrupted", "stopped"].includes(String(turns.get(r.id)))) stoppedBeforeItClosed(thread, r.id);
  }
  // The runs the restart cut off part-way are picked up as a click on Resume would pick them up
  // (send.service.ts): each waits its turn like anything else, so not past a pause or a used-up
  // limit. One that was cut off again minutes after being picked up is left for you instead.
  for (const c of plan.pickUp) {
    if (c.again) {
      leave(c, true);
      console.log(`   Left for you: ${c.task || c.id} was cut off again soon after it was picked up.`);
      emit({ type: "notice", who: "Restart", emoji: "⏪", depth: 0, expeditionId: c.id, text: "Cut off again within minutes of being picked up, so it's left for you. Resume it when whatever keeps restarting the {camp} is sorted out." });
    } else if (c.lapsed || mode === "ask") leave(c); // (one whose card lapsed was waiting on you already)
    else if (mode === "on" && pickUp) {
      void pickUp(c.id, c.times).then((problem) => { if (problem) throw new Error(problem); })
        .catch((e: any) => { leave(c); console.error(`💥 picking up ${c.task || c.id}: ${e?.message ?? e}`); });
    }
  }
  const auto = mode === "on" ? plan.pickUp.filter((c) => !c.again && !c.lapsed).length : 0;
  if (auto) console.log(`   ${auto} run${auto === 1 ? "" : "s"} the restart cut off ${auto === 1 ? "is" : "are"} being picked up.`);
  drain();
  settleGoals(true, new Set(mode === "on" && pickUp ? plan.pickUp.filter((c) => !c.again && !c.lapsed).map((c) => c.id) : []));
}
// Set by the triggers' side (trigger-work.service.ts): a trigger's run kept on disk, made into work again.
// null: it can't be (the queue says so and drops it).
let triggerWork: ((saved: SavedTrigger) => Omit<Work, "id" | "steering"> | null) | null = null;
export const onTriggerWork = (fn: typeof triggerWork) => { triggerWork = fn; };
// Set by what sends a resume (send.service.ts), which this file can't import: resolves to what went wrong, if anything did.
let pickUp: ((id: string, times: number) => Promise<string | undefined>) | null = null;
export const onPickUp = (fn: typeof pickUp) => { pickUp = fn; };

// Cut-off runs that wait on you: set to ask first, or cut off twice in a row. The page shows each
// on a card, until it's resumed or you say to leave it. (Not kept: after another restart the
// run still has its Resume, as any run does.)
const waitingOnYou = new Map<string, { id: string; task: string; again: boolean }>();
const WAITS_WITH_RUN = "Its run was cut off by a restart and is waiting on you. The goal goes on when that run does: Resume it, or reply.";
function leave(c: PickUp, again = false) {
  waitingOnYou.set(c.id, { id: c.id, task: c.task ?? "", again });
  // (A goal on its conversation waits with it, and says so: settleGoals.)
  const thread = turnOf(c.id)?.thread;
  if (thread) goalWaits(thread, WAITS_WITH_RUN);
  emit({ type: "changed", what: "queue" });
}
// (One a message of yours has carried on since isn't waiting any more.)
export const cutOffWaiting = () => [...waitingOnYou.values()].filter((c) => !carriedOnBy(c.id));
// Whether a run that was cut off goes on only when someone resumes it: it's one of those, or nothing
// is picked up by itself here. (It says nothing of a run that ended: ask only about one cut off.)
export const leftForYou = (id: string) => pickUpMode() === "off" || cutOffWaiting().some((c) => c.id === id);
export function leaveCutOff(id: string): boolean {
  const had = waitingOnYou.delete(id);
  if (had) emit({ type: "changed", what: "queue" });
  return had;
}
// Set by whoever runs scheduled jobs (ticks.service.ts), which this file can't import.
let lostSlot: ((slot: JobSlot, wasRunning: boolean) => void) | null = null;
export const onLostSlot = (fn: typeof lostSlot) => { lostSlot = fn; };

// Stop one expedition (or, with no id, everything running): cancel its calls and answer the
// approvals it's waiting on with "no". A queued one is simply taken off the queue.
export function stopWork(id?: string): string[] {
  const stopped: string[] = [];
  const waiting = id ? queue.findIndex((w) => w.id === id) : -1;
  if (waiting >= 0) {
    const held = stuck(queue[waiting]); // (held for your say: the goal was settled when the run before it ended)
    const [w] = queue.splice(waiting, 1);
    unchain(queue, w); // what was queued behind it keeps waiting for what it waited for
    stopped.push(w.label);
    // Its goal has nothing left to carry it on: one whose conversation never started goes with
    // it, and any other ends here, to be taken up again when you say.
    if (!held && w.thread && goalFor(w.thread)?.status === "active" && !threadBusy(w.thread)) {
      if (turnsOf(w.thread).length > 0) stopGoal(w.thread, runEndsGoal("stopped")!);
      else clearGoal(w.thread);
    }
  }
  for (const w of running.values()) {
    if (id && w.id !== id) continue;
    if (!w.controller || w.controller.signal.aborted) continue;
    // Said now that it is you stopping it, and written down (kept.service.ts): the outpost may close
    // or be killed before the run has wound down. Not when it is the outpost closing that stops it.
    if (!closed) youStopped(w.controller.signal, w.thread, w.id);
    w.controller.abort();
    stopped.push(w.label);
    declineAsksOf(w.id);
  }
  for (const side of beside.keys()) if (!id || side === id) stopBeside(side); // (not named in what was stopped: it's no run of a conversation's)
  if (stopped.length) { keepQueue(); emit({ type: "changed", what: "queue" }); }
  return stopped;
}

// A card of a run lapsed (ask.service.ts, CARD_LIMIT_MS): nobody answered it in a day. The run
// ends there, waiting on you, and gives its place to what's waiting. It is ended as Stop ends one
// (its signal is aborted and its other cards come down), so it never carries on with
// the "no" as if it were yours; but it isn't you stopping it, so what it kept is a break's
// (kept.service.ts): Resume, or a reply, carries it on. Its page says why (the notice, the card
// marked lapsed, the run's Resume).
function lapseWork(id: string) {
  const w = running.get(id);
  if (!w?.controller || w.controller.signal.aborted) return;
  cardLapsed(w.controller.signal);
  emit({ type: "notice", who: "Approval", emoji: "⏳", depth: 0, expeditionId: w.id,
    text: "Nobody answered the card in time, so it lapsed and this {expedition} stopped there. It's waiting on you: Resume it, or reply, to carry on from where it was." });
  w.controller.abort();
  declineAsksOf(w.id, "lapsed");
  keepQueue();
  emit({ type: "changed", what: "queue" });
}
onCardLapsed(lapseWork);

export function queuedJob(name: string) {
  return [...running.values(), ...queue].some((w) => w.label === `job:${name}`);
}

// ---------- A goal on a conversation (goals.service.ts) ----------
// When a run in a conversation with a goal ends, the judge is asked and, if there's more to do,
// the next round goes out as a reply in that conversation, through the same queue as a message of
// yours: so the parallel limit, the usage pause, the budget and Stop all apply to it as usual.
export const threadBusy = (thread: string, but?: string) => [...running.values(), ...queue].some((x) => x.thread === thread && x.id !== but);
// Something of this conversation is going, or will start by itself. What is held for your say
// (the run it waited on didn't finish cleanly, so only you start it, or take it off) doesn't
// count: it would keep the conversation's goal and its next-step buttons waiting for good.
// ending: a run that is ending now (it is still in the list of what's running, and its record may
// not have how it ended yet), and how it ended.
type Ending = { id: string; status: string };
const stuck = (x: Work, ending?: Ending): boolean => {
  if (x.held) return x.held !== RESTARTED; // (held by a restart: it goes when the run it waits on is picked up)
  if (!x.after) return false;
  const before = queue.find((q) => q.id === x.after);
  if (before) return stuck(before, ending);
  if (x.after !== ending?.id && running.has(x.after)) return false;
  const ended = x.after === ending?.id ? ending.status : turnOf(x.after)?.status;
  return !!ended && ended !== "done" && !cutOffStatus(ended);
};
export const threadGoing = (thread: string, ending?: Ending) =>
  [...running.values()].some((x) => x.thread === thread && x.id !== ending?.id) || queue.some((x) => x.thread === thread && x.id !== ending?.id && !stuck(x, ending));
async function goalAfter(w: Work, r: unknown) {
  const result = r as { status?: unknown; text?: unknown } | null | undefined;
  if (!w.thread || !result || typeof result.status !== "string") return;
  // The outpost is closing, and that is what ended this run: it was cut off, not finished and not
  // stopped by you. Its goal stays as it is, and goes on when the run does (settleGoals). One
  // that had ended by itself in that moment is noted as not checked yet, for the next start.
  if (closed || w.shut) { if (result.status !== "stopped" && !cutOffStatus(result.status)) checkOwed(w.thread, w.id); return; }
  const signal = w.controller?.signal;
  // A card of the run lapsed: it ended there waiting on you, and so does its goal.
  if (result.status === "stopped" && lapsedRun(signal)) {
    const goal = needsYou(w.thread, "Nobody answered a card in time, so the run stopped there. Answer by resuming the run, then take the goal up again.");
    if (goal) emit({ type: "notice", who: "Goal", emoji: "🎯", depth: 0, text: `The goal needs you. ${goal.lastReason}`, expeditionId: w.id });
    return;
  }
  await goalCheck(w.thread, { id: w.id, status: result.status, text: typeof result.text === "string" ? result.text : "" },
    { notYours: result.status === "stopped" && leftBy("stopped", signal) !== "stopped" });
}
async function goalCheck(thread: string, run: { id: string; status: string; text: string }, o: { notYours?: boolean } = {}) {
  if (goalFor(thread)?.status !== "active") return;
  // You (or a chain) already have something on its way in this conversation: how that run ends decides.
  if (threadGoing(thread, run)) return;
  const turn = turnOf(run.id);
  // A plan you approved to start later is yours to start: no round is sent past it.
  const next = await afterRound(thread, run, { project: projectOf(thread).id, paused: isPaused(), waiting: !!turn?.parked && !turn.parked.aside, ...o });
  // (The judge took a moment, and the outpost began closing meanwhile: the round is on record as due, and the next start sends it.)
  if (closed) return;
  const goal = goalFor(thread);
  const started = next && !threadGoing(thread, run) ? sendGoalRound(next, run.id) : null;
  if (goal?.lastReason && !goal.owed) {
    const text = started ? `Not there yet: ${goal.lastReason} Round ${goal.rounds} of ${goal.maxRounds} is starting.`
      : goal.status === "done" ? `Goal reached. ${goal.lastReason}`
      : goal.status === "blocked" ? `The goal needs you. ${goal.lastReason}`
      : goal.status === "stopped" ? `The goal stopped. ${goal.lastReason}` : "";
    if (text) emit({ type: "notice", who: "Goal", emoji: "🎯", depth: 0, text, expeditionId: started ?? run.id });
  }
}
// One more round: a reply in the conversation, to whoever it's with, saying keep going.
function sendGoalRound(goal: Goal, lastRun: string): string | null {
  const found = threadFor(lastRun, isRunning);
  if (!found) return null;
  const project = projectOf(found.thread).id;
  const brief = continuationPrompt(goal);
  const shown = `Goal, round ${goal.rounds} of ${goal.maxRounds}: ${goal.goal}`;
  const where = { project, links: found.links ?? [], ...(found.without?.length ? { without: found.without } : {}), ...(found.model ? { model: found.model } : {}) };
  const model = found.agent === CHAT ? ledBy(CHAT, GENERAL, where.model) : ledBy(found.direct ? found.agent : "quartermaster", project, where.model);
  const label = "goal", task = shown.replace(/\s+/g, " ").slice(0, 90);
  const w = found.agent === CHAT
    ? enqueue({ label, task, model, thread: found.thread, run: (signal, id, steering) =>
        runChat(brief, { signal, id, replyTo: lastRun, steering, stillRunning: isRunning, links: where.links, without: where.without, model: where.model, by: "goal" }) })
    : found.direct
    ? enqueue({ label, task, model, thread: found.thread, run: async (signal, id, steering) => {
        const r = await runDirect(found.agent, brief, "direct", undefined, signal, id, lastRun, { steering, stillRunning: isRunning, ...where, by: "goal" });
        if (r) void afterRun({ run: id, who: found.agent, project, task: goal.goal, reply: r.text });
        if (r) void runFinished(id, r.status).catch(() => { /* the ticket goes without */ });
        return r;
      } })
    : enqueue({ label, task, model, thread: found.thread, run: async (signal, id, steering) => {
        const r = await runExpedition(brief, { signal, id, replyTo: lastRun, steering, stillRunning: isRunning, displayTask: shown, ...where, by: "goal" });
        void afterRun({ run: id, who: "quartermaster", project, task: goal.goal, reply: r.text });
        void runFinished(id, r.status).catch(() => { /* the ticket goes without */ });
        return r;
      } });
  return w.id;
}
// Start a round yourself: a goal set on a conversation that's standing still, or one taken up again.
export function kickGoal(thread: string): boolean {
  if (threadGoing(thread)) return false;
  const last = lastRunOf(thread);
  const goal = last ? nextRound(thread, last.expedition) : null;
  return !!goal && !!sendGoalRound(goal, last!.expedition);
}
const lastRunOf = (thread: string) => allTurns().filter((t) => t.thread === thread && !t.aside).pop();

// A goal carries on across a restart, and across a pause. Its rounds aren't kept in the queue's
// file (a round is made from the goal, not from a request), and the judge is asked in the moment
// after a run ends, so going down at either point used to leave the goal active with nothing left
// to move it. Each active goal with nothing of its conversation going is looked at here, at a
// start and when a pause is lifted, by how the conversation's last run stands and what the goal
// has on record about it:
//   - a round was counted after it and never started (`due`: it was waiting its turn, or the
//     outpost went down in the moment between): the round is sent, and not counted again.
//   - its verdict is owed (`checking`: the outpost went down while the judge was being asked, or
//     the run ended as the outpost closed; `owed`: it ended while the outpost was paused): it is
//     judged now, as it would have been.
//   - you stopped it, and the outpost went down before the run had wound down: the goal stops
//     with it, as it does while the outpost is up.
//   - it broke off (the restart cut it off, the outpost closed under it): the goal waits with it,
//     and says so unless the outpost is picking the run up itself, and goes on when the run does. The outpost picking the run up by itself, your Resume, or a
//     reply to it, each end in a run of this conversation, and the judge is asked after that as after
//     any run. A run left for you is never started from here: a goal starts no work that the run's
//     own rule (kept.service.ts) wouldn't.
//   - none of those, at a start: nothing on record says what the goal was waiting for (one left
//     active by a version that lost goals across a restart, or one whose round couldn't be made).
//     Judging it now could start rounds of work on a conversation nobody has touched since, so
//     it waits for you instead, and says so.
// atStart: a start is the outpost's own doing, so it sends a round or asks the judge by itself
// only where it would pick a cut-off run up by itself (the pick-up setting); set to ask first or
// to leave runs alone, the goal waits for you. A pause lifted is your doing, and settles what the
// pause held.
export function settleGoals(atStart = false, pickedUp: Set<string> = new Set()) {
  const byItself = !atStart || pickUpMode() === "on";
  for (const g of loadGoals()) {
    if (g.status !== "active") continue;
    const last = lastRunOf(g.thread);
    if (!last) continue;
    if (threadGoing(g.thread)) {
      // (All that waits is held by the restart behind a run that waits on you: the goal waits with that run too, and says so.)
      const onlyHeld = ![...running.values()].some((x) => x.thread === g.thread) && queue.every((x) => x.thread !== g.thread || x.held === RESTARTED);
      if (atStart && onlyHeld && brokeOff(last) && !pickedUp.has(last.expedition)) goalWaits(g.thread, WAITS_WITH_RUN);
      continue;
    }
    const yours = stoppedByYou(last.thread, last.expedition);
    const due = g.due === last.expedition, owed = g.owed === last.expedition || g.checking === last.expedition;
    if (!due && !owed) {
      if (yours && (cutOffStatus(last.status) || last.status === "stopped")) { stopGoal(g.thread, runEndsGoal("stopped")!); continue; }
      // (At a start, a run the outpost isn't picking up itself waits on you, and its goal says so: this start left it, or an earlier one did.)
      if (brokeOff(last)) { if (atStart && !pickedUp.has(last.expedition)) goalWaits(g.thread, WAITS_WITH_RUN); continue; }
      if (last.parked && !last.parked.aside) continue; // (a plan you set to start later: the goal waits for you to start it, as it did)
      if (atStart) needsYou(g.thread, "A restart came before this goal's last run was checked. Take the goal up again to carry it on.");
      continue;
    }
    if (!byItself) { needsYou(g.thread, "A restart came before this goal's next step. Take the goal up again to carry it on."); continue; }
    if (due) {
      if (!isPaused()) sendGoalRound(g, last.expedition);
      continue;
    }
    void goalCheck(g.thread, { id: last.expedition, status: last.status, text: last.reply }, { notYours: last.status === "stopped" && !yours }).catch((e) => failed("goal", e));
  }
}
// A run that didn't end on its own terms and wasn't stopped by you: on record as still running or
// interrupted, or as stopped with no Stop of yours on its conversation's chain (how a run the
// outpost closed under is written down in the moment it has left).
const brokeOff = (t: { thread: string; expedition: string; status: string }) =>
  (cutOffStatus(t.status) || t.status === "stopped") && !stoppedByYou(t.thread, t.expedition);
// The pause is lifted: the queue starts again, and runs that ended meanwhile get their verdict.
export function afterResume() {
  drain();
  settleGoals();
}

export const isRunning = (id: string) => running.has(id) || queue.some((q) => q.id === id);
// A conversation with a run of it going or waiting (one it could be moved away from mid-flight, say).
export const busyToMove = (thread: string, runs: string[]) => threadBusy(thread) || runs.some(isRunning);

// A run the restart cut off has been resumed (as another run): what waited behind it follows the new one.
export function followResumed(cutOff: string, resumedAs: string) {
  waitingOnYou.delete(cutOff);
  if (followResume(queue, cutOff, resumedAs)) drain();
}

// The camp is closing. What's waiting, and what was running, is written as the next start should
// find it; then every run is stopped and the queue emptied. Says how many of each there were.
let closed = false;
// (For tests that go through a close and a start in one process: the queue as a fresh start has it.)
export function reopenQueueForTests() {
  closed = false; queueKept = false; unsaved = undefined; unrestored = undefined;
  queue.length = 0; running.clear(); waitingOnYou.clear();
  markCampClosing(false);
}
export function closeQueue(): { stopped: string[]; waiting: number } {
  closed = true;
  // Said before anything is stopped: a run that ends because of this keeps its journal and its
  // transcript open, as a camp that was killed would leave them, so it can be picked up again.
  markCampClosing();
  keepQueue(); queueKept = false; // what's waiting, and what was running, as the next start finds it
  for (const w of running.values()) w.shut = true;
  const stopped = stopWork();
  void stopProcs("all").catch(() => 0); // the crew's background processes (the exit hook finishes off any still there)
  const waiting = queue.length;
  queue.length = 0;
  return { stopped, waiting };
}
