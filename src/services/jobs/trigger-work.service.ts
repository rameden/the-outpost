// Work a trigger starts (triggers.service.ts says what's new; this puts it on the queue), and the poll
// that looks for it. Mission control (server.ts) starts the poll and calls these from its routes.
import { randomUUID } from "node:crypto";
import { briefFor, defaultSources, loadTriggers, pollDue, pollTrigger, POLL_MS, type Trigger, type TriggerItem } from "./triggers.service.js";
import { enqueue, ledBy, onTriggerWork, queuedWork, runningWork, type Work } from "../run/queue.service.js";
import type { Workspace } from "../run/context.service.js";
import type { SavedTrigger } from "../../stores/queuefile.store.js";
import { runExpedition, runDirect, CHAT } from "../run/quartermaster.service.js";
import { titleConversation } from "../run/titles.service.js";
import { linkedRepos, prepareWorkspaces } from "../projects/repos.service.js";
import { fileConversation, projectOf } from "../projects/conversations.service.js";
import { threadFor } from "../../stores/threads.store.js";
import { isPaused } from "../../stores/pause.store.js";
import { pausedUntil } from "../../stores/limits.store.js";
import { failed } from "../../stores/errlog.store.js";

// ---------- Triggers: work that starts when an issue or ticket arrives (triggers.service.ts) ----------
// Each new item starts an ordinary expedition, filed under the trigger's project. Nobody is at the
// page when a trigger fires, so it runs unattended, as a scheduled job does: its plan goes ahead
// without a card, and what would need your yes (a command outside the sandbox, a post, a connector
// write) is refused at once and said in its report, so no run waits on a card holding a slot.
//
// It throws when the work can't be started; the trigger then doesn't count the item as seen, says
// so on its card and tries again on a later look (triggers.service.ts). A trigger set to work in a
// new worktree never works in the linked folder itself: if the worktree can't be made, the item
// fails. Once it's on the queue it's kept there with what it was for (SavedTrigger), so a restart
// while it waits starts it again (queue.service.ts: restoreQueue, which calls back here).
export async function startFromTrigger(t: Trigger, item: TriggerItem) {
  // pollTrigger never hands one of these on; nothing else may either.
  // A ticket left alone says why, and may name nobody (nobody on record made it match).
  if (item.why) throw new Error(`${item.id} isn't yours or your listed people's alone (${item.why}), so it doesn't start work by itself.`);
  if (item.outside !== undefined) throw new Error(`${item.id} is from outside the repository, so it doesn't start work by itself.`);
  if (t.kind === "github-pr" && item.pr) return startFromPull(t, item, await briefFor(t, item));
  let workspaces: Record<string, Workspace> | undefined;
  if (t.worktree) {
    const wanted = t.link ? [t.link] : projectOf(undefined, t.project).links ?? [];
    const repos = new Set((await linkedRepos((l, why) => { if (wanted.includes(l.name)) throw new Error(`links/${l.name} couldn't be read, so no worktree could be made: ${why}`); }))
      .filter((r) => r.access === "write").map((r) => r.link));
    if (t.link && !repos.has(t.link)) throw new Error(`links/${t.link} can't be written to, so no worktree could be made, and a trigger set to work in one doesn't work in the linked folder itself.`);
    const chosen = Object.fromEntries(wanted.filter((l) => repos.has(l)).map((l) => [l, { mode: "new" as const, branch: `camp/${t.kind === "jira" || t.kind === "linear" ? item.id.toLowerCase() : `issue-${item.id.slice(1)}`}` }]));
    if (Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, item.title, randomUUID());
  }
  const w = enqueue(itemWork({ trigger: kept(t), item, ...(workspaces ? { workspaces } : {}), by: `trigger:${t.name}` }));
  fileUnder(t, w.id, () => projectOf(undefined, t.project).id);
}

// Once the run is on the queue the hand-off is made: nothing after it may throw out of the hand-off,
// or the trigger would count the item as not started and start it again on its next look. Filing
// the conversation under the project needs the run's id, so it comes after, and a failure there
// (its file can't be written) is logged; the run goes ahead, filed under General.
function fileUnder(t: Trigger, id: string, project: () => string) {
  try { fileConversation(id, project()); }
  catch (e) { failed(`trigger ${t.name}`, e); }
}

// What a trigger's run keeps of its trigger: what starts the work, not what it has seen.
const kept = (t: Trigger): SavedTrigger["trigger"] => ({ name: t.name, kind: t.kind, task: t.task, ...(t.link ? { link: t.link } : {}),
  ...(t.describe ? { describe: true } : {}), ...(t.project ? { project: t.project } : {}), ...(t.worktree ? { worktree: true } : {}) });
const asTrigger = (s: SavedTrigger): Trigger => ({ ...s.trigger, enabled: true, created: "" });
const stillRunning = (id: string) => runningWork().has(id) || queuedWork().some((q) => q.id === id);

// An issue's or ticket's work, as the queue holds it. The brief is read when it starts.
function itemWork(s: SavedTrigger): Omit<Work, "id" | "steering"> {
  const t = asTrigger(s), item = s.item, workspaces = s.workspaces;
  const project = projectOf(undefined, t.project);
  const links = [...new Set([...(t.link ? [t.link] : []), ...Object.keys(workspaces ?? {})])];
  const shown = `${t.kind === "jira" || t.kind === "linear" ? item.id : `Issue ${item.id}`}: ${item.title}`;
  return { label: s.by, task: shown.slice(0, 90), trigger: s, model: ledBy("quartermaster", project.id), run: async (signal, id, steering) => {
    const brief = await briefFor(t, item);
    const r = await runExpedition(brief, { signal, id, steering, stillRunning, displayTask: shown, workspaces, project: project.id, links, by: s.by, unattended: true,
      ...(item.jira ? { jira: item.jira } : {}), ...(item.linear ? { linear: item.linear } : {}) });
    void titleConversation(id, shown, r.text);
    return r;
  } };
}

