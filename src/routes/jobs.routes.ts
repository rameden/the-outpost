// Jobs and triggers: work that starts by the clock or when something arrives, and the inbox of what it left.

import { emit } from "../services/run/events.service.js";
import { changingJobs, loadJobs, saveJobs, approveScript, saveJobByHand, scriptApproved } from "../services/jobs/jobs.service.js";
import { fromHere, onlyHere } from "../services/outposts/here.service.js";
import { isPaused } from "../stores/pause.store.js";
import { cleanTrigger, clearGaveUp, loadTriggers, saveTriggers, setTriggerEnabled } from "../services/jobs/triggers.service.js";
import { jobModel, runJob, inboxUnread, markInboxSeen } from "../services/jobs/scheduler.service.js";
import { OUTPOST } from "../config/outpost.js";
import { watcherStatus } from "../services/jobs/watcher.service.js";
import { enqueue, queuedJob } from "../services/run/queue.service.js";
import { pollTriggers } from "../services/jobs/trigger-work.service.js";
import { refuse, send } from "../utils/http.js";
import { isTrue, optionalText, sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

export const jobsRoutes: Route[] = [
  // Does this outpost run its jobs while it's closed (a background watcher, watcher.service.ts)? Looks, changes nothing.
  get("/api/jobs/background", ({ res }) => send(res, 200, watcherStatus(OUTPOST.name))),

  // { heading } or { all: true }: mark inbox entries as read, so they stop counting on the badge.
  post("/api/inbox/seen", { heading: optionalText, all: isTrue }, ({ res, body }) => {
    const ok = markInboxSeen(body);
    if (!ok) throw refuse(404, "No such entry in the inbox.");
    return send(res, 200, { ok, unread: inboxUnread() });
  }),

  // Triggers ({ action: "add", trigger } | { action: "enable" | "disable" | "delete" | "check" | "clear", name }). clear: what it gave up on, seen.
  post("/api/triggers", { action: text, trigger: sent, name: text }, async ({ res, body }) => {
    const action = body.action;
    if (action === "add") {
      const t = cleanTrigger(body.trigger);
      if ("error" in t) return send(res, 400, t);
      const list = loadTriggers();
      if (list.some((x) => x.name === t.name)) throw refuse(409, `There's already a trigger named ${t.name}.`);
      saveTriggers([...list, t]);
      void pollTriggers(); // its first look: notes what's already there
      return send(res, 200, { ok: true });
    }
    const name = body.name;
    if (!loadTriggers().some((t) => t.name === name)) throw refuse(404, `No trigger named ${name}.`);
    if (action === "enable" || action === "disable") setTriggerEnabled(name, action === "enable");
    else if (action === "delete") saveTriggers(loadTriggers().filter((t) => t.name !== name));
    else if (action === "check") await pollTriggers();
    else if (action === "clear") clearGaveUp(name);
    else throw refuse(400, "Unknown action.");
    return send(res, 200, { ok: true });
  }),

  post("/api/jobs", { name: sent, action: sent, job: sent }, ({ req, res, body }) => {
    const { action } = body;
    // { action: "save", job: { name, schedule, timezone?, task, script?, noAgent?, skipExit?, contextFrom?, watch? } }:
    // a new job, or an edit of one. It's you saving it, so its script is approved as saved.
    if (action === "save") {
      const input: Record<string, unknown> = { ...(body.job && typeof body.job === "object" ? body.job : {}), ...(typeof body.name === "string" ? { name: body.name } : {}) };
      // A script runs with nobody watching, outside the sandbox unless the approval level is
      // "sandbox": saving one is approving it, so a new or changed script is saved on this
      // machine only. From elsewhere a job keeps the script already approved, or has none.
      const script = typeof input.script === "string" ? input.script.trim() : "";
      if (script && !fromHere(req) && !scriptApproved({ name: String(input.name ?? "").trim(), script })) {
        throw refuse(403, onlyHere("A job's script is added or changed", "From here you can edit the rest of the job, or take its script out."));
      }
      const saved = saveJobByHand(input);
      return "error" in saved ? send(res, 400, saved) : send(res, 200, { ok: true });
    }
    const jobs = loadJobs();
    const job = jobs.find((j) => j.name === body.name);
    if (!job) throw refuse(404, `No job named "${body.name}"`);
    const name = job.name;
    if (action === "enable" || action === "disable") {
      changingJobs(() => saveJobs(loadJobs().map((j) => (j.name === name ? { ...j, enabled: action === "enable" } : j))));
    } else if (action === "delete") {
      changingJobs(() => { saveJobs(loadJobs().filter((j) => j.name !== name)); approveScript(name); });
    } else if (action === "approve") {
      // The script was put in (or changed) outside mission control: this is you saying it may run as it now reads.
      if (job.script?.trim() && !scriptApproved(job) && !fromHere(req)) throw refuse(403, onlyHere("A job's script is approved", "From here you can switch the job off or delete it."));
      approveScript(name, job.script);
      emit({ type: "changed", what: "jobs" });
    } else if (action === "run") {
      if (isPaused()) throw refuse(409, "Outpost is paused: resume it to run a job.");
      if (!queuedJob(name)) enqueue({ label: `job:${name}`, model: () => jobModel(job), run: (signal, id, steering) => runJob(job, signal, id, { asked: true, steering }) });
    } else {
      throw refuse(400, "Unknown action");
    }
    return send(res, 200, { ok: true });
  }),
];
