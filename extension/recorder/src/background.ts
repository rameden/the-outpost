// Outpost Recorder's service worker: it holds the recording, and does what only the extension can
// (putting the recorder into the page, taking pictures of the tab, sending the report).
//
// It records one tab: the one whose toolbar button you pressed Record from. That press is all the
// access it has ("activeTab": this tab, until it goes to another site), so it asks for no standing
// access to any page. Messages from any other tab, or from a frame inside the page, are dropped.
// If the tab goes to a site the press didn't cover, recording waits there until you open the
// popup on it again and carry on.
//
// The browser stops a service worker that has been idle a while, so nothing is kept only in its
// memory: the recording lives in the session's storage (in memory, gone when the browser closes,
// never written to disk: what a password field held is in it until the report is built) and the
// pictures in IndexedDB until the report is saved, sent or thrown away.
//
// Sending is the worker's too, and not the popup's: the browser may close the popup to ask you
// whether the extension may reach the address, and what was in the popup is gone with it. So the
// popup says first what is to be sent (kept with the recording), and the worker sends it when
// leave is given, popup or no popup. That leave is for the one upload: it's handed back after,
// whether the upload went through or not.
//
// What the recording becomes is capture.ts's business, which is the outpost's own code.

import type { BugReport } from "../../../src/shared/bugreport.ts";
import { maskedCss, pictured, SHOWING_GLOBAL } from "../../../src/shared/reportbuild.ts";
import { archiveName, packReport, REPORT_ARCHIVE_TYPE } from "../../../src/shared/reportpack.ts";
import { finish, hear, navigated, newCapture, newId, note, readLink, Refused, refused, seen, waitingSend, type Capture, type PendingSend } from "./capture.ts";

const SHOT_AFTER_MS = 400;
const SHOT_GAP_MS = 550; // the browser allows two pictures of a tab a second
const MAX_SHOT_BYTES = 20 * 1024 * 1024; // all of one recording's pictures together

type End = { url: string; title: string; at: number; shot?: boolean };
type State = {
  phase: "idle" | "recording" | "stopped";
  tabId?: number; windowId?: number;
  here?: string; // the recorded tab's address, as last known
  paused?: boolean; // the tab is somewhere the extension wasn't let into
  capture?: Capture;
  end?: End;
  shotBytes: number;
  sent?: string; // where the report was sent, once it has been
  pending?: PendingSend; // what to send once you've let the extension reach the address
  failed?: { said: string; door?: string }; // why the last send didn't go through
};
export type Summary = { phase: State["phase"]; tabId?: number; host: string; steps: number; since: number; paused: boolean; cut: boolean; pictures: boolean; sent: string; failed: string; door: string };
export type Form = { title?: string; expected?: string; actual?: string };

let state: State = { phase: "idle", shotBytes: 0 };
const ready: Promise<void> = chrome.storage.session.get("state").then((got: { state?: State }) => { if (got.state) state = got.state; });
let saving: ReturnType<typeof setTimeout> | undefined;
// (A moment later, so a burst of typing or scrolling is one write. The worker outlives the wait.)
const save = () => { clearTimeout(saving); saving = setTimeout(() => void chrome.storage.session.set({ state }).catch(() => {}), 150); };
const saveNow = () => { clearTimeout(saving); return chrome.storage.session.set({ state }).catch(() => {}); };

const hostOf = (url: string | undefined) => { try { return new URL(url ?? "").host; } catch { return ""; } };
const summary = (): Summary => ({
  phase: state.phase, tabId: state.tabId, host: hostOf(state.here), steps: state.capture?.steps.length ?? 0, since: state.capture?.started ?? 0,
  paused: !!state.paused, cut: !!state.capture?.cut, pictures: state.shotBytes <= MAX_SHOT_BYTES, sent: state.sent ?? "",
  failed: state.failed?.said ?? "", door: state.failed?.door ?? "",
});
const badge = (text: string) => { void chrome.action.setBadgeBackgroundColor({ color: "#c0392b" }).catch(() => {}); void chrome.action.setBadgeText({ text }).catch(() => {}); };

// ---- the pictures, in IndexedDB ----

