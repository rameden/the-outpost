// Recording a bug report on one of your tabs of the in-app browser.
//
// Starting puts a small script in the tab's page (locators.service.ts), in a world of its own so
// the page's scripts can't see it, and again in every page the tab goes to. It tells this module
// what you did through a binding, one message each: a click, what a field holds after typing, a
// key, a scroll. Each becomes a step (bugreport.service.ts), and a picture of the tab is taken a
// moment after. Where you send the tab from the address bar is a step too. Meanwhile the tab's
// console lines and requests are kept as they come.
//
// What's typed into a password or card field never becomes part of a step: the field is judged
// here by the same rule that keeps the crew out of it (sensitiveField), the step says masked, and
// the text is held only in memory, only so that stopping can take it out of everything else
// (the request that posted it, say).
//
// Stopping saves the report (bugreports.store.ts), or throws it away. One recording at a time.
// Closing the tab, or Chrome stopping, ends it with nothing saved.

import type { BrowserConsoleLine, BrowserRequest } from "../../shared/browser.js";
import type { BrowserRecording, BugReport, BugReportSummary, ReportStep } from "../../shared/bugreport.js";
import { refuse } from "../../utils/http.js";
import { listReports, MAX_REPORTS, newReportId, saveReport } from "../../stores/bugreports.store.js";
import { requestDetails, responseBody, sensitiveField, setRecording, tabDriver, tabNowOf, tapBrowser, type FieldInfo } from "./browser.service.js";
import { addStep, buildReport, type NewStep, type RecordedRequest } from "./bugreport.service.js";
import { RECORDER_BINDING, RECORDER_SCRIPT, RECORDER_WORLD, tidyLocator } from "./locators.service.js";

const SHOT_AFTER_MS = 400;
const SHOT_QUALITY = 55;
const MAX_SHOT_BYTES = 80 * 1024 * 1024; // all of one recording's pictures together
const MAX_MESSAGE = 30_000;
const MAX_LINES = 400, MAX_REQUESTS = 600, MAX_BODIES = 40;

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
type Session = {
  tab: string; started: number; start: { url: string; title: string };
  viewport: { width: number; height: number; scale: number }; scheme: BugReport["scheme"]; userAgent: string;
  steps: ReportStep[]; cut: boolean;
  shots: Map<string, Buffer>; shotBytes: number; pending: Map<number, NodeJS.Timeout>;
  secrets: Map<string, string>; // a masked field's css → what it holds now
  console: BrowserConsoleLine[]; requests: Map<string, BrowserRequest>;
  script?: string; send: Send; untap: () => void;
};
let session: Session | null = null;

const info = (s: Session): BrowserRecording => ({ tab: s.tab, since: s.started, steps: s.steps.length });
export const recordingNow = (): BrowserRecording | undefined => (session ? info(session) : undefined);
export const __debug = () => session?.steps.map((s: any) => [s.kind, s.target?.css, s.text, s.to, s.how]);
const web = (url: unknown) => typeof url === "string" && /^(https?|file):/i.test(url);

export async function startRecording(tabId: unknown): Promise<BrowserRecording> {
  if (session) throw refuse(409, "A recording is already under way: stop it first.");
  if (listReports().length >= MAX_REPORTS) throw refuse(409, `There are already ${MAX_REPORTS} bug reports: delete some you no longer need first.`);
  const { tab, viewport, userAgent, send } = await tabDriver(tabId);
  if (tab.crew) throw refuse(409, `That's ${tab.crew.name}'s tab: record on one of your own.`);
  if (session) throw refuse(409, "A recording is already under way: stop it first.");
  const s: Session = {
    tab: tab.id, started: Date.now(), start: { url: tab.url, title: tab.title }, viewport, scheme: tab.emulation?.scheme ?? "auto", userAgent,
    steps: [], cut: false, shots: new Map(), shotBytes: 0, pending: new Map(), secrets: new Map(), console: [], requests: new Map(), send, untap: () => {},
  };
  session = s;
  try {
    await send("Runtime.addBinding", { name: RECORDER_BINDING, executionContextName: RECORDER_WORLD });
    s.script = (await send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER_SCRIPT, worldName: RECORDER_WORLD })).identifier;
    // The page that's already showing: the same script, in a world made for it now. (The tab's
    // main frame has the tab's own id.)
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: tab.id, worldName: RECORDER_WORLD });
    await send("Runtime.evaluate", { expression: RECORDER_SCRIPT, contextId: executionContextId });
  } catch (e) {
    session = null;
    await teardown(s);
    throw refuse(502, `The page couldn't be recorded: ${e instanceof Error ? e.message : String(e)}`);
  }
  s.untap = tapBrowser({
    binding: (t, name, payload) => { if (t === s.tab && name === RECORDER_BINDING) heard(s, payload); },
    console: (line) => { if (line.tab === s.tab) { s.console.push(line); if (s.console.length > MAX_LINES) s.console.shift(); } },
    requests: (t, rows) => {
      if (t !== s.tab) return;
      for (const r of rows) { s.requests.delete(r.id); s.requests.set(r.id, r); }
      while (s.requests.size > MAX_REQUESTS) s.requests.delete(s.requests.keys().next().value!);
    },
    navigated: (t, how, to) => { if (t === s.tab) keep(s, { kind: "navigate", to, how, at: 0, url: tabNowOf(s.tab)?.url ?? to }); },
    closed: (t) => { if (t === s.tab && session === s) { session = null; quiet(s); setRecording(undefined); } },
  });
  if (web(tab.url)) keep(s, { kind: "navigate", to: tab.url, how: "start", at: 0, url: tab.url });
  setRecording(info(s));
  return info(s);
}

