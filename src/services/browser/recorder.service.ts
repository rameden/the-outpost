// Recording a bug report on one of your tabs of the in-app browser.
//
// Starting puts a small script in the tab's page (locators.service.ts), in a world of its own so
// the page's scripts can't see it, and again in every page the tab goes to. It tells this module
// what you did through a binding, one message each: a click, what a field holds after typing, a
// key, a scroll. Each becomes a step (bugreport.service.ts), and a picture of the tab is taken a
// moment after. Where you send the tab from the address bar is a step too. Meanwhile the tab's
// console lines and requests are kept as they come.
//
// What's typed into a password or card field, or one named like a credential, never becomes part
// of a step: the field is judged here (maskedField, which starts from the rule that keeps the
// crew out of one), the step says masked, and the text is held only in memory, only so that
// stopping can take it out of everything else (the request that posted it, say). A field judged so
// once stays masked for the recording, whatever it says it is later ("show password"). No picture
// is kept of a masked step, nor of any step while a masked field is showing what it holds.
//
// Stopping saves the report (bugreports.store.ts), or throws it away. One recording at a time.
// Closing the tab, or Chrome stopping, ends it with nothing saved.
//
// The page's script is shared: the last five minutes' buffer (lookback.service.ts) hears your
// tabs through it too. A tab has one "ear" (the binding and the script) while either needs it,
// so a recording started on a tab the buffer already hears isn't heard twice; what's heard goes to
// the recording if it's that tab's, else to the buffer. While a recording is under way the buffer
// holds off (lookbackHooks.recording), and starts again, empty, when it ends.

import { randomBytes } from "node:crypto";
import type { BrowserConsoleLine, BrowserRequest } from "../../shared/browser.js";
import type { BrowserRecording, BugReport, BugReportSummary, ReportStep } from "../../shared/bugreport.js";
import { refuse } from "../../utils/http.js";
import { newReportId, roomForReport, saveReport } from "../../stores/bugreports.store.js";
import { requestDetails, responseBody, setRecording, tabDriver, tabNowOf, tapBrowser } from "./browser.service.js";
import { addStep, buildReport, type NewStep, type RecordedRequest } from "./bugreport.service.js";
import { heardMasked, heardStep, maskedCss, noMaskedFields, pictured, secretsOf, showsSecret, worthBodies, type MaskedFields } from "../../shared/reportbuild.js";
import { RECORDER_BINDING, RECORDER_WORLD, recorderScript, showingExpression } from "./locators.service.js";

export const SHOT_AFTER_MS = 400;
export const SHOT_QUALITY = 55;
const MAX_SHOT_BYTES = 80 * 1024 * 1024; // all of one recording's pictures together
const MAX_LINES = 400, MAX_REQUESTS = 600;
export const MAX_BODIES = 40;

export type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
type Session = {
  tab: string; started: number; start: { url: string; title: string };
  viewport: { width: number; height: number; scale: number }; scheme: BugReport["scheme"]; userAgent: string;
  steps: ReportStep[]; cut: boolean;
  shots: Map<string, Buffer>; shotBytes: number; pending: Map<number, NodeJS.Timeout>;
  fields: MaskedFields; // the fields whose contents aren't kept, and what they held
  console: BrowserConsoleLine[]; requests: Map<string, BrowserRequest>;
  send: Send; untap: () => void;
  saving?: true; // while Stop is saving it
};
let session: Session | null = null;

const info = (s: Session): BrowserRecording => ({ tab: s.tab, since: s.started, steps: s.steps.length });
export const recordingNow = (): BrowserRecording | undefined => (session ? info(session) : undefined);
export const web = (url: unknown) => typeof url === "string" && /^(https?|file):/i.test(url);

// ---- hearing a page ----

// What a page's script said, made a step. secret: what a masked field holds now, by its css.
export type Heard = { step: NewStep; when: number; secret?: { css: string; text: string } };
type Hearer = "record" | "lookback";
type Ear = { id: string; send: Send; script?: string; by: Set<Hearer>; ready: Promise<void> };
const ears = new Map<string, Ear>();
let earTap: (() => void) | null = null;

// The buffer's way in (lookback.service.ts sets it, so this module needn't import that one).
export const lookbackHooks: { heard?: (tab: string, h: Heard) => void; recording?: (on: boolean) => void } = {};

