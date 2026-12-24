// The in-app browser: the tabs of the outpost's one headless Chrome, and the pages that watch them.
//
// The browser in the outpost's page shows a tab as a stream of JPEG frames (Chrome's
// screencast) and sends your clicks and keys back; this is what sits between them. It keeps the
// tabs' addresses, titles and loading state current from Chrome's own events, keeps each tab's
// last 200 console lines and 300 requests (devtools.service.ts, for the panel's Console and
// Network, and the crew's browser_console and browser_network), and runs a tab's screencast only while some stream watches it, acking
// each frame once it has gone out so a slow page is sent fewer frames rather than a backlog.
//
// Chrome is started when a tab is first opened (never just by looking), started again if it has
// crashed, and stopped when nobody has used it for ten minutes (no stream watching, no crew
// member's run that has used it still going, nothing being recorded), or when this process ends,
// however it ends, a signal included (chrome.service.ts). It's for this
// machine only: every route to it is localOnly.
//
// A page can't hold the browser up. A dialog it puts up (alert, confirm, prompt) stops everything
// on its tab until it's answered: a crew member's is answered as it opens and they're told what it
// said; yours is in the state (tab.dialog) for the panel to show, answered with answerDialog. A
// page that crashes is marked (tab.crashed). And no call to Chrome waits for ever (cdp.service.ts).
//
// Who is driving is kept in the state too: you, or a crew member on their own tab (the crew's
// browser tools, src/tools/browser.tool.ts, use the functions under "the crew" below). While one
// drives, your clicks and keys on their tab wait for you to take over; once you have, their tools
// are told you have the page until you give it back.
//
// A crew tab is a run's, not a crew member's: one member can have several runs going at once (two
// conversations, a job and a reply), and each has a tab, element refs, a driver and a hold of its
// own. Nothing one run does reaches another's tab.
//
// The crew's tabs are in a browser context of their own (Chrome's word for a separate set of
// cookies and storage), yours in Chrome's default one: nothing you sign in to in a tab of yours can
// be read from a tab of theirs. A tab keeps its side for good. Taking a crew member's tab over
// doesn't move it to yours: you're using their tab, with their cookies, and what you sign in to
// there is theirs to use when you give it back (which is how you sign them in to something). A tab
// of yours is never handed to them. Their side is kept in memory only, and goes when Chrome stops.
// It's also kept out of some addresses altogether (crewRefusal, address.service.ts). What keeps
// it out is the way its requests leave: Chrome sends everything their context asks for through a
// proxy of the outpost's own (crewproxy.service.ts), which connects only to addresses it has
// checked, whatever asked (a page, a frame, a worker, a beacon sent as its page closes, a
// WebSocket). On top of that a crew tab's own session is asked before each request it makes
// (paused), so that a page they're sent to a refused address by is turned back to a blank one and
// they're told why in plain words; Chrome holds each new tab of theirs until that is on (holds).
//
// A picture of a tab (captureTab) is taken by Chrome itself, at the tab's own size and scale, and
// screenshotTab saves one with the uploads, for the camera button to attach to a message.

import { sensitiveField, type FieldInfo } from "../../shared/reportbuild.js";
import type { ServerResponse } from "node:http";
import type { BrowserLookback, BrowserRecording } from "../../shared/bugreport.js";
import { BROWSER_REQUESTS_MAX, BROWSER_SIZES, BROWSER_TEXT_MAX, originShown, type BrowserDialog, type BrowserConsoleLine, type BrowserEvaluate, type BrowserRequest, type BrowserRequestDetails, type BrowserResponseBody, type BrowserCrew, type BrowserDriver, type BrowserEmulation, type BrowserFrame, type BrowserInput, type BrowserScreenshot, type BrowserState, type BrowserTab, type BrowserText } from "../../shared/browser.js";
import { refuse, Refusal } from "../../utils/http.js";
import { endOnSignals } from "../../utils/signals.js";
import { currentCallGone, currentQuestId, currentRunKey, currentSignal, currentThread, currentWork } from "../run/context.service.js";
import { shownBookmarks } from "../../stores/bookmarks.store.js";
import { endLaunches, findChrome, launchChrome, stopChrome, type Chrome } from "./chrome.service.js";
import { CdpError, type Cdp } from "./cdp.service.js";
import { onEvent } from "../run/events.service.js";
import { crewRefusal, toAddress } from "./address.service.js";
import { OFF_LINE, limitsHere, mayGoOn, pageRefusalAt, strictEnough, wayFor, wayRoute, webRefusal, type WebLimits, type WebWay } from "../run/webaccess.service.js";
import { startCrewProxy, type CrewProxy } from "./crewproxy.service.js";
import { calledIt, FIELD_INFO, labelOf, landing, siteOf, type Far, type Landing, type LandingFrame, type Send } from "./landing.service.js";
import { apiLine, bodyOf, describe, exceptionLine, keptLine, logLine, Requests, type BrowserFailedRequest } from "./devtools.service.js";
import { later } from "../../utils/later.js";

const attachments = later(() => import("../run/attachments.service.js"));
export type { BrowserFailedRequest } from "./devtools.service.js";

const CONSOLE_KEEP = 200;
let IDLE_MS = 10 * 60_000;
let DRIVE_MS = 30_000; // how long after a crew member's last call the state still names them as the driver
// A run that never said it ended (crewDone) is taken to have, this long after its last call here.
let WORK_MS = 2 * 60 * 60_000;
const DIALOG_MAX = 500;
const DIALOGS_KEEP = 5;
const PING_MS = 20_000;
const QUALITY = 70;
// The most pixels a screencast frame has. Chrome encodes each frame as a JPEG before it sends it, and
// that takes longer the bigger it is: a panel 1800 by 1100 on a Retina screen is 3600 by 2200 at its
// scale, ~40ms a frame, which held the frames to ~40 a second and each picture ~20ms behind what
// 1.5 times as big took. A panel that size is drawn a little less sharp; one of ordinary size, at
// its full scale.
const FRAME_PIXELS = 4_000_000;
const CAST_RETRY_MS = 250;
const CAST_TRIES = 20;
const TITLE_MAX = 200;
// A page can open tabs of its own (a link with a target, window.open): a run's stay its own, up to
// this many. One over is closed. As many tabs of runs that have ended are kept for each crew
// member, for the next run in the same conversation to go on in (crewDone).
const CREW_TABS = 4;
// And the crew has never more than this many in all. To make room, the oldest of the ended runs' is closed.
let MAX_TABS = 30;
const TURNED_MS = 5000;

type Viewport = { width: number; height: number; scale: number };
type Tab = BrowserTab & {
  session?: string; // its flat CDP session, once attached
  ready: Promise<void>; // attached and set up
  console: BrowserConsoleLine[];
  netAt: Map<string, number>; // each request it keeps: the stamp of its last change (feed)
  frame?: BrowserFrame; // the newest one
  thumb?: { at: number; data?: Buffer; making?: Promise<Buffer> }; // its last small picture (thumbTab), and the one being taken
  casting: boolean;
  castRetry?: NodeJS.Timeout; // a refused screencast start, tried again (castAgain)
  castTries: number;
  viewport: Viewport; // the size it's drawn at now
  panel: Viewport; // the size the panel last asked for: the viewport, unless emulation names a fixed size
  emulation: BrowserEmulation;
  spare?: boolean; // the blank tab Chrome starts with, used for the first tab you open
  refs: Map<string, number>; // the crew's element refs from its last read of the page, to backend node ids
  page: number; // counts the pages there have been in it (newPage): what was decided on one isn't done on another
  at?: string; // the address of the page that's really in it, from Chrome's own events (url is where it's going, once it's been sent)
  run?: string; // a crew tab: the run it's of (runOf)
  thread?: string; // and the conversation that run is in
  work?: string; // and what the run was for, the same when it's picked up after a break as another run (workNow)
  labels?: Map<string, string>; // what each of its refs was called when it was read
  from?: string; // whose it is while it's blank: the last site it was at, or else that of the page that opened it ("?": there's no telling)
  left?: number; // its run has ended: when, as a count (crewDone)
  net: Requests; // its last requests, oldest first
  historyAsks?: number; // how many times its history has been asked for (historyChanged)
  line?: Promise<unknown>; // its pictures and input, waiting their turn (sendInTurn)
  said?: BrowserDialogSaid[]; // a crew tab: the dialogs its page put up since its crew member was last told
  saidMore?: number; // and how many before those weren't kept
  answered?: number; // the status the page in it was answered with, if it was asked for at all (pageCommitted, requestsChanged)
  loader?: string; // the page in it now, as Chrome names the load that brought it: its own request has the same id
  navs?: Map<string, number>; // what each of its pages' own requests was answered with, by that id (the last few: a page come back to is still known)
  asked?: Set<() => void>; // input of yours waiting for Chrome's answer, to be told if a dialog opens instead (inputTab)
  context?: string; // Chrome's browser context it's in: one of the crew's (crewSpaces), or the default one, yours
  limits?: WebLimits; // a crew tab: the web access of the run it's for (webaccess.service.ts)
  refused?: string; // it was turned back from an address the crew is kept out of (why), and its crew member hasn't been told yet
  blanking?: Promise<unknown>; // the blank page it's being sent back to, until it's there: a page opened before then would be cut off by it
  turned?: { from: string; at: number }; // that address, and when: Chrome's page saying it couldn't be reached is at it too, a moment later
  resizeHeld?: boolean; // the panel's size changed while a crew member was using it: applied when they stop
  gateOn?: boolean; // a crew tab: its own session asks before every request now (attach)
  going?: boolean; // its own session has been sent all it's set up with, so its page may run (attach)
};
// What Chrome says of a tab (Target.TargetInfo), as far as it's used here.
type TargetInfo = { targetId: string; url: string; title: string; browserContextId?: string; openerId?: string; openerFrameId?: string };
// A dialog a crew member's page put up, and how it was answered for them.
// A dialog a crew member's page put up and how it was answered for them; url, title: the tab that asked, as it was then.
export type BrowserDialogSaid = BrowserDialog & { answered: "ok" | "cancel"; url: string; title: string };
// A stream from a page. tab: the tab it asked for; none means it follows the front tab. full: it
// isn't taking what it's sent fast enough, so nothing is written to it until it has drained.
// sent: how far it has been sent of the console and the requests (a line's or a request's stamp),
// which is where it goes on from; behind: which of the two it has more to be sent of. owed: what
// else it wasn't sent meanwhile, each of which is sent once, as it is by then, when it has drained.
type Fed = "console" | "network";
type Watcher = { res: ServerResponse; tab?: string; follows: boolean; full?: boolean; sent: Record<Fed, number>; behind: Set<Fed>; owed: { state?: boolean; frame?: boolean; clear: Set<Fed> } };

let chrome: Chrome | null = null;
let starting: Promise<Chrome> | null = null;
let userAgent = "";
const tabs = new Map<string, Tab>();
let front: string | undefined;
// The runs acting on their tabs just now, the last to act last; and the ones you took the page from. By run (runOf).
const drives = new Map<string, { who: BrowserCrew; tab: string; timer: NodeJS.Timeout }>();
const taken = new Map<string, BrowserCrew & { tab: string }>();
const watchers = new Set<Watcher>();
let viewport: Viewport = { width: 1280, height: 800, scale: 1 }; // the last size the panel asked for: new tabs open at it
let idle: NodeJS.Timeout | null = null;
let found: ReturnType<typeof findChrome> | null = null;
let recording: BrowserRecording | undefined; // a bug report being recorded (recorder.service.ts keeps the rest)
let lookback: BrowserLookback | undefined; // the last five minutes being kept (lookback.service.ts keeps them)
// The browser contexts the crew's tabs are in, one for each way a run may reach the web (WebWay)
// and, where that's past this machine, for each project (spaceFor), each made when the first tab
// that needs it is opened. proxy: what its requests go out through, for as long as this Chrome runs.
type CrewSpace = { way: WebWay; context?: string; making?: { c: Chrome; id: Promise<string> }; proxy?: CrewProxy };
const crewSpaces = new Map<string, CrewSpace>();
// (A project's settings are saved with the history: what one that's just been turned off has open is closed there and then.)
onEvent((e) => { if (e.type === "changed" && e.what === "history") for (const space of crewSpaces.values()) space.proxy?.sweep(); });
const spaceFor = (limits: WebLimits): string => { const way = wayFor(limits); return way === "local" ? way : `${way} ${limits.project ?? ""}`; };
const spaceOf = (context: string | undefined): string | undefined => {
  if (context) for (const [key, space] of crewSpaces) if (space.context === context) return key;
  return undefined;
};
const wayOf = (context: string | undefined): WebWay | undefined => crewSpaces.get(spaceOf(context) ?? "")?.way;
// A new crew tab Chrome is holding before its first request, by target: the session to let it go
// on with once the tab's own session has the gate on.
const holds = new Map<string, string>();
// The sessions Chrome holds such a tab by while it's closed as it opens (shutHeld): everything
// asked on one is failed, and each has the closing of its tab still to do (what's kept here).
const shutting = new Map<string, () => void>();
// Such tabs that Chrome hasn't said it's holding yet, and the wait for it to (closeUnopened).
const unheld = new Map<string, NodeJS.Timeout>();
// New tabs that are being closed as they open (one past a limit, or nobody's): nothing they ask for is sent.
const shut = new Set<string>();
// Every request, whatever it's for, before it's sent; and each time a name and password are asked
// for, which is how the crew's proxy is given its own (authAsked).
const EVERY_REQUEST = { patterns: [{ urlPattern: "*", requestStage: "Request" }], handleAuthRequests: true };
let crewMaking = 0; // crew tabs being made just now (crewOpen): Chrome says they're there before it says whose

const chromeFound = () => (found ??= findChrome());
// Whether there's a Chrome to run the browser in (looked for once). Without one the crew's browser
// tools aren't sent to a run at all (browser.tool.ts): every one of them would only say so.
export const browserAvailable = (): boolean => "path" in chromeFound();

// ---- state ----

const publicTab = (t: Tab): BrowserTab => ({ id: t.id, url: t.url, title: t.title, loading: t.loading, canGoBack: t.canGoBack, canGoForward: t.canGoForward, ...(t.crew ? { crew: { ...t.crew } } : {}), emulation: { ...t.emulation },
  ...(t.dialog ? { dialog: { ...t.dialog } } : {}), ...(t.crashed ? { crashed: true } : {}), ...(t.answered && t.answered >= 400 ? { status: t.answered } : {}) });

// The page shows one driver and one hold: the ones of the tab in front, so what it says and offers
// is about what you're looking at; else the last there was. (A hold on one run's tab isn't said
// over another run's: you'd be told you have a page you don't.)
const driveOf = (tab: string | undefined) => [...drives.values()].find((d) => d.tab === tab);
function driverShown(): BrowserDriver {
  const d = driveOf(front) ?? [...drives.values()].at(-1);
  return d ? { kind: "crew", tab: d.tab, ...d.who } : { kind: "you" };
}
function heldShown() {
  const run = front ? tabs.get(front)?.run : undefined;
  return run ? taken.get(run) : [...taken.values()].at(-1);
}

export function browserState(): BrowserState {
  const f = chromeFound();
  const held = heldShown();
  return {
    available: "path" in f,
    ...("reason" in f ? { reason: f.reason } : {}),
    running: !!chrome,
    tabs: [...tabs.values()].filter((t) => !t.spare).map(publicTab),
    ...(front ? { front } : {}),
    driver: driverShown(),
    ...(held ? { held: { ...held } } : {}),
    bookmarks: shownBookmarks(),
    ...(recording ? { recording: { ...recording } } : {}),
    ...(lookback ? { lookback: { ...lookback } } : {}),
  };
}

// ---- taps ----
//
// What the bug-report recorder listens to (recorder.service.ts): a binding its page script called,
// the console lines and requests of every tab as they come, where you sent a tab from the address
// bar, and a tab closing. It says what it's recording with setRecording, which the state carries.
// ready: a tab has just been attached and set up, before anything is done with it (the last five
// minutes' buffer puts its page script in here, so a new tab's first page is heard too); the tab
// waits for it, up to READY_TAP_MS. crew: it was opened as a crew member's.

