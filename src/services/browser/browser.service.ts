// The in-app browser: the tabs of the outpost's one headless Chrome, and the pages that watch them.
//
// The Browser panel beside the conversation shows a tab as a stream of JPEG frames (Chrome's
// screencast) and sends your clicks and keys back; this is what sits between them. It keeps the
// tabs' addresses, titles and loading state current from Chrome's own events, keeps each tab's
// last 200 console lines, and runs a tab's screencast only while some stream watches it, acking
// each frame once it has gone out so a slow page is sent fewer frames rather than a backlog.
//
// Chrome is started when a tab is first opened (never just by looking), started again if it has
// crashed, and stopped when no stream has watched for ten minutes, or when the server stops
// (chrome.service.ts). It's for this machine only: every route to it is localOnly.
//
// Who is driving is kept in the state too. It's always you for now; the crew comes later.
//
// A picture of a tab (captureTab) is taken by Chrome itself, at the tab's own size and scale, and
// screenshotTab saves one with the uploads, for the camera button to attach to a message.

import type { ServerResponse } from "node:http";
import type { BrowserConsoleLine, BrowserDriver, BrowserFrame, BrowserInput, BrowserScreenshot, BrowserState, BrowserTab } from "../../shared/browser.js";
import { refuse } from "../../utils/http.js";
import { findChrome, launchChrome, stopChrome, type Chrome } from "./chrome.service.js";
import { toAddress } from "./address.service.js";

const CONSOLE_KEEP = 200;
const IDLE_MS = 10 * 60_000;
const PING_MS = 20_000;
const QUALITY = 70;

type Viewport = { width: number; height: number; scale: number };
type Tab = BrowserTab & {
  session?: string; // its flat CDP session, once attached
  ready: Promise<void>; // attached and set up
  console: BrowserConsoleLine[];
  frame?: BrowserFrame; // the newest one
  casting: boolean;
  viewport: Viewport;
  spare?: boolean; // the blank tab Chrome starts with, used for the first tab you open
};
// A stream from a page. tab: the tab it asked for; none means it follows the front tab.
type Watcher = { res: ServerResponse; tab?: string; follows: boolean };

let chrome: Chrome | null = null;
let starting: Promise<Chrome> | null = null;
let userAgent = "";
const tabs = new Map<string, Tab>();
let front: string | undefined;
let driver: BrowserDriver = { kind: "you" };
const watchers = new Set<Watcher>();
let viewport: Viewport = { width: 1280, height: 800, scale: 1 }; // the last size the panel asked for: new tabs open at it
let idle: NodeJS.Timeout | null = null;
let found: ReturnType<typeof findChrome> | null = null;

const chromeFound = () => (found ??= findChrome());

// ---- state ----

const publicTab = (t: Tab): BrowserTab => ({ id: t.id, url: t.url, title: t.title, loading: t.loading, canGoBack: t.canGoBack, canGoForward: t.canGoForward });

export function browserState(): BrowserState {
  const f = chromeFound();
  return {
    available: "path" in f,
    ...("reason" in f ? { reason: f.reason } : {}),
    running: !!chrome,
    tabs: [...tabs.values()].filter((t) => !t.spare).map(publicTab),
    ...(front ? { front } : {}),
    driver,
  };
}

