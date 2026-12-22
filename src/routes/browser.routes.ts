// The in-app browser: a headless Chrome on the outpost's own machine, shown in the page's Browser
// panel (services/browser/). Every route here is for that machine only, like the terminal's: the
// browser can reach what this machine can, so it isn't handed out over the network.

import { devServers } from "../services/browser/devservers.service.js";
import { addBookmark, loadBookmarks, moveBookmark, removeBookmark, renameBookmark } from "../stores/bookmarks.store.js";
import { answerDialog, bookmarksChanged, browserState, clearTab, closeTab, emulateTab, evaluateTab, frontTab, giveBack, historyTab, inputTab, navigateTab, openTab, requestDetails, requestsDetails, resizeTab, responseBody, screenshotTab, streamBrowser, takeOver, textTab, thumbTab } from "../services/browser/browser.service.js";
import { noteRecording, startRecording, stopRecording } from "../services/browser/recorder.service.js";
import { reportLookback, setLookbackMode } from "../services/browser/lookback.service.js";
import { cutFor, draftWithCut, isNoCut, keptCutOf, mayReplace } from "../services/browser/reportcut.service.js";
import { keepCut, listReports, loadReport, removeReport, reportShot } from "../stores/bugreports.store.js";
import { importReport, MAX_REPORT_ARCHIVE } from "../services/browser/reportimport.service.js";
import { makeReportLink, reportLinks, revokeReportLink } from "../services/browser/reportlinks.service.js";
import { ACCESS, fromElsewhere } from "../services/outposts/here.service.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { sent } from "../utils/body.js";
import { get, post, guard, type Route } from "./router.js";
import type { BrowserBookmark } from "../shared/browser.js";

// A change to the bookmarks: the list as it now is, and every open panel told (BrowserBookmarks).
const changed = (bookmarks: BrowserBookmark[]) => { bookmarksChanged(); return { bookmarks }; };

const reportOr404 = (id: unknown) => { const r = loadReport(id); if (!r) throw refuse(404, "That report isn't there any more."); return r; };

const reachedAt = () => [...ACCESS.proxied.map((n) => `https://${n}`), ...(fromElsewhere() ? [fromElsewhere()!.replace(/\/$/, "")] : [])];