// A step, timed and kept, with a picture to follow.
function keep(s: Session, st: NewStep, when = Date.now()): void {
  const kept = addStep(s.steps, { ...st, at: Math.max(0, when - s.started) });
  if (!kept) { s.cut = true; return; }
  shootLater(s, kept.n);
  if (session === s) setRecording(info(s));
}

// What the page's recorder said. The page isn't trusted: only what has the right shape is kept.
function heard(s: Session, payload: string): void {
  if (payload.length > MAX_MESSAGE) return;
  let m: Record<string, unknown>;
  try { m = JSON.parse(payload); } catch { return; }
  if (!m || typeof m !== "object") return;
  const url = web(m.url) ? String(m.url).slice(0, 2000) : tabNowOf(s.tab)?.url ?? "";
  const target = tidyLocator(m.target);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
  // When it happened in the page (the same clock as here), so a request a click set off comes after
  // the click, not before the word of it arrived.
  const when = typeof m.t === "number" && Math.abs(m.t - Date.now()) < 5000 ? m.t : Date.now();
  const step = (st: NewStep) => keep(s, st, when);
  if (m.kind === "click" && target) step({ kind: "click", target, x: num(m.x), y: num(m.y), at: 0, url });
  else if (m.kind === "type" && target && typeof m.text === "string") {
    if (sensitiveField((m.field ?? null) as FieldInfo | null)) {
      s.secrets.set(target.css, m.text);
      step({ kind: "type", target, text: "", masked: true, at: 0, url });
    } else step({ kind: "type", target, text: m.text.slice(0, 5000), at: 0, url });
  } else if (m.kind === "select" && target && typeof m.value === "string") step({ kind: "select", target, value: m.value.slice(0, 500), ...(typeof m.option === "string" && m.option ? { option: m.option.slice(0, 120) } : {}), at: 0, url });
  else if (m.kind === "key" && typeof m.key === "string" && m.key.length <= 20) {
    const modifiers = (Array.isArray(m.modifiers) ? m.modifiers : []).filter((x): x is string => ["alt", "ctrl", "meta", "shift"].includes(x as string));
    step({ kind: "key", key: m.key, code: typeof m.code === "string" ? m.code.slice(0, 20) : "", modifiers, ...(target ? { target } : {}), at: 0, url });
  } else if (m.kind === "scroll") step({ kind: "scroll", x: num(m.x), y: num(m.y), ...(target ? { target } : {}), at: 0, url });
}

// A picture of the tab a moment after a step, once what it did has shown. A step that's changed
// again meanwhile (more typing) waits again.
function shootLater(s: Session, n: number): void {
  clearTimeout(s.pending.get(n));
  const t = setTimeout(() => { s.pending.delete(n); void shoot(s, `${n}.jpg`).then((ok) => { const st = s.steps[n - 1]; if (ok && st) st.shot = `${n}.jpg`; }); }, SHOT_AFTER_MS);
  t.unref();
  s.pending.set(n, t);
}
async function shoot(s: Session, name: string): Promise<boolean> {
  if (s.shotBytes > MAX_SHOT_BYTES) return false;
  try {
    const data = Buffer.from((await s.send("Page.captureScreenshot", { format: "jpeg", quality: SHOT_QUALITY })).data as string, "base64");
    s.shotBytes += data.length - (s.shots.get(name)?.length ?? 0);
    s.shots.set(name, data);
    return true;
  } catch { return false; } // (between pages, or the tab has gone)
}

