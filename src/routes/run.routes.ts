// Work under way: steering, stopping, pausing and answering it, the queue, goals, limits, and how a reply was rated.

import { emit } from "../services/run/events.service.js";
import { answerAsk, isWaiting, openAsks, refusedFromAway, wasWithdrawn } from "../services/run/ask.service.js";
import { sendMessage, SENT } from "../services/run/send.service.js";
import { steer } from "../services/run/context.service.js";
import { retryStep } from "../services/run/quartermaster.service.js";
import { campRuntime } from "../services/outposts/settings.service.js";
import { refreshPlanUsage } from "../providers/claude-code.provider.js";
import { w as word } from "../services/crew/words.service.js";
import { pause, pauseState, resume } from "../stores/pause.store.js";
import { clearGoal, goalFor, resumeGoal, setGoal } from "../services/run/goals.service.js";
import { noteAsked } from "../services/jobs/nightshift.service.js";
import { resumeNow } from "../stores/limits.store.js";
import { setPlanAside, turnOf, turnsOf } from "../stores/threads.store.js";
import { autoRateUnrated, giveFeedback, skipRating, unratedList } from "../services/memory/feedback.service.js";
import { adhdVersion } from "../services/run/adhdversion.service.js";
import { recordSignal, sendsFindingsBack, signalText } from "../stores/signals.store.js";
import { aboutWork, afterResume, drain, keepQueue, kickGoal, leaveCutOff, planStarted, queuedWork, runningWork, stopWork } from "../services/run/queue.service.js";
import { notePaused } from "../services/jobs/ticks.service.js";
import { refuse, send } from "../utils/http.js";
import { flag, optionalText, sent, text } from "../utils/body.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { createOnce, keyOf, type Answer } from "../utils/once.js";
import { get, post, type Route } from "./router.js";

// A message the page sends is tagged with one key per attempt (x-idempotency-key), on /api/steer and
// /api/send alike. If the answer is lost and the page tries again, it's answered with the first
// answer instead of the message being delivered twice (once to the run, once as a queued copy).
const once = createOnce();
// A repeat that reaches /api/send after /api/steer had taken the message: nothing more to do.
const STEERED: Answer = { status: 200, body: { ok: true, steered: true } };

