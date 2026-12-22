// Talking to the outpost's in-app browser (the server's /api/browser routes, src/shared/browser.ts):
// its state, opening, closing and switching tabs, going places, and your input on the page.
// The stream of pictures is useBrowser's (ui/src/browser/useBrowser.ts), at browserStreamUrl.

import type { BrowserBookmarks, BrowserClear, BrowserDevServer, BrowserEvaluate, BrowserInput, BrowserRequestDetails, BrowserRequestsDetails, BrowserResponseBody, BrowserScheme, BrowserScreenshot, BrowserSize, BrowserState, BrowserTab, BrowserText } from "../../../src/shared/browser.ts";
import type { BrowserLookback, BrowserRecording, BugReport, BugReportSummary, BugTicketDraft, ReportLink } from "../../../src/shared/bugreport.ts";
import type { ReportCut } from "../../../src/shared/reportcut.ts";
import { api } from "./api.service.ts";
import { SAME_TWICE, sendOnce } from "./sendonce.service.ts";

export const browserState = () => api<BrowserState>("/api/browser");
// A new tab (starting Chrome if it isn't up), which becomes the front one. Without a url, a blank page.
export const openTab = (url?: string) => api<{ tab: string }>("/api/browser/open", url ? { url } : {});
export const closeTab = (tab: string) => api<BrowserState>("/api/browser/close", { tab });
export const frontTab = (tab: string) => api<BrowserState>("/api/browser/front", { tab });
// What was typed, as it was typed: the server makes an address of it, or answers "Not an address".
export const navigate = (tab: string, url: string) => api<{ tab: string }>("/api/browser/navigate", { tab, url });
export const goHistory = (tab: string, go: "back" | "forward" | "reload") => api<{ tab: string }>("/api/browser/history", { tab, go });
export const sendInput = (tab: string, input: BrowserInput) => api<{ ok: true }>("/api/browser/input", { tab, input });
// The drawing area's size in CSS pixels, so the tab's viewport matches it; scale is the screen's pixel ratio (at most 2).
export const resizeTab = (tab: string, width: number, height: number, scale: number) =>
  api<{ ok: true }>("/api/browser/resize", { tab, width, height, scale });
// A picture of the tab (the visible area, or with full the whole page), saved with the uploads.
export const screenshot = (tab: string, full = false) => api<BrowserScreenshot>("/api/browser/screenshot", { tab, full });
// Take the page from the crew member using it (or from the one whose tab `tab` is), or give it back.
// Answer the dialog a tab's page is showing: OK (with what was typed, for a prompt) or Cancel.
export const answerDialog = (tab: string, accept: boolean, text?: string) => api<{ tab: BrowserTab }>("/api/browser/dialog", { tab, accept, ...(text !== undefined ? { text } : {}) });
export const takeOver = (tab?: string) => api<BrowserState>("/api/browser/driver", tab ? { take: true, tab } : { take: true });
export const giveBack = (tab?: string) => api<BrowserState>("/api/browser/driver", tab ? { take: false, tab } : { take: false });
// Draw a tab at a fixed size or fitted to the panel, and light or dark (either or both).
export const emulate = (tab: string, change: { size?: BrowserSize; scheme?: BrowserScheme }) => api<{ tab: BrowserTab }>("/api/browser/emulate", { tab, ...change });
// The dev servers this outpost's terminals and the crew's commands have up, for the address bar.
export const devServers = () => api<{ servers: BrowserDevServer[] }>("/api/browser/servers");
// The outpost's bookmarks: each change answers the whole list as it now is (and every open panel
// is sent it in the browser's state).
export const addBookmark = (url: string, title?: string) => api<BrowserBookmarks>("/api/browser/bookmarks/add", { url, ...(title ? { title } : {}) });
export const renameBookmark = (id: string, title: string) => api<BrowserBookmarks>("/api/browser/bookmarks/rename", { id, title });
export const removeBookmark = (id: string) => api<BrowserBookmarks>("/api/browser/bookmarks/remove", { id });
export const moveBookmark = (id: string, to: number) => api<BrowserBookmarks>("/api/browser/bookmarks/move", { id, to });
// The devtools under the page: a request's headers and timing, its answer's body (asked of Chrome
// when you look), clearing the console or the requests (every window watching is told), and
// running what you typed in the Console in the page.
export const requestDetails = (tab: string, id: string) => api<BrowserRequestDetails>("/api/browser/request", { tab, id });
export const requestsDetails = (tab: string, ids: string[]) => api<BrowserRequestsDetails>("/api/browser/requests", { tab, ids });
export const responseBody = (tab: string, id: string) => api<BrowserResponseBody>("/api/browser/request/body", { tab, id });
export const clearDevtools = (tab: string, what: BrowserClear["what"]) => api<{ ok: true }>("/api/browser/clear", { tab, what });
export const evaluate = (tab: string, expression: string) => api<BrowserEvaluate>("/api/browser/evaluate", { tab, expression });
// The front tab's visible text, or what's selected in it (BrowserText), to copy.
export const pageText = (tab: string, what: "page" | "selection") => api<BrowserText>("/api/browser/text", { tab, what });