const db = () => new Promise<IDBDatabase>((ok, no) => {
  const open = indexedDB.open("outpost-recorder", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("shots");
  open.onsuccess = () => ok(open.result);
  open.onerror = () => no(open.error);
});
const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const shots = {
  put: async (name: string, data: Uint8Array) => { await done((await db()).transaction("shots", "readwrite").objectStore("shots").put(data, name)); },
  drop: async (name: string) => { await done((await db()).transaction("shots", "readwrite").objectStore("shots").delete(name)); },
  clear: async () => { await done((await db()).transaction("shots", "readwrite").objectStore("shots").clear()); },
  all: async (): Promise<[string, Uint8Array][]> => {
    const store = (await db()).transaction("shots").objectStore("shots");
    const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    return keys.map((k, i) => [String(k), new Uint8Array(values[i] as ArrayBuffer)]);
  },
};

// Is one of the recording's masked fields showing what it holds (a card number, a password with
// "show password" on)? Asked of the recorder in the page, in its own world. If it can't say, yes.
async function secretShowing(tabId: number, csses: string[]): Promise<boolean> {
  if (!csses.length) return false;
  try {
    const [got] = await chrome.scripting.executeScript({ target: { tabId }, args: [SHOWING_GLOBAL, csses],
      func: (name: string, c: string[]) => { const ask = (globalThis as Record<string, unknown>)[name]; return typeof ask === "function" ? ask(c) : null; } });
    return got?.result !== false;
  } catch { return true; }
}

// A picture of the tab as it shows, made the size of the page's own pixels (a dense screen gives
// one several times that) and kept as a JPEG. None while a masked field is showing what it holds.
async function picture(): Promise<Uint8Array | null> {
  const c = state.capture;
  if (!c || state.tabId === undefined || state.shotBytes > MAX_SHOT_BYTES) return null;
  const tab = await chrome.tabs.get(state.tabId).catch(() => null);
  if (!tab?.active) return null; // another tab is in front: a picture now would be of that one
  const wait = SHOT_GAP_MS - (Date.now() - lastShot);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastShot = Date.now();
  if (await secretShowing(state.tabId, maskedCss(c.fields))) return null;
  try {
    const url: string = await chrome.tabs.captureVisibleTab(state.windowId, { format: "jpeg", quality: 70 });
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const scale = Math.min(1, c.viewport.width / bitmap.width);
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 })).arrayBuffer());
  } catch { return null; } // between pages, or the press no longer covers this page
}
let lastShot = 0;
let line: Promise<unknown> = Promise.resolve(); // one picture at a time
const pending = new Map<number, ReturnType<typeof setTimeout>>();

function shoot(name: string): Promise<boolean> {
  const next = line.then(async () => {
    const data = await picture();
    if (!data) return false;
    await shots.put(name, data);
    state.shotBytes += data.length;
    return true;
  }).catch(() => false);
  line = next;
  return next;
}
// A step's picture, kept with it. (A step that became a masked one meanwhile doesn't get it.)
async function shootStep(n: number): Promise<void> {
  const name = `${n}.jpg`;
  if (!(await shoot(name))) return;
  const st = state.capture?.steps[n - 1];
  if (st && pictured(st)) { st.shot = name; save(); }
  else await shots.drop(name).catch(() => {});
}
// A picture a moment after a step, once what it did has shown. A step that changes again
// meanwhile (more typing) waits again. A masked step gets none, and none taken of it is kept.
function shootLater(n: number): void {
  clearTimeout(pending.get(n));
  pending.delete(n);
  const st = state.capture?.steps[n - 1];
  if (st && !pictured(st)) { delete st.shot; void shots.drop(`${n}.jpg`).catch(() => {}); return; }
  pending.set(n, setTimeout(() => { pending.delete(n); void shootStep(n); }, SHOT_AFTER_MS));
}

// ---- the page ----

const probe = () => ({ url: location.href, title: document.title, width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio || 1, userAgent: navigator.userAgent });

// Put the recorder into the tab's page: recorder.js in the extension's own world (the page's
// scripts can't see it), inpage.js in the page's (where its console and fetch are). Both do
// nothing a second time on the same page.
async function inject(tabId: number): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["recorder.js"], injectImmediately: true });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["inpage.js"], world: "MAIN", injectImmediately: true });
    return true;
  } catch { return false; }
}