export const runRoutes: Route[] = [
  // A message from the page: all of it is in send.service.ts, which says what to answer.
  post("/api/send", SENT, async ({ req, res, body }) => {
    const answer = await once.run(keyOf(req.headers["x-idempotency-key"]), "send", () => sendMessage(body), (via) => (via === "steer" ? STEERED : null));
    return send(res, answer.status, answer.body);
  }),

  // The ADHD version of a reply ({ text }), or with regular: true the regular version of one written
  // ADHD-style: kept once written, so asking again costs nothing (adhdversion.service.ts).
  post("/api/adhd-version", { text, regular: flag }, async ({ res, body }) => {
    if (!body.text.trim()) throw refuse(400, "There's no reply to rewrite.");
    const v = await adhdVersion(body.text, { to: body.regular ? "regular" : "adhd" });
    return send(res, 200, { ok: true, text: v.text, kept: v.kept });
  }, { fails: 502 }),

  // Every run still to rate, newest first: the Rate page's waterfall (feedback.service.ts).
  get("/api/unrated", ({ res }) => send(res, 200, { runs: unratedList() })),
  // Skip a run on the Rate page ({ id }): off the list for good, with no thumb either way.
  post("/api/unrated/skip", { id: text }, ({ res, body }) => {
    skipRating(body.id);
    return send(res, 200, { ok: true });
  }, { fails: 400 }),
  // Auto-rate the Rate page ({ preview? }): thumbs and skips by plain rules and the small model's
  // review, the rest left for you (autorate.service.ts). With preview: true it only says what it would do;
  // leave: the runs unticked in the preview, left on the list.
  post("/api/unrated/auto", { preview: flag, leave: sent }, async ({ res, body }) => {
    const leave = Array.isArray(body.leave) ? body.leave.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
    return send(res, 200, { ok: true, ...(await autoRateUnrated({ preview: body.preview, leave })) });
  }),

  // Link a folder on your disk ({ path, access: "read" | "write" }) instead of uploading it.
  // Your rating of a finished run ({ id, rating: "up" | "down", note?, keep? }); see feedback.service.ts.
  post("/api/feedback", { id: text, rating: sent, note: sent, keep: sent }, ({ res, body }) => {
    const f = giveFeedback(body.id, body);
    return send(res, 200, { ok: true, rating: f.rating, note: f.note ?? "", kept: f.kept ?? null });
  }, { fails: 400 }),

  // Send a plan step that came back unfinished again ({ id, step }), while the rest of the run goes
  // on: the same crew member, the same brief (quartermaster.service.ts, retryStep). 409 when the run
  // is over: the page replies to it instead, which carries it on.
  post("/api/retry-step", { id: text, step: sent }, ({ res, body }) => {
    const n = Number(body.step);
    if (!Number.isInteger(n) || n < 1) throw refuse(400, "Which step?");
    const r = retryStep(body.id, n);
    if (!r.ok) throw refuse(409, r.why);
    recordSignal("retry", { step: n, how: "step" }, { expedition: body.id, agent: r.who }); // on record (signals.store.ts)
    return send(res, 200, { ok: true, who: r.who });
  }),

  // Say something to a running expedition ({ id, text }). The agents working in it see it on their next step.
  post("/api/steer", { id: sent, text: text }, async ({ req, res, body }) => {
    const answer = await once.run(keyOf(req.headers["x-idempotency-key"]), "steer", async () => {
      const w = runningWork().get(String(body.id));
      const said = body.text.trim();
      if (!w) throw refuse(409, `That ${word("expedition")} isn't running any more. Use Reply to follow up.`);
      if (!said) throw refuse(400, "Nothing to send");
      steer(w.steering, said.slice(0, 8000));
      recordSignal("steered", { text: signalText(said) }, aboutWork(w)); // on record (signals.store.ts)
      if (sendsFindingsBack(said)) recordSignal("sent_back", { why: "review", how: "steered" }, aboutWork(w)); // the page's Fix on a review's findings, said to a run that's still going
      emit({ type: "steer", id: w.id, text: said.slice(0, 8000), expeditionId: w.id });
      return { status: 200, body: { ok: true } };
    }, (via) => (via === "send" ? { status: 200, body: { ok: true } } : null));
    return send(res, answer.status, answer.body);
  }),

  // Read your plan's usage figures now (it sends no message, so it uses none of your plan).
  post("/api/limits/refresh", async ({ res }) => {
    if (campRuntime() !== "claude-code") throw refuse(400, `Plan limits only apply when the ${word("crew")} runs on your Claude subscription.`);
    const ok = await refreshPlanUsage(true);
    if (!ok) throw refuse(502, "Claude Code didn't report your plan's usage. Check that you're signed in (claude /login), then try again.");
    return send(res, 200, { ok: true });
  }),

  // Pause everything, or resume (pause.store.ts). { on: true, reason? } stops anything new from
  // starting; what's running carries on. { on: false } lifts it, and the queue starts again.
  post("/api/pause", { on: flag, reason: optionalText }, ({ res, body }) => {
    if (body.on) { pause(body.reason); notePaused(true); }
    else { resume(); notePaused(false); afterResume(); }
    emit({ type: "changed", what: "queue" });
    return send(res, 200, { ok: true, paused: pauseState() });
  }),

  // A conversation's goal (goals.service.ts). { thread, action: "set", goal, maxRounds? } sets one and,
  // if nothing is running there, starts the first round; "resume" takes an ended one up again
  // with a fresh count; "clear" removes it (a round already running finishes, and no more follow).
  post("/api/goal", { thread: text, action: sent, goal: optionalText, maxRounds: sent }, ({ res, body }) => {
    const thread = body.thread;
    if (body.action === "clear") { clearGoal(thread); return send(res, 200, { ok: true, goal: null }); }
    if (!turnsOf(thread).length) throw refuse(404, "That conversation can't be found.");
    if (body.action === "set") {
      const goal = (body.goal ?? "").trim();
      if (!goal) throw refuse(400, "Say what the goal is.");
      setGoal(thread, goal, body.maxRounds);
      kickGoal(thread);
    } else if (body.action === "resume") {
      if (!resumeGoal(thread, body.maxRounds)) throw refuse(404, "This conversation has no goal to resume.");
      kickGoal(thread);
    } else throw refuse(400, "Unknown action");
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
  post("/api/queue/release", { id: sent }, ({ res, body }) => {
    const w = queuedWork().find((q) => q.id === String(body.id));
    if (!w) throw refuse(404, "That one isn't waiting any more.");
    delete w.after; delete w.held;
    drain();
    return send(res, 200, { ok: true });
  }),

  // A run a restart cut off that waits on you to say (its card on the page): leave it as it is
  // ({ id }). It keeps its Resume, in its conversation.
  post("/api/cut-off/leave", { id: sent }, ({ res, body }) => {
    leaveCutOff(String(body.id));
    return send(res, 200, { ok: true });
  }),

  // Change what a queued message says before it starts ({ id, text }): the status stack's Edit.
  post("/api/queue/edit", { id: sent, text: text }, ({ res, body }) => {
    const w = queuedWork().find((q) => q.id === String(body.id));
    const said = body.text.trim().slice(0, 100_000);
    if (!w) throw refuse(404, "That one has already started, or was taken off.");
    if (!w.retext) throw refuse(409, "This one can't be changed. Take it off and send a new one.");
    if (!said) throw refuse(400, "Nothing to send. To drop it, take it off.");
    const refused = w.retext(said);
    if (refused) throw refuse(400, refused);
    w.said = said;
    w.task = said.replace(/^@\w+\s+/, "").replace(/\s+/g, " ").slice(0, 90);
    keepQueue();
    emit({ type: "changed", what: "queue" });
    return send(res, 200, { ok: true });
  }),

  post("/api/stop", { id: sent }, ({ res, body }) => {
    // On record (signals.store.ts): each run you stopped while it was going, and how far in it was.
    // (One taken off the queue before it started isn't a run that was stopped.)
    const going = [...runningWork().values()].filter((w) => (!body.id || w.id === String(body.id)) && w.controller && !w.controller.signal.aborted);
    const stopped = stopWork(body.id ? String(body.id) : undefined);
    for (const w of going) {
      const began = Date.parse(turnOf(w.id)?.time ?? "");
      recordSignal("stopped", { label: w.label, ...(Number.isFinite(began) ? { secondsIn: Math.max(0, Math.round((Date.now() - began) / 1000)) } : {}), ...(body.id ? {} : { all: true }) }, aboutWork(w));
    }
    if (!stopped.length) throw refuse(409, "Nothing is running");
    return send(res, 200, { ok: true, stopped });
  }),

  post("/api/answer", { id: sent, answer: text }, ({ req, res, body }) => {
    // Withdrawn: its run was stopped or ended, or what asked it is gone, so nothing waits on the answer.
    if (!isWaiting(String(body.id))) throw refuse(404, wasWithdrawn(String(body.id)) ? "That question was withdrawn: the run that asked it was stopped or has ended, so nothing was done" : "That question was already answered");
    // From another machine, what may be answered is the rule a phone's button goes through as well
    // (refusedFromAway, ask.service.ts): no pattern, no "always", no yes that keeps commands to run by itself.
    const asked = openAsks().find((q) => q.id === String(body.id));
    const no = !fromHere(req) && asked ? refusedFromAway(asked, body.answer) : null;
    if (no) throw refuse(403, onlyHere(no.what, no.still));
    noteAsked();
    answerAsk(String(body.id), body.answer);
    return send(res, 200, { ok: true });
  }),

  // { ask: <plan card id> }: take a plan you approved to start later off Ready to start, unstarted.
  post("/api/plans/aside", { ask: text }, ({ res, body }) => {
    const ask = body.ask;
    if (planStarted(ask)) throw refuse(409, "That plan has already been started.");
    if (!setPlanAside(ask)) throw refuse(404, "That plan isn't waiting to start any more.");
    emit({ type: "plan_aside", ask });
    return send(res, 200, { ok: true });
  }),
];