// Put the script in the tab's page (and every page after it) for `who`, unless it's there already.
export async function listen(tab: string, send: Send, who: Hearer): Promise<void> {
  const had = ears.get(tab);
  if (had) { had.by.add(who); return had.ready; }
  const ear: Ear = { id: randomBytes(6).toString("hex"), send, by: new Set([who]), ready: Promise.resolve() };
  ears.set(tab, ear);
  earTap ??= tapBrowser({
    binding: (t, name, payload) => { if (name === RECORDER_BINDING) heardOn(t, payload); },
    closed: (t) => { ears.delete(t); if (!ears.size) { earTap?.(); earTap = null; } },
  });
  ear.ready = (async () => {
    const source = recorderScript(ear.id);
    await send("Runtime.addBinding", { name: RECORDER_BINDING, executionContextName: RECORDER_WORLD });
    ear.script = (await send("Page.addScriptToEvaluateOnNewDocument", { source, worldName: RECORDER_WORLD })).identifier;
    // The page that's already showing: the same script, in a world made for it now. (The tab's
    // main frame has the tab's own id.)
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: tab, worldName: RECORDER_WORLD });
    await send("Runtime.evaluate", { expression: source, contextId: executionContextId });
  })();
  try { await ear.ready; } catch (e) {
    if (ears.get(tab) === ear) ears.delete(tab);
    await deafen(ear);
    throw e;
  }
}
// `who` no longer needs the tab heard; once nobody does, the script and binding come out.
export async function unlisten(tab: string, who: Hearer): Promise<void> {
  const ear = ears.get(tab);
  if (!ear || !ear.by.delete(who) || ear.by.size) return;
  ears.delete(tab);
  await deafen(ear);
}
async function deafen(ear: Ear) {
  await ear.ready.catch(() => {});
  await ear.send("Runtime.removeBinding", { name: RECORDER_BINDING }).catch(() => {});
  if (ear.script) await ear.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: ear.script }).catch(() => {});
}
export const listening = (tab: string): Hearer[] => [...(ears.get(tab)?.by ?? [])];

function heardOn(tab: string, payload: string) {
  const ear = ears.get(tab);
  if (!ear) return;
  const h = heardFrom(payload, ear.id, tabNowOf(tab)?.url ?? "");
  if (!h) return;
  if (session?.tab === tab) took(session, h);
  else if (!session && ear.by.has("lookback")) lookbackHooks.heard?.(tab, h);
}

// What the page's recorder said, as a step. The page isn't trusted: only what has the right shape
// is kept, and only from the script this setting-up put in (ear).
export function heardFrom(payload: string, ear: string, here: string, now = Date.now()): Heard | null {
  return heardStep(payload, here, now, ear); // (the shape checks are shared with the recorder extension)
}

// ---- recording ----

export async function startRecording(tabId: unknown): Promise<BrowserRecording> {
  if (session) throw refuse(409, "A recording is already under way: stop it first.");
  roomForReport();
  const { tab, viewport, userAgent, send } = await tabDriver(tabId);
  if (tab.crew) throw refuse(409, `That's ${tab.crew.name}'s tab: record on one of your own.`);
  if (session) throw refuse(409, "A recording is already under way: stop it first.");
  const s: Session = {
    tab: tab.id, started: Date.now(), start: { url: tab.url, title: tab.title }, viewport, scheme: tab.emulation?.scheme ?? "auto", userAgent,
    steps: [], cut: false, shots: new Map(), shotBytes: 0, pending: new Map(), fields: noMaskedFields(), console: [], requests: new Map(), send, untap: () => {},
  };
  session = s;
  lookbackHooks.recording?.(true);
  try {
    await listen(tab.id, send, "record");
  } catch (e) {
    if (session === s) session = null;
    lookbackHooks.recording?.(false);
    throw refuse(502, `The page couldn't be recorded: ${e instanceof Error ? e.message : String(e)}`);
  }
  s.untap = tapBrowser({
    console: (line) => { if (line.tab === s.tab) { s.console.push(line); if (s.console.length > MAX_LINES) s.console.shift(); } },
    requests: (t, rows) => {
      if (t !== s.tab) return;
      for (const r of rows) { s.requests.delete(r.id); s.requests.set(r.id, r); }
      while (s.requests.size > MAX_REQUESTS) s.requests.delete(s.requests.keys().next().value!);
    },
    navigated: (t, how, to) => { if (t === s.tab) keep(s, { kind: "navigate", to, how, at: 0, url: tabNowOf(s.tab)?.url ?? to }); },
    closed: (t) => { if (t === s.tab && session === s) { session = null; quiet(s); setRecording(undefined); lookbackHooks.recording?.(false); } },
  });
  if (web(tab.url)) keep(s, { kind: "navigate", to: tab.url, how: "start", at: 0, url: tab.url });
  setRecording(info(s));
  return info(s);
}

function took(s: Session, h: Heard) {
  const heard = heardMasked(h, s.fields);
  keep(s, heard.step, heard.when);
}