async function start(tabId: number, windowId: number): Promise<void> {
  if (state.phase === "recording") throw new Error("A recording is already under way: stop it first.");
  let at: ReturnType<typeof probe>;
  try { at = (await chrome.scripting.executeScript({ target: { tabId }, func: probe }))[0].result; }
  catch { throw new Error("This page can't be recorded: the browser keeps extensions out of it."); }
  if (!/^https?:/i.test(at.url)) throw new Error("Only web pages (http and https) can be recorded.");
  await shots.clear();
  state = { phase: "recording", tabId, windowId, here: at.url, shotBytes: 0,
    capture: newCapture({ url: at.url, title: at.title, viewport: { width: at.width, height: at.height, scale: at.scale }, userAgent: at.userAgent }, Date.now()) };
  if (!(await inject(tabId))) { state = { phase: "idle", shotBytes: 0 }; throw new Error("This page can't be recorded: the browser keeps extensions out of it."); }
  if (state.capture!.steps.length) shootLater(1);
  badge("REC");
  await saveNow();
}

// The recorded tab loaded something: the recorder goes into the new page, and where it went is a
// step if you sent it there. Somewhere the press doesn't cover, recording waits.
async function moved(tabId: number): Promise<void> {
  const c = state.capture;
  if (state.phase !== "recording" || tabId !== state.tabId || !c) return;
  const ok = await inject(tabId);
  state.paused = !ok;
  badge(ok ? "REC" : "!");
  if (ok) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const url: string = tab?.url ?? "";
    if (url && url !== state.here) {
      const step = navigated(c, url, Date.now());
      state.here = url;
      if (step) shootLater(step.n);
    }
  }
  save();
}

async function stop(closed = false): Promise<void> {
  const c = state.capture;
  if (state.phase !== "recording" || !c) return;
  const waiting = [...pending.keys()];
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
  state.phase = "stopped";
  let end: End = { url: state.here ?? c.start.url, title: "", at: Date.now() };
  if (!closed && state.tabId !== undefined) {
    for (const n of waiting) await shootStep(n);
    try { const at = (await chrome.scripting.executeScript({ target: { tabId: state.tabId }, func: probe }))[0].result; end = { ...end, url: at.url, title: at.title }; } catch { /* as last known */ }
    if (await shoot("end.jpg")) end.shot = true;
  }
  state.end = end;
  state.paused = false;
  badge("");
  await saveNow();
}

async function discard(): Promise<void> {
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
  state = { phase: "idle", shotBytes: 0 };
  badge("");
  await shots.clear().catch(() => {});
  await saveNow();
}

// ---- the report ----

async function archive(form: Form): Promise<{ report: BugReport; bytes: Uint8Array }> {
  if (state.phase !== "stopped" || !state.capture || !state.end) throw new Error("There's no finished recording.");
  const report = finish(state.capture, state.end, { id: newId((n) => crypto.getRandomValues(new Uint8Array(n))), ...form });
  return { report, bytes: packReport(report, await shots.all()) };
}

const base64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function sendTo(form: Form, link: unknown): Promise<string> {
  const to = readLink(link);
  delete state.pending; delete state.failed;
  try {
    const { bytes } = await archive(form);
    let res: Response;
    try {
      // (With whatever sign-in this browser has for that address: an outpost's relay may ask for one at its door.)
      res = await fetch(to.url, { method: "POST", headers: { authorization: `Bearer ${to.token}`, "content-type": REPORT_ARCHIVE_TYPE }, body: bytes as BodyInit, credentials: "include", redirect: "error" });
    } catch { throw new Error(`${hostOf(to.url)} couldn't be reached. Save the report as a file and send that instead.`); }
    if (!res.ok) {
      const said = await res.json().then((j: { error?: unknown }) => (typeof j?.error === "string" ? j.error : ""), () => "");
      throw refused(to.origin, res.status, (n) => res.headers.get(n), said);
    }
    state.sent = hostOf(to.url);
    return state.sent;
  } catch (e) {
    // (Kept, so a popup opened after the browser closed the last one can say what happened.)
    state.failed = { said: e instanceof Error ? e.message : String(e), ...(e instanceof Refused && e.door ? { door: e.door } : {}) };
    throw e;
  } finally {
    await saveNow();
    // The leave to reach that address was for this one upload, however it went.
    void chrome.permissions.remove({ origins: [`${to.origin}/*`] }).catch(() => {});
  }
}
// One upload at a time: the popup and the browser's word that leave was given may both ask for the same one.
let sending: Promise<string> | null = null;
const sendOnce = (form: Form, link: unknown): Promise<string> => (sending ??= sendTo(form, link).finally(() => { sending = null; }));