const READY_TAP_MS = 3000;
export type BrowserTap = {
  ready?: (tab: string, send: Send, crew: boolean) => Promise<void> | void;
  binding?: (tab: string, name: string, payload: string) => void;
  console?: (line: BrowserConsoleLine) => void;
  requests?: (tab: string, rows: BrowserRequest[]) => void;
  navigated?: (tab: string, how: "address" | "back" | "forward" | "reload", to: string) => void;
  closed?: (tab: string) => void;
};
const taps = new Set<BrowserTap>();
export function tapBrowser(t: BrowserTap): () => void { taps.add(t); return () => { taps.delete(t); }; }
function tapped<K extends keyof BrowserTap>(what: K, ...args: Parameters<NonNullable<BrowserTap[K]>>) {
  for (const t of taps) { try { (t[what] as ((...a: unknown[]) => void) | undefined)?.(...args); } catch (e) { console.error(`browser: a tap on ${what} failed:`, e); } }
}
export function setRecording(r: BrowserRecording | undefined): void {
  const was = recording;
  recording = r ? { ...r } : undefined;
  if (was && !r) idleCheck(); // (it held the browser open: the wait before an idle stop starts now)
  stateChanged();
}
export function setLookback(l: BrowserLookback | undefined): void {
  if (JSON.stringify(l) === JSON.stringify(lookback)) return;
  lookback = l ? { ...l } : undefined;
  stateChanged();
}
// Every tab that's yours (Chrome's blank first tab too, which becomes your first one), set up, to
// send CDP calls to: for the buffer, when it's turned on with tabs already open.
export async function yourTabs(): Promise<{ id: string; send: Send }[]> {
  const out: { id: string; send: Send }[] = [];
  for (const t of [...tabs.values()]) {
    if (t.crew) continue;
    await t.ready;
    const c = chrome, session = t.session;
    if (c && session && tabs.get(t.id) === t && !t.crew) out.push({ id: t.id, send: (method, params = {}) => tabSend(c, t, method, params) });
  }
  return out;
}

// A tab of yours to send CDP calls to, with what it's drawn at: for the recorder.
export async function tabDriver(id: unknown): Promise<{ tab: BrowserTab; viewport: { width: number; height: number; scale: number }; userAgent: string; send: (method: string, params?: Record<string, unknown>) => Promise<any> }> {
  const { t, send } = await sessionOf(id);
  return { tab: publicTab(t), viewport: { ...t.viewport }, userAgent, send };
}
export const tabNowOf = (id: string): BrowserTab | undefined => { const t = tabs.get(id); return t && !t.spare ? publicTab(t) : undefined; };

const sse = (res: ServerResponse, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
let stateQueued = false;
// The bookmarks changed (bookmarks.store.ts): every open panel is sent the state again.
export const bookmarksChanged = () => stateChanged();
// Told to every stream, once per turn of the event loop however many things changed in it.
function stateChanged() {
  if (stateQueued) return;
  stateQueued = true;
  queueMicrotask(() => {
    stateQueued = false;
    const s = browserState();
    for (const w of watchers) {
      // (To a stream that isn't taking it, the state is owed: one, the newest, when it has drained.)
      if (stalled(w)) { w.owed.state = true; drained(w); }
      else if (!sse(w.res, "state", s)) drained(w);
    }
  });
}

// ---- Chrome ----

async function ensureChrome(): Promise<Chrome> {
  if (starting) return starting; // (chrome is set a moment before it's ready: wait for that)
  if (chrome && !chrome.cdp.closed) return chrome;
  const f = chromeFound();
  if ("reason" in f) throw refuse(503, f.reason);
  return (starting ??= start(f.path).finally(() => { starting = null; }));
}

// However this process ends (the server's shutdown, a headless run's process.exit, the terminal's),
// its Chrome ends with it. Hooked the first time a Chrome is started, so only a process that has one.
// A signal that ends the process runs no exit hook, so the three that do end it through
// process.exit instead (endOnSignals, signals.ts), which runs them all: this one, which stops
// Chrome, and everybody else's (the crew's background processes, the scheduler's claim, the
// terminals, the error log), unless something has taken the signal to see to itself.
let hooked = false;
function stopOnExit() {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => stopBrowser());
  endOnSignals();
}

async function start(path: string): Promise<Chrome> {
  let c: Chrome;
  stopOnExit();
  try { c = await launchChrome(path); }
  catch (e) { throw refuse(503, e instanceof Error ? e.message : String(e)); }
  const { cdp } = c;
  cdp.onClose(() => { if (chrome === c) gone(); });
  c.proc.once("exit", () => { if (chrome === c) gone(); });
  cdp.on("Target.targetCreated", ({ targetInfo }) => { if (targetInfo.type === "page") created(c, targetInfo); });
  cdp.on("Target.targetInfoChanged", ({ targetInfo }) => infoChanged(targetInfo));
  cdp.on("Target.targetDestroyed", ({ targetId }) => { shut.delete(targetId); holds.delete(targetId); notHeld(targetId); dropTab(targetId); });
  // Each tab's own events come on its session: find the tab it belongs to.
  const bySession = (sessionId: string | undefined) => [...tabs.values()].find((t) => t.session === sessionId);
  // (A tab has other sessions than its own now, the ones Chrome holds things by: only its own going is the tab going.)
  cdp.on("Target.detachedFromTarget", ({ sessionId }) => {
    shutting.delete(sessionId);
    for (const [target, held] of holds) if (held === sessionId) holds.delete(target);
    const t = bySession(sessionId);
    if (t) dropTab(t.id);
  });
  cdp.on("Target.attachedToTarget", (p) => held1st(c, p));
  cdp.on("Page.screencastFrame", (p, s) => { const t = bySession(s); if (t) void frameArrived(t, p); });
  cdp.on("Page.frameStartedLoading", ({ frameId }, s) => { const t = bySession(s); if (t && frameId === t.id) setLoading(t, true); });
  cdp.on("Page.frameStoppedLoading", ({ frameId }, s) => { const t = bySession(s); if (t && frameId === t.id) setLoading(t, false); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId) void historyChanged(t); });
  cdp.on("Page.navigatedWithinDocument", ({ frameId, url }, s) => {
    const t = bySession(s);
    if (!t || frameId !== t.id) return;
    // (An app that goes from page to page without loading one: a new page as much as any. A jump to a heading isn't.)
    if (routeOf(String(url)) !== routeOf(t.at ?? "")) newPage(t, String(url)); else t.at = String(url);
    void historyChanged(t);
  });
  cdp.on("Runtime.consoleAPICalled", (p, s) => { const t = bySession(s); if (t) consoleLine(t, apiLine(p)); });
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails }, s) => { const t = bySession(s); if (t) consoleLine(t, exceptionLine(exceptionDetails)); });
  cdp.on("Runtime.bindingCalled", ({ name, payload }, s) => { const t = bySession(s); if (t) tapped("binding", t.id, String(name), String(payload ?? "")); });
  cdp.on("Log.entryAdded", ({ entry }, s) => { const t = bySession(s); if (t) consoleLine(t, logLine(entry)); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId) newPage(t, (frame.unreachableUrl || frame.url) + (frame.urlFragment ?? "")); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId) pageCommitted(t); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId) pageAnswered(t, frame.loaderId); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId && typeof frame.url === "string") landed(t, frame.url); });
  cdp.on("Fetch.requestPaused", (p, s) => void paused(c, bySession(s), p, s));
  cdp.on("Fetch.authRequired", (p, s) => authAsked(c, p, s));
  cdp.on("Page.javascriptDialogOpening", (p, s) => { const t = bySession(s); if (t) dialogOpened(c, t, p); });
  cdp.on("Page.javascriptDialogClosed", (_p, s) => { const t = bySession(s); if (t?.dialog) { delete t.dialog; stateChanged(); } });
  // Chrome says a page crashed in more than one way, and not the same way everywhere: to the tab's
  // own session, to the browser's list of targets, or as the session letting go because the
  // page's process is gone. Any of them is the crash.
  cdp.on("Inspector.targetCrashed", (_p, s) => { const t = bySession(s); if (t) pageCrashed(c, t); });
  cdp.on("Target.targetCrashed", ({ targetId }) => { const t = tabs.get(targetId); if (t) pageCrashed(c, t); });
  cdp.on("Inspector.detached", ({ reason }, s) => { const t = bySession(s); if (t && /render process gone/i.test(String(reason))) pageCrashed(c, t); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t?.crashed && !frame.parentId) { delete t.crashed; stateChanged(); } }); // (a new page in it: it's well again)
  // Each request the page makes, as it goes: sent (again, if redirected), answered, done or failed.
  const net = (event: string, change: (r: Requests, p: any) => BrowserRequest[] | void) =>
    cdp.on(event, (p, s) => { const t = bySession(s); if (t) requestsChanged(t, change(t.net, p) ?? []); });
  net("Network.requestWillBeSent", (r, p) => r.sent(p));
  net("Network.requestWillBeSentExtraInfo", (r, p) => r.extraRequest(p));
  net("Network.responseReceived", (r, p) => r.received(p));
  net("Network.responseReceivedExtraInfo", (r, p) => r.extraResponse(p));
  net("Network.requestServedFromCache", (r, p) => r.cached(p.requestId));
  net("Network.loadingFinished", (r, p) => r.finished(p));
  net("Network.loadingFailed", (r, p) => r.failed(p));

  chrome = c;
  try {
    userAgent = String((await cdp.send("Browser.getVersion")).userAgent ?? "").replace("HeadlessChrome/", "Chrome/");
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" });
    // Every new tab is held by Chrome before its first request (held1st lets yours go at once,
    // and a crew member's when its own session is asked before each request). Tabs only: a
    // worker that's held never starts, and what a worker asks for goes through the crew's proxy
    // like the rest.
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "page" }] });
    // The tabs Chrome started with first, so they're known as such before discovery reports them again.
    const { targetInfos } = await cdp.send("Target.getTargets");
    for (const info of targetInfos) if (info.type === "page") adopt(info, info.url === "about:blank");
    await cdp.send("Target.setDiscoverTargets", { discover: true });
  } catch (e) {
    stopChrome(c);
    if (chrome === c) gone();
    throw refuse(503, `Chrome started but couldn't be set up: ${e instanceof Error ? e.message : String(e)}`);
  }
  idleCheck();
  stateChanged();
  return c;
}

// Chrome has stopped (crashed, or was stopped): what it had is gone. Streams stay open and are
// told; the next tab opened starts a new Chrome.
function gone() {
  const c = chrome;
  chrome = null;
  holds.clear();
  shutting.clear();
  shut.clear();
  for (const id of [...unheld.keys()]) notHeld(id);
  working.clear(); // (whoever was at work in it comes back to another Chrome, and holds that)
  // (The crew's contexts went with Chrome. The next one's crew gets proxies of its own, with new passwords.)
  for (const space of crewSpaces.values()) space.proxy?.stop();
  crewSpaces.clear();
  if (c) stopChrome(c);
  for (const id of tabs.keys()) tapped("closed", id);
  tabs.clear();
  front = undefined;
  for (const d of drives.values()) clearTimeout(d.timer);
  drives.clear();
  taken.clear();
  tabMaking.clear();
  for (const w of watchers) if (!w.follows) w.tab = undefined;
  idleCheck(); // (with no Chrome: stops the timers)
  stateChanged();
}

// Stop Chrome: when this process ends, or when nobody has used it for a while. One that is still
// starting is ended too (whoever was waiting for it is told the browser was stopped).
export function stopBrowser(): void {
  endLaunches();
  if (chrome) gone();
}

// Ten minutes with nobody using it and Chrome is stopped: no stream open (the panel), no crew
// member's run that has used it still going, and nothing being recorded. A run holds it from the
// start of its first call here (atWorkFrom) until it ends (crewDone), however long it goes without
// another: its tab and what it's signed in to are in this Chrome's memory only. A replay is a crew
// member's calls like any other, so its run holds it. A recording holds it until it's stopped or
// saved, since what's been recorded is lost with the tab. The ten minutes run from when the last of them ended.
function idleCheck() {
  pollInfo();
  if (idle) { clearTimeout(idle); idle = null; }
  if (!chrome || watchers.size) return;
  idle = setTimeout(() => {
    idle = null;
    if (watchers.size) return;
    if (atWork() || recording) idleCheck(); // (still in use: look again later)
    else stopBrowser();
  }, IDLE_MS);
  idle.unref();
}
// For tests: how long that is, how long a crew member stays the driver after a call, and how long
// a run that never said it ended is waited for.
export function idleAfter(ms: number, o: { drive?: number; work?: number } = {}): void {
  IDLE_MS = ms; DRIVE_MS = o.drive ?? 30_000; WORK_MS = o.work ?? 2 * 60 * 60_000;
  idleCheck();
}

// ---- tabs ----

// A page's title as it's kept: one line, and no longer than a title needs to be (it's the page's
// own text, and it's shown to the crew).
export const titleKept = (title: unknown) => String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);

const ofCrew = (t: Tab) => !!wayOf(t.context);
// (A crew tab nobody has yet: blank, and it goes nowhere until it's somebody's.)
const limitsOf = (t: Tab): WebLimits => t.limits ?? { project: null, gitHubShut: true };

// Another page is in a tab: refs to what was on the last one point at nothing.
function newPage(t: Tab, url: string) {
  t.page++;
  t.at = url;
  t.refs.clear(); t.labels?.clear();
  // (Blank after this, it's still that site's: the site can go on writing into it.)
  const site = siteOf({ url }, "");
  if (site) t.from = site;
}
// An address without the heading it's scrolled to. (Some apps keep their pages after the #: #/settings, #!settings.)
const routeOf = (url: string) => url.replace(/#(?![/!]).*$/, "");

// Chrome says a tab is there. One we asked for (openTab, crewOpen) is simply taken in. One a page
// opened is its opener's: a crew member's tab's is theirs too (and the one they're on from now, so
// a click on a link that opens a tab takes them with it), a tab of yours' is yours. A page can't
// fill the browser with them: past the limits a new one is closed at once.
function created(c: Chrome, info: TargetInfo) {
  if (tabs.has(info.targetId)) return;
  const close = () => closeUnopened(c, info.targetId);
  const opener = info.openerId ? tabs.get(info.openerId) : undefined;
  if (wayOf(info.browserContextId)) {
    const whose = opener?.crew;
    // (Nobody's: opened from a crew tab that has closed since. Nobody could use it.)
    if (!whose) { if (!crewMaking) close(); else adopt(info); return; }
    const run = opener!.run;
    if (tabsOf(run).length >= CREW_TABS || !roomForTab()) return close();
    const t = adopt(info);
    t.crew = { ...whose };
    t.run = run; t.thread = opener!.thread; t.work = opener!.work; t.left = opener!.left; t.limits = opener!.limits;
    // (Opened by a frame in it, which may be another site's: not the page's own word for whose it is.)
    t.from = info.openerFrameId && info.openerFrameId !== opener!.id ? "?" : siteOf({ url: opener!.at ?? opener!.url }, opener!.from ?? "about:blank");
    const d = run ? drives.get(run) : undefined;
    if (d) { const was = d.tab; d.tab = t.id; released(was); }
    if (front === opener!.id) { front = t.id; for (const w of watchers) if (w.follows) w.tab = front; void castWhatIsWatched(); }
    stateChanged();
    return;
  }
  // (A tab a page of yours opens is yours, however many you have: Chrome lets a page open one for a click of yours and no more.)
  adopt(info);
}

function adopt(info: TargetInfo, spare = false): Tab {
  const existing = tabs.get(info.targetId);
  if (existing) return existing;
  const t: Tab = { id: info.targetId, url: info.url, title: titleKept(info.title), loading: false, ...(info.browserContextId ? { context: info.browserContextId } : {}), canGoBack: false, canGoForward: false, console: [], casting: false, castTries: 0, viewport: { ...viewport }, panel: { ...viewport }, emulation: { size: "fit", scheme: "auto" }, ready: Promise.resolve(),
    refs: new Map(), page: 0, net: new Requests(info.targetId), netAt: new Map(), ...(spare ? { spare } : {}) };
  tabs.set(t.id, t);
  t.ready = attach(t).catch((e) => {
    console.error(`browser: couldn't attach to a tab: ${e instanceof Error ? e.message : e}`);
    // (A crew tab that couldn't be given its gate isn't let go without one: it's closed.)
    if (ofCrew(t) && !t.gateOn) void chrome?.cdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {});
    else letGo(t.id);
  });
  stateChanged();
  return t;
}

// For tests: a while before a new tab is attached to, as a busy machine has.
let ATTACH_MS = 0;
export function attachAfter(ms: number): void { ATTACH_MS = ms; }

async function attach(t: Tab) {
  const c = chrome;
  if (!c) return;
  if (ATTACH_MS) await new Promise((ok) => setTimeout(ok, ATTACH_MS));
  const { sessionId } = await c.cdp.send("Target.attachToTarget", { targetId: t.id, flatten: true });
  t.session = sessionId;
  const s = (method: string, params: Record<string, unknown> = {}) => c.cdp.send(method, params, sessionId);
  // A crew tab asks before every request it makes (paused), and it's this session that gives the
  // crew's proxy its name and password the first time they're asked for (authAsked). This first:
  // Chrome answers it for a page it is holding.
  if (ofCrew(t)) {
    await s("Fetch.enable", EVERY_REQUEST);
    t.gateOn = true;
  }
  // The rest is the page's own to answer, and a held page answers nothing: so it's all sent, the
  // page is let go, and it answers in the order it was sent, before anything of its own runs. A
  // dialog a new tab opens with is heard that way, however long it took to get here.
  const set = Promise.all([
    s("Page.enable"),
    s("Inspector.enable"), // (says when the page crashes)
    s("Runtime.enable"),
    s("Log.enable"),
    s("Network.enable"),
    // No file is ever chosen for a page: a file input's chooser is caught here and goes nowhere.
    s("Page.setInterceptFileChooserDialog", { enabled: true }),
    s("Emulation.setDeviceMetricsOverride", { width: t.viewport.width, height: t.viewport.height, deviceScaleFactor: t.viewport.scale, mobile: false }),
    ...(userAgent ? [s("Emulation.setUserAgentOverride", { userAgent })] : []),
  ]);
  set.catch(() => {}); // (heard below)
  t.going = true;
  letGo(t.id);
  await set;
  if (watching(t.id)) await startCast(t);
  // (Each tap's own setup, given a while and no more: a tab that won't answer isn't kept from you.)
  // (Through tabSend, as every other caller's are: the buffer takes pictures with it, and input must wait for those.)
  const send: Send = (method, params = {}) => tabSend(c, t, method, params);
  for (const tap of [...taps]) {
    if (!tap.ready) continue;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.resolve().then(() => tap.ready!(t.id, send, !!t.crew || ofCrew(t))).catch((e) => console.error("browser: a tap on ready failed:", e)),
      new Promise<void>((ok) => { timer = setTimeout(ok, READY_TAP_MS); timer.unref(); }),
    ]);
    clearTimeout(timer);
  }
}

