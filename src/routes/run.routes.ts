// Work under way: steering, stopping, pausing and answering it, the queue, goals, limits, and how a reply was rated.

import { emit } from "../services/run/events.service.js";
import { answerAsk, isWaiting, LIKE } from "../services/run/ask.service.js";
import { sendMessage } from "../services/run/send.service.js";
import { steer } from "../services/run/context.service.js";
import { campRuntime } from "../services/outposts/settings.service.js";
import { refreshPlanUsage } from "../providers/claude-code.provider.js";
import { w as word } from "../services/crew/words.service.js";
import { pause, pauseState, resume } from "../stores/pause.store.js";
import { clearGoal, goalFor, resumeGoal, setGoal } from "../services/run/goals.service.js";
import { noteAsked } from "../services/jobs/nightshift.service.js";
import { resumeNow } from "../stores/limits.store.js";
import { allTurns, setPlanAside } from "../stores/threads.store.js";
import { giveFeedback, unratedList } from "../services/memory/feedback.service.js";
import { recordSignal, sendsFindingsBack, signalText } from "../stores/signals.store.js";
import { aboutWork, afterResume, drain, keepQueue, kickGoal, planStarted, queuedWork, runningWork, stopWork } from "../services/run/queue.service.js";
import { notePaused } from "../services/jobs/ticks.service.js";
import { send } from "../utils/http.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { get, post, type Route } from "./router.js";

