// A message sent from the page (POST /api/send): who it is for, which conversation it carries on,
// where it works, and the work put in the queue for it. It says what to answer; the route
// (src/routes/run.routes.ts) sends that.

import { randomUUID } from "node:crypto";
import { emit } from "./events.service.js";
import { linkedRepos, prepareWorkspaces } from "../projects/repos.service.js";
import { CHAT } from "./quartermaster.service.js";
import { listModels } from "../../providers/models.provider.js";
import { findCrew, mentionedCrew } from "../crew/crew.service.js";
import { w as word } from "../crew/words.service.js";
import { setGoal } from "./goals.service.js";
import { noteAsked } from "../jobs/nightshift.service.js";
import { allTurns, carriedOnBy, latestDirect, threadFor, turnOf } from "../../stores/threads.store.js";
import { type SentRequest } from "../../stores/queuefile.store.js";
import { keptMessages } from "../../stores/runstore.store.js";
import { pickUpFrom, stoppedByYou } from "../../stores/runchain.store.js";
import { ASIDE_BRIEFS, isAsideBrief } from "../../config/review.js";
import { buildRequest, type Attachment } from "./attachments.service.js";
import { linkSent } from "../integrations/slackthreads.service.js";
import { advanceTicket, getTicket, OUTPOST_KEY } from "../projects/tickets.service.js";
import { loadLinks } from "../projects/links.service.js";
import { fileConversation, projectOf, GENERAL } from "../projects/conversations.service.js";
import { webAccessOf } from "./webaccess.service.js";
import { isAutoChoice } from "../routing/routing.service.js";
import { noteFollowup, recordSignal, sendsFindingsBack, signalText } from "../../stores/signals.store.js";
import { steer, steeringOver } from "./context.service.js";
import { campClosing } from "./oplog.service.js";
import { answerAsk, isWaiting, openAsks, refusedFromAway, wasWithdrawn } from "./ask.service.js";
import { onlyHere } from "../outposts/here.service.js";
import { refuse } from "../../utils/http.js";
import { oneTicket } from "../integrations/trackers.service.js";
import { writeBackTo } from "../integrations/writeback.service.js";
import { campHooksFor } from "./hooks.service.js";
import { markStepSent, stepSent, stepToSend, type NextStep } from "./nextstep.service.js";
import { turnsWithChecks } from "../projects/checkrows.service.js";
import { pickPanel, readSeats, type Panel } from "./panel.service.js";
import { fields, isTrue, optionalText, sent, strings, text as textOf, type Body } from "../../utils/body.js";
import type { WorkspaceChoice } from "../projects/repos.service.js";
import { aboutWork, carryOver, endOf, enqueue, followResumed, inFlight, keepQueue, markPlanStarted, onPickUp, planStarted, queuedWork, queueTakesNothing, queueUnsaved, runningWork, sentWork, stopWork, threadBusy, threadGoing, type Work } from "./queue.service.js";

export interface Answer { status: number; body: unknown }
const answer = (status: number, body: unknown): Answer => ({ status, body });

// What a message may carry: each field is explained where sendMessage reads it. The ones the
// page may send in more than one form (a model or null, a goal or true) come as they were sent.
export const SENT = {
  planSelection: sent, policy: sent, providerPolicy: sent, provider: sent, registrationRef: sent,
  text: textOf, attachments: sent, resume: optionalText, start: optionalText, next: optionalText, replyTo: optionalText,
  aside: isTrue, brief: sent, chat: sent, project: sent, jira: optionalText, linear: optionalText, ticket: optionalText,
  after: optionalText, workspaces: sent, use: strings, without: strings, model: sent, review: sent, goal: sent, panel: readSeats, slack: sent,
};
export type Sent = Body<typeof SENT>;