function dropTab(id: string) {
  const t = tabs.get(id);
  if (!t) return;
  tabs.delete(id);
  tapped("closed", id);
  if (front === id) front = [...tabs.values()].filter((x) => !x.spare).at(-1)?.id;
  for (const [run, d] of drives) if (d.tab === id) { clearTimeout(d.timer); drives.delete(run); }
  for (const [run, h] of taken) if (h.tab === id) { taken.delete(run); dialogsBack(run); }
  for (const w of watchers) {
    if (w.follows) w.tab = front;
    else if (w.tab === id) w.tab = undefined;
  }
  void castWhatIsWatched();
  stateChanged();
}

function tabOf(id: unknown): Tab {
  const t = typeof id === "string" ? tabs.get(id) : undefined;
  if (!t || t.spare) throw refuse(404, "That tab has closed.");
  return t;
}

async function sessionOf(id: unknown): Promise<{ t: Tab; send: (method: string, params?: Record<string, unknown>) => Promise<any> }> {
  const t = tabOf(id);
  await t.ready;
  const c = chrome;
  if (!c || !t.session) throw refuse(404, "That tab has closed.");
  return { t, send: (method, params = {}) => tabSend(c, t, method, params) };
}

// Chrome changes a tab's metrics while it takes a picture of it and puts them back after, and input
// sent meanwhile lands at the wrong scale: a click goes somewhere else on the page, or nowhere. A
// recording takes a picture after every step, so input waits while a picture is being taken.
// Pictures are taken one at a time: two at once each put back what they found, the second finds the
// first's changed metrics, and the tab is left with them, every click after landing at the wrong
// scale until its size is set again. (A recording's first two pictures, of the page it starts on
// and of the first thing done, are that close together.)
//
// So a tab's pictures and input go one line, in the order they were asked for: a picture holds the
// line until Chrome has answered it, input only until it has been sent. Input is therefore sent in
// the order it arrived, whatever pictures came between (a press is never sent after its release).
// Everything else goes straight to Chrome.
export function sendInTurn(t: { session?: string; line?: Promise<unknown> }, cdp: Pick<Cdp, "send">, method: string, params: Record<string, unknown>): Promise<any> {
  const picture = method === "Page.captureScreenshot";
  if (!picture && !method.startsWith("Input.")) return cdp.send(method, params, t.session);
  if (!picture && !t.line) return cdp.send(method, params, t.session); // (nothing ahead of it)
  let answer: Promise<any> | undefined;
  const sent = (t.line ?? Promise.resolve()).then(() => { answer = cdp.send(method, params, t.session); });
  const turn: Promise<unknown> = (picture ? sent.then(() => answer) : sent).then(() => {}, () => {}).then(() => { if (t.line === turn) delete t.line; });
  t.line = turn;
  return sent.then(() => answer);
}
const tabSend = (c: Chrome, t: Tab, method: string, params: Record<string, unknown>): Promise<any> => sendInTurn(t, c.cdp, method, params);

export async function openTab(url?: unknown): Promise<BrowserTab> {
  const address = url === undefined || url === null || url === "" ? "about:blank" : toAddress(String(url));
  if (!address) throw refuse(400, "Not an address");
  const c = await ensureChrome();
  // The blank tab Chrome started with is the first one you open; after that each is a new one.
  let t = [...tabs.values()].find((x) => x.spare);
  if (t) delete t.spare;
  else {
    const { targetId } = await c.cdp.send("Target.createTarget", { url: "about:blank" });
    t = tabs.get(targetId) ?? adopt({ targetId, url: "about:blank", title: "" });
  }
  await t.ready;
  front = t.id;
  for (const w of watchers) if (w.follows) w.tab = front;
  await castWhatIsWatched();
  stateChanged();
  if (address !== "about:blank") return navigateTab(t.id, address);
  return publicTab(t);
}

export async function closeTab(id: unknown): Promise<BrowserState> {
  const t = tabOf(id);
  await chrome?.cdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {});
  dropTab(t.id);
  return browserState();
}

export async function frontTab(id: unknown): Promise<BrowserState> {
  const t = tabOf(id);
  front = t.id;
  for (const w of watchers) if (w.follows) w.tab = front;
  await chrome?.cdp.send("Target.activateTarget", { targetId: t.id }).catch(() => {});
  await castWhatIsWatched();
  stateChanged();
  return browserState();
}

export async function navigateTab(id: unknown, typed: unknown): Promise<BrowserTab> {
  const address = toAddress(String(typed ?? ""));
  if (!address) throw refuse(400, "Not an address");
  const { t, send } = await sessionOf(id);
  notWhileDriven(t);
  // (A crew member's tab you've taken over is still theirs: it goes nowhere they're kept from.)
  if (ofCrew(t) && await pageRefusalAt(address, limitsOf(t))) throw refuse(403, `This is ${t.crew?.name ?? "someone else"}'s tab, and their tabs are kept out of that address. Open it in a tab of your own.`);
  tapped("navigated", t.id, "address", address);
  await leaveDialog(t, send);
  await send("Page.navigate", { url: address }).catch(stillGoing);
  // (A page that can't be reached still opens: Chrome shows its own error page, as it would for you.)
  t.url = address;
  stateChanged();
  return publicTab(t);
}

export async function historyTab(id: unknown, go: unknown): Promise<BrowserTab> {
  if (go !== "back" && go !== "forward" && go !== "reload") throw refuse(400, 'go is "back", "forward" or "reload".');
  const { t, send } = await sessionOf(id);
  notWhileDriven(t);
  await leaveDialog(t, send);
  if (go === "reload") { tapped("navigated", t.id, "reload", t.url); await pastCommit(() => send("Page.reload")); }
  else {
    const { currentIndex, entries } = await pastCommit(() => send("Page.getNavigationHistory"));
    const to = currentIndex + (go === "back" ? -1 : 1);
    if (to >= firstEntry(entries) && entries[to]) {
      tapped("navigated", t.id, go, String(entries[to].url));
      await pastCommit(() => send("Page.navigateToHistoryEntry", { entryId: entries[to].id }));
    }
  }
  return publicTab(t);
}

// For a moment as each new page commits, Chrome turns away the tab's history and reload ("Not
// attached to an active page"). It's a millisecond or less on a quiet machine and more on a busy
// one, and Back, Forward or Reload asked for just as a page arrived failed with it. So a call
// turned away for that is sent again once the moment has passed. (Page.navigate isn't refused.)
const COMMIT_WAIT_MS = 50;
const COMMIT_TRIES = 40;
async function pastCommit<T>(call: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try { return await call(); } catch (e) {
      if (!(e instanceof CdpError && e.message.endsWith("Not attached to an active page")) || tries >= COMMIT_TRIES) throw e;
      await new Promise((ok) => setTimeout(ok, COMMIT_WAIT_MS));
    }
  }
}

// A server that is slow to answer keeps Page.navigate waiting; past the time a call is given
// (cdp.service.ts) the tab is simply still loading, which its state already says.
const stillGoing = (e: unknown) => { if (!(e instanceof CdpError && e.late)) throw e; };

// ---- dialogs and crashes ----

// A page put up a dialog. On a crew member's tab it's answered at once, so their tools never wait
// on it: an alert is acknowledged, a confirm or a prompt is answered Cancel (the answer that
// changes least), and leaving a page that asks "are you sure?" is allowed. What it said is kept for
// their tool's answer (crewDialogs). On a tab of yours it's left open and put in the state, except
// the one asking whether to leave: you're the one who sent the tab on. A tab of a crew member you
// have taken the page from is yours while you have it: what you click there asks you.
// Whose dialog it is: the origin of the frame that opened it, as Chrome gives its address (a
// name in other alphabets comes spelled out in ASCII). A frame with no origin of its own
// (about:blank, data:) is named by what it is.
const DIALOG_FROM_MAX = 300;
export function dialogFrom(url: unknown): string | undefined {
  try {
    const u = new URL(String(url ?? ""));
    const from = u.origin !== "null" ? u.origin : u.protocol === "about:" ? `about:${u.pathname}` : u.protocol;
    // (Whole, as long as a name can be; one longer than any real one loses its front, never its end.)
    return originShown(from, DIALOG_FROM_MAX);
  } catch { return undefined; }
}
function dialogOpened(c: Chrome, t: Tab, p: { type?: string; message?: string; defaultPrompt?: string; url?: string }) {
  const type = (["alert", "confirm", "prompt", "beforeunload"] as const).find((k) => k === p.type) ?? "alert";
  const from = dialogFrom(p.url);
  const d: BrowserDialog = { type, message: String(p.message ?? "").slice(0, DIALOG_MAX), ...(type === "prompt" && p.defaultPrompt ? { value: String(p.defaultPrompt).slice(0, DIALOG_MAX) } : {}), ...(from ? { from } : {}) };
  const answer = (accept: boolean) => void c.cdp.send("Page.handleJavaScriptDialog", { accept }, t.session).catch(() => {});
  if ((t.crew || ofCrew(t)) && !(t.run && taken.has(t.run))) return answer(answeredFor(t, d));
  if (type === "beforeunload") return answer(true);
  t.dialog = d;
  for (const told of t.asked ?? []) told();
  delete t.asked;
  stateChanged();
}
// The answer a crew member's dialog gets, kept for them to be told of (the last few, and a count of the rest).
function answeredFor(t: Tab, d: BrowserDialog): boolean {
  const accept = d.type === "alert" || d.type === "beforeunload";
  if (d.type === "beforeunload") return accept;
  (t.said ??= []).push({ ...d, answered: accept ? "ok" : "cancel", url: t.url, title: t.title });
  const over = t.said.length - DIALOGS_KEEP;
  if (over > 0) { t.said.splice(0, over); t.saidMore = (t.saidMore ?? 0) + over; }
  return accept;
}
// The page goes back to a crew member (giveBack, or their run ended): a dialog left open on a tab
// of theirs while you had it is answered as theirs are, so nothing of theirs waits on it.
function dialogsBack(run: string) {
  for (const t of tabs.values()) {
    if (t.run !== run || !t.dialog) continue;
    const accept = answeredFor(t, t.dialog);
    delete t.dialog;
    if (chrome && t.session) void chrome.cdp.send("Page.handleJavaScriptDialog", { accept }, t.session).catch(() => {});
  }
}

// Answer the dialog on a tab of yours: OK (accept; text: what to put in a prompt's box) or Cancel.
export async function answerDialog(id: unknown, accept: unknown, text?: unknown): Promise<BrowserTab> {
  if (typeof accept !== "boolean") throw refuse(400, "accept is true (OK) or false (Cancel).");
  const t = tabOf(id);
  if (!t.dialog || !chrome || !t.session) throw refuse(409, "That page isn't showing a dialog.");
  await chrome.cdp.send("Page.handleJavaScriptDialog", { accept: accept === true, ...(typeof text === "string" ? { promptText: text.slice(0, 100_000) } : {}) }, t.session);
  delete t.dialog;
  stateChanged();
  return publicTab(t);
}

// You're sending the tab somewhere else: a dialog its page left open would hold that up for ever, so it's cancelled.
async function leaveDialog(t: Tab, send: Send) {
  if (!t.dialog) return;
  delete t.dialog;
  await send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
  stateChanged();
}
// Nothing reaches a page while its dialog is open: said at once, rather than left to wait.
function notWhileDialog(t: Tab) {
  if (t.dialog) throw refuse(409, "The page is showing a dialog and waits for its answer. Answer it, or send the tab somewhere else.");
}

// The dialogs this run's pages put up since it was last told, oldest first, and how many
// more there were before those (a page can put up any number: the last few of each tab are kept).
// Asking takes them.
export function crewDialogs(id: string): { said: BrowserDialogSaid[]; more: number } {
  const said: BrowserDialogSaid[] = [];
  let more = 0;
  for (const t of tabsOf(runOf(id))) {
    if (t.said) { said.push(...t.said); delete t.said; }
    if (t.saidMore) { more += t.saidMore; delete t.saidMore; }
  }
  return { said, more };
}

// A tab's page crashed: whatever was asked of it will never be answered, so it fails now, and the
// tab says so until it's given a new page.
function pageCrashed(c: Chrome, t: Tab) {
  if (t.crashed) return;
  t.crashed = true;
  t.loading = false;
  delete t.dialog;
  if (t.session) c.cdp.failSession(t.session, "the page crashed");
  stateChanged();
}

// Every tab starts blank and is then sent where it's going: that blank page isn't somewhere to go back to.
const firstEntry = (entries: { url: string }[]) => (entries.length > 1 && entries[0].url === "about:blank" ? 1 : 0);

// Asked when the page changes, and again when it has finished loading: when a page is new, Chrome
// can say so before its history has the entry for it (more so on a busy machine), and nothing else
// would ask again. An answer that comes back after a newer one is dropped.
async function historyChanged(t: Tab) {
  if (!t.session || !chrome) return;
  const ask = (t.historyAsks = (t.historyAsks ?? 0) + 1);
  try {
    const { currentIndex, entries } = await chrome.cdp.send("Page.getNavigationHistory", {}, t.session);
    if (ask !== t.historyAsks) return;
    const back = currentIndex > firstEntry(entries), forward = currentIndex < entries.length - 1;
    const url = entries[currentIndex]?.url ?? t.url;
    if (back !== t.canGoBack || forward !== t.canGoForward || url !== t.url) {
      t.canGoBack = back; t.canGoForward = forward; t.url = url;
      if (url !== "about:blank") delete t.spare;
      landed(t, url);
      stateChanged();
    }
  } catch { /* the tab closed meanwhile */ }
}

function setLoading(t: Tab, on: boolean) {
  if (t.loading !== on) { t.loading = on; stateChanged(); }
  if (!on) { void refreshInfo(); void historyChanged(t); }
}

function infoChanged(info: TargetInfo) {
  const t = tabs.get(info.targetId);
  const title = titleKept(info.title);
  if (!t || (t.url === info.url && t.title === title)) return;
  t.url = info.url; t.title = title;
  if (t.url !== "about:blank") delete t.spare;
  landed(t, t.url);
  stateChanged();
}

// ---- where a crew tab may not be ----

// A crew tab is about to ask for something (Fetch.requestPaused: the address it asked for, and
// each one a redirect sends it on to). This is the part that's said in words; what makes sure of
// it is the proxy the request then leaves through. An address the crew is kept out of as it's
// written is failed here, whatever it's for. A page or a frame is judged by where its name leads
// too (the proxy's own lookup, kept a while, so it's asked once): if it was the tab's own page,
// the tab goes back to a blank one and they're told why.
async function paused(c: Chrome, t: Tab | undefined, p: { requestId: string; frameId?: string; resourceType?: string; request?: { url?: string } }, session: string | undefined) {
  // (A tab that's being closed as it opens asks for nothing.)
  const closing = session ? shutting.get(session) : undefined;
  const url = String(p.request?.url ?? "");
  const page = p.resourceType === "Document";
  // (Only a page's own address has to be a web address: what Chrome's own pages and extensions ask
  // of Chrome, on chrome: addresses and the like, goes nowhere on the network and is left alone.)
  const judged = !!t && ofCrew(t) && (page || /^(https?|wss?):/i.test(url));
  const why = closing ? "closed" : !judged ? null : page ? await pageRefusalAt(url, limitsOf(t)).catch(() => "That address couldn't be checked, so it wasn't asked for.") : webRefusal(url, limitsOf(t)) ?? crewRefusal(url);
  try {
    if (!why) return void await c.cdp.send("Fetch.continueRequest", { requestId: p.requestId }, session);
    await c.cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, session);
  } catch { /* the tab closed, or went elsewhere, meanwhile */ }
  // (A tab being closed as it opens has asked for its page and been told no: now it can go. See shutHeld.)
  if (closing) { shutSeen?.("refused", p.frameId ?? ""); if (page) closing(); }
  // (The tab's own page was going there: it goes back to a blank one. Anything else it asked for is simply not got.)
  if (why && t && page && p.frameId === t.id) turnBack(t, why, url);
}

