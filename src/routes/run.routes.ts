// Work under way: steering, stopping, pausing and answering it, the queue, goals, limits, and how a reply was rated.

import { emit } from "../services/run/events.service.js";
import { answerCard, sendMessage, SENT, steerQueued, steerRun, stopRuns } from "../services/run/send.service.js";
import { retryStep } from "../services/run/quartermaster.service.js";
import { campRuntime } from "../services/outposts/settings.service.js";
import { refreshPlanUsage } from "../providers/claude-code.provider.js";
import { w as word } from "../services/crew/words.service.js";
import { pause, pauseState, resume } from "../stores/pause.store.js";
import { clearGoal, goalFor, resumeGoal, setGoal } from "../services/run/goals.service.js";
import { resumeNow } from "../stores/limits.store.js";
import { setPlanAside, turnsOf } from "../stores/threads.store.js";
import { autoRateUnrated, giveFeedback, skipRating, unratedList } from "../services/memory/feedback.service.js";
import { adhdVersion } from "../services/run/adhdversion.service.js";
import { recordSignal } from "../stores/signals.store.js";
import { afterResume, drain, keepQueue, kickGoal, leaveCutOff, planStarted, queuedWork } from "../services/run/queue.service.js";
import { notePaused } from "../services/jobs/ticks.service.js";
import { refuse, send } from "../utils/http.js";
import { flag, optionalText, sent, text } from "../utils/body.js";
import { fromHere } from "../services/outposts/here.service.js";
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
  }, { ownKey: true }),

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
  // 409, with why, when it's stopping; { carried: true } when it's past reading and the message goes next instead.
  post("/api/steer", { id: sent, text: text }, async ({ req, res, body }) => {
    const answer = await once.run(keyOf(req.headers["x-idempotency-key"]), "steer", async () => {
      const said = steerRun(String(body.id), body.text);
      // carried: the run reads nothing more, so this waits behind it as a reply (send.service.ts).
      return { status: 200, body: { ok: true, ...(said.carried ? { carried: true } : {}) } };
    }, (via) => (via === "send" ? { status: 200, body: { ok: true } } : null));
    return send(res, answer.status, answer.body);
  }, { ownKey: true }),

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

  // Say a queued message to the working run it waits behind ({ id, run }) and take it off the queue,
  // in one step (send.service.ts, steerQueued): the status stack's Steer now. 404 once it's gone
  // from the queue, so a second press can't say it twice.
  post("/api/queue/steer", { id: sent, run: sent }, ({ res, body }) => {
    const said = steerQueued(String(body.id), String(body.run));
    return send(res, 200, { ok: true, ...(said.carried ? { carried: true } : {}) });
  }),

  // Stop a run ({ id }), or with no id everything that's running (send.service.ts, stopRuns).
  post("/api/stop", { id: sent }, ({ res, body }) => send(res, 200, { ok: true, stopped: stopRuns(body.id ? String(body.id) : undefined) })),

  // Answer a card that waits ({ id, answer }): send.service.ts, answerCard, which holds an answer
  // from another machine to the rule for answers from away.
  post("/api/answer", { id: sent, answer: text }, ({ req, res, body }) => {
    answerCard(String(body.id), body.answer, fromHere(req));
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