export const runRoutes: Route[] = [
  // A message from the page: all of it is in send.service.ts, which says what to answer.
  post("/api/send", async ({ res, body }) => {
    const answer = await sendMessage(body);
    return send(res, answer.status, answer.body);
  }),

  // Every run still to rate, newest first: the Rate page's waterfall (feedback.service.ts).
  get("/api/unrated", ({ res }) => send(res, 200, { runs: unratedList() })),

  // Link a folder on your disk ({ path, access: "read" | "write" }) instead of uploading it.
  // Your rating of a finished run ({ id, rating: "up" | "down", note?, keep? }); see feedback.service.ts.
  post("/api/feedback", ({ res, body }) => {
    try {
      const f = giveFeedback(String(body.id ?? ""), { rating: body.rating, note: body.note, keep: body.keep });
      return send(res, 200, { ok: true, rating: f.rating, note: f.note ?? "", kept: f.kept ?? null });
    } catch (e: any) {
      return send(res, 400, { error: e.message });
    }
  }),

  // Say something to a running expedition ({ id, text }). The agents working in it see it on their next step.
  post("/api/steer", ({ res, body }) => {
    const w = runningWork().get(String(body.id));
    const said = String(body.text ?? "").trim();
    if (!w) return send(res, 409, { error: `That ${word("expedition")} isn't running any more. Use Reply to follow up.` });
    if (!said) return send(res, 400, { error: "Nothing to send" });
    steer(w.steering, said.slice(0, 8000));
    recordSignal("steered", { text: signalText(said) }, aboutWork(w)); // on record (signals.store.ts)
    if (sendsFindingsBack(said)) recordSignal("sent_back", { why: "review", how: "steered" }, aboutWork(w)); // the page's Fix on a review's findings, said to a run that's still going
    emit({ type: "steer", id: w.id, text: said.slice(0, 8000), expeditionId: w.id });
    return send(res, 200, { ok: true });
  }),

  // Read your plan's usage figures now (it sends no message, so it uses none of your plan).
  post("/api/limits/refresh", async ({ res }) => {
    if (campRuntime() !== "claude-code") return send(res, 400, { error: `Plan limits only apply when the ${word("crew")} runs on your Claude subscription.` });
    const ok = await refreshPlanUsage(true);
    return send(res, ok ? 200 : 502, ok ? { ok: true } : { error: "Claude Code didn't report your plan's usage. Check that you're signed in (claude /login), then try again." });
  }),

  // Pause everything, or resume (pause.store.ts). { on: true, reason? } stops anything new from
  // starting; what's running carries on. { on: false } lifts it, and the queue starts again.
  post("/api/pause", ({ res, body }) => {
    if (body.on) { pause(typeof body.reason === "string" ? body.reason : undefined); notePaused(true); }
    else { resume(); notePaused(false); afterResume(); }
    emit({ type: "changed", what: "queue" });
    return send(res, 200, { ok: true, paused: pauseState() });
  }),

  // A conversation's goal (goals.service.ts). { thread, action: "set", goal, maxRounds? } sets one and,
  // if nothing is running there, starts the first round; "resume" takes an ended one up again
  // with a fresh count; "clear" removes it (a round already running finishes, and no more follow).
  post("/api/goal", ({ res, body }) => {
    const thread = String(body.thread ?? "");
    if (body.action === "clear") { clearGoal(thread); return send(res, 200, { ok: true, goal: null }); }
    if (!allTurns().some((t) => t.thread === thread)) return send(res, 404, { error: "That conversation can't be found." });
    if (body.action === "set") {
      const goal = typeof body.goal === "string" ? body.goal.trim() : "";
      if (!goal) return send(res, 400, { error: "Say what the goal is." });
      setGoal(thread, goal, body.maxRounds);
      kickGoal(thread);
    } else if (body.action === "resume") {
      if (!resumeGoal(thread, body.maxRounds)) return send(res, 404, { error: "This conversation has no goal to resume." });
      kickGoal(thread);
    } else return send(res, 400, { error: "Unknown action" });
    return send(res, 200, { ok: true, goal: goalFor(thread) });
  }),

  // "Try anyway": start queued work even though the plan's limit was reported as used up.
  post("/api/limits/resume", ({ res }) => {
    resumeNow();
    drain();
    return send(res, 200, { ok: true });
  }),

  // A chained request that's held (what it waited on didn't finish cleanly), or still waiting:
  // start it without waiting any longer ({ id }).
  post("/api/queue/release", ({ res, body }) => {
    const w = queuedWork().find((q) => q.id === String(body.id));
    if (!w) return send(res, 404, { error: "That one isn't waiting any more." });
    delete w.after; delete w.held;
    drain();
    return send(res, 200, { ok: true });
  }),

  // Change what a queued message says before it starts ({ id, text }): the status stack's Edit.
  post("/api/queue/edit", ({ res, body }) => {
    const w = queuedWork().find((q) => q.id === String(body.id));
    const said = String(body.text ?? "").trim().slice(0, 100_000);
    if (!w) return send(res, 404, { error: "That one has already started, or was taken off." });
    if (!w.retext) return send(res, 409, { error: "This one can't be changed. Take it off and send a new one." });
    if (!said) return send(res, 400, { error: "Nothing to send. To drop it, take it off." });
    const refused = w.retext(said);
    if (refused) return send(res, 400, { error: refused });
    w.said = said;
    w.task = said.replace(/^@\w+\s+/, "").replace(/\s+/g, " ").slice(0, 90);
    keepQueue();
    emit({ type: "changed", what: "queue" });
    return send(res, 200, { ok: true });
  }),

  post("/api/stop", ({ res, body }) => {
    // On record (signals.store.ts): each run you stopped while it was going, and how far in it was.
    // (One taken off the queue before it started isn't a run that was stopped.)
    const going = [...runningWork().values()].filter((w) => (!body.id || w.id === String(body.id)) && w.controller && !w.controller.signal.aborted);
    const stopped = stopWork(body.id ? String(body.id) : undefined);
    for (const w of going) {
      const began = Date.parse(allTurns().find((t) => t.expedition === w.id)?.time ?? "");
      recordSignal("stopped", { label: w.label, ...(Number.isFinite(began) ? { secondsIn: Math.max(0, Math.round((Date.now() - began) / 1000)) } : {}), ...(body.id ? {} : { all: true }) }, aboutWork(w));
    }
    return send(res, stopped.length ? 200 : 409, stopped.length ? { ok: true, stopped } : { error: "Nothing is running" });
  }),

  post("/api/answer", ({ req, res, body }) => {
    if (!isWaiting(String(body.id))) return send(res, 404, { error: "That question was already answered" });
    // A pattern is a new line on the allow-list, and from another machine the rules only get stricter.
    if (!fromHere(req) && String(body.answer ?? "").trim().toLowerCase().startsWith(LIKE)) return send(res, 403, { error: onlyHere("A pattern is added to the allow-list", "From here you can run the command this once, or decline it.") });
    noteAsked();
    answerAsk(String(body.id), String(body.answer ?? ""));
    return send(res, 200, { ok: true });
  }),

  // { ask: <plan card id> }: take a plan you approved to start later off Ready to start, unstarted.
  post("/api/plans/aside", ({ res, body }) => {
    const ask = String(body.ask ?? "");
    if (planStarted(ask)) return send(res, 409, { error: "That plan has already been started." });
    if (!setPlanAside(ask)) return send(res, 404, { error: "That plan isn't waiting to start any more." });
    emit({ type: "plan_aside", ask });
    return send(res, 200, { ok: true });
  }),
];