// Bug reports (src/shared/bugreport.ts): record what you do on a tab, keep it as a report, and
// draft a ticket from one. Nothing is filed by the draft: the ticket's own form opens with it.
export const startRecording = (tab: string) => api<{ recording: BrowserRecording }>("/api/browser/record/start", { tab });
export const noteRecording = (tab: string, text: string, wrong = false) => api<{ recording: BrowserRecording }>("/api/browser/record/note", { tab, text, wrong });
export const stopRecording = (tab: string, form: { title?: string; expected?: string; actual?: string; discard?: boolean } = {}) =>
  api<{ report: BugReportSummary | null }>("/api/browser/record/stop", { tab, ...form });
// The last five minutes of your tabs: on or off (kept in the settings), paused, and turned into a report.
export const setLookback = (o: { on?: boolean; paused?: boolean }) => api<{ lookback: BrowserLookback | null }>("/api/browser/lookback", o);
export const reportLookback = (tab: string, form: { title?: string; expected?: string; actual?: string; wrong?: string | boolean }) =>
  api<{ report: BugReportSummary | null }>("/api/browser/lookback/report", { tab, ...form });
export const listReports = () => api<{ reports: BugReportSummary[] }>("/api/browser/reports");
export const loadReport = (id: string) => api<{ report: BugReport; cut?: ReportCut; cutBroken?: true }>(`/api/browser/report?id=${encodeURIComponent(id)}`);
export const removeReport = (id: string) => api<{ reports: BugReportSummary[] }>("/api/browser/report/remove", { id });
// A ticket's draft, with what to leave out of it (and whether to keep that with the report).
// replace: the user chose to put back what the kept cut left out, or to start over from one that can't be read.
export const draftReportTicket = (id: string, cut: ReportCut, keep: boolean, replace = false) =>
  sendOnce<{ draft: BugTicketDraft; kept: boolean }>("/api/browser/report/draft", { id, cut, keep, ...(replace ? { replace: true } : {}) }, SAME_TWICE);
// A report made somewhere else (the recorder extension's .zip), as base64: checked and kept by the server.
export const importReport = (name: string, data: string) => api<{ report: BugReportSummary }>("/api/browser/report/import", { name, data });
// Upload links ("Ask for a bug report"): one lets someone with no key send a single report in.
export const reportLinks = () => api<{ links: ReportLink[]; addresses: string[] }>("/api/browser/report/links");
export const makeReportLink = (name: string, origin: string) => api<{ link: string; hours: number; links: ReportLink[] }>("/api/browser/report/link", { name, origin });
export const revokeReportLink = (id: string) => api<{ links: ReportLink[] }>("/api/browser/report/link/revoke", { id });
