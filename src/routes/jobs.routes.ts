// Jobs and triggers: work that starts by the clock or when something arrives, and the inbox of what it left.

import { emit } from "../services/run/events.service.js";
import { loadJobs, saveJobs, approveScript, saveJobByHand } from "../services/jobs/jobs.service.js";
import { isPaused } from "../stores/pause.store.js";
import { cleanTrigger, loadTriggers, saveTriggers, setTriggerEnabled } from "../services/jobs/triggers.service.js";
import { runJob, inboxUnread, markInboxSeen } from "../services/jobs/scheduler.service.js";
import { OUTPOST } from "../config/outpost.js";
import { watcherStatus } from "../services/jobs/watcher.service.js";
import { enqueue, queuedJob } from "../services/run/queue.service.js";
import { pollTriggers } from "../services/jobs/trigger-work.service.js";
import { send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const jobsRoutes: Route[] = [
  // Does this outpost run its jobs while it's closed (a background watcher, watcher.service.ts)? Looks, changes nothing.
  get("/api/jobs/background", ({ res }) => send(res, 200, watcherStatus(OUTPOST.name))),

  // { heading } or { all: true }: mark inbox entries as read, so they stop counting on the badge.
  post("/api/inbox/seen", ({ res, body }) => {
    const ok = markInboxSeen({ heading: typeof body.heading === "string" ? body.heading : undefined, all: body.all === true });
    return send(res, ok ? 200 : 404, ok ? { ok, unread: inboxUnread() } : { error: "No such entry in the inbox." });
  }),

  // Triggers ({ action: "add", trigger } | { action: "enable" | "disable" | "delete" | "check", name }).
  post("/api/triggers", async ({ res, body }) => {
    const action = String(body.action ?? "");
    if (action === "add") {
      const t = cleanTrigger(body.trigger);
      if ("error" in t) return send(res, 400, t);
      const list = loadTriggers();
      if (list.some((x) => x.name === t.name)) return send(res, 409, { error: `There's already a trigger named ${t.name}.` });
      saveTriggers([...list, t]);
      void pollTriggers(); // its first look: notes what's already there
      return send(res, 200, { ok: true });
    }
    const name = String(body.name ?? "");
    if (!loadTriggers().some((t) => t.name === name)) return send(res, 404, { error: `No trigger named ${name}.` });
    if (action === "enable" || action === "disable") setTriggerEnabled(name, action === "enable");
    else if (action === "delete") saveTriggers(loadTriggers().filter((t) => t.name !== name));
    else if (action === "check") await pollTriggers();
    else return send(res, 400, { error: "Unknown action." });
    return send(res, 200, { ok: true });
  }),

  post("/api/jobs", ({ res, body }) => {
    const { name, action } = body;
    // { action: "save", job: { name, schedule, timezone?, task, script?, noAgent?, skipExit?, contextFrom?, watch? } }:
    // a new job, or an edit of one. It's you saving it, so its script is approved as saved.
    if (action === "save") {
      const saved = saveJobByHand({ ...(body.job && typeof body.job === "object" ? body.job : {}), ...(typeof name === "string" ? { name } : {}) });
      return "error" in saved ? send(res, 400, saved) : send(res, 200, { ok: true });
    }
    const jobs = loadJobs();
    const job = jobs.find((j) => j.name === name);
    if (!job) return send(res, 404, { error: `No job named "${name}"` });
    if (action === "enable" || action === "disable") {
      saveJobs(jobs.map((j) => (j.name === name ? { ...j, enabled: action === "enable" } : j)));
    } else if (action === "delete") {
      saveJobs(jobs.filter((j) => j.name !== name));
      approveScript(name);
    } else if (action === "approve") {
      // The script was put in (or changed) outside mission control: this is you saying it may run as it now reads.
      approveScript(name, job.script);
      emit({ type: "changed", what: "jobs" });
    } else if (action === "run") {
      if (isPaused()) return send(res, 409, { error: "Outpost is paused: resume it to run a job." });
      if (!queuedJob(name)) enqueue({ label: `job:${name}`, run: (signal, id) => runJob(job, signal, id, { asked: true }) });
    } else {
      return send(res, 400, { error: "Unknown action" });
    }
    return send(res, 200, { ok: true });
  }),
];