// Something new on one of your pull requests (pulls.service.ts). Feedback carries on the conversation
// that did the work, so the crew has what was done and why in front of it; with no such
// conversation it starts one. New commits to describe go to the Scribe, who steps into that
// conversation for the one turn. Fired by the trigger, it runs unattended (above): the plan goes
// ahead and a new description or review isn't posted, it's put in the report. Brought to the crew
// with a click from the brief (by "brief"), you're there, so what happens next waits for you: a
// plan to approve, or the exact new description on a card.
export function startFromPull(t: Trigger, item: TriggerItem, brief: string, by = `trigger:${t.name}`) {
  const p = pullWork({ trigger: kept(t), item, by }, brief);
  const w = enqueue(p.work);
  if (!p.replyTo) fileUnder(t, w.id, () => p.project);
  return { id: w.id, thread: p.thread ?? w.id };
}
// brief: as it was made when the work was asked for; made again when it starts, after a restart.
function pullWork(s: SavedTrigger, given?: string) {
  const t = asTrigger(s), item = s.item, by = s.by, pr = item.pr!;
  const unattended = by.startsWith("trigger:");
  const found = threadFor(pr.continues, stillRunning);
  // The Quartermaster's conversations are carried on; someone else's (a chat with one crew member) is left as it is.
  const thread = found && (pr.describe || !found.direct) && found.agent !== CHAT ? found : null;
  const replyTo = thread ? pr.continues : undefined;
  const project = projectOf(thread?.thread, t.project);
  const links = [...new Set([...(thread?.links ?? []), ...(t.link ? [t.link] : [])])];
  const shown = `Pull request #${pr.number}: ${pr.describe ? "new commits to describe" : "new feedback"} (${item.title})`;
  const brief = async () => given ?? briefFor(t, item);
  const work: Omit<Work, "id" | "steering"> = pr.describe
    ? { label: by, task: shown.slice(0, 90), trigger: s, model: ledBy("scribe", project.id), run: async (signal, id, steering) => {
        const r = await runDirect("scribe", await brief(), "direct", undefined, signal, id, replyTo, { steering, stillRunning, project: project.id, links, by, unattended, aside: !!thread && thread.agent !== "scribe" });
        if (!replyTo && r) void titleConversation(id, shown, r.text);
        return r;
      } }
    : { label: by, task: shown.slice(0, 90), trigger: s, model: ledBy("quartermaster", project.id, thread?.model), run: async (signal, id, steering) => {
        const r = await runExpedition(await brief(), { signal, id, steering, stillRunning, displayTask: shown, replyTo, project: project.id, links, by, unattended, ...(thread?.model ? { model: thread.model } : {}) });
        if (!replyTo) void titleConversation(id, shown, r.text);
        return r;
      } };
  return { work, replyTo, thread: thread?.thread, project: project.id };
}

// A trigger's run that was waiting when the outpost last went down, made into work again.
onTriggerWork((s) => (s.item.pr && s.trigger.kind === "github-pr" ? pullWork(s).work : itemWork(s)));

// One pass at a time. A call that comes in while a pass is going isn't dropped and doesn't start a
// second pass beside it: it marks the pass to run once more when it ends (however many calls came
// in meanwhile, one more), and its promise settles when that rerun has. A pass that throws is
// reported and the next one runs as ever; the promise never rejects. force: a call asking for a
// look at every trigger now (Check now) makes the rerun it's waiting for a forced one.
export function oneAtATime(pass: (force: boolean) => Promise<void>, report: (e: unknown) => void = (e) => failed("triggers", e)) {
  let going: Promise<void> | null = null, again = false, forceAgain = false;
  return (force = false): Promise<void> => {
    if (going) { again = true; forceAgain ||= force; return going; }
    going = (async () => {
      let f = force;
      for (;;) {
        try { await pass(f); } catch (e) { report(e); }
        if (!again) break;
        f = forceAgain; again = forceAgain = false;
      }
    })().finally(() => { going = null; });
    return going;
  };
}

// The triggers that are on, each in turn: one that throws is logged and the rest still look.
// Ordinary passes look only at the triggers that are due (pollDue); a forced one at all of them.
async function pass(force: boolean) {
  if (pausedUntil() || isPaused()) return;
  for (const t of loadTriggers().filter((x) => x.enabled && (force || pollDue(x)))) {
    try { await pollTrigger(t, defaultSources, (item) => startFromTrigger(t, item)); }
    catch (e) { failed(`trigger ${t.name}`, e); }
  }
}
const poll = oneAtATime(pass);
// Look now: from a route (a new trigger's first look, Check now), every trigger that's on.
export const pollTriggers = (force = true) => poll(force);

// Every minute (POLL_MS), and once 15s after start. Returns what stops them (for tests).
export function startTriggerPolls(tick: () => unknown = () => pollTriggers(false)) {
  const every = setInterval(() => void tick(), POLL_MS);
  const first = setTimeout(() => void tick(), 15_000);
  every.unref?.(); first.unref?.();
  return () => { clearInterval(every); clearTimeout(first); };
}
