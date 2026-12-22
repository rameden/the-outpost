// The in-app browser: what the server and the page say to each other about it.
// The server runs one headless Chrome per outpost (src/services/browser/); the page's Browser
// panel (ui/src/browser/) shows its tabs as a stream of frames and sends your input back.

import type { BrowserLookback, BrowserRecording } from "./bugreport.js";

export type BrowserTab = {
  id: string; // Chrome's target id
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  crew?: BrowserCrew; // the crew member whose tab this is: each one that browses gets one of its own
  emulation?: BrowserEmulation; // the size it's drawn at and its colour scheme (absent: fit to the panel, as the system)
  // The page has put up a dialog (alert, confirm, prompt) and waits for its answer: nothing else
  // on the page moves until it has one. Only ever on a tab of yours, or a crew member's while you
  // have taken the page from them: a crew member's own are answered as they open.
  dialog?: BrowserDialog;
  crashed?: boolean; // its page crashed: there until the tab is sent somewhere, or reloaded
  status?: number; // its page's own request was answered with an error (401, 404, 500…), whatever the page then shows
};

// A dialog a page put up. value: what a prompt's box starts with. from: whose it is, the origin of
// the frame that opened it (https://example.com), which needn't be the page in the address bar.
export type BrowserDialog = { type: "alert" | "confirm" | "prompt" | "beforeunload"; message: string; value?: string; from?: string };
// An origin made short enough to show or to send. What says whose it is is the END of the host
// (the name that was registered, and the port), and the front is whatever its owner cared to put
// there: so the scheme and the end are kept, and what's left out of the front is marked "…".
// Never cut from the end: https://your.bank.<two hundred letters>.evil.example would read as the bank's.
// (At a hundred characters the end kept is longer than a registered name can be: 63, a dot, its suffix.)
export function originShown(origin: string, max = 100): string {
  if (origin.length <= max) return origin;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(origin)?.[0] ?? "";
  return `${scheme}…${origin.slice(scheme.length).slice(-Math.max(max - scheme.length - 1, 1))}`;
}

// How a tab is drawn. size: "fit" keeps the tab the panel's size; "phone" and "tablet" give it that
// fixed viewport (BROWSER_SIZES), drawn centred in the panel and scaled down to fit. scheme: what
// the page's prefers-color-scheme says ("auto": whatever Chrome's own default is, light).
export type BrowserSize = "fit" | "phone" | "tablet";
export type BrowserScheme = "auto" | "light" | "dark";
export type BrowserEmulation = { size: BrowserSize; scheme: BrowserScheme };
export const BROWSER_SIZES = { phone: { width: 375, height: 812 }, tablet: { width: 768, height: 1024 } } as const;
// POST /api/browser/emulate: change either or both. Answers { tab: BrowserTab }.
export type BrowserEmulateRequest = { tab: string; size?: BrowserSize; scheme?: BrowserScheme };

// GET /api/browser/servers: the dev servers up on this machine that this outpost started, for the
// address bar to suggest. A port something listens on, whose process came from one of the
// outpost's terminals or from a command the crew ran (from), with the folder it was started in
// (project: the linked folder's name, else the folder's own) and, for a terminal, its tab's title.
// One a crew member started in the background also says who (by: their name) and its id (proc: "p3").
export type BrowserDevServer = { port: number; url: string; command: string; from: "terminal" | "crew"; by?: string; proc?: string; project?: string; terminal?: string };

export type BrowserCrew = { id: string; name: string; emoji?: string };

// A page you bookmarked: the outpost's, kept on the server (camp/browser/bookmarks.json), so every
// window sees the same ones. A flat list in the order you put them in. added: an ISO time.
export type BrowserBookmark = { id: string; url: string; title: string; added: string };
// The bookmark routes (each answers { bookmarks: BrowserBookmark[] }, the whole list as it now is):
//   GET  /api/browser/bookmarks
//   POST /api/browser/bookmarks/add     { url, title? }  an address already kept isn't added again
//   POST /api/browser/bookmarks/rename  { id, title }    an empty title names it by its address
//   POST /api/browser/bookmarks/remove  { id }
//   POST /api/browser/bookmarks/move    { id, to }       to: its new place, counted from 0
export type BrowserBookmarks = { bookmarks: BrowserBookmark[] };

// Who is acting on the page: you, or a crew member on their own tab (tab), from their first
// browser tool call until 30 seconds after their last, or until their run ends. (With several at it at
// once, the one on the tab in front, else the latest.)
export type BrowserDriver = { kind: "you" } | ({ kind: "crew"; tab: string } & BrowserCrew);

export type BrowserState = {
  available: boolean; // false when no Chrome was found
  reason?: string; // why not, in words the panel can show
  running: boolean; // Chrome is up right now
  tabs: BrowserTab[];
  front?: string; // the id of the tab the panel shows
  driver: BrowserDriver;
  // You took the page over from this crew member (Take over): their browser tools are told to wait
  // until you give it back, or their run ends.
  held?: BrowserCrew & { tab: string };
  bookmarks: BrowserBookmark[]; // sent with every state, so a change in one window shows in the others
  recording?: BrowserRecording; // a bug report is being recorded on this tab (bugreport.ts)
  lookback?: BrowserLookback; // the last five minutes are being kept (bugreport.ts)
};

// One picture of a tab: a base64 JPEG, width×height device pixels, for a viewport of
// width/scale × height/scale CSS pixels.
export type BrowserFrame = { tab: string; data: string; width: number; height: number; scale: number };