const notKept = (why?: string) => `This wasn't sent: the outpost can't keep its queue on disk just now, so a restart would lose it, and nothing was started. ${why ?? "The queue's file couldn't be written."} Send it again once that file can be read and written.`;
export async function sendMessage(body: Sent): Promise<Answer> {
  // Never let the legacy shape reader silently discard plan intent and bill a default provider.
  if (body.planSelection !== undefined || body.policy !== undefined || body.providerPolicy !== undefined
    || body.registrationRef !== undefined || body.provider === "chatgpt_plan"
    || (body.model != null && (typeof body.model !== "string" || /^chatgpt_plan(?::|$)/.test(body.model)))) {
    return answer(400, { error: "Use the local plan pilot. No request sent." });
  }
  noteAsked(); // the night shift waits until you've been quiet a while
  return body.resume ? resumeCutOff(body.resume, { said: body }) : send(body);
}

// { resume: <expedition id> }: pick up a run that was cut off or stopped, from what it had done:
// its crew's transcripts, their journal and its plan are kept for this (kept.service.ts). A run you
// stopped is carried on only from here; a new message after it starts clean.
// Resume on the page comes here, and so does the outpost itself for a run a restart cut off
// (queue.service.ts: restoreQueue), so the two start the same run. said: what was sent with it, if
// anything was. auto: the outpost is doing it, and how many times in a row that makes for this work.
// A run a trigger or a scheduled job started had nobody there: its plan went ahead without a card,
// and what needs a yes was refused. Its Resume, the outpost's or yours, carries that on (the run's
// turn keeps `by` across a restart), since it carries on a transcript that began from an issue's or
// a job's text that nobody looked at. A message you type into that conversation is yours: it is
// attended, as any reply is.
export const startedUnattended = (by: string | undefined): by is string => !!by && /^(trigger|job):/.test(by);
export const PICK_UP ="Pick up where this left off and finish the job. Check what's already done before redoing anything.";
const NOTHING_SAID = fields(SENT)({});
// A run is carried on once: a second run from the same place would do the same work again beside
// the first, or over what it did. Says why this one can't be resumed, if something already has it.
const resuming = new Set<string>(); // being resumed at this moment, and not in the queue yet
function alreadyCarriedOn(id: string): string | undefined {
  // Its Resume, or a reply to it: that carries on a run that broke off as Resume does (kept.service.ts),
  // though not one you stopped. (One held after a restart is waiting for this very Resume.)
  const thread = turnOf(id)?.thread;
  const onlyByResume = !!thread && stoppedByYou(thread, id);
  const takesUp = ({ request: r, held }: Work) => !!r && r.replyTo === id && !r.aside && (!!r.resume || (!held && !onlyByResume));
  if (resuming.has(id) || [...runningWork().values()].some(takesUp)) return "That run has already been picked up, and the run carrying it on is going now.";
  if (queuedWork().some(takesUp)) return "That run has already been picked up. The run carrying it on is waiting its turn in the queue.";
  const by = carriedOnBy(id);
  if (!by) return undefined;
  if (runningWork().has(by)) return "That run has already been picked up, and the run carrying it on is going now.";
  return turnOf(by)?.status === "done" ? "That run was already picked up and finished by a later one. Reply in the conversation to go on from there."
    : "That run was already picked up by a later one, which didn't finish either. Resume the later one instead.";
}
export async function resumeCutOff(id: string, o: { said?: Sent; auto?: number } = {}): Promise<Answer> {
  // A run that's still going (or waiting its turn) has nothing to pick up: a second run beside it would only get in its way.
  if (runningWork().has(id) || queuedWork().some((q) => q.id === id)) return answer(409, { error: "That run is still going, so there's nothing to resume. Reload the page if it isn't showing as running." });
  const already = alreadyCarriedOn(id);
  if (already) return answer(409, { error: already });
  // (Without its turn on record there's no conversation to carry on: it would start a new one.)
  if (o.auto && !turnOf(id)) return answer(404, { error: "That run's conversation isn't on record." });
  const said = o.said ?? NOTHING_SAID;
  // A panel comes back as one (panel.service.ts): the same seats (those whose member is still with
  // the crew), sent the brief they had. It's read from the run's turn, since nothing sent with a Resume says it.
  const was = turnOf(id)?.panel;
  resuming.add(id);
  try { return await send({ ...said, resume: id, text: said.text.trim() || PICK_UP, panel: was?.seats.filter((s) => findCrew(s.name)) }, o.auto, was?.brief); }
  finally { resuming.delete(id); }
}
onPickUp(async (id, times) => {
  if (alreadyCarriedOn(id)) return undefined; // something has it (a Resume of yours that was waiting, say): nothing to do, and nothing to put to you
  const a = await resumeCutOff(id, { auto: times });
  return a.status === 200 ? undefined : String((a.body as { error?: unknown }).error ?? a.status);
});