// A name and password are asked for on a crew tab. By the crew's own proxy: it's given the ones
// made for it, once, and Chrome sends them with everything that context asks from then on. By
// anything else (a page behind a sign-in, another proxy): Chrome does as it would have unasked.
function authAsked(c: Chrome, p: { requestId: string; authChallenge?: { source?: string; origin?: string } }, session: string | undefined) {
  const ours = p.authChallenge?.source === "Proxy" ? [...crewSpaces.values()].find((x) => x.proxy?.origin === p.authChallenge!.origin)?.proxy : undefined;
  const authChallengeResponse = ours ? { response: "ProvideCredentials", username: ours.username, password: ours.password } : { response: "Default" };
  void c.cdp.send("Fetch.continueWithAuth", { requestId: p.requestId, authChallengeResponse }, session).catch(() => {});
}

// A crew tab's page is at this address now, however it got there (a page that never asked the
// network: one from the back-forward cache, say). Judged as it's written: whatever is on the page
// came by the proxy, which doesn't connect to an address the crew is kept out of.
function landed(t: Tab, url: string) {
  if (!ofCrew(t)) return;
  const why = webRefusal(url, limitsOf(t)) ?? crewRefusal(url);
  if (why) turnBack(t, why, url);
}

// Chrome is holding a new tab before its first request. A tab, yours or the crew's, goes on when
// its own session has been sent what it's set up with, a crew tab's being asked before each
// request first (attach lets it go).
function held1st(c: Chrome, p: { sessionId: string; targetInfo: TargetInfo & { type?: string }; waitingForDebugger?: boolean }) {
  const { sessionId, targetInfo: info } = p;
  if (!p.waitingForDebugger) return; // (a session of our own asking, or something that was there already)
  const go = () => void c.cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
  if (info.type !== "page") return go();
  const crews = !!wayOf(info.browserContextId);
  if (crews && shut.has(info.targetId)) { notHeld(info.targetId); return shutHeld(c, info.targetId, sessionId); }
  if (tabs.get(info.targetId)?.going) return go();
  holds.set(info.targetId, sessionId);
}

// Close a tab that has only just opened, without anything it was opened for being asked of the
// network. One Chrome is holding can't simply be closed (the page that opened it waits on it), and
// one that's let go can't simply be closed either: what it asks for is held by its session, and
// Chrome sends a request that's waiting like that the moment the session goes, which closing the
// tab makes it do. So it's let go with its gate on, its page is asked for and told no, and only
// then, with nothing of it waiting on Chrome, is it closed.
function closeUnopened(c: Chrome, targetId: string) {
  shut.add(targetId);
  const session = holds.get(targetId);
  holds.delete(targetId);
  if (session) return shutHeld(c, targetId, session);
  // Not held, as far as has been heard: Chrome says a tab is there and that it's holding it one
  // after the other. The second is waited for (held1st closes it then); closed as it stands only
  // if it doesn't come.
  const late = setTimeout(() => { unheld.delete(targetId); void c.cdp.send("Target.closeTarget", { targetId }).catch(() => {}); }, UNHELD_MS);
  late.unref();
  unheld.set(targetId, late);
}
const notHeld = (targetId: string) => { clearTimeout(unheld.get(targetId)); unheld.delete(targetId); };
// How long Chrome is given to say it's holding a new tab, and how long a tab being closed is given
// to ask for its page: one opened with no address asks for nothing, and is closed when that's up.
const UNHELD_MS = 1000, SHUT_MS = 3000;
function shutHeld(c: Chrome, targetId: string, session: string) {
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(late);
    shutSeen?.("closed", targetId);
    void c.cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  };
  const late = setTimeout(close, SHUT_MS);
  late.unref();
  shutting.set(session, close);
  void c.cdp.send("Fetch.enable", EVERY_REQUEST, session)
    .then(() => { shutSeen?.("let go", targetId); return c.cdp.send("Runtime.runIfWaitingForDebugger", {}, session); })
    .catch(() => close()); // (no gate, or it couldn't be let go: it isn't let go without one)
}

function letGo(id: string) {
  const session = holds.get(id);
  if (!session) return;
  holds.delete(id);
  void chrome?.cdp.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => {});
}

function turnBack(t: Tab, why: string, from: string) {
  // (Told once for each time it's turned back: the request that was failed, then Chrome's page saying so, are one.)
  const again = t.turned?.from === from && Date.now() - t.turned.at < TURNED_MS;
  if (!again) { t.refused ??= why; t.turned = { from, at: Date.now() }; }
  if (!chrome || !t.session) return;
  const sent = chrome.cdp.send("Page.navigate", { url: "about:blank" }, t.session).catch(() => {});
  const both: Promise<unknown> = Promise.all([t.blanking, sent]).then(() => { if (t.blanking === both) delete t.blanking; });
  t.blanking = both;
}

// What a crew member is told of it, once.
function turnedBack(t: Tab): string {
  const why = t.refused ?? "";
  delete t.refused;
  return `${why} The tab is back on a blank page.`;
}

// Chrome says when a tab's address changes, but headless, not always when its title does (a title
// set once the page has loaded, or by a script later). So the tabs are asked for theirs when a
// page finishes loading, and every second while a stream watches.
async function refreshInfo() {
  try { for (const info of (await chrome?.cdp.send("Target.getTargets"))?.targetInfos ?? []) if (info.type === "page") infoChanged(info); }
  catch { /* Chrome has gone meanwhile */ }
}
let polling: NodeJS.Timeout | null = null;
function pollInfo() {
  if (chrome && watchers.size) {
    if (!polling) { polling = setInterval(() => void refreshInfo(), 1000); polling.unref(); }
  } else if (polling) { clearInterval(polling); polling = null; }
}

// ---- input and size ----

const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const MOUSE: Record<string, string> = { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" };
const BUTTONS: Record<string, number> = { none: 0, left: 1, right: 2, middle: 4 };

export async function inputTab(id: unknown, input: unknown): Promise<void> {
  const i = input as BrowserInput | null;
  const bad = () => refuse(400, "That isn't input the browser takes.");
  if (!i || typeof i !== "object") throw bad();
  const mods = (m: unknown) => (finite(m) ? (m as number) & 15 : 0);
  let call: [string, Record<string, unknown>];
  if (i.kind === "mouse") {
    if (!MOUSE[i.type] || !finite(i.x) || !finite(i.y) || !(i.button in BUTTONS)) throw bad();
    const clicks = finite(i.clicks) ? Math.max(0, Math.min(3, Math.round(i.clicks!))) : i.type === "move" ? 0 : 1;
    call = ["Input.dispatchMouseEvent", { type: MOUSE[i.type], x: i.x, y: i.y, button: i.button, buttons: i.type === "up" ? 0 : i.type === "down" ? BUTTONS[i.button] : 0, clickCount: clicks, modifiers: mods(i.modifiers) }];
  } else if (i.kind === "wheel") {
    if (!finite(i.x) || !finite(i.y) || !finite(i.dx) || !finite(i.dy)) throw bad();
    call = ["Input.dispatchMouseEvent", { type: "mouseWheel", x: i.x, y: i.y, deltaX: i.dx, deltaY: i.dy, modifiers: mods(i.modifiers) }];
  } else if (i.kind === "key") {
    if ((i.type !== "down" && i.type !== "up") || typeof i.key !== "string" || typeof i.code !== "string") throw bad();
    call = ["Input.dispatchKeyEvent", keyEvent(i)];
  } else if (i.kind === "text") {
    if (typeof i.text !== "string") throw bad();
    call = ["Input.insertText", { text: i.text.slice(0, 100_000) }];
  } else throw bad();
  const { t, send } = await sessionOf(id);
  notWhileDriven(t);
  notWhileDialog(t);
  // A click that brings up a dialog isn't answered by Chrome until the dialog has gone. The click
  // was made, though, and that's all this says: it's done when Chrome answers, or when the dialog opens.
  const sent = send(...call);
  // A wheel isn't waited for: Chrome answers one only once the page has scrolled (two frames or so),
  // and the panel sends the next only when this one is answered, so a trackpad's scroll went at
  // Chrome's answers' pace and lagged behind your fingers. Sent is enough: input reaches Chrome in
  // the order it came (sendInTurn), and Chrome adds up wheels that queue in it.
  if (i.kind === "wheel") { sent.catch(() => {}); return; }
  let told = () => {};
  const asked = new Promise<void>((ok) => { told = ok; (t.asked ??= new Set()).add(ok); });
  try { await Promise.race([sent, asked]); }
  finally { t.asked?.delete(told); sent.catch(() => {}); }
}

// A key as Chrome wants it: with Windows' key code, which is what makes Enter submit a form and
// Backspace delete in a headless Chrome, and with the text it types, if any. Not as the native key
// code too: on a Mac that's the Mac's own numbering, where Windows' 16 (Shift) and 71 (G) are other
// keys, and Chrome took Shift+G for a menu key and opened its About page.
function keyEvent(i: Extract<BrowserInput, { kind: "key" }>): Record<string, unknown> {
  const text = i.text ?? (i.key === "Enter" ? "\r" : i.key.length === 1 && !(i.modifiers & 6) ? i.key : undefined);
  const vk = keyCode(i.key, i.code);
  return {
    type: i.type === "up" ? "keyUp" : text ? "keyDown" : "rawKeyDown",
    key: i.key, code: i.code, modifiers: i.modifiers & 15,
    ...(vk ? { windowsVirtualKeyCode: vk } : {}),
    ...(text && i.type === "down" ? { text, unmodifiedText: text } : {}),
    ...(i.code.startsWith("Numpad") ? { location: 3 } : /Left$/.test(i.code) && i.code !== "ArrowLeft" ? { location: 1 } : /Right$/.test(i.code) && i.code !== "ArrowRight" ? { location: 2 } : {}),
  };
}

const NAMED: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, " ": 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93,
};
const PUNCT: Record<string, number> = { Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222 };
export function keyCode(key: string, code: string): number | undefined {
  if (NAMED[key]) return NAMED[key];
  let m: RegExpMatchArray | null;
  if ((m = code.match(/^Key([A-Z])$/))) return m[1].charCodeAt(0);
  if ((m = code.match(/^Digit(\d)$/))) return 48 + Number(m[1]);
  if ((m = code.match(/^Numpad(\d)$/))) return 96 + Number(m[1]);
  if ((m = key.match(/^F(\d{1,2})$/))) return 111 + Number(m[1]);
  if (PUNCT[code]) return PUNCT[code];
  if (code === "Space") return 32;
  return undefined;
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => (finite(v) ? Math.min(hi, Math.max(lo, v as number)) : d);

// The panel's drawing area has this size (CSS pixels, at the screen's scale). A tab fitted to the
// panel takes it; one at a fixed size keeps that, at the new scale.
//
// Not while a crew member is using the tab: their clicks go by its layout, as emulateTab says. But
// the panel sends its size whenever it shows a tab, not because you asked for anything, so this
// isn't turned down with an error as that is: the size is kept, and the tab takes it when they stop.
export async function resizeTab(id: unknown, width: unknown, height: unknown, scale: unknown): Promise<void> {
  const v: Viewport = { width: Math.round(clamp(width, 200, 4096, 1280)), height: Math.round(clamp(height, 150, 4096, 800)), scale: clamp(scale, 1, 2, 1) };
  const { t, send } = await sessionOf(id);
  viewport = v;
  t.panel = v;
  if (driveOf(t.id)) {
    const now = viewportOf(v, t.emulation.size);
    t.resizeHeld = now.width !== t.viewport.width || now.height !== t.viewport.height || now.scale !== t.viewport.scale;
    // (The screencast started again still sends a frame at once: a panel that has just opened gets its picture.)
    if (t.casting) { await stopCast(t); await startCast(t); }
    return;
  }
  delete t.resizeHeld;
  await applyViewport(t, send);
}

// A crew member has stopped using a tab (their 30 seconds ran out, their run ended, you took it
// over): it takes the size the panel asked for meanwhile.
function released(id: string) {
  const t = tabs.get(id);
  if (!t?.resizeHeld) return;
  delete t.resizeHeld;
  void sessionOf(t.id).then(({ send }) => applyViewport(t, send)).catch(() => { /* it closed meanwhile */ });
}

// The size a tab is drawn at: the panel's, or the fixed one its emulation names.
export function viewportOf(panel: Viewport, size: BrowserEmulation["size"]): Viewport {
  return size === "fit" ? { ...panel } : { ...BROWSER_SIZES[size], scale: panel.scale };
}

// (Even at the size it had: the screencast started again sends a frame at once, which is how a
// panel that has just opened a stream on a quiet page gets its first picture.)
async function applyViewport(t: Tab, send: (method: string, params?: Record<string, unknown>) => Promise<any>) {
  const v = viewportOf(t.panel, t.emulation.size);
  t.viewport = v;
  await send("Emulation.setDeviceMetricsOverride", { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: false });
  // The screencast is started again at the new size, which also sends a frame of it straight away.
  if (t.casting) { await stopCast(t); await startCast(t); }
}

const SIZES = ["fit", "phone", "tablet"];
const SCHEMES = ["auto", "light", "dark"];

// A tab's size (fit to the panel, phone or tablet) and colour scheme (prefers-color-scheme), kept
// with the tab until it closes. Not on a tab a crew member is using: their clicks go by its layout.
export async function emulateTab(id: unknown, o: { size?: unknown; scheme?: unknown }): Promise<BrowserTab> {
  if (o.size !== undefined && !SIZES.includes(o.size as string)) throw refuse(400, 'size is "fit", "phone" or "tablet".');
  if (o.scheme !== undefined && !SCHEMES.includes(o.scheme as string)) throw refuse(400, 'scheme is "auto", "light" or "dark".');
  const { t, send } = await sessionOf(id);
  notWhileDriven(t);
  if (o.scheme !== undefined && o.scheme !== t.emulation.scheme) {
    t.emulation.scheme = o.scheme as BrowserEmulation["scheme"];
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: t.emulation.scheme === "auto" ? "" : t.emulation.scheme }] });
  }
  if (o.size !== undefined && o.size !== t.emulation.size) {
    t.emulation.size = o.size as BrowserEmulation["size"];
    await applyViewport(t, send);
  }
  stateChanged();
  return publicTab(t);
}

// ---- screenshots ----

// A whole page can be any length: a picture of one stops at Chrome's own limit on a side, and at
// about 32 million pixels (some 128 MB once Chrome has drawn it), whichever comes first.
const MAX_SIDE = 16_384;
const MAX_PIXELS = 32_000_000;
let INLINE_BYTES = 5 * 1024 * 1024; // the largest image the crew is shown inline (MAX_IMAGE_BYTES in attachments.service.ts)
let SHOW_SIDE = 8000; // and its longest side: the Messages API refuses an image longer, and the refused one stays in the conversation
// For tests: what those two are (a picture of five megabytes isn't one a test page makes).
export function showWithin(bytes = 5 * 1024 * 1024, side = 8000): void { INLINE_BYTES = bytes; SHOW_SIDE = side; }

// shown: the picture as a crew member is shown it, when asked for (show): the same one where it's
// within those limits, else taken again smaller. None: it couldn't be got under them.
export type BrowserShown = { data: string; type: "png" | "jpeg"; width: number; height: number };
export type BrowserCapture = { data: string; type: "png" | "jpeg"; width: number; height: number; full: boolean; cut: boolean; url: string; title: string; shown?: BrowserShown };
const showable = (data: string, size: { width: number; height: number }) => (data.length * 3) / 4 <= INLINE_BYTES && size.width <= SHOW_SIDE && size.height <= SHOW_SIDE;

// A picture of a tab, in memory: the visible area, or with full the whole page from the top. A PNG,
// unless that comes out over the size the crew is shown inline, when it's taken again as a JPEG.
// (The crew's own browser tools use this too; screenshotTab saves one for the message box.)
export async function captureTab(id: unknown, { full = false, show = false }: { full?: boolean; show?: boolean } = {}): Promise<BrowserCapture> {
  const { t, send } = await sessionOf(id);
  let clip: Record<string, number> | undefined;
  let cut = false;
  if (full) {
    const m = await send("Page.getLayoutMetrics");
    const size = m.cssContentSize ?? m.contentSize;
    const scale = t.viewport.scale;
    const width = Math.max(1, Math.min(Math.ceil(size.width), Math.floor(MAX_SIDE / scale)));
    const tall = Math.max(1, Math.ceil(size.height));
    const height = Math.min(tall, Math.floor(MAX_SIDE / scale), Math.floor(MAX_PIXELS / (width * scale * scale)));
    cut = height < tall;
    clip = { x: 0, y: 0, width, height, scale: 1 };
  }
  const take = async (format: "png" | "jpeg") => (await send("Page.captureScreenshot", {
    format, ...(format === "jpeg" ? { quality: 85 } : {}), ...(clip ? { clip, captureBeyondViewport: true } : {}),
  })).data as string;
  let type: "png" | "jpeg" = "png";
  let data = await take("png");
  if ((data.length * 3) / 4 > INLINE_BYTES) { type = "jpeg"; data = await take("jpeg"); }
  const size = (type === "png" ? pngSize(data) : jpegSize(data)) ?? { width: Math.round(t.viewport.width * t.viewport.scale), height: Math.round(t.viewport.height * t.viewport.scale) };
  const shot: BrowserCapture = { data, type, ...size, full, cut, url: t.url, title: t.title };
  if (!show) return shot;
  if (showable(data, size)) return { ...shot, shown: { data, type, ...size } };
  // Too long a side, or too many bytes even as a JPEG: the same area again, scaled down, and
  // smaller and rougher still if that isn't enough.
  let area = clip;
  if (!area) {
    const v = (await send("Page.getLayoutMetrics")).cssVisualViewport ?? { pageX: 0, pageY: 0, clientWidth: t.viewport.width, clientHeight: t.viewport.height };
    area = { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight };
  }
  let scale = Math.min(1, (SHOW_SIDE - 2) / size.width, (SHOW_SIDE - 2) / size.height);
  for (const quality of [80, 60, 40]) {
    const small = (await send("Page.captureScreenshot", { format: "jpeg", quality, clip: { ...area, scale }, captureBeyondViewport: true })).data as string;
    const is = jpegSize(small);
    if (is && showable(small, is)) return { ...shot, shown: { data: small, type: "jpeg", ...is } };
    scale *= 0.7;
  }
  return shot;
}