// Your own words, put into the recording where you are now. wrong: "this is where it went wrong".
export function noteRecording(tabId: unknown, text: unknown, wrong: unknown): BrowserRecording {
  const s = session;
  if (!s || s.tab !== tabId) throw refuse(409, "That tab isn't being recorded.");
  const said = String(text ?? "").replace(/\r\n/g, "\n").trim().slice(0, 2000);
  if (!said && wrong !== true) throw refuse(400, "Write the note first.");
  keep(s, { kind: "note", text: said, ...(wrong === true ? { wrong: true as const } : {}), at: 0, url: tabNowOf(s.tab)?.url ?? "" });
  return info(s);
}

function quiet(s: Session) {
  s.untap();
  for (const t of s.pending.values()) clearTimeout(t);
  s.pending.clear();
}
async function teardown(s: Session) {
  quiet(s);
  await s.send("Runtime.removeBinding", { name: RECORDER_BINDING }).catch(() => {});
  if (s.script) await s.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: s.script }).catch(() => {});
}

const failed = (r: BrowserRequest) => !!r.error || (r.status ?? 0) >= 400;

// Stop, and save what was recorded as a report (or with discard, throw it away).
export async function stopRecording(tabId: unknown, form: { title?: unknown; expected?: unknown; actual?: unknown; discard?: unknown } = {}): Promise<BugReportSummary | null> {
  const s = session;
  if (!s || s.tab !== tabId) throw refuse(409, "That tab isn't being recorded.");
  session = null;
  try {
    // Pictures still waiting are taken now, and one of the page as you left it.
    const waiting = [...s.pending.keys()];
    for (const t of s.pending.values()) clearTimeout(t);
    s.pending.clear();
    if (form.discard === true) return null;
    for (const n of waiting) if (await shoot(s, `${n}.jpg`) && s.steps[n - 1]) s.steps[n - 1].shot = `${n}.jpg`;
    const endShot = await shoot(s, "end.jpg");
    // What failed requests sent and were answered, and what the page's own API calls sent, while Chrome still has them.
    const requests: RecordedRequest[] = [...s.requests.values()];
    let asked = 0;
    for (const r of requests) {
      const api = (r.type === "XHR" || r.type === "Fetch") && r.method !== "GET";
      if (!(failed(r) || api) || asked >= MAX_BODIES) continue;
      asked++;
      try { const d = requestDetails(s.tab, r.id); if (d.postData) r.requestBody = d.postData; } catch { /* no longer kept */ }
      // (Chrome leaves a body out of the request's own event when it likes, and hands it over when asked.)
      if (!r.requestBody && !/:\d+$/.test(r.id)) {
        try { const got = await s.send("Network.getRequestPostData", { requestId: r.id }); if (typeof got?.postData === "string") r.requestBody = got.postData.slice(0, 64_000); } catch { /* it had none */ }
      }
      if (failed(r) && !r.error && r.done) {
        try { const b = await responseBody(s.tab, r.id); if (!b.base64 && b.body) r.responseBody = b.body; } catch { /* Chrome no longer has it */ }
      }
    }
    const now = tabNowOf(s.tab);
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const report = buildReport({
      started: s.started, ended: Date.now(), start: s.start, end: { url: now?.url ?? s.start.url, title: now?.title ?? "" },
      viewport: s.viewport, scheme: s.scheme, userAgent: s.userAgent, steps: s.steps, cut: s.cut, ...(endShot ? { endShot: "end.jpg" } : {}),
      console: s.console, requests, secrets: [...s.secrets.values()],
    }, { id: newReportId(), title: text(form.title), expected: text(form.expected), actual: text(form.actual) });
    saveReport(report, s.shots);
    return listReports().find((r) => r.id === report.id) ?? null;
  } finally {
    s.secrets.clear();
    await teardown(s);
    setRecording(undefined);
  }
}

// When the server stops, or for a test: whatever is being recorded is dropped.
export function dropRecording(): void {
  const s = session;
  session = null;
  if (s) { quiet(s); s.secrets.clear(); setRecording(undefined); }
}