// What the popup asked to have sent once leave is given: sent now, if it hasn't been already.
// Answers where it went, or throws why it didn't.
async function sendAllowed(): Promise<string> {
  if (sending) return sending;
  const w = state.pending;
  if (w) return sendOnce(w.form, w.link);
  if (state.failed) throw new Refused(state.failed.said, state.failed.door);
  if (state.sent) return state.sent;
  throw new Error("There's nothing waiting to be sent: press Send again.");
}

// ---- what's said to the worker ----

type Message = { t?: string; cmd?: string; payload?: unknown; tabId?: number; windowId?: number; text?: unknown; wrong?: unknown; form?: Form; link?: unknown };
const formOf = (f: Form | undefined): Form => ({ title: String(f?.title ?? ""), actual: String(f?.actual ?? ""), expected: String(f?.expected ?? "") });

async function handle(m: Message, sender: { tab?: { id?: number; url?: string }; frameId?: number; id?: string; url?: string }): Promise<unknown> {
  await ready;
  if (sender.id !== chrome.runtime.id) return undefined;
  // From a page (the recorder put there): only the recorded tab's own top frame is listened to,
  // and only while recording. Anything that isn't one of the extension's own pages is a page.
  if (!String(sender.url ?? "").startsWith(chrome.runtime.getURL(""))) {
    if (!sender.tab) return undefined;
    const c = state.capture;
    if (state.phase !== "recording" || !c || sender.tab.id !== state.tabId || sender.frameId !== 0) return undefined;
    if (m.t === "step") {
      const kept = hear(c, m.payload, sender.tab.url ?? state.here ?? "", Date.now());
      if (kept) { shootLater(kept.n); save(); }
    } else if (m.t === "seen") { seen(c, m.payload, Date.now()); save(); }
    return undefined;
  }
  // From the popup.
  switch (m.cmd) {
    // (Asked each time the popup opens: whatever a send without the popup left on the button has been seen.)
    case "state": if (state.phase !== "recording") badge(""); break;
    case "start": await start(Number(m.tabId), Number(m.windowId)); break;
    // Opened on the recorded tab after it went somewhere new: that press covers the page it's on now.
    case "resume": if (state.phase === "recording" && m.tabId === state.tabId) await moved(state.tabId!); break;
    case "note": {
      const c = state.capture;
      if (state.phase !== "recording" || !c) throw new Error("Nothing is being recorded.");
      const kept = note(c, m.text, m.wrong, state.here ?? "", Date.now());
      if (!kept) throw new Error("Write the note first.");
      shootLater(kept.n);
      await saveNow();
      break;
    }
    case "stop": await stop(); break;
    case "discard": await discard(); break;
    case "archive": { const { report, bytes } = await archive(m.form ?? {}); return { name: archiveName(report), data: base64(bytes), state: summary() }; }
    case "send": return { sent: await sendOnce(m.form ?? {}, m.link), state: summary() };
    // Before the browser is asked for leave to reach the link's address: what to send when it's given.
    case "sendWhenAllowed": {
      if (state.phase !== "stopped") throw new Error("There's no finished recording.");
      const to = readLink(m.link);
      delete state.failed;
      state.pending = { form: formOf(m.form), link: String(m.link), origin: to.origin, at: Date.now() };
      await saveNow();
      break;
    }
    case "sendAllowed": return { sent: await sendAllowed(), state: summary() };
    case "sendCancelled": delete state.pending; await saveNow(); break;
    default: return undefined;
  }
  return { state: summary() };
}

chrome.runtime.onMessage.addListener((m: Message, sender: Parameters<typeof handle>[1], respond: (v: unknown) => void) => {
  handle(m, sender).then(respond, (e) => respond({ error: e instanceof Error ? e.message : String(e), door: e instanceof Refused ? e.door : undefined }));
  return true;
});
// Leave to reach an address was given. If that's the one a send is waiting on, it goes now: the
// popup that asked may have been closed by the browser's own question.
chrome.permissions.onAdded.addListener((p: { origins?: string[] }) => {
  void ready.then(() => {
    const w = waitingSend(state.pending, p.origins, Date.now());
    if (!w || state.phase !== "stopped") return;
    return sendOnce(w.form, w.link).then(() => badge("sent"), () => badge("!"));
  });
});
chrome.tabs.onUpdated.addListener((tabId: number, info: { status?: string }) => { if (info.status) void ready.then(() => moved(tabId)); });
chrome.tabs.onRemoved.addListener((tabId: number) => { void ready.then(() => { if (state.phase === "recording" && tabId === state.tabId) return stop(true); }); });
