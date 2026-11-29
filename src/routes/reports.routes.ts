// Reports: the entry page, the brief, the week, retros, debriefs, the night shift, and a run kept as an eval case.

import { readBrief, writeBrief } from "../services/reports/brief.service.js";
import { runRetro } from "../services/reports/reports.service.js";
import { markNightSeen, nightPage, runNight } from "../services/jobs/nightshift.service.js";
import { readDebrief, runDebrief, workedOn } from "../services/reports/reports.service.js";
import { logError } from "../stores/errlog.store.js";
import { promoteRun } from "../services/reports/promote.service.js";
import { weekReport } from "../services/reports/weekly.service.js";
import { isRunning } from "../services/run/queue.service.js";
import { waitingOnYou } from "../services/jobs/ticks.service.js";
import { homePage } from "../services/reports/home.service.js";
import { send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

export const reportsRoutes: Route[] = [
  // What a project's reviews, second opinions, fix-ups and pull requests came to lately, and what they used.
  // The entry page (?project= for one project's numbers), and one day's brief (?day=).
  get("/api/home", ({ res, url }) => send(res, 200, homePage(url.searchParams.get("project") ?? undefined))),

  get("/api/brief", ({ res, url }) => {
    const b = readBrief(String(url.searchParams.get("day") ?? ""));
    return b ? send(res, 200, b) : send(res, 404, { error: "There's no brief for that day." });
  }),

  // How the crew did on a ticket that's done (?key=): nothing until it's been debriefed (debrief.ts).
  get("/api/debrief", ({ res, url }) => {
    const key = String(url.searchParams.get("key") ?? "").trim().toUpperCase();
    return send(res, 200, { debrief: readDebrief(key), worked: workedOn(key) });
  }),

  // Make an eval case out of a real run ({ expedition, expect? }): what it was asked, the files
  // as it found them and what you say should have happened, under camp/evals/ (promote.service.ts).
  post("/api/evals/promote", async ({ res, body }) => {
    if (typeof body.expedition !== "string" || !body.expedition.trim()) return send(res, 400, { ok: false, error: "Which run? Send its id as { expedition }." });
    if (body.expect !== undefined && typeof body.expect !== "string") return send(res, 400, { ok: false, error: "What should have happened ({ expect }) has to be text." });
    try { return send(res, 200, { ok: true, ...(await promoteRun(body.expedition.trim(), { expect: body.expect })) }); }
    catch (e: any) { return send(res, 400, { ok: false, error: String(e?.message ?? e) }); }
  }),

  // The weekly review, written fresh ({ arg: "" | "last" }): the seven days up to now, or last
  // week Monday to Sunday (weekly.service.ts). It's counted from what's on file and asks no model, so
  // it doesn't wait for anything that's running.
  post("/api/week", ({ res, body }) => {
    try { return send(res, 200, { ok: true, ...weekReport(typeof body?.arg === "string" ? body.arg : "") }); }
    catch (e: any) { logError("route:/api/week", e); return send(res, 400, { error: String(e?.message ?? e) }); }
  }),

  // Write today's brief now (it replaces this morning's; nothing is announced).
  post("/api/brief", async ({ res }) => send(res, 200, await writeBrief({ running: isRunning, waiting: waitingOnYou() }))),

  // Hold a project's retro for a week now ({ id, week? }).
  post("/api/retro", async ({ res, body }) => {
    try { return send(res, 200, await runRetro(String(body.id ?? ""), typeof body.week === "string" ? body.week : undefined)); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }),

  // Debrief a ticket now ({ key }): again, if it has been already.
  post("/api/debrief", async ({ res, body }) => {
    try { return send(res, 200, { debrief: await runDebrief(String(body.key ?? "").trim().toUpperCase()) }); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }),

  // The night shift, now (nightshift.service.ts): it drafts and reports, and changes nothing itself.
  post("/api/night", async ({ res }) => {
    try { return send(res, 200, { ok: true, night: await runNight(), ...nightPage() }); }
    catch (e: any) { return send(res, 400, { error: e.message }); }
  }),

  // You've read the "While you were away" card.
  post("/api/night/seen", ({ res }) => send(res, 200, { ok: true, seen: markNightSeen() })),
];