// panelBrief: on the Resume of a panel, the brief it was first sent with.
async function send(body: Sent, auto?: number, panelBrief?: string): Promise<Answer> {
  let text = body.text.trim();
  const attachments: Attachment[] = Array.isArray(body.attachments) ? body.attachments.slice(0, 30) : [];
  const resume = body.resume;
  let carriesOn = resume ?? body.replyTo; // the run this message follows: a resume or a plan being started says which
  // { start: <plan card id> }: start a plan you approved earlier to start later. It carries on
  // the conversation it was planned in, already approved, and goes once.
  let held: { text: string; ask: string } | undefined;
  const start = body.start;
  if (start !== undefined) {
    const planned = allTurns().find((t) => t.parked?.ask === start);
    if (!planned?.parked) return answer(404, { error: "That plan can't be found any more. Ask for it again." });
    if (planned.parked.aside) return answer(410, { error: "That plan was set aside, so it won't start. Start the plan that took its place, or ask for it again." });
    if (planStarted(start) || allTurns().some((t) => t.started === start)) return answer(409, { error: "That plan has already been started." });
    held = planned.parked;
    carriesOn = planned.expedition;
    text ||= "Start the plan.";
  }
  // { next: <step id> }: send the next step offered at the end of a run, with its button
  // (nextstep.service.ts). It carries on that conversation, goes once, and only while that run is
  // still the conversation's latest, with nothing else going or waiting in it.
  // Offered by a crew member you wrote to yourself, who said it was a teammate's job (redirectStep):
  // that one has no Quartermaster in it, so the request goes to the teammate as a message from you
  // would, stepping into the conversation for the turn (handed).
  let step: NextStep | undefined;
  let handed: NextStep | undefined;
  if (body.next !== undefined) {
    const id = body.next;
    const check = stepToSend(turnsWithChecks(id), id, (s) => stepSent(s) || queuedWork().some((q) => q.request?.step?.id === s || q.request?.handed === s));
    if (!check.ok) return answer(check.status, { error: check.error });
    const from = turnOf(check.expedition);
    if (from && threadGoing(from.thread)) return answer(409, { error: "Something else is going in this conversation, so this wasn't sent. Reply instead, or send it once that's done." });
    carriesOn = check.expedition;
    if (from?.direct) { handed = check.step; text = `@${handed.who} ${handed.brief}`; }
    else { step = check.step; text ||= step.label; }
  }
  // { aside: true, brief: "opinion" | "review" }, with "@who" as the text: the standing brief for a second opinion or a review (review.ts).
  const brief: unknown = body.brief;
  if (body.aside && isAsideBrief(brief) && /^@\w+$/.test(text)) text = `${text} ${ASIDE_BRIEFS[brief]}`;
  if (!text && attachments.length === 0) return answer(400, { error: "Empty request" });
  if (!text) text = "Take a look at what I attached.";
  // { panel: [{ name: "artificer" }, { name: "wizard", model: "gpt-6.2-sol" }, …] }: the message is a
  // brief for each of those seats at once, every one reading alone, and the Quartermaster compares
  // their reports (/parallel: panel.service.ts). A seat is a crew member and, if it named one, the
  // model it runs on, so one member can be on it twice. They come as they were typed, beside the
  // text and not in it. It is always the crew's work: not a message to whoever the text begins
  // with, and not a plain chat.
  let panel: Panel | undefined;
  if (body.panel?.length) {
    if (held || step) return answer(400, { error: `A panel can't be sent with a plan to start or a next step. Send it as a message of its own.` });
    const picked = await pickPanel(body.panel);
    if ("error" in picked) return answer(400, { error: picked.error });
    panel = { seats: picked.seats, ...(panelBrief ? { brief: panelBrief } : {}), ...(picked.notes.length ? { notes: picked.notes } : {}) };
  }
  const direct = panel ? null : text.match(/^@(\w+)\s+([\s\S]+)$/) ?? (attachments.length ? text.match(/^@(\w+)$/) : null);
  let who = direct ? findCrew(direct[1]) : undefined;
  if (direct && !who) return answer(400, { error: `No ${word("crew")} member named "${direct[1]}"` });
  // The camp's UserPromptSubmit hooks (hooks.service.ts), on a message you wrote (not a resume or a
  // plan being started): they can add context for its run, or stop it here, with the reason in the feed.
  let hookContext: string | undefined;
  if (!resume && !held && !step) {
    const carries = carriesOn ?? (body.chat && who && who.id !== "quartermaster" ? latestDirect(who.id) : undefined);
    const said = await campHooksFor("UserPromptSubmit", { prompt: text, session: body.replyTo, ...(body.replyTo ? { run: { expedition: body.replyTo } } : {}) },
      { who: "Hooks", emoji: "🪝", depth: 0, ...(body.replyTo ? { expeditionId: body.replyTo } : {}) },
      undefined, webAccessOf(projectOf(carries ? turnOf(carries)?.thread : undefined, body.project).id));
    if (said.blocked) return answer(422, { error: `A hook stopped this message, so it wasn't sent (${said.blocked.command}): ${said.blocked.reason}`, blocked: true });
    hookContext = said.context ?? undefined;
  }
  const built = buildRequest(direct ? direct[2] ?? "Take a look at what I attached." : text, attachments, undefined,
    { agent: who?.id, project: projectOf(carriesOn ? turnOf(carriesOn)?.thread : undefined, body.project).id });
  const attached = built.attached;
  // A follow-up: { replyTo: <expedition id> } continues that conversation with whoever it was
  // with (unless the message names someone else). An agent's chat page sends { chat: true }
  // to carry on its latest direct chat.
  let replyTo = carriesOn;
  if (!replyTo && body.chat && who && who.id !== "quartermaster") replyTo = latestDirect(who.id);
  const stillRunning = (id: string) => runningWork().has(id) || queuedWork().some((q) => q.id === id);
  const thread = threadFor(replyTo, stillRunning);
  // In a plain chat (which has no crew), "@scribe" anywhere in the message hands it to them,
  // not only at the start. In a chat that's going, they step in for the turn and read it.
  const inChat = thread ? thread.agent === CHAT : projectOf(undefined, body.project).id === GENERAL;
  const handOff = !direct && !panel && inChat ? mentionedCrew(text) : undefined;
  if (handOff) who = handOff;
  // { aside: true }: someone else steps into the conversation for this one turn (a second
  // opinion, a review): it reads the conversation, and the conversation stays who it was with.
  const aside = (body.aside || !!handOff || !!handed) && !!thread && !!who && who.id !== "quartermaster";
  // "@quartermaster" in a plain chat that's going puts the crew on that conversation: he takes it
  // over from there, reading what was said, rather than starting a conversation of his own.
  // A panel sent in one does the same: it is the crew's work from there.
  const takeOver = !!thread && thread.agent === CHAT && (who?.id === "quartermaster" || !!panel);
  if (!thread || (who && who.id !== thread.agent && !aside && !takeOver)) replyTo = undefined; // addressed to someone else: a fresh start
  if (panel && thread?.direct) replyTo = undefined; // (so is a panel sent where you were talking to one of them)
  // { jira: "APP-123" } or { linear: "ENG-12" }: the ticket a new conversation is working on, in its
  // tracker; a reply keeps its conversation's. (A conversation works on one ticket: Jira's wins if both are sent.)
  const { jira, linear } = replyTo ? { jira: thread?.jira, linear: thread?.linear } : oneTicket({ jira: body.jira, linear: body.linear });
  // { ticket: "OP-3" }: the same for an Outpost ticket (tickets.service.ts). It has to be one that's there.
  const ownKey = (body.ticket ?? "").trim().toUpperCase();
  if (!replyTo && ownKey && !(OUTPOST_KEY.test(ownKey) && getTicket(ownKey))) return answer(400, { error: `There's no ticket ${ownKey} any more.` });
  const ticket = replyTo ? thread?.ticket : ownKey || undefined;
  const target = who ?? (replyTo && thread?.direct ? findCrew(thread.agent) : undefined);
  // { workspaces: { <link>: { mode: "new", branch? } | { mode: "existing", path } } }: work in a
  // worktree of that linked repo instead of the linked checkout. A reply without it stays
  // where its conversation was working.
  // { after: <run id> }: a chained request. It waits until that run has finished, then starts
  // (told what that run did, and working where it worked unless you chose somewhere else).
  const follows = body.after;
  const after = follows !== undefined && (inFlight(follows) || !!turnOf(follows)) ? follows : undefined;
  if (follows !== undefined && !after) return answer(400, { error: "The work this was to follow can't be found any more. Send it without waiting." });
  let workspaces: Awaited<ReturnType<typeof prepareWorkspaces>> | undefined;
  try {
    // (What each choice says is checked by prepareWorkspaces, which refuses one it can't read.)
    const chosen = body.workspaces && typeof body.workspaces === "object" ? body.workspaces as Record<string, WorkspaceChoice> : undefined;
    if (chosen && Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, direct ? direct[2] ?? text : text, randomUUID());
  } catch (e: any) {
    return answer(400, { error: e.message });
  }
  // { project: <id> }: a new conversation is filed under that project. The run sees that
  // project's folders, plus any linked folder attached or mentioned here or earlier in the
  // conversation, and no others.
  const project = projectOf(replyTo ? thread?.thread : undefined, body.project);
  const named = new Set(loadLinks().map((l) => l.name));
  const mentioned = [...attached.map((a) => a.path ?? ""), text].flatMap((t) => [...t.matchAll(/(?:^|[\s@("'`])links\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
  // { use: [<link>, …] }: folders picked for a new conversation under "Where to work", to be used as
  // they are (their linked checkout). It's how a conversation outside a project is given one.
  // On a reply it brings a folder into the conversation from then on.
  const picked = body.use ?? [];
  // { without: [<link>, …] }: folders this conversation goes without. On a new one, folders of its
  // project it's started without; on a reply, folders taken out from this message on (the reply
  // keeps its conversation's others). One that's attached, mentioned or picked here is in after all.
  const asked = body.without ?? [];
  const links = [...new Set([...(replyTo ? (thread?.links ?? []).filter((l) => !asked.includes(l)) : []), ...mentioned, ...picked, ...Object.keys(workspaces ?? {})])].filter((l) => named.has(l));
  const without = [...new Set([...(replyTo ? thread?.without ?? [] : []), ...asked])].filter((l) => named.has(l) && !links.includes(l));
  // A project can start every new conversation in its own worktree of each of its repos.
  if (!replyTo && !workspaces && !after && project.settings?.workIn === "worktree" && project.links?.length) {
    try {
      // (A folder git gave no answer about fails the send: left out, the run would work in the linked folder itself.)
      const repos = new Set((await linkedRepos((l, why) => { if (project.links!.includes(l.name) && !without.includes(l.name)) throw new Error(`links/${l.name} couldn't be read: ${why}`); }))
        .filter((r) => r.access === "write").map((r) => r.link));
      const chosen = Object.fromEntries(project.links.filter((l) => repos.has(l) && !without.includes(l)).map((l) => [l, { mode: "new" as const }]));
      if (Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, direct ? direct[2] ?? text : text, randomUUID());
    } catch (e: any) {
      return answer(400, { error: `Couldn't set up this project's worktree: ${e.message}` });
    }
  }
  // { model }: the model whoever this conversation is with answers on (a Claude model, or
  // "<provider>:<model>"). A reply keeps its conversation's unless it names another; null goes
  // back to their own. Someone stepping in for a turn (a second opinion) uses their own.
  let model: string | undefined = replyTo ? thread?.model : undefined;
  if (body.model === null) model = undefined;
  else if (typeof body.model === "string" && body.model) {
    const choice = body.model;
    if (!isAutoChoice(choice) && !(await listModels()).models.some((m) => m.id === choice)) return answer(400, { error: `Unknown model "${choice}". Pick another beside the message box.` });
    model = choice;
  }
  if (aside || (takeOver && body.model === undefined)) model = undefined; // (the chat's model was the chat's, not his)
  const where = { project: project.id, links, ...(without.length ? { without } : {}), ...(jira ? { jira } : {}), ...(linear ? { linear } : {}), ...(ticket ? { ticket } : {}), ...(model ? { model } : {}) };
  const isNew = !replyTo;
  const resumes = !!resume && replyTo === resume;
  const by = resumes ? turnOf(resume)?.by : undefined;
  // A plain chat: outside any project, a message with no @ goes to a model and nobody else (no
  // Quartermaster, no plan, no quests). A reply in one stays one. Asking for a worktree, or
  // starting from a ticket, is asking for work to be done, so that still goes to the crew.
  const plain = !who && !aside && !panel && !jira && !linear && !ticket && !workspaces && (replyTo ? thread?.agent === CHAT : project.id === GENERAL);
  // What was asked, kept with the work (and on disk while it waits) so a restart can start it.
  // While it waits it can be reworded: not a plan, a resume or someone stepping in.
  const request: SentRequest = {
    kind: plain ? "chat" : target && target.id !== "quartermaster" ? "direct" : "expedition",
    ...(target && target.id !== "quartermaster" ? { to: target.id } : {}), ...(direct ? { named: direct[1] } : {}),
    text, attachments, ...(replyTo ? { replyTo } : {}), ...(resumes ? { resume: true } : {}), ...(startedUnattended(by) ? { by, unattended: true } : {}), ...(after ? { after } : {}), ...(thread ? { inThread: thread.thread } : {}),
    isNew, where, ...(workspaces ? { workspaces } : {}), ...(typeof body.review === "boolean" ? { review: body.review } : {}),
    ...(held ? { plan: held } : {}), ...(step ? { step } : {}), ...(handed ? { handed: handed.id } : {}), ...(aside ? { aside } : {}), editable: !held && !step && !resume && !aside, ...(hookContext ? { hookContext } : {}),
    ...(panel ? { panel } : {}),
  };
  // A message answered as taken is in the queue's file, so a crash right after the answer doesn't
  // lose it. Where that file can't be written the message is refused instead, before anything of
  // it is on record: asked now, and again once it's in the queue (below).
  const unkept = queueTakesNothing();
  if (unkept) return answer(503, { error: notKept(unkept) });
  const w = enqueue({ ...sentWork(request, built), ...(resume && auto ? { resumedFrom: auto, resumedAt: Date.now(), restored: keptMessages(thread ? pickUpFrom(thread.thread, resume) : resume) } : {}) });
  // (The save with this message in it failed, though the one just before worked: it's taken back off, or stopped if it had started.)
  if (queueUnsaved()) { const why = queueUnsaved(); stopWork(w.id); return answer(503, { error: notKept(why) }); }
  if (held) { markPlanStarted(held.ask); emit({ type: "plan_started", ask: held.ask, run: w.id }); }
  if (step || handed) markStepSent((step ?? handed)!.id);
  // Resuming a run the restart cut off: what was queued behind it waits for this run instead.
  if (resume) followResumed(resume, w.id);
  const position = queuedWork().indexOf(w) + 1; // 0: it started right away
  const conversation = replyTo && thread ? thread.thread : w.id; // a new conversation is named after its first run
  if (isNew) fileConversation(conversation, project.id);
  // A Slack thread the message carries is linked to the conversation, as read that far; so is one
  // sent with it to be linked alone ({ slack: [...] }: slackthreads.service.ts).
  linkSent(conversation, attachments, body.slack);
  // On record (signals.store.ts): this message follows a run that has ended, so it says something
  // about that run: how soon you wrote back, whether to correct it, whether to ask again. The
  // run it's about is the one the conversation is with (someone who stepped in for a turn
  // isn't it). Not while the conversation still has work going or waiting (that's a message
  // sent alongside, not an answer to how it went), and not for starting a plan you'd approved.
  if (replyTo && thread && !held && !step && !auto) {
    const before = allTurns().filter((t) => t.thread === conversation && t.expedition !== w.id);
    const last = [...before].reverse().find((t) => !t.aside) ?? before[before.length - 1];
    const about = { thread: conversation, project: project.id };
    const going = !!last && (stillRunning(last.expedition) || threadBusy(conversation, w.id));
    if (last && !going) noteFollowup(text, { expedition: last.expedition, task: last.task, agent: last.agent, endedAt: endOf(last.expedition) }, about, { resume: !!resume, aside });
    // (A review's findings sent back are that, whenever they're sent.)
    else if (last && !resume && !aside && sendsFindingsBack(text)) recordSignal("sent_back", { why: "review", previous: last.expedition }, { ...about, expedition: last.expedition, agent: last.agent });
  }
  // { goal: true | { maxRounds } }: this message is a goal for the conversation (goals.service.ts):
  // after each run, a judge decides whether it's met, and the conversation carries on until it is.
  // Reworded while it waits in the queue, the goal is what the message says now (sentWork).
  if (!aside) w.thread = conversation;
  if (body.goal && !aside) {
    const goal = setGoal(conversation, direct ? text.replace(/^@\w+\s+/, "") : text, typeof body.goal === "object" ? (body.goal as { maxRounds?: unknown }).maxRounds : undefined);
    request.goal = { thread: conversation, set: goal.set };
  }
  keepQueue();
  // Started from a ticket, with write-back on: say so on the ticket (and move it, if you named a status).
  if (isNew && (jira || linear)) void writeBackTo("start", { jira, linear }, { branch: Object.values(workspaces ?? {})[0]?.branch }).then((note) => { if (note) emit({ type: "notice", who: note.who, emoji: "🔖", depth: 0, text: note.text, expeditionId: w.id }); });
  // Started from an Outpost ticket: it's in progress now (unless it was already further along).
  if (isNew && ticket && advanceTicket(ticket, "doing")) emit({ type: "changed", what: "tickets" });
  return answer(200, { ok: true, id: w.id, position, attached: attached.length, thread: conversation, ...(after ? { after } : {}) });
}

// ---------- Steering, stopping and answering ----------
// What POST /api/steer, /api/stop and /api/answer do (run.routes.ts), here so that Velocity's crew
// member does the same thing through the same code when you ask by voice (velocity.tool.ts). Each
// refuses with the line the page shows.

// Say something to a running expedition. The agents working in it see it on their next step, and
// whoever leads it reads it for the run. What it can no longer read is never taken and dropped:
//   - the run is stopping (you pressed Stop, a card lapsed, the outpost is closing): refused, with why;
//   - whoever leads it has had their last look (the closing review is running, its changes are being
//     sealed): carried to the next turn, as a reply waiting behind the run (queue.service.ts,
//     carryOver), and answered as carried;
//   - said in time and still not read when the run ends (it ran out of turns, failed, was stopped
//     first): carried the same way as the run ends.
export function steerRun(id: string, text: string): { id: string; carried?: true } {
  const w = runningWork().get(id);
  const said = text.trim();
  if (!w) throw refuse(409, `That ${word("expedition")} isn't running any more. Use Reply to follow up.`);
  if (!said) throw refuse(400, "Nothing to send");
  if (campClosing()) throw refuse(409, `The ${word("camp")} is closing, so this wasn't said. Send it again once it's back up.`);
  if (w.controller?.signal.aborted) throw refuse(409, `That ${word("expedition")} is stopping, so it reads nothing more. Use Reply to follow up.`);
  const words = said.slice(0, 8000);
  const late = steeringOver(w.steering);
  if (late && !carryOver(w.id, words)) throw refuse(409, `That ${word("expedition")} is finishing up, so it reads nothing more. Send this as a new message.`);
  if (!late) steer(w.steering, words);
  recordSignal("steered", { text: signalText(said) }, aboutWork(w)); // on record (signals.store.ts)
  if (sendsFindingsBack(said)) recordSignal("sent_back", { why: "review", how: "steered" }, aboutWork(w)); // the page's Fix on a review's findings, said to a run that's still going
  if (!late) emit({ type: "steer", id: w.id, text: words, expeditionId: w.id });
  return { id: w.id, ...(late ? { carried: true as const } : {}) };
}

// Say a message that waits in the queue to a run that's working, now, and take it off the queue:
// one step, so it's never said and still waiting to run as well (the status stack's Steer now).
// What the run can't take is refused as steerRun refuses it, and the message stays where it was.
export function steerQueued(id: string, run: string): { id: string; carried?: true } {
  const w = queuedWork().find((q) => q.id === id);
  if (!w) throw refuse(404, "That one has already started, was said or was taken off.");
  if (w.request?.attachments?.length) throw refuse(409, `This one has attachments, which a run that's working can't take. It goes once the ${word("expedition")} has finished.`);
  const said = steerRun(run, w.retext ? w.said ?? "" : w.task ?? "");
  stopWork(id);
  return said;
}

// Stop one run, or with no id everything that's running. Answers what was stopped, by label.
export function stopRuns(id?: string): string[] {
  // On record (signals.store.ts): each run you stopped while it was going, and how far in it was.
  // (One taken off the queue before it started isn't a run that was stopped.)
  const going = [...runningWork().values()].filter((w) => (!id || w.id === id) && w.controller && !w.controller.signal.aborted);
  const stopped = stopWork(id);
  for (const w of going) {
    const began = Date.parse(turnOf(w.id)?.time ?? "");
    recordSignal("stopped", { label: w.label, ...(Number.isFinite(began) ? { secondsIn: Math.max(0, Math.round((Date.now() - began) / 1000)) } : {}), ...(id ? {} : { all: true }) }, aboutWork(w));
  }
  if (!stopped.length) throw refuse(409, "Nothing is running");
  return stopped;
}

// Answer a card that waits. here: the answer comes from the outpost's own machine; from another,
// what may be answered is the rule a phone's button goes through as well (refusedFromAway,
// ask.service.ts): no pattern, no "always", no yes that keeps commands to run by itself.
export function answerCard(id: string, said: string, here: boolean): void {
  // Withdrawn: its run was stopped or ended, or what asked it is gone, so nothing waits on the answer.
  if (!isWaiting(id)) throw refuse(404, wasWithdrawn(id) ? "That question was withdrawn: the run that asked it was stopped or has ended, so nothing was done" : "That question was already answered");
  const asked = openAsks().find((q) => q.id === id);
  const no = !here && asked ? refusedFromAway(asked, said) : null;
  if (no) throw refuse(403, onlyHere(no.what, no.still));
  noteAsked();
  answerAsk(id, said);
}