// A step, timed and kept, with a picture to follow (never of a masked step).
function keep(s: Session, st: NewStep, when = Date.now()): void {
  const kept = addStep(s.steps, { ...st, at: Math.max(0, when - s.started) });
  if (!kept) { s.cut = true; return; }
  if (pictured(kept)) shootLater(s, kept.n);
  else unshoot(s, kept.n);
  if (session === s) setRecording(info(s));
}
// A step that turned out to be masked: no picture is waiting for it, and none taken of it is kept.
function unshoot(s: Session, n: number): void {
  clearTimeout(s.pending.get(n));
  s.pending.delete(n);
  const name = `${n}.jpg`;
  s.shotBytes -= s.shots.get(name)?.length ?? 0;
  s.shots.delete(name);
}

// A picture of the tab a moment after a step, once what it did has shown. A step that's changed
// again meanwhile (more typing) waits again.
function shootLater(s: Session, n: number): void {
  clearTimeout(s.pending.get(n));
  const t = setTimeout(() => { s.pending.delete(n); void shootStep(s, n); }, SHOT_AFTER_MS);
  t.unref();
  s.pending.set(n, t);
}
// (A step that became a masked one while its picture was being taken doesn't get it.)
async function shootStep(s: Session, n: number): Promise<void> {
  const name = `${n}.jpg`;
  const ok = await shoot(s, name);
  const st = s.steps[n - 1];
  if (ok && st && pictured(st)) st.shot = name;
  else if (ok) unshoot(s, n);
}
async function shoot(s: Session, name: string): Promise<boolean> {
  if (s.shotBytes > MAX_SHOT_BYTES) return false;
  const data = await picture(s.send, maskedCss(s.fields));
  if (!data) return false;
  s.shotBytes += data.length - (s.shots.get(name)?.length ?? 0);
  s.shots.set(name, data);
  return true;
}
// A picture of the tab as it is: a JPEG, or nothing (between pages, or the tab has gone). masked:
// the fields whose contents aren't kept, by key. The page is asked first: while one of them is
// showing what it holds (a card number, a password with "show password" on), or any field on the
// page that says itself it's such a one is (typed into before the recording, or drawn again
// somewhere else since), or the page can't say, there's no picture.
export function picture(send: Send, masked: string[] = []): Promise<Buffer | null> {
  const before = shooting.get(send);
  const mine = (async () => {
    await before;
    try {
      if (showsSecret((await send("Runtime.evaluate", { expression: showingExpression(masked), returnByValue: true }))?.result?.value)) return null;
      return Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: SHOT_QUALITY })).data as string, "base64");
    } catch { return null; }
  })();
  shooting.set(send, mine);
  return mine;
}
// One picture of a tab at a time. Chrome changes a tab's metrics while it takes a picture and puts
// them back after; two taken at once (two steps a moment apart) put back the wrong ones, and from
// the next page on every click lands at twice its coordinates.
const shooting = new WeakMap<Send, Promise<unknown>>();

// Your own words, put into the recording where you are now. wrong: "this is where it went wrong".
export function noteRecording(tabId: unknown, text: unknown, wrong: unknown): BrowserRecording {
  const s = session;
  if (!s || s.tab !== tabId) throw refuse(409, "That tab isn't being recorded.");
  const said = noteText(text);
  if (!said && wrong !== true) throw refuse(400, "Write the note first.");
  keep(s, { kind: "note", text: said, ...(wrong === true ? { wrong: true as const } : {}), at: 0, url: tabNowOf(s.tab)?.url ?? "" });
  return info(s);
}
export const noteText = (text: unknown) => String(text ?? "").replace(/\r\n/g, "\n").trim().slice(0, 2000);

function quiet(s: Session) {
  s.untap();
  for (const t of s.pending.values()) clearTimeout(t);
  s.pending.clear();
}
async function teardown(s: Session) {
  quiet(s);
  await unlisten(s.tab, "record");
}