// A picture of a tab, saved with the uploads like a file you attach: named after the page's host
// and the time, so it can go in the message box and ages out with the rest of the uploads.
export async function screenshotTab(id: unknown, { full = false }: { full?: boolean } = {}): Promise<BrowserScreenshot> {
  const shot = await captureTab(id, { full });
  const name = `${shotName(shot.url, new Date())}${full ? " (full page)" : ""}.${shot.type === "png" ? "png" : "jpg"}`;
  // (Loaded only now: the uploads come with the crew's tools, which this module shouldn't need to load.)
  const { saveUpload } = await attachments();
  const saved = saveUpload({ name, data: shot.data });
  return { ...saved, width: shot.width, height: shot.height, full: shot.full, cut: shot.cut };
}

// A small picture of a tab, for the conversation's row under a crew member's browsing (BrowsingRow):
// a JPEG of the visible area about THUMB_WIDTH wide. It's a picture asked for, not a watcher: the
// tab isn't cast for it and the panel's frames never wait on whoever asked. The last one is kept
// for THUMB_MS, and two asked for at once are one picture, so several rows (or windows) showing
// the same tab cost Chrome one screenshot between them.
const THUMB_WIDTH = 480;
let THUMB_MS = 1500;
// For tests: how long a tab's small picture is kept.
export function thumbsKeptFor(ms = 1500): void { THUMB_MS = ms; }
export async function thumbTab(id: unknown): Promise<Buffer> {
  const { t, send } = await sessionOf(id);
  const kept = t.thumb;
  if (kept?.making) return kept.making;
  if (kept?.data && Date.now() - kept.at < THUMB_MS) return kept.data;
  const making = (async () => {
    const v = (await send("Page.getLayoutMetrics")).cssVisualViewport ?? { pageX: 0, pageY: 0, clientWidth: t.viewport.width, clientHeight: t.viewport.height };
    const clip = { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: Math.min(1, THUMB_WIDTH / Math.max(1, v.clientWidth * t.viewport.scale)) }; // (of device pixels: a clip's scale is on top of the screen's)
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 60, clip, captureBeyondViewport: true });
    return Buffer.from(shot.data as string, "base64");
  })();
  t.thumb = { ...kept, at: kept?.at ?? 0, making };
  try {
    const data = await making;
    t.thumb = { at: Date.now(), data };
    return data;
  } catch (e) {
    t.thumb = kept?.data ? { at: kept.at, data: kept.data } : undefined;
    throw e;
  }
}

// "localhost-5173 12-02-2026 14.05.33": the page's host (or "page", for one with none) and the
// local time, month first. (No slashes or colons: it's a file's name.)
export function shotName(url: string, at: Date): string {
  let host = "";
  try { const u = new URL(url); if (/^https?:$/.test(u.protocol)) host = u.host.replace(/:/g, "-"); } catch { /* not an address */ }
  const two = (n: number) => String(n).padStart(2, "0");
  return `${host || "page"} ${two(at.getMonth() + 1)}-${two(at.getDate())}-${at.getFullYear()} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
}

// A PNG's size in pixels, from its header.
export function pngSize(base64: string): { width: number; height: number } | null {
  const b = Buffer.from(base64.slice(0, 32), "base64");
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// ---- console ----

function consoleLine(t: Tab, l: Parameters<typeof keptLine>[1]): BrowserConsoleLine {
  const line = keptLine(t.id, l);
  const at = ++stamps;
  lineAt.set(line, at);
  t.console.push(line);
  if (t.console.length > CONSOLE_KEEP) t.console.splice(0, t.console.length - CONSOLE_KEEP);
  for (const w of watchers) if (w.tab === t.id) feed(w, "console", line, at);
  tapped("console", line);
  return line;
}

export const consoleOf = (id: string): BrowserConsoleLine[] => [...(tabs.get(id)?.console ?? [])];
// What the crew may read of a console: the page's own lines, never what you ran in it.
const pageLines = (t: Tab) => t.console.filter((l) => l.kind !== "input" && l.kind !== "result");

const EVAL_MS = 10_000;
// Run what you typed in the Console in the tab's page, as Chrome's console would (await works, and
// $0, $$ and the like), and log it and what it gave. Not on a page a crew member is using.
export async function evaluateTab(id: unknown, expression: unknown): Promise<BrowserEvaluate> {
  if (typeof expression !== "string" || !expression.trim()) throw refuse(400, "Nothing to run.");
  if (expression.length > 100_000) throw refuse(400, "That's too long to run.");
  const { t, send } = await sessionOf(id);
  notWhileDriven(t);
  notWhileDialog(t);
  const lines = [consoleLine(t, { level: "log", text: expression, kind: "input" })];
  let late: NodeJS.Timeout | undefined;
  try {
    const ran = send("Runtime.evaluate", { expression, replMode: true, includeCommandLineAPI: true, awaitPromise: true, generatePreview: true, userGesture: true });
    ran.catch(() => {}); // (if it's given up on below, its failing later is nobody's to hear)
    const r = await Promise.race([
      ran,
      new Promise<null>((ok) => { late = setTimeout(() => ok(null), EVAL_MS); }),
    ]);
    if (!r) lines.push(consoleLine(t, { level: "warn", text: `Still running after ${EVAL_MS / 1000} seconds: its answer won't be shown.`, kind: "result" }));
    else if (r.exceptionDetails) lines.push(consoleLine(t, { ...exceptionLine(r.exceptionDetails), kind: "result" }));
    else lines.push(consoleLine(t, { level: "log", text: describe(r.result ?? {}, true), kind: "result" }));
  } catch (e) {
    lines.push(consoleLine(t, { level: "error", text: e instanceof Error ? e.message : String(e), kind: "result" }));
  } finally { clearTimeout(late); }
  return { lines };
}

// Forget a tab's console or its requests; every stream on it is told.
export function clearTab(id: unknown, what: unknown): { ok: true } {
  if (what !== "console" && what !== "network") throw refuse(400, 'what is "console" or "network".');
  const t = tabOf(id);
  if (what === "console") t.console = [];
  else { t.net.clear(); t.netAt.clear(); }
  for (const w of watchers) {
    if (w.tab !== t.id) continue;
    if (stalled(w)) { w.owed.clear.add(what); drained(w); }
    else if (!sse(w.res, "clear", { tab: t.id, what })) drained(w);
  }
  return { ok: true };
}

// What goes to a stream. A page can log faster than a stream takes it (a loop that logs, a slow
// connection, a window that stopped reading), and what's written to a stream that isn't taking it
// is kept in memory without end. So once a write says the stream is full, nothing more is written
// to it until it has drained: not a line, not a request, not a picture, not the state.
//
// The console and the requests go on from where they were. Each line and each change to a request
// has a stamp, in the order they happened, and a stream keeps the stamp of the last it was sent of
// each: when it has drained it goes on from there with what the tab still keeps (its last 200
// lines, its last 300 requests), stops again at the first write that says full, and goes on from
// where that left it at the next drain. So nothing is sent twice, and a catch-up is never more
// than the stream takes. The rest is owed, and only the newest of each is worth sending: the
// state as it is by then, the tab's last picture, a console or a request list that was cleared.
//
// That is one connection's. A stream opened again (the page's EventSource does so by itself after
// a blip) starts from the beginning: the state, the picture, and the lines and requests the tab
// keeps. The page counts on that: the first lines after an open take the place of the ones it
// held, and a request it already has is replaced by its id (useBrowser.ts). No event has an id
// and Last-Event-ID isn't read: a stamp means nothing to a server that has started again.
let stamps = 0;
const lineAt = new WeakMap<BrowserConsoleLine, number>();
const stalled = (w: Watcher) => !!w.full || !!w.res.writableNeedDrain;
function feed(w: Watcher, event: Fed, data: unknown, at: number) {
  if (!stalled(w) && !w.behind.size) {
    w.sent[event] = at;
    if (!sse(w.res, event, data)) drained(w); // (taken, and the last until it has drained)
    return;
  }
  w.behind.add(event);
  if (w.full) return;
  if (w.res.writableNeedDrain) drained(w); // (filled by something else it was sent)
  else catchUp(w);
}
// Go on once the stream has drained (one listener, however many writes it turned away).
function drained(w: Watcher) {
  if (w.full) return;
  w.full = true;
  w.res.once("drain", () => { w.full = false; catchUp(w); });
}
function catchUp(w: Watcher) {
  if (!watchers.has(w)) { w.behind.clear(); w.owed = { clear: new Set() }; return; }
  if (w.res.writableNeedDrain) return drained(w);
  if (w.owed.state) { w.owed.state = false; if (!sse(w.res, "state", browserState())) return drained(w); }
  const t = w.tab ? tabs.get(w.tab) : undefined;
  if (!t) { w.behind.clear(); w.owed.clear.clear(); w.owed.frame = false; return; }
  for (const what of [...w.owed.clear]) { w.owed.clear.delete(what); if (!sse(w.res, "clear", { tab: t.id, what })) return drained(w); }
  if (w.owed.frame) { w.owed.frame = false; if (t.frame && !sse(w.res, "frame", t.frame)) return drained(w); }
  for (const what of ["console", "network"] as const) {
    if (!w.behind.has(what)) continue;
    const kept: [number, unknown][] = what === "console" ? t.console.map((l) => [lineAt.get(l) ?? 0, l])
      : t.net.list().map((r): [number, unknown] => [t.netAt.get(r.id) ?? 0, r]).sort((a, b) => a[0] - b[0]);
    for (const [at, item] of kept) {
      if (at <= w.sent[what]) continue;
      if (w.res.writableNeedDrain) return drained(w);
      w.sent[what] = at;
      if (!sse(w.res, what, item)) return drained(w);
    }
    w.behind.delete(what);
  }
}

// ---- requests ----

// A page is in the tab (a new one, or one gone back or forward to): the tab's status is that
// page's own. Chrome names the load that brought a page, and the page's request carries the same
// id, so the status is the one that request was answered with; a page nothing was asked for
// (about:blank, one brought back whole from Chrome's memory after its request is forgotten) has
// none. Before, the last answer stayed whatever the tab went on to show.
const NAVS_KEEP = 50;
function pageAnswered(t: Tab, loaderId: unknown) {
  t.loader = typeof loaderId === "string" ? loaderId : undefined;
  const status = t.loader ? t.navs?.get(t.loader) ?? t.net.get(t.loader)?.status : undefined;
  if (t.answered !== status) { t.answered = status; stateChanged(); }
}

function requestsChanged(t: Tab, rows: BrowserRequest[]) {
  if (!rows.length) return;
  for (const r of rows) {
    // (A page's own request: what it was answered with is kept by its id, for the tab to say once
    // that page is the one in it, a 401 or a 500 above all. See pageAnswered.)
    if (r.nav && r.status) {
      const navs = (t.navs ??= new Map());
      navs.delete(r.id);
      navs.set(r.id, r.status);
      if (navs.size > NAVS_KEEP) navs.delete(navs.keys().next().value!);
      if (r.id === t.loader && t.answered !== r.status) { t.answered = r.status; stateChanged(); }
    }
    const at = ++stamps;
    t.netAt.set(r.id, at);
    for (const w of watchers) if (w.tab === t.id) feed(w, "network", r, at);
  }
  // (The stamps of requests the tab no longer keeps go with them, now and then.)
  if (t.netAt.size > t.net.size + 200) { const kept = new Set(t.net.list().map((r) => r.id)); for (const id of t.netAt.keys()) if (!kept.has(id)) t.netAt.delete(id); }
  tapped("requests", t.id, rows);
}

// A request's headers, timing and the rest, while the tab still keeps it.
export function requestDetails(tab: unknown, id: unknown): BrowserRequestDetails {
  const t = tabOf(tab);
  const d = typeof id === "string" ? t.net.details(id) : undefined;
  if (!d) throw refuse(404, "That request isn't kept any more.");
  // (A crew tab's requests leave by the crew's proxy: the address Chrome was connected to is the
  // proxy's, which says nothing of where the answer came from, and what it sent the proxy to be
  // let through is nobody's to read.)
  if (ofCrew(t)) {
    delete d.remote;
    for (const name of Object.keys(d.requestHeaders)) if (name.toLowerCase() === "proxy-authorization") delete d.requestHeaders[name];
  }
  return d;
}

// What a request was answered with, asked of Chrome when you look (it keeps bodies only for a while).
export async function responseBody(tab: unknown, id: unknown): Promise<BrowserResponseBody> {
  const { t, send } = await sessionOf(tab);
  const row = typeof id === "string" ? t.net.get(id) : undefined;
  if (!row) throw refuse(404, "That request isn't kept any more.");
  if (!row.done) throw refuse(409, "It hasn't finished yet.");
  if (row.error) throw refuse(404, "It got no answer, so there's no body.");
  // (A redirect's row, "<id>:<n>", has no body of its own.)
  if (/:\d+$/.test(row.id)) throw refuse(404, "A redirect has no body.");
  try { return bodyOf(await send("Network.getResponseBody", { requestId: row.id }), row.mimeType); }
  catch { throw refuse(404, "Chrome no longer has this answer's body."); }
}

// Several requests' details at once (the ones asked for, in that order, each once), for Save HAR:
// those the tab no longer keeps are left out. The same as requestDetails gives one at a time.
export function requestsDetails(tab: unknown, ids: unknown): BrowserRequestDetails[] {
  const t = tabOf(tab);
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) throw refuse(400, "ids is a list of request ids.");
  const asked = [...new Set(ids as string[])];
  if (asked.length > BROWSER_REQUESTS_MAX) throw refuse(400, `At most ${BROWSER_REQUESTS_MAX} requests at once.`);
  const out: BrowserRequestDetails[] = [];
  for (const id of asked) { try { out.push(requestDetails(t.id, id)); } catch { /* no longer kept */ } }
  return out;
}

// ---- copying text out ----

// What the panel's Copy page text and Copy selection read, in a frame: its visible text (and how
// many frames it holds, whose text isn't in it), or what's selected (in a focused text field, the
// selected part of its value; never a password field's, nor one drawn as dots by
// -webkit-text-security; a focused frame's is that frame's own to say), and whether the focus is
// in this frame itself (hasFocus is true of a frame's parents as well). Read in a world of the
// outpost's own (Page.createIsolatedWorld): the same document, none of the page's scripts, so a
// page that redefines innerText or getSelection doesn't decide what's copied. Cut in the page, so
// a long page isn't sent whole only to be cut here.
const TEXT_WORLD = "outpost copy";
const TEXT_MS = 5000;
const TEXT_FRAMES = 20; // the most frames asked for a selection
const TEXT_OF = {
  page: `(() => { const s = String((document.body || document.documentElement || {}).innerText || "");
    return { length: s.length, text: s.slice(0, ${BROWSER_TEXT_MAX}), frames: document.querySelectorAll("iframe, frame").length }; })()`,
  selection: `(() => { const a = document.activeElement; let s = "";
    const dots = (el) => { try { const v = getComputedStyle(el).getPropertyValue("-webkit-text-security"); return !!v && v !== "none"; } catch { return true; } };
    if (a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && /^(text|search|url|tel|email)$/i.test(a.type)))) {
      if (!dots(a)) { try { s = String(a.value).slice(a.selectionStart || 0, a.selectionEnd || 0); } catch { s = ""; } }
    } else if (!a || !["INPUT", "IFRAME", "FRAME"].includes(a.tagName)) s = String(getSelection() || "");
    return { length: s.length, text: s.slice(0, ${BROWSER_TEXT_MAX}), focused: document.hasFocus() && !(a && ["IFRAME", "FRAME"].includes(a.tagName)) }; })()`,
};
type TextRead = { length?: unknown; text?: unknown; frames?: unknown; focused?: unknown };
type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] };