export const browserRoutes: Route[] = [
  // What there is: never starts Chrome.
  get("/api/browser", ({ res }) => send(res, 200, browserState()), { localOnly: true }),

  // state, frame, console, network and clear events for one tab (?tab=), or for whichever is in front.
  get("/api/browser/stream", ({ req, res, url }) => {
    streamBrowser(res, url.searchParams.get("tab") || null, (fn) => req.on("close", fn));
  }, { keyInAddress: true, localOnly: true }),

  post("/api/browser/open", { url: sent }, async ({ res, body }) => send(res, 200, { tab: await openTab(body.url) }), { localOnly: true }),
  post("/api/browser/close", { tab: sent }, async ({ res, body }) => send(res, 200, await closeTab(body.tab)), { localOnly: true }),
  post("/api/browser/front", { tab: sent }, async ({ res, body }) => send(res, 200, await frontTab(body.tab)), { localOnly: true }),
  post("/api/browser/navigate", { tab: sent, url: sent }, async ({ res, body }) => send(res, 200, { tab: await navigateTab(body.tab, body.url) }), { localOnly: true }),
  post("/api/browser/history", { tab: sent, go: sent }, async ({ res, body }) => send(res, 200, { tab: await historyTab(body.tab, body.go) }), { localOnly: true }),
  post("/api/browser/input", { tab: sent, input: sent }, async ({ res, body }) => { await inputTab(body.tab, body.input); return send(res, 200, { ok: true }); }, { localOnly: true }),
  post("/api/browser/resize", { tab: sent, width: sent, height: sent, scale: sent }, async ({ res, body }) => { await resizeTab(body.tab, body.width, body.height, body.scale); return send(res, 200, { ok: true }); }, { localOnly: true }),
  // { tab, size?, scheme? }: draw the tab at a fixed size or fitted to the panel, light or dark (BrowserEmulateRequest).
  post("/api/browser/emulate", { tab: sent, size: sent, scheme: sent }, async ({ res, body }) => send(res, 200, { tab: await emulateTab(body.tab, { size: body.size, scheme: body.scheme }) }), { localOnly: true }),
  // The dev servers this outpost's terminals and the crew's commands have up (BrowserDevServer), for the address bar.
  get("/api/browser/servers", async ({ res }) => send(res, 200, { servers: await devServers() }), { localOnly: true }),
  // { tab, accept, text? }: answer the dialog the tab's page is showing (BrowserDialog): OK, with what was typed if it's a prompt, or Cancel.
  post("/api/browser/dialog", { tab: sent, accept: sent, text: sent }, async ({ res, body }) => send(res, 200, { tab: await answerDialog(body.tab, body.accept, body.text) }), { localOnly: true }),
  // { tab, full? }: a picture of the tab, saved with the uploads, for the message box (BrowserScreenshot).
  post("/api/browser/screenshot", { tab: sent, full: sent }, async ({ res, body }) => send(res, 200, await screenshotTab(body.tab, { full: body.full === true })), { localOnly: true }),
  // A small picture of a tab (?tab=), for an <img> in the conversation (so the key rides in the address).
  // Not a watcher of the tab: the panel's frames never wait on it.
  get("/api/browser/thumb", async ({ res, url }) => {
    const data = await thumbTab(url.searchParams.get("tab"));
    res.writeHead(200, { "content-type": "image/jpeg", "content-length": data.length, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(data);
  }, { keyInAddress: true, localOnly: true }),
  // The devtools under the page: a request's details (BrowserRequestDetails) and its answer's body
  // (BrowserResponseBody), clearing the console or the requests, and running JS in the page from
  // the Console (BrowserEvaluate). Yours only: the crew's tools never reach these.
  post("/api/browser/request", { tab: sent, id: sent }, ({ res, body }) => send(res, 200, requestDetails(body.tab, body.id)), { localOnly: true }),
  // { tab, ids }: several requests' details at once, for Save HAR (BrowserRequestsDetails).
  post("/api/browser/requests", { tab: sent, ids: sent }, ({ res, body }) => send(res, 200, { requests: requestsDetails(body.tab, body.ids) }), { localOnly: true }),
  post("/api/browser/request/body", { tab: sent, id: sent }, async ({ res, body }) => send(res, 200, await responseBody(body.tab, body.id)), { localOnly: true }),
  post("/api/browser/clear", { tab: sent, what: sent }, ({ res, body }) => send(res, 200, clearTab(body.tab, body.what)), { localOnly: true }),
  post("/api/browser/evaluate", { tab: sent, expression: sent }, async ({ res, body }) => send(res, 200, await evaluateTab(body.tab, body.expression)), { localOnly: true }),
  // { tab, what }: the front tab's visible text, or what's selected in it, to copy (BrowserText).
  post("/api/browser/text", { tab: sent, what: sent }, async ({ res, body }) => send(res, 200, await textTab(body.tab, body.what)), { localOnly: true }),
  // The bookmarks (BrowserBookmark): the outpost's, in their order, for the panel's bar and star.
  get("/api/browser/bookmarks", ({ res }) => send(res, 200, { bookmarks: loadBookmarks() }), { localOnly: true }),
  post("/api/browser/bookmarks/add", { url: sent, title: sent }, ({ res, body }) => send(res, 200, changed(addBookmark(body))), { localOnly: true }),
  post("/api/browser/bookmarks/rename", { id: sent, title: sent }, ({ res, body }) => send(res, 200, changed(renameBookmark(body.id, body.title))), { localOnly: true }),
  post("/api/browser/bookmarks/remove", { id: sent }, ({ res, body }) => send(res, 200, changed(removeBookmark(body.id))), { localOnly: true }),
  post("/api/browser/bookmarks/move", { id: sent, to: sent }, ({ res, body }) => send(res, 200, changed(moveBookmark(body.id, body.to))), { localOnly: true }),
  // { take: true, tab? }: take the page from the crew member using it; { take: false }: give it back (BrowserDriverRequest).
  post("/api/browser/driver", { take: sent, tab: sent }, ({ res, body }) => send(res, 200, body.take === true ? takeOver(body.tab) : giveBack(body.tab)), { localOnly: true }),
  // Bug reports (src/shared/bugreport.ts): record what you do on a tab, then keep it as a report.
  post("/api/browser/record/start", { tab: sent }, async ({ res, body }) => send(res, 200, { recording: await startRecording(body.tab) }), { localOnly: true }),
  post("/api/browser/record/note", { tab: sent, text: sent, wrong: sent }, ({ res, body }) => send(res, 200, { recording: noteRecording(body.tab, body.text, body.wrong) }), { localOnly: true }),
  post("/api/browser/record/stop", { tab: sent, title: sent, expected: sent, actual: sent, discard: sent }, async ({ res, body }) =>
    send(res, 200, { report: await stopRecording(body.tab, body) }), { localOnly: true }),
  // The last five minutes (lookback.service.ts): turn it on or off, pause it, and report what just happened.
  post("/api/browser/lookback", { on: sent, paused: sent }, async ({ res, body }) => send(res, 200, { lookback: await setLookbackMode(body) ?? null }), { localOnly: true }),
  post("/api/browser/lookback/report", { tab: sent, title: sent, expected: sent, actual: sent, wrong: sent }, async ({ res, body }) =>
    send(res, 200, { report: await reportLookback(body.tab, body) }), { localOnly: true }),
  get("/api/browser/reports", ({ res }) => send(res, 200, { reports: listReports() }), { localOnly: true }),
  // With the cut kept with it, if one is; cutBroken if the one kept can't be read or doesn't fit.
  get("/api/browser/report", ({ res, url }) => {
    const report = reportOr404(url.searchParams.get("id"));
    const cut = keptCutOf(report);
    return send(res, 200, { report, ...(cut === "broken" ? { cutBroken: true } : cut ? { cut } : {}) });
  }, { localOnly: true }),
  // One of a report's pictures, for an <img> (so the key rides in the address).
  get("/api/browser/report/shot", ({ res, url }) => {
    const data = reportShot(url.searchParams.get("id"), url.searchParams.get("name"));
    if (!data) throw refuse(404, "That picture isn't there.");
    res.writeHead(200, { "content-type": "image/jpeg", "content-length": data.length, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" });
    res.end(data);
  }, { keyInAddress: true, localOnly: true }),
  post("/api/browser/report/remove", { id: sent }, ({ res, body }) => { removeReport(body.id); return send(res, 200, { reports: listReports() }); }, { localOnly: true }),
  // A ticket drafted from a report (BugTicketDraft), with what you chose to leave out of it (ReportCut,
  // checked against the report: one that doesn't fit is refused). keep: the cut is kept with the
  // report, so the crew's reading of it leaves out the same. A cut already kept is only added to:
  // putting something back, not keeping it, or replacing one that can't be read is refused (409)
  // unless replace says the user chose to. Nothing is filed: the ticket's form opens with the draft.
  post("/api/browser/report/draft", { id: sent, cut: sent, keep: sent, replace: sent }, ({ res, body }) => {
    const report = reportOr404(body.id);
    if (body.cut === undefined) throw refuse(400, "Say what to leave out of the ticket (nothing is fine).");
    if (typeof body.keep !== "boolean") throw refuse(400, "Say whether to keep what's left out with the report.");
    const cut = cutFor(report, body.cut);
    mayReplace(report, cut, body.keep, body.replace === true);
    const kept = body.keep && !isNoCut(cut);
    keepCut(report.id, kept ? cut : null);
    return send(res, 200, { draft: draftWithCut(report, cut, kept), kept });
  }, { localOnly: true }),
  // A report made somewhere else (the recorder extension's .zip), handed over as a file: { name, data } with
  // the archive as base64. Nothing in it is trusted (reportimport.service.ts).
  post("/api/browser/report/import", { name: sent, data: sent }, ({ res, body }) => {
    if (typeof body.data !== "string" || !body.data) throw refuse(400, "Choose the report's file first.");
    return send(res, 200, { report: importReport(Buffer.from(body.data, "base64"), { via: "file", name: typeof body.name === "string" ? body.name : "" }) });
  }, { localOnly: true, bodyLimit: Math.ceil(MAX_REPORT_ARCHIVE * 1.4) + 4096, fails: fixableOr(500) }),
  // Upload links (reportlinks.service.ts): one lets someone with no key send a single report in,
  // through POST /api/report-inbox. Making, listing and taking them back is yours, on this machine.
  // addresses: the names this outpost is known to be reached by from elsewhere, to offer for a link.
  get("/api/browser/report/links", ({ res }) => send(res, 200, { links: reportLinks(), addresses: reachedAt() }), { localOnly: true }),
  post("/api/browser/report/link", { name: sent, origin: sent }, ({ res, body }) => send(res, 200, makeReportLink(body.name, body.origin)), { localOnly: true }),
  post("/api/browser/report/link/revoke", { id: sent }, ({ res, body }) => send(res, 200, { links: revokeReportLink(body.id) }), { localOnly: true }),
  // Whatever else is asked of the browser, by any method, is refused from another machine before it is not found.
  guard("/api/browser"),
  guard("/api/browser/", { match: "prefix" }),
];