// Stop, and save what was recorded as a report (or with discard, throw it away). A recording that
// couldn't be saved (the disk is full, there are too many reports) isn't thrown away with the
// error: it's still there, still recording, so Save can be tried again or it can be discarded.
export async function stopRecording(tabId: unknown, form: ReportForm & { discard?: unknown } = {}): Promise<BugReportSummary | null> {
  const s = session;
  if (!s || s.tab !== tabId) throw refuse(409, "That tab isn't being recorded.");
  if (s.saving) throw refuse(409, "That recording is being saved.");
  const over = async () => {
    const mine = session === s;
    if (mine) session = null;
    s.fields = noMaskedFields();
    await teardown(s);
    if (mine) { setRecording(undefined); lookbackHooks.recording?.(false); }
  };
  if (form.discard === true) { await over(); return null; }
  s.saving = true;
  let saved: BugReportSummary | null;
  try {
    // Pictures still waiting are taken now.
    const waiting = [...s.pending.keys()];
    for (const t of s.pending.values()) clearTimeout(t);
    s.pending.clear();
    for (const n of waiting) await shootStep(s, n);
    saved = await saveGathered({
      tab: s.tab, send: s.send, started: s.started, start: s.start, viewport: s.viewport, scheme: s.scheme, userAgent: s.userAgent,
      steps: s.steps, cut: s.cut, shots: s.shots, console: s.console, requests: [...s.requests.values()], secrets: secretsOf(s.fields), masked: maskedCss(s.fields),
    }, form);
  } catch (e) {
    delete s.saving;
    if (session !== s) await over(); // its tab closed meanwhile: there's nothing left to save again
    throw e;
  }
  await over();
  return saved;
}

// ---- saving ----

export type ReportForm = { title?: unknown; expected?: unknown; actual?: unknown };
// What a recording (or the buffer) gathered, ready to be saved: steps numbered from 1, their
// pictures named by them, times counted from `started`.
export type Gathered = {
  tab: string; send: Send; started: number; start: { url: string; title: string };
  viewport: { width: number; height: number; scale: number }; scheme: BugReport["scheme"]; userAgent: string;
  steps: ReportStep[]; cut: boolean; shots: Map<string, Buffer>;
  console: BrowserConsoleLine[]; requests: RecordedRequest[]; secrets: string[];
  masked: string[]; // the fields whose contents aren't kept, by css (for the last picture)
};
const failed = (r: BrowserRequest) => !!r.error || (r.status ?? 0) >= 400;
const api = (r: BrowserRequest) => (r.type === "XHR" || r.type === "Fetch") && r.method !== "GET";
// Is there anything of it to keep: what it sent (a failed request's, or one of the page's own API
// calls'), or what a failed one was answered? A GET that never got an answer has neither, and
// doesn't take the place of one that has.
export const hasBody = (r: RecordedRequest) => !!r.requestBody || !!r.responseBody
  || (r.method !== "GET" && r.method !== "HEAD" && (failed(r) || api(r))) || (failed(r) && !r.error && !!r.done);

// Save it as a report: a picture of the page as you left it (unless a masked field is showing
// what it holds), what failed requests sent and were answered and what the page's own API calls
// sent (while Chrome still has them: MAX_BODIES of them, what failed first, then the newest), all
// masked and redacted (buildReport).
export async function saveGathered(g: Gathered, form: ReportForm): Promise<BugReportSummary | null> {
  const end = await picture(g.send, g.masked);
  if (end) g.shots.set("end.jpg", end);
  const requests = g.requests;
  const worth = worthBodies(requests.filter(hasBody), MAX_BODIES);
  for (const r of requests) {
    if (!worth.has(r)) { delete r.requestBody; delete r.responseBody; continue; }
    if (!r.requestBody) r.requestBody = await postedBody(g.tab, g.send, r.id);
    if (failed(r) && !r.error && r.done && !r.responseBody) {
      try { const b = await responseBody(g.tab, r.id); if (!b.base64 && b.body) r.responseBody = b.body; } catch { /* Chrome no longer has it */ }
    }
  }
  const now = tabNowOf(g.tab);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const report = buildReport({
    started: g.started, ended: Date.now(), start: g.start, end: { url: now?.url ?? g.start.url, title: now?.title ?? "" },
    viewport: g.viewport, scheme: g.scheme, userAgent: g.userAgent, steps: g.steps, cut: g.cut, ...(end ? { endShot: "end.jpg" } : {}),
    console: g.console, requests, secrets: g.secrets,
  }, { id: newReportId(), title: text(form.title), expected: text(form.expected), actual: text(form.actual) });
  return saveReport(report, g.shots);
}

// What a request sent, if Chrome still has it. (Chrome leaves a body out of the request's own
// event when it likes, and hands it over when asked.)
export async function postedBody(tab: string, send: Send, id: string): Promise<string | undefined> {
  try { const d = requestDetails(tab, id); if (d.postData) return d.postData; } catch { /* no longer kept */ }
  if (/:\d+$/.test(id)) return undefined;
  try { const got = await send("Network.getRequestPostData", { requestId: id }); if (typeof got?.postData === "string") return got.postData.slice(0, 64_000); } catch { /* it had none */ }
  return undefined;
}

// When the server stops, or for a test: whatever is being recorded is dropped.
export function dropRecording(): void {
  const s = session;
  session = null;
  if (s) { quiet(s); s.fields = noMaskedFields(); setRecording(undefined); void unlisten(s.tab, "record"); lookbackHooks.recording?.(false); }
}
