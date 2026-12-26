// Reports: the entry page, the brief, the week, retros, debriefs, the night shift, and a run kept as an eval case.

import { readBrief, writeBrief } from "../services/reports/brief.service.js";
import { listRulesReports, readRulesReport, runRetro } from "../services/reports/reports.service.js";
import { markNightSeen, nightPage, runNight } from "../services/jobs/nightshift.service.js";
import { readDebrief, runDebrief, workedOn } from "../services/reports/reports.service.js";
import { logError } from "../stores/errlog.store.js";
import { promoteRun } from "../services/reports/promote.service.js";
import { weekReport } from "../services/reports/weekly.service.js";
import { isRunning } from "../services/run/queue.service.js";
import { memoryNow, waitingOnYou } from "../services/jobs/ticks.service.js";
import { homePage } from "../services/reports/home.service.js";
import { memberUsual } from "../services/run/forecast.service.js";
import { refuse, send } from "../utils/http.js";
import { weekRange } from "../shared/dates.js";
import { WEEK } from "../utils/helpers.js";
import { optionalText, sent, text } from "../utils/body.js";
import { get, post, type Route } from "./router.js";

// A ticket's tracker, said by the page: "linear" for a Linear issue; anything else is decided by the key.
const trackerIn = (v: unknown) => (v === "linear" ? "linear" as const : undefined);

export const reportsRoutes: Route[] = [
  // What a project's reviews, second opinions, fix-ups and pull requests came to lately, and what they used.
  // The entry page (?project= for one project's numbers), and one day's brief (?day=).
  get("/api/home", ({ res, url }) => send(res, 200, homePage(url.searchParams.get("project") ?? undefined))),

  // What one quest of a crew member's usually takes (?who=, their handle; &project= for that
  // project's quests first), from the quest log alone: for a ticket's Start step. estimate is null
  // for anyone whose time isn't shown (only the Engineer's is) and for too little history.
  get("/api/forecast", ({ res, url }) => {
    const who = String(url.searchParams.get("who") ?? "").trim(), project = url.searchParams.get("project")?.trim() || undefined;
    return send(res, 200, { who, estimate: memberUsual(who, { project }) ?? null });
  }),

  get("/api/brief", ({ res, url }) => {
    const b = readBrief(String(url.searchParams.get("day") ?? ""));
    if (!b) throw refuse(404, "There's no brief for that day.");
    return send(res, 200, b);
  }),

  // The weekly Rules reports (camp/reports/rules/<monday>.md): the weeks there are, newest first, and
  // one week's (?week=, its Monday). The week is only ever digits and dashes, so it can't name another file.
  get("/api/rules-reports", ({ res }) => send(res, 200, { reports: listRulesReports() })),

  get("/api/rules-report", ({ res, url }) => {
    const week = String(url.searchParams.get("week") ?? "");
    if (!WEEK.test(week)) throw refuse(400, "A week is named by its Monday, like 2026-11-30.");
    const text = readRulesReport(week);
    if (text == null) throw refuse(404, "There's no Rules report for that week.");
    return send(res, 200, { week, label: weekRange(week), text });
  }),

  // How the crew did on a ticket that's done (?key=, and &tracker=linear for a Linear issue): nothing until it's been debriefed (debrief.ts).
  get("/api/debrief", ({ res, url }) => {
    const key = String(url.searchParams.get("key") ?? "").trim().toUpperCase(), tracker = trackerIn(url.searchParams.get("tracker"));
    return send(res, 200, { debrief: readDebrief(key, tracker), worked: workedOn(key, tracker) });
  }),

  // Make an eval case out of a real run ({ expedition, expect? }): what it was asked, the files
  // as it found them and what you say should have happened, under camp/evals/ (promote.service.ts).
  post("/api/evals/promote", { expedition: sent, expect: sent }, async ({ res, body }) => {
    if (typeof body.expedition !== "string" || !body.expedition.trim()) return send(res, 400, { ok: false, error: "Which run? Send its id as { expedition }." });
    if (body.expect !== undefined && typeof body.expect !== "string") return send(res, 400, { ok: false, error: "What should have happened ({ expect }) has to be text." });
    try { return send(res, 200, { ok: true, ...(await promoteRun(body.expedition.trim(), { expect: body.expect })) }); }
    catch (e: any) { return send(res, 400, { ok: false, error: String(e?.message ?? e) }); }
  }),

  // The weekly review, written fresh ({ arg: "" | "last" }): the seven days up to now, or last
  // week Monday to Sunday (weekly.service.ts). It's counted from what's on file and asks no model, so
  // it doesn't wait for anything that's running.
  post("/api/week", { arg: optionalText }, ({ res, body }) => {
    try { return send(res, 200, { ok: true, ...weekReport(body.arg ?? "") }); }
    catch (e: any) { logError("route:/api/week", e); throw refuse(400, String(e?.message ?? e)); }
  }),

  // Write today's brief now (it replaces this morning's; nothing is announced).
  post("/api/brief", async ({ res }) => send(res, 200, await writeBrief({ running: isRunning, waiting: waitingOnYou(), memory: memoryNow() }))),

  // Hold a project's retro for a week now ({ id, week? }).
  post("/api/retro", { id: text, week: optionalText }, async ({ res, body }) => send(res, 200, await runRetro(body.id, body.week)), { fails: 400 }),

  // Debrief a ticket now ({ key }): again, if it has been already.
  post("/api/debrief", { key: text, tracker: sent }, async ({ res, body }) => send(res, 200, { debrief: await runDebrief(body.key.trim().toUpperCase(), undefined, undefined, trackerIn(body.tracker)) }), { fails: 400 }),

  // The night shift, now (nightshift.service.ts): it drafts and reports, and changes nothing itself.
  post("/api/night", async ({ res }) => send(res, 200, { ok: true, night: await runNight(), ...nightPage() }), { fails: 400 }),

  // You've read the "While you were away" card.
  post("/api/night/seen", ({ res }) => send(res, 200, { ok: true, seen: markNightSeen() })),
];
