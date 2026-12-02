// The in-app browser: a headless Chrome on the outpost's own machine, shown in the page's Browser
// panel (services/browser/). Every route here is for that machine only, like the terminal's: the
// browser can reach what this machine can, so it isn't handed out over the network.

import { devServers } from "../services/browser/devservers.service.js";
import { addBookmark, loadBookmarks, moveBookmark, removeBookmark, renameBookmark } from "../stores/bookmarks.store.js";
import { bookmarksChanged, browserState, clearTab, closeTab, emulateTab, evaluateTab, frontTab, giveBack, historyTab, inputTab, navigateTab, openTab, requestDetails, resizeTab, responseBody, screenshotTab, streamBrowser, takeOver } from "../services/browser/browser.service.js";
import { send } from "../utils/http.js";
import { sent } from "../utils/body.js";
import { get, post, guard, type Route } from "./router.js";
import type { BrowserBookmark } from "../shared/browser.js";

// A change to the bookmarks: the list as it now is, and every open panel told (BrowserBookmarks).
const changed = (bookmarks: BrowserBookmark[]) => { bookmarksChanged(); return { bookmarks }; };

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
  // { tab, full? }: a picture of the tab, saved with the uploads, for the message box (BrowserScreenshot).
  post("/api/browser/screenshot", { tab: sent, full: sent }, async ({ res, body }) => send(res, 200, await screenshotTab(body.tab, { full: body.full === true })), { localOnly: true }),
  // The devtools under the page: a request's details (BrowserRequestDetails) and its answer's body
  // (BrowserResponseBody), clearing the console or the requests, and running JS in the page from
  // the Console (BrowserEvaluate). Yours only: the crew's tools never reach these.
  post("/api/browser/request", { tab: sent, id: sent }, ({ res, body }) => send(res, 200, requestDetails(body.tab, body.id)), { localOnly: true }),
  post("/api/browser/request/body", { tab: sent, id: sent }, async ({ res, body }) => send(res, 200, await responseBody(body.tab, body.id)), { localOnly: true }),
  post("/api/browser/clear", { tab: sent, what: sent }, ({ res, body }) => send(res, 200, clearTab(body.tab, body.what)), { localOnly: true }),
  post("/api/browser/evaluate", { tab: sent, expression: sent }, async ({ res, body }) => send(res, 200, await evaluateTab(body.tab, body.expression)), { localOnly: true }),
  // The bookmarks (BrowserBookmark): the outpost's, in their order, for the panel's bar and star.
  get("/api/browser/bookmarks", ({ res }) => send(res, 200, { bookmarks: loadBookmarks() }), { localOnly: true }),
  post("/api/browser/bookmarks/add", { url: sent, title: sent }, ({ res, body }) => send(res, 200, changed(addBookmark(body))), { localOnly: true }),
  post("/api/browser/bookmarks/rename", { id: sent, title: sent }, ({ res, body }) => send(res, 200, changed(renameBookmark(body.id, body.title))), { localOnly: true }),
  post("/api/browser/bookmarks/remove", { id: sent }, ({ res, body }) => send(res, 200, changed(removeBookmark(body.id))), { localOnly: true }),
  post("/api/browser/bookmarks/move", { id: sent, to: sent }, ({ res, body }) => send(res, 200, changed(moveBookmark(body.id, body.to))), { localOnly: true }),
  // { take: true, tab? }: take the page from the crew member using it; { take: false }: give it back (BrowserDriverRequest).
  post("/api/browser/driver", { take: sent, tab: sent }, ({ res, body }) => send(res, 200, body.take === true ? takeOver(body.tab) : giveBack()), { localOnly: true }),
  // Whatever else is asked of the browser, by any method, is refused from another machine before it is not found.
  guard("/api/browser"),
  guard("/api/browser/", { match: "prefix" }),
];
