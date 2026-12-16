// Work a trigger starts (triggers.service.ts says what's new; this puts it on the queue), and the poll
// that looks for it. Mission control (server.ts) starts the poll and calls these from its routes.
import { randomUUID } from "node:crypto";
import { briefFor, defaultSources, loadTriggers, pollDue, pollTrigger, POLL_MS, type Trigger, type TriggerItem } from "./triggers.service.js";
import { enqueue, queuedWork, runningWork } from "../run/queue.service.js";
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
async function startFromTrigger(t: Trigger, item: TriggerItem) {
  const brief = await briefFor(t, item);
  if (t.kind === "github-pr" && item.pr) return startFromPull(t, item, brief);
  const project = projectOf(undefined, t.project);
  let workspaces: Awaited<ReturnType<typeof prepareWorkspaces>> | undefined;
  if (t.worktree) {
    const repos = new Set((await linkedRepos()).filter((r) => r.access === "write").map((r) => r.link));
    const wanted = t.link ? [t.link] : project.links ?? [];
    const chosen = Object.fromEntries(wanted.filter((l) => repos.has(l)).map((l) => [l, { mode: "new" as const, branch: `camp/${t.kind === "jira" || t.kind === "linear" ? item.id.toLowerCase() : `issue-${item.id.slice(1)}`}` }]));
    try { if (Object.keys(chosen).length) workspaces = await prepareWorkspaces(chosen, item.title, randomUUID()); }
    catch (e: any) { failed(`trigger ${t.name}`, e); }
  }
  const links = [...new Set([...(t.link ? [t.link] : []), ...Object.keys(workspaces ?? {})])];
  const shown = `${t.kind === "jira" || t.kind === "linear" ? item.id : `Issue ${item.id}`}: ${item.title}`;
  const stillRunning = (id: string) => runningWork().has(id) || queuedWork().some((q) => q.id === id);
  const w = enqueue({ label: `trigger:${t.name}`, task: shown.slice(0, 90), run: async (signal, id, steering) => {
    const r = await runExpedition(brief, { signal, id, steering, stillRunning, displayTask: shown, workspaces, project: project.id, links, by: `trigger:${t.name}`, unattended: true,
      ...(item.jira ? { jira: item.jira } : {}), ...(item.linear ? { linear: item.linear } : {}) });
    void titleConversation(id, shown, r.text);
    return r;
  } });
  fileConversation(w.id, project.id);
}

// Something new on one of your pull requests (pulls.service.ts). Feedback carries on the conversation
// that did the work, so the crew has what was done and why in front of it; with no such
// conversation it starts one. New commits to describe go to the Scribe, who steps into that
// conversation for the one turn. Fired by the trigger, it runs unattended (above): the plan goes
// ahead and a new description or review isn't posted, it's put in the report. Brought to the crew
// with a click from the brief (by "brief"), you're there, so what happens next waits for you: a
// plan to approve, or the exact new description on a card.
export function startFromPull(t: Trigger, item: TriggerItem, brief: string, by = `trigger:${t.name}`) {
  const pr = item.pr!;
  const unattended = by.startsWith("trigger:");
  const stillRunning = (id: string) => runningWork().has(id) || queuedWork().some((q) => q.id === id);
  const found = threadFor(pr.continues, stillRunning);
  // The Quartermaster's conversations are carried on; someone else's (a chat with one crew member) is left as it is.
  const thread = found && (pr.describe || !found.direct) && found.agent !== CHAT ? found : null;
  const replyTo = thread ? pr.continues : undefined;
  const project = projectOf(thread?.thread, t.project);
  const links = [...new Set([...(thread?.links ?? []), ...(t.link ? [t.link] : [])])];
  const shown = `Pull request #${pr.number}: ${pr.describe ? "new commits to describe" : "new feedback"} (${item.title})`;
  const w = pr.describe
    ? enqueue({ label: by, task: shown.slice(0, 90), run: async (signal, id, steering) => {
        const r = await runDirect("scribe", brief, "direct", undefined, signal, id, replyTo, { steering, stillRunning, project: project.id, links, by, unattended, aside: !!thread && thread.agent !== "scribe" });
        if (!replyTo && r) void titleConversation(id, shown, r.text);
        return r;
      } })
    : enqueue({ label: by, task: shown.slice(0, 90), run: async (signal, id, steering) => {
        const r = await runExpedition(brief, { signal, id, steering, stillRunning, displayTask: shown, replyTo, project: project.id, links, by, unattended, ...(thread?.model ? { model: thread.model } : {}) });
        if (!replyTo) void titleConversation(id, shown, r.text);
        return r;
      } });
  if (!replyTo) fileConversation(w.id, project.id);
  return { id: w.id, thread: thread?.thread ?? w.id };
}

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