// A promise that's given up on after `ms`, said as the page not answering. (Its failing later is nobody's to hear.)
async function inTime<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  p.catch(() => {});
  let late: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, no) => { late = setTimeout(() => no(refuse(504, `${what} didn't answer in ${ms / 1000} seconds.`)), ms); })]);
  } finally { clearTimeout(late); }
}

// The text of the tab in front (BrowserText): only that one, the one the panel shows, whoever is
// using it. Not while its page shows a dialog, which holds everything in the page up, nor once it
// has crashed. The page's text is its top document's; a selection is looked for in each frame
// drawn in the page's own process (a frame of another site isn't: Chrome runs it apart): the
// focused frame's, or with none focused, the first frame's that has one.
export async function textTab(id: unknown, what: unknown): Promise<BrowserText> {
  if (what !== "page" && what !== "selection") throw refuse(400, 'what is "page" or "selection".');
  if (tabOf(id).id !== front) throw refuse(409, "That tab isn't in front any more.");
  const { t, send } = await sessionOf(id);
  if (t.crashed) throw refuse(409, "The page crashed. Reload it, then copy.");
  notWhileDialog(t);
  const read = async (): Promise<TextRead | undefined> => {
    const { frameTree } = (await send("Page.getFrameTree")) as { frameTree: FrameTree };
    const ids: string[] = [];
    const walk = (f: FrameTree) => { if (ids.length < TEXT_FRAMES) ids.push(f.frame.id); for (const c of f.childFrames ?? []) walk(c); };
    walk(frameTree);
    const ask = async (frameId: string): Promise<TextRead | undefined> => {
      const { executionContextId } = await send("Page.createIsolatedWorld", { frameId, worldName: TEXT_WORLD, grantUniveralAccess: false });
      const r = await send("Runtime.evaluate", { expression: TEXT_OF[what], contextId: executionContextId, returnByValue: true });
      return r?.exceptionDetails ? undefined : (r?.result?.value as TextRead | undefined);
    };
    if (what === "page") return ask(ids[0]);
    // (The focused frame's answer, nothing selected or not: it's where you are. With none focused, the first that has one.)
    const found: TextRead[] = [];
    for (const f of ids) { const v = await ask(f).catch(() => undefined); if (v) found.push(v); }
    return found.find((v) => v.focused === true) ?? found.find((v) => typeof v.text === "string" && v.text);
  };
  const v = await inTime(read(), TEXT_MS, "The page");
  const text = typeof v?.text === "string" ? v.text.slice(0, BROWSER_TEXT_MAX) : "";
  const length = Math.max(text.length, typeof v?.length === "number" ? v.length : 0);
  const frames = typeof v?.frames === "number" && v.frames > 0 ? v.frames : 0;
  return { tab: t.id, what, text, length, cut: length > text.length, ...(frames ? { framesLeftOut: frames } : {}) };
}

// ---- the screencast ----

const watching = (id: string) => [...watchers].some((w) => w.tab === id);

async function startCast(t: Tab) {
  if (t.casting || !t.session || !chrome) return;
  t.casting = true;
  // (At most the viewport's size in device pixels, the frames at the tab's own scale, unless that is more than FRAME_PIXELS.)
  const { maxWidth, maxHeight } = castSize(t.viewport);
  try {
    await chrome.cdp.send("Page.startScreencast", { format: "jpeg", quality: QUALITY, everyNthFrame: 1, maxWidth, maxHeight }, t.session);
    t.castTries = 0;
  } catch { t.casting = false; castAgain(t); }
}

// The screencast's largest frame for a viewport: its size in device pixels, or smaller to keep within FRAME_PIXELS.
export function castSize({ width, height, scale }: Viewport): { maxWidth: number; maxHeight: number } {
  const fit = Math.min(scale, Math.sqrt(FRAME_PIXELS / (width * height)));
  return { maxWidth: Math.round(width * fit), maxHeight: Math.round(height * fit) };
}

// Chrome refuses to start a screencast while a navigation's answer has come but the new page hasn't
// committed yet ("Not attached to an active page"), which is just when a tab opened at an address is
// first watched, or a panel resizes a tab that is loading. So a refused start is tried again: as
// soon as the page commits (pageCommitted), and meanwhile every quarter second for a few seconds,
// for as long as a stream still watches the tab.
function castAgain(t: Tab) {
  if (t.castRetry || t.castTries >= CAST_TRIES) return;
  t.castRetry = setTimeout(() => {
    t.castRetry = undefined;
    t.castTries++;
    if (tabs.get(t.id) === t && watching(t.id)) void startCast(t);
  }, CAST_RETRY_MS);
  t.castRetry.unref();
}

function pageCommitted(t: Tab) {
  if (t.casting || !watching(t.id)) return;
  t.castTries = 0;
  void startCast(t);
}

async function stopCast(t: Tab) {
  if (!t.casting) return;
  t.casting = false;
  await chrome?.cdp.send("Page.stopScreencast", {}, t.session).catch(() => {});
}

// Start the screencast of each tab a stream watches, and stop it for each nothing watches.
async function castWhatIsWatched() {
  await Promise.all([...tabs.values()].map((t) => (watching(t.id) ? t.ready.then(() => startCast(t)) : stopCast(t))));
}

async function frameArrived(t: Tab, p: { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }) {
  const size = jpegSize(p.data);
  const width = size?.width ?? Math.round(p.metadata.deviceWidth * t.viewport.scale);
  const height = size?.height ?? Math.round(p.metadata.deviceHeight * t.viewport.scale);
  // (deviceWidth is the viewport in CSS pixels the frame was taken at, which may be from just before a resize.)
  const css = p.metadata.deviceWidth || t.viewport.width;
  const scale = Math.round((width / css) * 100) / 100;
  t.frame = { tab: t.id, data: p.data, width, height, scale };
  // The next frame is asked for once this one is out to every stream, so a slow one isn't buried.
  const slow: Promise<void>[] = [];
  for (const w of watchers) {
    if (w.tab !== t.id) continue;
    // (A stream that isn't taking what it's sent gets no picture on top: it's owed one, the tab's
    // newest when it has drained, which is the only one worth having by then.)
    if (stalled(w)) { w.owed.frame = true; drained(w); }
    else if (sse(w.res, "frame", t.frame)) continue;
    else drained(w);
    // (Whichever comes first, and then nothing is left listening: a stream that is slow for an hour is slow for many thousand frames.)
    slow.push(new Promise((ok) => {
      const done = () => { w.res.off("drain", done); w.res.off("close", done); clearTimeout(late); ok(); };
      const late = setTimeout(done, 2000);
      late.unref();
      w.res.once("drain", done); w.res.once("close", done);
    }));
  }
  await Promise.all(slow);
  if (t.casting && t.session) await chrome?.cdp.send("Page.screencastFrameAck", { sessionId: p.sessionId }, t.session).catch(() => {});
}

// A JPEG's size in pixels, from its start-of-frame marker: the frame's own size, whatever Chrome scaled it to.
export function jpegSize(base64: string): { width: number; height: number } | null {
  const b = Buffer.from(base64.slice(0, 64_000), "base64");
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

// ---- streams ----

// A page's stream: the state at once, then the watched tab's newest frame, its console and its requests so far,
// then whatever changes. With no tab asked for it follows the front tab. Never starts Chrome.
export function streamBrowser(res: ServerResponse, tab: string | null, onClose: (fn: () => void) => void): void {
  if (tab) tabOf(tab); // 404 for a tab that has gone
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-content-type-options": "nosniff" });
  // Everything is owed to begin with, and goes the way a catch-up does: the state, the tab's
  // picture, then its lines and requests so far, as much as the stream takes, then on.
  const w: Watcher = { res, tab: tab ?? front, follows: !tab, sent: { console: -1, network: -1 }, behind: new Set<Fed>(["console", "network"]), owed: { state: true, frame: true, clear: new Set() } };
  watchers.add(w);
  catchUp(w);
  idleCheck();
  void castWhatIsWatched();
  const ping = setInterval(() => { if (!stalled(w)) res.write(": ping\n\n"); }, PING_MS);
  ping.unref();
  onClose(() => {
    clearInterval(ping);
    watchers.delete(w);
    idleCheck();
    void castWhatIsWatched();
  });
}

// When the server stops: every stream is ended and Chrome with them.
export function endBrowser(): void {
  for (const w of watchers) { try { w.res.end(); } catch { /* gone */ } }
  watchers.clear();
  stopBrowser();
}

// For tests: how many streams are watching, and whether a tab's screencast runs.
export const browserWatchers = () => watchers.size;
export const casting = (id: string) => !!tabs.get(id)?.casting;
export const failedOf = (id: string): BrowserFailedRequest[] => tabs.get(id)?.net.failures() ?? [];

// ---- the crew ----
//
// Each run of a crew member browses in a tab of its own, never the one you're on, and never one
// another run of theirs is in. The first time it opens it, it comes to the front (unless you've
// taken the page that's there), so the panel shows what they're doing. While they act, the state's
// driver names them, until 30 seconds after their last call or the run ends (crewDone); your
// own clicks and keys on that tab meanwhile are turned down until you take over. Taking over
// (takeOver) makes that run's next browser call fail with BrowserHeld, until you give it back.
//
// What becomes of a run's tab: it stays when the run ends or is stopped, so you can look at what
// was left. The member's next run in the same conversation goes on in it (claimed), with no refs,
// and one that's picked up again goes on in its own, not in one another of theirs left since; a
// run in another conversation gets one of its own. A restart takes every tab with it, and a run
// picked up after one opens another.

// The run a crew member's call is part of: theirs, and which. Read only in the run itself, never in
// an event of Chrome's or a timer, which know nothing of it.
const runOf = (id: string) => `${id}\n${currentRunKey()}`;
const tabsOf = (run: string | undefined) => (run ? [...tabs.values()].filter((t) => t.run === run) : []);
const crewIs = (who: BrowserCrew): BrowserCrew => ({ id: who.id, name: who.name, ...(who.emoji ? { emoji: who.emoji } : {}) });

// The run, or this call of it, has been stopped: nothing more is done for it.
const stopped = () => !!currentSignal()?.aborted || !!currentCallGone()?.aborted;

// The runs that have used the browser and haven't ended: when each last did.
const working = new Map<string, number>();
// And how many of each one's calls are on their way to their tab: begun, and not yet there or failed.
const reaching = new Map<string, number>();
function atWork(): boolean {
  for (const [id, at] of working) if (!reaching.has(id) && Date.now() - at > WORK_MS) working.delete(id);
  return working.size > 0 || reaching.size > 0;
}

// A crew member's call here has begun: their run holds the browser from now. Not only once the call
// reaches their tab (drive): before that it may wait on Chrome starting and their tab being made and
// attached to, and an idle stop meanwhile would close Chrome under it. However long that wait is,
// it's no time since their last call: the wait for a run that never says it ended (WORK_MS) counts
// from when the call reached their tab or failed, which is when the call's `there()` is called.
// (A call that fails after this holds it no longer than one that doesn't: until their run ends.)
function atWorkFrom(run: string): () => void {
  working.set(run, Date.now());
  reaching.set(run, (reaching.get(run) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (reaching.get(run) ?? 1) - 1;
    if (left > 0) reaching.set(run, left); else reaching.delete(run);
    if (working.has(run)) working.set(run, Date.now()); // (not if their run ended meanwhile, or Chrome went)
  };
}

// Thrown to a crew member's browser tool while you have their page.
export class BrowserHeld extends Error {
  constructor(name: string, readonly did = false) { super(`The user has taken over the browser from ${name}.`); }
  done?: string; // did: what of it was done, where that can be said
}
// Thrown when what a call was for isn't there to be done any more: the page went elsewhere, what it
// was to act on changed, or the run was stopped. did: part of it had been done already.
export class BrowserMoved extends Error {
  constructor(why: string, readonly did = false) { super(why); }
  done?: string;
}
const STOPPED = "This task was stopped.";

function notWhileDriven(t: Tab) {
  const d = driveOf(t.id);
  if (d) throw refuse(409, `${d.who.name} is using this page. Take over to use it yourself.`);
}

// A run acts on its tab: the driver of it is them for the next while. Not while you have it.
function drive(who: BrowserCrew, t: Tab) {
  const run = runOf(who.id);
  if (taken.has(run)) throw new BrowserHeld(who.name);
  if (stopped()) throw new BrowserMoved(STOPPED);
  const shown = JSON.stringify(driverShown()), was = drives.get(run);
  if (was) clearTimeout(was.timer);
  drives.delete(run); // (so it's the last of them)
  const d = { who: crewIs(who), tab: t.id, timer: setTimeout(() => { if (drives.get(run) === d) stopDriving(run); }, DRIVE_MS) };
  d.timer.unref();
  drives.set(run, d);
  if (was && was.tab !== t.id) released(was.tab);
  working.set(run, Date.now());
  idleCheck(); // (they're using it: it isn't idle)
  if (JSON.stringify(driverShown()) !== shown) stateChanged();
}
function stopDriving(run: string): boolean {
  const d = drives.get(run);
  if (!d) return false;
  clearTimeout(d.timer);
  drives.delete(run);
  released(d.tab);
  stateChanged();
  return true;
}

// You take the page from the run using it (the one the state names), or from the one whose tab `tab` is.
export function takeOver(tab?: unknown): BrowserState {
  let t: Tab | undefined;
  if (tab !== undefined && tab !== null && tab !== "") {
    t = tabOf(tab);
    if (!t.crew) throw refuse(400, "That tab is yours already.");
  } else {
    const d = driverShown();
    t = d.kind === "crew" ? tabs.get(d.tab) : undefined;
  }
  if (!t?.crew || !t.run) throw refuse(409, "Nobody else is using the browser: it's yours already.");
  taken.delete(t.run);
  taken.set(t.run, { ...t.crew, tab: t.id });
  stopDriving(t.run);
  stateChanged();
  return browserState();
}

// And give it back (tab: the one you took; none, the one the state names): that run's browser tools work again.
export function giveBack(tab?: unknown): BrowserState {
  const named = typeof tab === "string" && tab ? tab : (heldShown() ?? [...taken.values()].at(-1))?.tab;
  const run = named ? tabs.get(named)?.run : undefined;
  if (run && taken.delete(run)) { dialogsBack(run); stateChanged(); }
  return browserState();
}

// The runs going. (Counted: a run's own number could be begun again before its last end is said.)
const runs = new Map<string, number>();
let ended = 0;
// A crew member's run begins. (Said by the agent for every run, whether or not it comes to use the browser.)
export function crewBegan(id: string): void {
  const run = runOf(id);
  runs.set(run, (runs.get(run) ?? 0) + 1);
  for (const t of tabsOf(run)) delete t.left; // (picked up again: its tab is its own still)
}

// And has ended, or been stopped: it isn't driving, and there's nothing to give back to it. Its
// tab stays (see above). The member's other runs go on as they were.
export function crewDone(id: string): void {
  const run = runOf(id), left = (runs.get(run) ?? 1) - 1;
  if (left > 0) return void runs.set(run, left);
  runs.delete(run);
  if (working.delete(run)) idleCheck(); // (the wait before an idle stop starts now)
  stopDriving(run);
  if (taken.delete(run)) { dialogsBack(run); stateChanged(); }
  leave(run);
  // (The tabs of runs that have ended are kept, the last few.)
  const over = [...tabs.values()].filter((t) => t.crew?.id === id && t.left !== undefined).length - CREW_TABS;
  for (const t of leftTabs().filter((t) => t.crew?.id === id).slice(0, Math.max(0, over))) closeLeft(t);
}
function leave(run: string) { for (const t of tabsOf(run)) t.left ??= ++ended; }

// The tabs of runs that have ended that may be closed for want of room, the longest left first:
// none you're looking at or have taken over.
const leftTabs = () => [...tabs.values()].filter((t) => t.left !== undefined && t.id !== front && !(t.run && taken.has(t.run)) && !watching(t.id)).sort((a, b) => a.left! - b.left!);
function closeLeft(t: Tab) {
  void chrome?.cdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {});
  dropTab(t.id);
}
// Whether the crew may have one more tab, once any that can be closed for it have been.
function roomForTab(): boolean {
  const full = () => [...tabs.values()].filter((t) => t.crew).length + crewMaking >= MAX_TABS;
  while (full()) { const [oldest] = leftTabs(); if (!oldest) return false; closeLeft(oldest); }
  return true;
}

// The tab this run of a crew member is in, if it has one open (none: it hasn't opened a page yet, or
// Chrome restarted): its own, the newest when a page it was on opened another (created; closing
// that one puts it back on the last), or the one their last run in the same conversation left.
// Never one of a run that's going. This only looks: it's made this run's by claimed.
//
// Several runs of theirs may have left one there. A run that's picked up again is another run to
// look at, but it's for the same work: it gets the tab that was left at it, or if that has gone
// since, none, and not a tab it never saw. Where the work doesn't tell two runs' tabs apart, it's
// none too: it opens the page again, in a tab of its own, and those aren't gone on in any more.
const workNow = () => { const w = currentWork(); return w ? JSON.stringify([w.key, w.brief ?? ""]) : currentQuestId() ? "quest" : "lead"; };
const tabbed = new Set<string>(); // the work that has had a tab, by member and conversation
const workKey = (id: string, thread: string | undefined, work: string | undefined) => `${id}\n${thread ?? ""}\n${work ?? ""}`;
function crewTabOf(id: string): Tab | undefined {
  const own = tabsOf(runOf(id)).at(-1), thread = currentThread();
  if (own || !thread) return own;
  // (Nor is a page left by another project's work, the conversation having been moved since: it goes out by that project's setting.)
  const project = limitsHere().project;
  const left = [...tabs.values()].filter((t) => t.crew?.id === id && t.left !== undefined && t.thread === thread && t.limits?.project === project);
  left.sort((a, b) => a.left! - b.left!);
  const work = workNow(), same = left.filter((t) => t.work === work);
  const its = same.length ? same : tabbed.has(workKey(id, thread, work)) ? [] : left;
  return its.every((t) => t.run === its[0].run) ? its.at(-1) : undefined;
}
function forWork(t: Tab, id: string, thread: string | undefined, work: string) {
  t.thread = thread; t.work = work;
  if (tabbed.size > 1000) tabbed.clear();
  tabbed.add(workKey(id, thread, work));
}
// And taken for this run, with whatever else the run that left it had open. What that run read and
// was still to be told isn't this one's.
function claimed(who: BrowserCrew): Tab | undefined {
  const run = runOf(who.id), t = crewTabOf(who.id);
  if (taken.has(run) || (t?.run && taken.has(t.run))) throw new BrowserHeld(who.name);
  if (stopped()) throw new BrowserMoved(STOPPED);
  if (!t) return undefined;
  for (const x of tabsOf(t.run)) {
    if (x.run !== run) { x.refs.clear(); x.labels?.clear(); delete x.said; delete x.saidMore; }
    x.run = run; forWork(x, who.id, currentThread(), workNow());
    x.limits = limitsHere();
    delete x.left;
  }
  return t;
}

// Which tab a run acts in now (a Chrome target id: a new Chrome, or a tab made again, has another).
export const crewTabId = (id: string): string | undefined => crewTabOf(id)?.id;
// The page it's on, if it has one.
export const crewPage = (id: string): BrowserTab | undefined => { const t = crewTabOf(id); return t ? publicTab(t) : undefined; };
// Whether a tab is this run's to act in, and whether you've taken this run's from it.
export const crewOwns = (id: string, tab: string): boolean => { const t = tabs.get(tab), own = crewTabOf(id); return !!t && !!own && t.run === own.run; };
export const crewHeld = (id: string): boolean => { const run = crewTabOf(id)?.run ?? runOf(id); return taken.has(run); };

// Where a run is as it decides to do something: the tab, which of its pages, and that page's
// address as Chrome has it. on: what it's about to act on (crewAim): the site the page counts as,
// the frames inside it that it's in, and, when someone is asked about it first, which element and
// what that's called. Given with what's then done, which isn't done if any of it has changed.
export type CrewSpot = { tab: string; page: number; url: string; site: string; on?: { site: string; frames: LandingFrame[]; node?: number; label?: string } };
export const crewSpot = (id: string): CrewSpot | undefined => { const t = crewTabOf(id); return t ? { tab: t.id, page: t.page, url: t.at ?? t.url, site: siteOf({ url: t.at ?? t.url }, t.from ?? t.at ?? t.url) } : undefined; };

const GONE = "The page changed before it could be done.";
// What puts something into a page. (The rest of Input lets go of a button or a key, which is never kept back.)
const PUTS = new Set(["mouseMoved", "mousePressed", "mouseWheel", "keyDown", "rawKeyDown", "char"]);

// The tab this run acts on, made its own: it's driven by them from now. Throws BrowserHeld while
// you have it, and a refusal when it has no page open. What it sends into the page is looked at
// again as it goes: the run still going, the tab still its own and not taken over, and the page
// the one there was at the start (spot: when it was decided). check: anything else, as a reason why not.
async function crewSession(who: BrowserCrew, spot?: CrewSpot, check?: () => string | undefined) {
  const run = runOf(who.id);
  const t = claimed(who);
  if (!t) throw refuse(404, "You have no page open: open one with browser_open first.");
  if (spot && (spot.tab !== t.id || spot.page !== t.page)) throw new BrowserMoved(GONE);
  if (t.crashed) throw refuse(409, "The page in your tab crashed. Open it again, or another, with browser_open.");
  const there = atWorkFrom(run);
  let s: Awaited<ReturnType<typeof sessionOf>>;
  try {
    s = await sessionOf(t.id);
    drive(who, t);
  } finally { there(); }
  // Opened while the run could read more of the web than it may now (the setting was turned off, or a
  // trigger's run came to a tab one of yours left): what's on it isn't read, whatever its address.
  const needs = wayFor(limitsOf(t));
  if (!strictEnough(wayOf(t.context) ?? "web", needs)) throw refuse(403, `${needs === "local" ? `${OFF_LINE}, and this page was opened with it on. Only pages on this machine can be opened now` : "This page was opened by a run that could read more of the web than this one may"}. Open what you need again with browser_open.`);
  // Turned back since their last call (a page sent the tab on by itself), or somewhere it shouldn't be now.
  if (!t.refused) landed(t, t.url);
  if (t.refused) throw refuse(403, turnedBack(t));
  let page: number | undefined = spot?.page ?? t.page, loader = t.loader, did = false;
  const still = () => {
    if (stopped()) throw new BrowserMoved(STOPPED, did);
    if (taken.has(run)) throw new BrowserHeld(who.name, did);
    if (tabs.get(t.id) !== t || t.run !== run) throw new BrowserMoved("The tab was closed before it could be done.", did);
    // (Once something has been put in, the page may well have changed its own address for it, as a
    // search box does: what follows, the Enter, is for the same document.)
    if (t.loader !== loader || (!did && page !== undefined && t.page !== page)) throw new BrowserMoved(did ? "The page changed partway." : GONE, did);
    const no = check?.();
    if (no) throw new BrowserMoved(no, did);
  };
  still();
  const send: Send = async (method, params = {}) => {
    if (method !== "Input.insertText" && !(method.startsWith("Input.") && PUTS.has(String(params.type)))) return s.send(method, params);
    while (t.line) await t.line; // (behind a picture being taken: looked at once it's really going)
    still();
    if (params.type !== "mouseMoved") did = true;
    return s.send(method, params);
  };
  // (For what goes on over several pages, a replay: what's done next is for the page that's there now.)
  // (By document alone: its thing has just been looked for in this one, and an app may well set its own address as it starts.)
  const here = () => { page = undefined; loader = t.loader; did = false; };
  return { t, send, still, here };
}

// The browser context for a crew tab of a run with these limits, made when the first of them is opened. It goes when
// this connection to Chrome does (disposeOnDetach), and Chrome turns its downloads down as it does
// the default context's.
let contextWait = 0;
// (For tests: fewer tabs for the crew to be full at, a moment between starting to make their context and having it.
// And a proxy that won't start.)
let proxyStarts: typeof startCrewProxy = startCrewProxy;
// (And what's done with a tab that's closed as it opens, in the order it's done: "let go" with its
// gate on, "refused" its page, "closed". The tab is named by its id, which is its page's frame's too.)
let shutSeen: ((step: "let go" | "refused" | "closed", tab: string) => void) | undefined;
export const crewWithin = (o: { tabs?: number; contextAfter?: number; proxy?: typeof startCrewProxy; shut?: typeof shutSeen } = {}) => { MAX_TABS = o.tabs ?? 30; contextWait = o.contextAfter ?? 0; proxyStarts = o.proxy ?? startCrewProxy; shutSeen = o.shut; };
async function crewContextOf(c: Chrome, limits: WebLimits): Promise<string> {
  const key = spaceFor(limits), way = wayFor(limits);
  const it: CrewSpace = crewSpaces.get(key) ?? { way };
  crewSpaces.set(key, it);
  if (it.context && chrome === c) return it.context;
  // (One being made is this Chrome's only: an earlier Chrome's went with it.)
  if (it.making?.c === c) return it.making.id;
  const making = { c, id: (async () => {
    // (Everything it asks for goes through the crew's proxy, this machine's own addresses too:
    // Chrome leaves those out of a proxy unless told otherwise, which is what <-loopback> says.)
    // (No proxy, no context: a crew tab is never opened with the network straight ahead of it.)
    // (The project's setting is read at each request, and for each piece a connection carries: a page
    // that was opened before it was turned off asks the web for nothing more, and hears nothing more.)
    const proxy = await proxyStarts({
      route: async (host, port) => wayRoute(way === "local" ? way : wayFor(limits), host, port),
      goesOn: (host, to) => way === "local" || mayGoOn(limits, host, to),
    }).catch((e) => { throw refuse(503, `Your browser couldn't be opened: the proxy its pages go out through didn't start (${e instanceof Error ? e.message : String(e)}).`); });
    if (contextWait) await new Promise((ok) => setTimeout(ok, contextWait));
    if (chrome !== c) { proxy.stop(); throw refuse(503, "Chrome stopped as the tab was being opened."); }
    it.proxy?.stop();
    it.proxy = proxy;
    try {
      const { browserContextId } = await c.cdp.send("Target.createBrowserContext", { disposeOnDetach: true, proxyServer: proxy.server, proxyBypassList: "<-loopback>" });
      await c.cdp.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId });
      if (chrome === c) it.context = browserContextId;
      return browserContextId as string;
    } catch (e) {
      if (it.proxy === proxy) { proxy.stop(); it.proxy = undefined; }
      throw e;
    }
  })() };
  it.making = making;
  void making.id.then(() => {}, () => {}).then(() => { if (it.making === making) it.making = undefined; });
  return making.id;
}