const sse = (res: ServerResponse, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
let stateQueued = false;
// Told to every stream, once per turn of the event loop however many things changed in it.
function stateChanged() {
  if (stateQueued) return;
  stateQueued = true;
  queueMicrotask(() => {
    stateQueued = false;
    const s = browserState();
    for (const w of watchers) sse(w.res, "state", s);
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

async function start(path: string): Promise<Chrome> {
  let c: Chrome;
  try { c = await launchChrome(path); }
  catch (e) { throw refuse(503, e instanceof Error ? e.message : String(e)); }
  const { cdp } = c;
  cdp.onClose(() => { if (chrome === c) gone(); });
  c.proc.once("exit", () => { if (chrome === c) gone(); });
  cdp.on("Target.targetCreated", ({ targetInfo }) => { if (targetInfo.type === "page") adopt(targetInfo); });
  cdp.on("Target.targetInfoChanged", ({ targetInfo }) => infoChanged(targetInfo));
  cdp.on("Target.targetDestroyed", ({ targetId }) => dropTab(targetId));
  cdp.on("Target.detachedFromTarget", ({ targetId }) => { if (targetId) dropTab(targetId); });
  // Each tab's own events come on its session: find the tab it belongs to.
  const bySession = (sessionId: string | undefined) => [...tabs.values()].find((t) => t.session === sessionId);
  cdp.on("Page.screencastFrame", (p, s) => { const t = bySession(s); if (t) void frameArrived(t, p); });
  cdp.on("Page.frameStartedLoading", ({ frameId }, s) => { const t = bySession(s); if (t && frameId === t.id) setLoading(t, true); });
  cdp.on("Page.frameStoppedLoading", ({ frameId }, s) => { const t = bySession(s); if (t && frameId === t.id) setLoading(t, false); });
  cdp.on("Page.frameNavigated", ({ frame }, s) => { const t = bySession(s); if (t && !frame.parentId) void historyChanged(t); });
  cdp.on("Page.navigatedWithinDocument", ({ frameId }, s) => { const t = bySession(s); if (t && frameId === t.id) void historyChanged(t); });
  cdp.on("Runtime.consoleAPICalled", (p, s) => { const t = bySession(s); if (t) consoleLine(t, consoleLevel(p.type), (p.args ?? []).map(describe).join(" ")); });
  cdp.on("Log.entryAdded", ({ entry }, s) => { const t = bySession(s); if (t) consoleLine(t, logLevel(entry.level), entry.text + (entry.url ? ` (${entry.url})` : "")); });

  chrome = c;
  try {
    userAgent = String((await cdp.send("Browser.getVersion")).userAgent ?? "").replace("HeadlessChrome/", "Chrome/");
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" });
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
  if (c) stopChrome(c);
  tabs.clear();
  front = undefined;
  for (const w of watchers) if (!w.follows) w.tab = undefined;
  idleCheck(); // (with no Chrome: stops the timers)
  stateChanged();
}

// Stop Chrome: when the server stops, or when nothing has watched it for a while.
export function stopBrowser(): void {
  if (chrome) gone();
}

// Ten minutes with no stream open and Chrome is stopped. A stream opening puts that off.
function idleCheck() {
  pollInfo();
  if (idle) { clearTimeout(idle); idle = null; }
  if (!chrome || watchers.size) return;
  idle = setTimeout(() => { idle = null; if (!watchers.size) stopBrowser(); }, IDLE_MS);
  idle.unref();
}

// ---- tabs ----

function adopt(info: { targetId: string; url: string; title: string }, spare = false): Tab {
  const existing = tabs.get(info.targetId);
  if (existing) return existing;
  const t: Tab = { id: info.targetId, url: info.url, title: info.title, loading: false, canGoBack: false, canGoForward: false, console: [], casting: false, viewport: { ...viewport }, ready: Promise.resolve(), ...(spare ? { spare } : {}) };
  tabs.set(t.id, t);
  t.ready = attach(t).catch((e) => { console.error(`browser: couldn't attach to a tab: ${e instanceof Error ? e.message : e}`); });
  stateChanged();
  return t;
}

async function attach(t: Tab) {
  const c = chrome;
  if (!c) return;
  const { sessionId } = await c.cdp.send("Target.attachToTarget", { targetId: t.id, flatten: true });
  t.session = sessionId;
  const s = (method: string, params: Record<string, unknown> = {}) => c.cdp.send(method, params, sessionId);
  await Promise.all([
    s("Page.enable"),
    s("Runtime.enable"),
    s("Log.enable"),
    s("Emulation.setDeviceMetricsOverride", { width: t.viewport.width, height: t.viewport.height, deviceScaleFactor: t.viewport.scale, mobile: false }),
    ...(userAgent ? [s("Emulation.setUserAgentOverride", { userAgent })] : []),
  ]);
  if (watching(t.id)) await startCast(t);
}

function dropTab(id: string) {
  const t = tabs.get(id);
  if (!t) return;
  tabs.delete(id);
  if (front === id) front = [...tabs.values()].filter((x) => !x.spare).at(-1)?.id;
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
  return { t, send: (method, params = {}) => c.cdp.send(method, params, t.session) };
}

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
  await send("Page.navigate", { url: address });
  // (A page that can't be reached still opens: Chrome shows its own error page, as it would for you.)
  t.url = address;
  stateChanged();
  return publicTab(t);
}

export async function historyTab(id: unknown, go: unknown): Promise<BrowserTab> {
  if (go !== "back" && go !== "forward" && go !== "reload") throw refuse(400, 'go is "back", "forward" or "reload".');
  const { t, send } = await sessionOf(id);
  if (go === "reload") await send("Page.reload");
  else {
    const { currentIndex, entries } = await send("Page.getNavigationHistory");
    const to = currentIndex + (go === "back" ? -1 : 1);
    if (to >= firstEntry(entries) && entries[to]) await send("Page.navigateToHistoryEntry", { entryId: entries[to].id });
  }
  return publicTab(t);
}

// Every tab starts blank and is then sent where it's going: that blank page isn't somewhere to go back to.
const firstEntry = (entries: { url: string }[]) => (entries.length > 1 && entries[0].url === "about:blank" ? 1 : 0);

async function historyChanged(t: Tab) {
  if (!t.session || !chrome) return;
  try {
    const { currentIndex, entries } = await chrome.cdp.send("Page.getNavigationHistory", {}, t.session);
    const back = currentIndex > firstEntry(entries), forward = currentIndex < entries.length - 1;
    const url = entries[currentIndex]?.url ?? t.url;
    if (back !== t.canGoBack || forward !== t.canGoForward || url !== t.url) {
      t.canGoBack = back; t.canGoForward = forward; t.url = url;
      if (url !== "about:blank") delete t.spare;
      stateChanged();
    }
  } catch { /* the tab closed meanwhile */ }
}

function setLoading(t: Tab, on: boolean) {
  if (t.loading !== on) { t.loading = on; stateChanged(); }
  if (!on) void refreshInfo();
}

function infoChanged(info: { targetId: string; url: string; title: string }) {
  const t = tabs.get(info.targetId);
  if (!t || (t.url === info.url && t.title === info.title)) return;
  t.url = info.url; t.title = info.title;
  if (t.url !== "about:blank") delete t.spare;
  stateChanged();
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
  const { send } = await sessionOf(id);
  await send(...call);
}

// A key as Chrome wants it: with Windows' key code, which is what makes Enter submit a form and
// Backspace delete in a headless Chrome, and with the text it types, if any.
function keyEvent(i: Extract<BrowserInput, { kind: "key" }>): Record<string, unknown> {
  const text = i.text ?? (i.key === "Enter" ? "\r" : i.key.length === 1 && !(i.modifiers & 6) ? i.key : undefined);
  const vk = keyCode(i.key, i.code);
  return {
    type: i.type === "up" ? "keyUp" : text ? "keyDown" : "rawKeyDown",
    key: i.key, code: i.code, modifiers: i.modifiers & 15,
    ...(vk ? { windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk } : {}),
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

export async function resizeTab(id: unknown, width: unknown, height: unknown, scale: unknown): Promise<void> {
  const v: Viewport = { width: Math.round(clamp(width, 200, 4096, 1280)), height: Math.round(clamp(height, 150, 4096, 800)), scale: clamp(scale, 1, 2, 1) };
  const { t, send } = await sessionOf(id);
  viewport = v;
  t.viewport = v;
  await send("Emulation.setDeviceMetricsOverride", { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: false });
  // The screencast is started again at the new size, which also sends a frame of it straight away.
  if (t.casting) { await stopCast(t); await startCast(t); }
}

// ---- screenshots ----

// A whole page can be any length: a picture of one stops at Chrome's own limit on a side, and at
// about 32 million pixels (some 128 MB once Chrome has drawn it), whichever comes first.
const MAX_SIDE = 16_384;
const MAX_PIXELS = 32_000_000;
const INLINE_BYTES = 5 * 1024 * 1024; // the largest image the crew is shown inline (MAX_IMAGE_BYTES in attachments.service.ts)

export type BrowserCapture = { data: string; type: "png" | "jpeg"; width: number; height: number; full: boolean; cut: boolean; url: string; title: string };

// A picture of a tab, in memory: the visible area, or with full the whole page from the top. A PNG,
// unless that comes out over the size the crew is shown inline, when it's taken again as a JPEG.
// (The crew's own browser tools use this too; screenshotTab saves one for the message box.)
export async function captureTab(id: unknown, { full = false }: { full?: boolean } = {}): Promise<BrowserCapture> {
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
  return { data, type, ...size, full, cut, url: t.url, title: t.title };
}

// A picture of a tab, saved with the uploads like a file you attach: named after the page's host
// and the time, so it can go in the message box and ages out with the rest of the uploads.
export async function screenshotTab(id: unknown, { full = false }: { full?: boolean } = {}): Promise<BrowserScreenshot> {
  const shot = await captureTab(id, { full });
  const name = `${shotName(shot.url, new Date())}${full ? " (full page)" : ""}.${shot.type === "png" ? "png" : "jpg"}`;
  // (Loaded only now: the uploads come with the crew's tools, which this module shouldn't need to load.)
  const { saveUpload } = await import("../run/attachments.service.js");
  const saved = saveUpload({ name, data: shot.data });
  return { ...saved, width: shot.width, height: shot.height, full: shot.full, cut: shot.cut };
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

const consoleLevel = (type: string): BrowserConsoleLine["level"] =>
  type === "warning" ? "warn" : type === "error" || type === "assert" ? "error" : type === "info" ? "info" : type === "debug" ? "debug" : "log";
const logLevel = (level: string): BrowserConsoleLine["level"] =>
  level === "warning" ? "warn" : level === "error" ? "error" : level === "verbose" ? "debug" : "info";
function describe(a: { type?: string; value?: unknown; description?: string; unserializableValue?: string }): string {
  if (a.value !== undefined) return typeof a.value === "string" ? a.value : JSON.stringify(a.value);
  return a.unserializableValue ?? a.description ?? a.type ?? "";
}

function consoleLine(t: Tab, level: BrowserConsoleLine["level"], text: string) {
  const line: BrowserConsoleLine = { tab: t.id, level, text: text.slice(0, 10_000), at: Date.now() };
  t.console.push(line);
  if (t.console.length > CONSOLE_KEEP) t.console.splice(0, t.console.length - CONSOLE_KEEP);
  for (const w of watchers) if (w.tab === t.id) sse(w.res, "console", line);
}

export const consoleOf = (id: string): BrowserConsoleLine[] => [...(tabs.get(id)?.console ?? [])];

// ---- the screencast ----

const watching = (id: string) => [...watchers].some((w) => w.tab === id);

async function startCast(t: Tab) {
  if (t.casting || !t.session || !chrome) return;
  t.casting = true;
  // (At most the viewport's size in device pixels: the frames come at the tab's own scale.)
  const { width, height, scale } = t.viewport;
  try { await chrome.cdp.send("Page.startScreencast", { format: "jpeg", quality: QUALITY, everyNthFrame: 1, maxWidth: Math.round(width * scale), maxHeight: Math.round(height * scale) }, t.session); }
  catch { t.casting = false; }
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
    if (!sse(w.res, "frame", t.frame)) slow.push(new Promise((ok) => { w.res.once("drain", ok); w.res.once("close", ok); setTimeout(ok, 2000).unref(); }));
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

// A page's stream: the state at once, then the watched tab's newest frame and its console so far,
// then whatever changes. With no tab asked for it follows the front tab. Never starts Chrome.
export function streamBrowser(res: ServerResponse, tab: string | null, onClose: (fn: () => void) => void): void {
  if (tab) tabOf(tab); // 404 for a tab that has gone
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-content-type-options": "nosniff" });
  const w: Watcher = { res, tab: tab ?? front, follows: !tab };
  watchers.add(w);
  sse(res, "state", browserState());
  const t = w.tab ? tabs.get(w.tab) : undefined;
  if (t?.frame) sse(res, "frame", t.frame);
  for (const line of t?.console ?? []) sse(res, "console", line);
  idleCheck();
  void castWhatIsWatched();
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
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
// (The driver is part of the state now so the panel can show it; the crew taking over sets it later.)
export function setDriver(d: BrowserDriver) { driver = d; stateChanged(); }