// One line of a tab's console. source: where it came from, "url:line" (or just the url). kind:
// "exception" an uncaught error (stack: its call frames, one per line); "input" and "result" what
// you ran in the Console and what it gave (never shown to the crew).
export type BrowserConsoleLine = {
  tab: string; level: "log" | "info" | "warn" | "error" | "debug"; text: string; at: number;
  source?: string; stack?: string; kind?: "exception" | "input" | "result";
};

// One request a tab's page made, as the Network list shows it. id: Chrome's request id (a request
// that was redirected keeps it, and the answer that redirected it is kept as its own row, id
// "<id>:<n>"). type: Chrome's resource type ("Document", "XHR", "Fetch", "Script", "Stylesheet",
// "Image", "Font", …). nav: a page loaded in the tab itself, where the list starts again unless
// you keep it. size: bytes over the wire, once done. ms: from start to done.
export type BrowserRequest = {
  tab: string; id: string; url: string; method: string; type: string; at: number;
  status?: number; statusText?: string; mimeType?: string;
  error?: string; // no answer at all (Chrome's reason)
  canceled?: boolean;
  done: boolean;
  size?: number; ms?: number;
  cached?: boolean;
  nav?: boolean;
};
// What a request said and was told, for its details (POST /api/browser/request { tab, id }).
// Headers are as sent: the page hides cookie, set-cookie and authorization until you show them,
// and none of this ever reaches the crew. timing: how long each phase that took place took, in
// milliseconds (queued before it went, dns, connect, ssl, send, wait for the first byte, download).
export type BrowserRequestDetails = BrowserRequest & {
  requestHeaders: Record<string, string>;
  responseHeaders?: Record<string, string>;
  postData?: string; // cut at 64 KB
  remote?: string; // the address it went to
  protocol?: string;
  timing?: { blocked?: number; dns?: number; connect?: number; ssl?: number; send?: number; wait?: number; download?: number };
};
// An answer's body (POST /api/browser/request/body { tab, id }), as long as Chrome still has it.
// base64: binary (an image, say); text otherwise. cut: longer than 1 MB, so it stops there.
export type BrowserResponseBody = { body: string; base64: boolean; cut: boolean; size: number; mimeType?: string };
// POST /api/browser/clear { tab, what }: forget the tab's console or its requests. Every stream on
// that tab is told (a "clear" event).
export type BrowserClear = { tab: string; what: "console" | "network" };
// POST /api/browser/evaluate { tab, expression }: run it in the tab's page as the Console would.
// What you ran and what it gave come back as console lines ("input", then "result", or an
// "exception"), on the stream and in the answer. Yours only: the crew have no way to it.
export type BrowserEvaluate = { lines: BrowserConsoleLine[] };
// POST /api/browser/text { tab, what }: the text of the tab in front, to copy out of the panel
// (whose page is a picture, so nothing in it can be selected and copied by hand). "page": its
// visible text; "selection": what is selected in it (in a text field, the selected part of what's
// typed there, never a password field's). At most BROWSER_TEXT_MAX characters: cut says there were
// more, length how many in all. framesLeftOut: how many frames the page holds, whose text isn't in
// a page's (a selection in one is found).
export const BROWSER_TEXT_MAX = 200_000;
export type BrowserText = { tab: string; what: "page" | "selection"; text: string; length: number; cut: boolean; framesLeftOut?: number };
// POST /api/browser/requests { tab, ids }: those requests' details (BrowserRequestDetails), in the
// order asked, for Save HAR: the ones the tab no longer keeps are left out. At most
// BROWSER_REQUESTS_MAX at once (a tab keeps fewer than that), each once.
export const BROWSER_REQUESTS_MAX = 500;
export type BrowserRequestsDetails = { requests: BrowserRequestDetails[] };

// Input is in CSS pixels of the tab's viewport. modifiers is CDP's bit set (BROWSER_MODIFIERS).
export type BrowserInput =
  | { kind: "mouse"; type: "down" | "up" | "move"; x: number; y: number; button: "left" | "middle" | "right" | "none"; clicks?: number; modifiers: number }
  | { kind: "wheel"; x: number; y: number; dx: number; dy: number; modifiers: number }
  | { kind: "key"; type: "down" | "up"; key: string; code: string; text?: string; modifiers: number }
  | { kind: "text"; text: string };

// POST /api/browser/driver: { take: true } takes the page from the crew member using it (or, with
// tab, from the run whose tab that is); { take: false } gives it back (tab: the one that was taken). Answers with the state.
export type BrowserDriverRequest = { take: boolean; tab?: string };

// Named events on GET /api/browser/stream, each with JSON data:
//   state    BrowserState         first on connect, then whenever tabs, the front tab, the driver or the bookmarks change
//   frame    BrowserFrame         the newest picture of the watched tab (the latest one is sent on connect)
//   console  BrowserConsoleLine   (the watched tab's lines so far are sent on connect)
//   network  BrowserRequest       a request started, was answered or ended: the same id again replaces the row
//                                 (the watched tab's requests so far are sent on connect)
//   clear    BrowserClear         the watched tab's console or requests were cleared
export type BrowserStreamEvent = "state" | "frame" | "console" | "network" | "clear";

// POST /api/browser/screenshot: a picture of a tab, the visible area or (full) the whole page.
export type BrowserScreenshotRequest = { tab: string; full?: boolean };
// The answer: the picture, saved with the uploads (camp/uploads/<batch>/), so its first five fields
// are any upload's (what POST /api/upload answers) and it's attached the same way. width×height
// are its pixels. cut: the page was longer than a picture is allowed to be, so it stops partway.
export type BrowserScreenshot = {
  path: string; name: string; size: number; batch: string; image: boolean;
  width: number; height: number; full: boolean; cut: boolean;
};

export const BROWSER_MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