// This run's tab, made (and brought to the front) if it has none, or if the one it had crashed.
const tabMaking = new Map<string, Promise<Tab>>(); // (two pages opened at once are in one tab, as they'd be a moment later)
async function crewTabMade(who: BrowserCrew): Promise<Tab> {
  let t = claimed(who);
  // (A tab whose page crashed is closed, and they get a new one: Chrome doesn't always take a crashed one somewhere new.)
  // (Nor is one that reaches the web another way than this run is to: a tab stays in the context it was made in.)
  while (t && (t.crashed || spaceOf(t.context) !== spaceFor(limitsOf(t)))) { await chrome?.cdp.send("Target.closeTarget", { targetId: t.id }).catch(() => {}); dropTab(t.id); t = claimed(who); }
  if (t) return t;
  const run = runOf(who.id);
  let making = tabMaking.get(run);
  if (!making) {
    const m = making = newCrewTab(who, run, currentThread(), workNow()).finally(() => { if (tabMaking.get(run) === m) tabMaking.delete(run); });
    tabMaking.set(run, making);
  }
  return making;
}
async function newCrewTab(who: BrowserCrew, run: string, thread: string | undefined, work: string): Promise<Tab> {
  const going = runs.has(run);
  const c = await ensureChrome();
  if (!roomForTab()) throw refuse(409, `There are already ${MAX_TABS} tabs open for tasks in the browser, which is as many as it holds. Try again when one of them has finished.`);
  let t: Tab;
  crewMaking++;
  try {
    const limits = limitsHere(), browserContextId = await crewContextOf(c, limits);
    const { targetId } = await c.cdp.send("Target.createTarget", { url: "about:blank", browserContextId });
    t = tabs.get(targetId) ?? adopt({ targetId, url: "about:blank", title: "", browserContextId });
    delete t.spare;
    t.crew = crewIs(who); t.limits = limits;
    for (const x of tabs.values()) if (x.crew?.id === who.id && x.left !== undefined && x.run !== run && x.thread === thread && x.work === work) delete x.thread;
    t.run = run; forWork(t, who.id, thread, work);
    if (going && !runs.has(run)) leave(run); // (it ended meanwhile)
  } finally {
    crewMaking--;
    // (A tab a crew page opened while this one was being made, whose opener has closed: nobody's, so closed.)
    if (!crewMaking) for (const x of [...tabs.values()]) if (ofCrew(x) && !x.crew) void c.cdp.send("Target.closeTarget", { targetId: x.id }).catch(() => {});
  }
  await t.ready;
  // (Not over a page you've taken: your next click would be on another one.)
  const mine = front ? tabs.get(front)?.run : undefined;
  if (!(mine && taken.has(mine))) {
    front = t.id;
    for (const w of watchers) if (w.follows) w.tab = front;
    await c.cdp.send("Target.activateTarget", { targetId: t.id }).catch(() => {}); // (as frontTab does: the tab in front is Chrome's active one)
    await castWhatIsWatched();
  }
  stateChanged();
  return t;
}

// Open a page in a crew member's tab (made the first time, and brought to the front then), and
// wait for it to load, up to `wait` ms. An address it can't go to is refused as the panel's is.
export async function crewOpen(who: BrowserCrew, typed: unknown, wait = 10_000): Promise<{ tab: BrowserTab; loaded: boolean; failed?: string }> {
  claimed(who); // (not while you have it, nor once it's stopped)
  const address = toAddress(String(typed ?? ""));
  if (!address) throw refuse(400, "Not an address: give a web address such as http://localhost:5173 or https://example.com.");
  const there = atWorkFrom(runOf(who.id));
  let t: Tab;
  let send: Awaited<ReturnType<typeof sessionOf>>["send"];
  try {
    const no = await pageRefusalAt(address);
    if (no) throw refuse(403, no);
    t = await crewTabMade(who);
    ({ send } = await sessionOf(t.id));
    drive(who, t);
    if (t.blanking) await Promise.race([t.blanking, new Promise((ok) => setTimeout(ok, 2000).unref())]);
  } finally { there(); }
  delete t.refused; // (of wherever it was before: they're going somewhere new)
  const nav = await send("Page.navigate", { url: address }).catch((e) => { stillGoing(e); return undefined; });
  t.url = address;
  stateChanged();
  // (The address was let through, but it sent the tab on, by a redirect or by its own script, to one that isn't.)
  if (t.refused) throw refuse(403, `${address} sent the tab on to an address your browser is kept out of. ${turnedBack(t)}`);
  // (It didn't load: Chrome puts its own page there, and says why. A moment for that page, so the tab's title is its own.)
  if (nav?.errorText) { await settled(send, 2000); return { tab: publicTab(t), loaded: false, failed: String(nav.errorText) }; }
  const loaded = await settled(send, wait);
  if (t.refused) throw refuse(403, `${address} sent the tab on to an address your browser is kept out of. ${turnedBack(t)}`);
  return { tab: publicTab(t), loaded };
}

// Where a crew member is once something they did has settled: the tab they acted on, or the one
// their click opened (it's theirs, and where they are from now). refused: the page tried to take
// the tab somewhere they're kept out of, and it's back on a blank page.
type Acted = { tab: BrowserTab; moved: boolean; opened?: boolean; refused?: string };
async function acted(who: BrowserCrew, t: Tab, before: string): Promise<Acted> {
  const refused = t.refused ? turnedBack(t) : undefined;
  const run = runOf(who.id), now = tabsOf(run).at(-1);
  if (now && now !== t) {
    const s = await sessionOf(now.id).catch(() => null);
    if (s && !taken.has(run) && !stopped()) { drive(who, now); await settled(s.send, 5000); }
    const late = now.refused ? turnedBack(now) : refused;
    return { tab: tabNow(now.id) ?? publicTab(now), moved: true, opened: true, ...(late ? { refused: late } : {}) };
  }
  return { tab: tabNow(t.id) ?? publicTab(t), moved: t.url !== before, ...(refused ? { refused } : {}) };
}

// Wait for the page to finish loading (its document complete), up to ms. After a click, a short
// pause first, so a navigation it started has begun.
async function settled(send: (m: string, p?: Record<string, unknown>) => Promise<any>, ms: number, pause = 0): Promise<boolean> {
  if (pause) await new Promise((ok) => setTimeout(ok, pause));
  const end = Date.now() + ms;
  for (;;) {
    try {
      const r = await send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true });
      if (r?.result?.value === "complete") { await refreshInfo(); return true; } // (with its title: Chrome may not have said yet)
    } catch { /* between documents */ }
    if (Date.now() > end) { await refreshInfo(); return false; }
    await new Promise((ok) => setTimeout(ok, 100));
  }
}

const tabNow = (id: string) => { const t = tabs.get(id); return t ? publicTab(t) : undefined; };

// A crew member's own tab to act on step by step, for replaying a bug report (replay.service.ts):
// the same clicks, keys and waiting as their browser tools use, and the same rules (it's theirs
// to drive, not while you've taken it over).
// check: asked again straight before each click and key, for a reason not to.
export async function crewDriver(who: BrowserCrew, check?: () => string | undefined) {
  const { t, send, here } = await crewSession(who, undefined, check);
  return {
    send,
    tab: () => tabNow(t.id) ?? publicTab(t),
    here, // the page there is now is the one the next click or key is for
    // (sure: looked at once the mouse is there, straight before the button goes down: it throws if it isn't to.)
    clickAt: (x: number, y: number, sure?: () => Promise<void>) => clickAtPoint(send, x, y, sure),
    // Where a click at a point, or a key, would land: whose page, and what's there.
    lands: (at: { x?: number; y?: number }) => lands(t, send, at),
    press: (key: string, modifiers: number, code?: string) => pressKey(send, key, modifiers, code),
    settle: (ms = 5000, pause = 300) => settled(send, ms, pause),
  };
}

// The page's visible text.
export async function crewText(who: BrowserCrew): Promise<{ tab: BrowserTab; text: string }> {
  const { t, send } = await crewSession(who);
  const r = await send("Runtime.evaluate", { expression: "document.body ? document.body.innerText : ''", returnByValue: true });
  return { tab: publicTab(t), text: String(r?.result?.value ?? "") };
}

// What can be acted on, and the headings between: one line each, in the page's order, the ones
// that can be acted on with a ref (ref_12) that crewClick and crewType take. Refs last until the
// next read or the next page, and a number is never given twice: one from another page, or another
// run's, is nothing here rather than something else.
let lastRef = 0;
const ACTIONABLE = new Set(["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton",
  "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "listbox", "treeitem", "ListBoxOption", "TextField"]);
const SHOWN = new Set(["heading", "img", "image", "dialog", "alert", "alertdialog", "navigation", "main", "form"]);
type AxNode = { nodeId: string; ignored?: boolean; role?: { value?: string }; name?: { value?: string }; value?: { value?: unknown };
  properties?: { name: string; value?: { value?: unknown } }[]; childIds?: string[]; parentId?: string; backendDOMNodeId?: number };
export async function crewTree(who: BrowserCrew): Promise<{ tab: BrowserTab; lines: string[] }> {
  const { t, send } = await crewSession(who);
  for (let tries = 1; ; tries++) {
    const page = t.page;
    const { nodes } = (await send("Accessibility.getFullAXTree")) as { nodes: AxNode[] };
    // (The page went elsewhere as it was read: these are the last one's.)
    if (t.page === page) return { tab: publicTab(t), lines: treeLines(nodes, t, () => ++lastRef) };
    if (tries === 3) throw refuse(409, "The page kept changing while it was being read. Read it again in a moment.");
  }
}

export function treeLines(nodes: AxNode[], t: { refs: Map<string, number>; labels?: Map<string, string> }, number?: () => number): string[] {
  t.refs.clear();
  const labels = (t.labels = new Map<string, string>());
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => !n.parentId) ?? nodes[0];
  const lines: string[] = [];
  let next = 1;
  const quote = (v: unknown) => JSON.stringify(String(v).replace(/\s+/g, " ").trim().slice(0, 120));
  const walk = (n: AxNode | undefined) => {
    if (!n) return;
    const role = String(n.role?.value ?? "");
    const name = String(n.name?.value ?? "").trim();
    if (!n.ignored && (ACTIONABLE.has(role) || (SHOWN.has(role) && name))) {
      const props = Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value?.value]));
      let line = role;
      if (ACTIONABLE.has(role) && n.backendDOMNodeId) {
        const ref = `ref_${number ? number() : next++}`;
        t.refs.set(ref, n.backendDOMNodeId);
        labels.set(ref, calledIt(role, name));
        line = `${ref} ${role}`;
      }
      if (role === "heading" && props.level) line += ` (h${props.level})`;
      if (name) line += ` ${quote(name)}`;
      const value = n.value?.value;
      if (value !== undefined && value !== "" && String(value) !== name) line += ` value=${quote(value)}`;
      for (const flag of ["disabled", "focused", "required", "readonly"]) if (props[flag] === true) line += ` (${flag})`;
      if (props.checked === true || props.checked === "true") line += " (checked)";
      if (props.expanded === true) line += " (expanded)";
      if (props.expanded === false) line += " (collapsed)";
      lines.push(line);
    }
    for (const c of n.childIds ?? []) walk(byId.get(c));
  };
  walk(root);
  return lines;
}

// A ref from the last read, as a handle on its element.
function nodeOf(t: Tab, ref: string): number {
  const node = t.refs.get(ref);
  if (!node) throw refuse(404, `There's no ${ref} on this page now: read the page again (browser_read with mode "tree") for fresh refs.`);
  return node;
}
async function element(t: Tab, send: Send, ref: string): Promise<string> {
  const node = nodeOf(t, ref);
  try { return (await send("DOM.resolveNode", { backendNodeId: node })).object.objectId as string; }
  catch { throw refuse(404, `${ref} has gone from the page: read it again for fresh refs.`); }
}

// What a call would act on: the element a ref names, the one at a point, or the one with the keyboard.
export type CrewAim = { ref?: string; x?: number; y?: number };

// A session with a frame of another site, which is in a process of its own, for as long as it's looked at.
const farFrame: Far = async (frameId) => {
  const c = chrome;
  const sessionId = (await c?.cdp.send("Target.attachToTarget", { targetId: frameId, flatten: true }).catch(() => null))?.sessionId as string | undefined;
  if (!c || !sessionId) return null;
  return { send: (method, params = {}) => c.cdp.send(method, params, sessionId), done: () => void c.cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {}) };
};
async function lands(t: Tab, send: Send, at: { x?: number; y?: number }, of?: number): Promise<Landing> {
  const l = await landing(send, farFrame, at, { ...(of ? { of } : {}), ...(t.from ? { from: t.from } : {}) });
  if (l.site === "?") throw refuse(409, "This tab was opened blank by a frame in another page, so there's no telling whose it is. Nothing was done: open the page you need with browser_open.");
  return l;
}

// The element a ref names is still what it was called when it was read: a page can make another
// thing of it since, and the crew member goes by what they read.
async function sameRef(t: Tab, send: Send, ref: string): Promise<{ node: number; label: string }> {
  const node = nodeOf(t, ref), was = t.labels?.get(ref), label = await labelOf(send, node);
  if (was !== undefined && label !== was) throw new BrowserMoved(label ? `${ref} was ${was} when you read the page, and it's ${label} now.` : `${ref} was ${was} when you read the page, and it isn't now.`);
  return { node, label };
}

// Before it's decided whether a call may be done: where it is, and what it would act on. The frames
// are looked at again straight before it's done, and once someone has been asked, so is the rest.
export async function crewAim(who: BrowserCrew, spot: CrewSpot, at: CrewAim): Promise<CrewSpot> {
  const { t, send } = await crewSession(who, spot);
  if (at.ref) {
    // (A ref is of the page itself, never of something in a frame: crewClick and crewType hold it to that.)
    const on = await sameRef(t, send, at.ref);
    return { ...spot, on: { ...on, site: (await topSite(t, send)), frames: [] } };
  }
  const { site, frames, node, label } = await lands(t, send, at);
  return { ...spot, on: { site, frames, node, label } };
}
// What the page in a tab counts as, whatever is acted on in it.
async function topSite(t: Tab, send: Send): Promise<string> {
  const site = siteOf((await send("Page.getFrameTree")).frameTree.frame, t.from ?? t.at ?? t.url);
  if (site === "?") await lands(t, send, { x: 0, y: 0 }); // (says why not)
  return site;
}

const CHANGED = "What it was to act on changed before it could be done.";
const FRAMED = "What's in the frame there changed before it could be done.";
const sameFrames = (a: LandingFrame[], b: LandingFrame[]) => a.length === b.length && a.every((f, i) => f.id === b[i].id && f.loader === b[i].loader && f.url === b[i].url);
// Where a click or a key would land now is where it was when it was decided.
function sameAim(spot: CrewSpot | undefined, now: Landing) {
  if (!spot?.on) return;
  if (now.site !== spot.on.site) throw new BrowserMoved(CHANGED);
  if (!sameFrames(now.frames, spot.on.frames)) throw new BrowserMoved(now.frames.length || spot.on.frames.length ? FRAMED : CHANGED);
  if (spot.on.node !== undefined && (now.node !== spot.on.node || now.label !== spot.on.label)) throw new BrowserMoved(CHANGED);
}

// (The rule itself is shared with the recorder extension: src/shared/reportbuild.ts.)
export { sensitiveField, type FieldInfo };
async function fieldOf(send: (m: string, p?: Record<string, unknown>) => Promise<any>, objectId?: string): Promise<FieldInfo | null> {
  let target = objectId;
  if (!target) target = (await send("Runtime.evaluate", { expression: "document.activeElement" }))?.result?.objectId;
  if (!target) return null;
  const r = await send("Runtime.callFunctionOn", { objectId: target, functionDeclaration: FIELD_INFO, returnByValue: true });
  return (r?.result?.value as FieldInfo | null) ?? null;
}

// sure: looked at with the mouse there already, straight before the button goes down. A page may put
// something else under the mouse as it arrives. It throws if the click isn't to be done.
async function clickAtPoint(send: Send, x: number, y: number, sure?: () => Promise<void>) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0, clickCount: 0, modifiers: 0 });
  await sure?.();
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, modifiers: 0 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, modifiers: 0 });
}

// Click an element by its ref (scrolled into view, clicked in its middle), or a point in CSS
// pixels of the visible area. Answers with the tab as it is afterwards, and whether it went
// somewhere else. A ref's click lands on that element or in it, or isn't done.
// spot: where it was decided (crewSpot, crewAim): done there, on the same page, or not at all.
export async function crewClick(who: BrowserCrew, at: CrewAim, spot?: CrewSpot): Promise<Acted> {
  const { t, send } = await crewSession(who, spot);
  const before = t.url;
  if (at.ref) {
    const ref = at.ref, id = await element(t, send, ref);
    const f = await fieldOf(send, id).catch(() => null);
    if (f?.tag === "input" && f.type === "file") throw refuse(403, "That's a file input: choosing a file for a page is left to the user.");
    const middle = async () => {
      const { quads } = await send("DOM.getContentQuads", { objectId: id }).catch(() => ({ quads: [] }));
      const q: number[] | undefined = quads?.find((q: number[]) => q.length >= 8);
      if (!q) await sameRef(t, send, ref); // (gone since it was read, say)
      if (!q) throw refuse(409, `${ref} isn't showing on the page (hidden, or no size), so it can't be clicked.`);
      return { x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 };
    };
    await sameRef(t, send, ref);
    await send("DOM.scrollIntoViewIfNeeded", { objectId: id }).catch(() => {});
    let p = await middle();
    // (Showing, but under a bar that stays at the top of the page, say: into the middle with it.)
    if (!(await lands(t, send, p, nodeOf(t, ref))).inside) {
      await send("Runtime.callFunctionOn", { objectId: id, functionDeclaration: "function () { this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); }" }).catch(() => {});
      p = await middle();
    }
    await clickAtPoint(send, p.x, p.y, async () => {
      const { node, label } = await sameRef(t, send, ref);
      const now = await lands(t, send, p, node);
      if (!now.inside) throw new BrowserMoved(`${ref} is covered: a click there would land on ${now.frames.length ? `a frame from ${originOf(now.frames.at(-1)!.site)}` : now.label || "something else"}.`);
      sameAim(spot?.on && { ...spot, on: { ...spot.on, node: undefined } }, now);
      if (spot?.on?.node !== undefined && (node !== spot.on.node || label !== spot.on.label)) throw new BrowserMoved(CHANGED);
    });
  } else if (finite(at.x) && finite(at.y)) {
    const p = { x: at.x!, y: at.y! };
    await clickAtPoint(send, p.x, p.y, async () => { if (spot?.on) sameAim(spot, await lands(t, send, p)); });
  } else throw refuse(400, "Say what to click: a ref from browser_read, or x and y.");
  await settled(send, 5000, 300);
  return acted(who, t, before);
}
const originOf = (url: string) => { try { return new URL(url).origin; } catch { return "another page"; } };

// Type text into a field: the one a ref names (focused first), or the one that has focus. Never a
// password or card details, nor a field in a frame. With submit, Enter after it. The text goes
// where the keyboard is, and a page can move that as a field gets it: so it's the keyboard's place
// that's looked at, straight before the text goes in, and again before Enter.
export async function crewType(who: BrowserCrew, text: string, o: { ref?: string; submit?: boolean } = {}, spot?: CrewSpot): Promise<Acted> {
  const { t, send, still } = await crewSession(who, spot);
  const before = t.url;
  if (o.ref) {
    const id = await element(t, send, o.ref);
    await sameRef(t, send, o.ref);
    await send("DOM.scrollIntoViewIfNeeded", { objectId: id }).catch(() => {});
    still();
    await send("DOM.focus", { objectId: id }).catch(() => { throw refuse(409, `${o.ref} can't take focus, so it can't be typed into.`); });
  }
  const now = await lands(t, send, {}, o.ref ? nodeOf(t, o.ref) : undefined);
  if (o.ref) await sameRef(t, send, o.ref);
  if (o.ref && !now.inside) {
    // (Nothing in it took the keyboard, or something else has it.)
    if (!now.field?.editable) throw refuse(409, `${o.ref} doesn't take text.`);
    throw new BrowserMoved(`${o.ref} didn't keep the keyboard: the page moved it to ${now.label || "another field"}, so the text would have gone in there.`);
  }
  if (now.frames.length || !now.field?.editable) throw refuse(409, o.ref ? `${o.ref} doesn't take text.` : "Nothing that takes text has focus: give the ref of a text field.");
  const no = sensitiveField(now.field);
  if (no) throw refuse(403, `That's ${no}: passwords and card details are left to the user to type. Ask them to.`);
  sameAim(o.ref && spot?.on ? { ...spot, on: { ...spot.on, node: undefined } } : spot, now);
  if (text) await send("Input.insertText", { text: text.slice(0, 20_000) });
  if (o.submit) {
    try {
      const then = await lands(t, send, {});
      if (then.node !== now.node || then.frames.length) throw new BrowserMoved("The page moved the keyboard somewhere else.", !!text);
      still();
    } catch (e) {
      const why = text && e instanceof Refusal ? new BrowserMoved("There was no telling where it would have gone.", true) : e;
      if (text && (why instanceof BrowserHeld || why instanceof BrowserMoved)) why.done = "The text went in, but Enter wasn't pressed.";
      throw why;
    }
    await pressKey(send, "Enter", 0);
    await settled(send, 5000, 300);
  }
  return acted(who, t, before);
}

// Press one key (Enter, Tab, Escape, an arrow, a letter…), with modifiers held.
export async function crewKey(who: BrowserCrew, key: string, modifiers: string[] = [], spot?: CrewSpot): Promise<Acted> {
  const { t, send } = await crewSession(who, spot);
  const k = keyNamed(key);
  if (!k) throw refuse(400, `"${key}" isn't a key: use a name like Enter, Tab, Escape, Backspace, ArrowDown, PageDown, or one character.`);
  const mods = modifiers.reduce((m, name) => m | (({ alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 } as Record<string, number>)[name.toLowerCase()] ?? 0), 0);
  // (Where the keyboard is, into any frame it's in: a password field there is one all the same.)
  const now = await lands(t, send, {});
  if (k.key.length === 1 && !(mods & 6)) {
    const no = sensitiveField(now.field);
    if (no) throw refuse(403, `That's ${no}: passwords and card details are left to the user to type. Ask them to.`);
  }
  const before = t.url;
  sameAim(spot, now);
  await pressKey(send, k.key, mods, k.code);
  if (k.key === "Enter") await settled(send, 5000, 300);
  return acted(who, t, before);
}

const KEY_CODES: Record<string, string> = { Enter: "Enter", Tab: "Tab", Escape: "Escape", Backspace: "Backspace", Delete: "Delete", " ": "Space",
  ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown" };
const KEY_ALIASES: Record<string, string> = { return: "Enter", esc: "Escape", space: "Space", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", del: "Delete" };
export function keyNamed(name: string): { key: string; code: string } | null {
  let key = KEY_ALIASES[name.toLowerCase()] ?? name;
  if (key === "Space") key = " ";
  const named = Object.keys(KEY_CODES).find((k) => k.toLowerCase() === key.toLowerCase());
  if (named) return { key: named, code: KEY_CODES[named] };
  if ([...key].length !== 1) return null;
  const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : "";
  return { key, code };
}

async function pressKey(send: (m: string, p?: Record<string, unknown>) => Promise<any>, key: string, modifiers: number, code = KEY_CODES[key] ?? "") {
  await send("Input.dispatchKeyEvent", keyEvent({ kind: "key", type: "down", key, code, modifiers }));
  await send("Input.dispatchKeyEvent", keyEvent({ kind: "key", type: "up", key, code, modifiers }));
}

// A picture of a crew member's tab (the visible area, or the whole page), and with it the one
// they can be shown (shown: within what a model takes, or none).
export async function crewCapture(who: BrowserCrew, full = false): Promise<BrowserCapture> {
  const { t } = await crewSession(who);
  return captureTab(t.id, { full, show: true });
}

// Their tab's console and failed requests, and every tab there is (with theirs marked by crew).
export async function crewLogs(who: BrowserCrew): Promise<{ tab: BrowserTab; console: BrowserConsoleLine[]; failed: BrowserFailedRequest[] }> {
  const { t } = await crewSession(who);
  return { tab: publicTab(t), console: pageLines(t), failed: t.net.failures().slice(-100) };
}
