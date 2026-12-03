// The last five minutes of your own tabs in the built-in browser, kept so a bug that already
// happened can still be reported ("Report what just happened").
//
// Off unless you turn it on (settings.service.ts: browserLookback). On, every tab of yours (not a
// crew member's) is heard as Record hears one (recorder.service.ts shares its page script): what
// you do becomes steps, with a picture a moment after, and the tab's console lines and requests
// are kept alongside. All of it is masked as it arrives, by the same rules a report is saved with
// (bugreport.service.ts: masker), so the buffer never holds a password you typed, a token in an
// address or a credential in a request's body. What a masked field held is kept apart, in memory
// only, until it's as old as everything else here may get: every value it held, so the one that
// was posted and then corrected is taken out of the request that posted it too. A field judged
// masked stays so while its tab's buffer lasts, and no picture is kept of a masked step, nor of
// any step while a masked field is showing what it holds.
//
// It's kept in memory and nowhere else: nothing is written to disk until you ask for a report,
// which goes through the same saving as stopping a recording (saveGathered), and then it starts
// again, empty. What's older than five minutes is dropped as new things arrive, and by one timer
// set for when the oldest thing turns five minutes old, so an idle browser costs nothing and holds
// nothing stale for long. The pictures, the one real cost, share one budget across every tab
// (SHOT_BUDGET): past it the oldest pictures go first (their steps stay), and a tab is pictured at
// most once a second, the newest step getting it.
//
// Pausing, or turning it off, drops everything at once and takes the page script out. A recording
// started meanwhile holds it off (it keeps the same things itself, for the tab it's on); when that
// recording ends, the buffer starts again, empty.

import type { BrowserConsoleLine, BrowserRequest } from "../../shared/browser.js";
import type { BrowserLookback, BugReportSummary, ReportStep } from "../../shared/bugreport.js";
import { refuse } from "../../utils/http.js";
import { roomForReport } from "../../stores/bugreports.store.js";
import { browserLookbackOn, setBrowserLookback } from "../outposts/settings.service.js";
import { setLookback, tabDriver, tabNowOf, tapBrowser, yourTabs } from "./browser.service.js";
import { continues, masker, MAX_STEPS, type NewStep, type RecordedRequest } from "./bugreport.service.js";
import { forgetSecrets, heardMasked, maskedCss, noMaskedFields, pageOf, pictured, secretsOf, worthBodies } from "../../shared/reportbuild.js";
import { listen, lookbackHooks, MAX_BODIES, noteText, picture, postedBody, recordingNow, saveGathered, SHOT_AFTER_MS, unlisten, web, type Gathered, type Heard, type ReportForm, type Send } from "./recorder.service.js";

export const WINDOW_MS = 5 * 60_000;
// How long what a masked field holds is remembered at most, while the tab stays on its site.
export const HOLD_MS = 60 * 60_000;
const siteOf = (url: string): string => { try { return new URL(url).origin; } catch { return ""; } };
// The pictures of every tab together. A picture of a 1280×800 page at the recorder's quality is
// 30–120 KB (busier pages more); 12 MB holds a picture every 1.5 s or so across the whole five
// minutes, which ordinary use doesn't reach (pictures come only after something you do, at most
// one a second per tab). Past it the oldest pictures are dropped and their steps kept.
export const SHOT_BUDGET = 12 * 1024 * 1024;
export const SHOT_GAP_MS = 1000;
const MAX_LINES = 400, MAX_REQUESTS = 600;

// A step as the buffer keeps it: at is the time it happened (not yet counted from a start), n is
// only its place in this buffer, and its picture is held beside it.
type Kept = { step: ReportStep; shot?: Buffer };

// One tab's last five minutes. Pure apart from `send`, which is only for its pictures and the
// bodies of requests (the clock is passed in, for the tests).
export class TabLookback {
  steps: Kept[] = [];
  console: BrowserConsoleLine[] = [];
  requests = new Map<string, RecordedRequest>();
  cut = false; // steps were dropped for number, not age
  private fields = noMaskedFields();
  private mask = masker([]);
  here = (): string => tabNowOf(this.tab)?.url ?? ""; // the address the tab is at now
  private seq = 0;
  lastShot = 0;
  pending?: { kept: Kept; timer: NodeJS.Timeout };

  constructor(readonly tab: string, readonly since: number, readonly send: Send, readonly start: { url: string; title: string }) {}

  // Something you did. Masked now, by what's been typed into masked fields so far.
  hear(heard: Heard): Kept {
    const h = heardMasked(heard, this.fields, heard.when);
    if (h.secret) this.mask = masker(secretsOf(this.fields));
    const step = this.mask.step({ ...h.step, at: h.when }) as NewStep;
    const last = this.steps.at(-1);
    if (last && continues(last.step, step)) {
      last.step = { ...step, n: last.step.n } as ReportStep;
      if (!pictured(step)) delete last.shot;
      return last;
    }
    const kept: Kept = { step: { ...step, n: ++this.seq } as ReportStep };
    this.steps.push(kept);
    if (this.steps.length > MAX_STEPS) { this.steps.shift(); this.cut = true; }
    return kept;
  }

  line(l: BrowserConsoleLine): void {
    if (l.kind === "input" || l.kind === "result") return; // (what you ran in the console yourself)
    const m = this.mask;
    this.console.push({ ...l, text: m.text(l.text), ...(l.source ? { source: m.url(l.source) } : {}), ...(l.stack ? { stack: m.text(l.stack, 4000) } : {}) });
    if (this.console.length > MAX_LINES) this.console.shift();
  }

  // Requests as they change. Answers those whose body is worth keeping and hasn't been asked for:
  // the page's own API calls, and what failed (asked for once each).
  request(rows: BrowserRequest[]): RecordedRequest[] {
    const m = this.mask, ask: RecordedRequest[] = [];
    for (const r of rows) {
      const had = this.requests.get(r.id);
      this.requests.delete(r.id);
      const kept: RecordedRequest & { asked?: true } = { ...r, url: m.url(r.url), ...(r.error ? { error: m.text(r.error, 300) } : {}),
        ...(had?.requestBody ? { requestBody: had.requestBody } : {}), ...((had as { asked?: true })?.asked ? { asked: true as const } : {}) };
      this.requests.set(r.id, kept);
      const worth = ((r.type === "XHR" || r.type === "Fetch") && r.method !== "GET") || !!r.error || (r.status ?? 0) >= 400;
      if (worth && !kept.asked) { kept.asked = true; ask.push(kept); }
    }
    while (this.requests.size > MAX_REQUESTS) this.requests.delete(this.requests.keys().next().value!);
    return ask;
  }
  // A request's body, once it's been fetched: masked before it's kept. No more than MAX_BODIES are
  // held: past that, what failed keeps its body first, then the newest.
  body(id: string, raw: string | undefined): void {
    const r = this.requests.get(id);
    const b = this.mask.body(raw);
    if (!r || !b) return;
    r.requestBody = b;
    const holding = [...this.requests.values()].filter((q) => q.requestBody);
    if (holding.length <= MAX_BODIES) return;
    const worth = worthBodies(holding, MAX_BODIES);
    for (const q of holding) if (!worth.has(q)) delete q.requestBody;
  }

  // Drop what's older than the window, what masked fields held then too: but not what a field
  // holds now on the page the tab is on, or on one the buffer still has a step from. A password
  // typed six minutes ago, or six hours, is still in its field, and the request that posts it is
  // taken out of only while it's remembered: that's kept for as long as the page is. A form in
  // several pages posts what its first page asked for from its last, minutes on and at another
  // address of the same site, so what a field held is kept while the tab stays on its site too,
  // and that, being a guess at what the site will do, for HOLD_MS and no longer. Answers the time
  // the oldest thing left will be too old, if anything's left.
  trim(now = Date.now()): number | undefined {
    const cut = now - WINDOW_MS;
    while (this.steps.length && this.steps[0].step.at < cut) this.steps.shift();
    while (this.console.length && this.console[0].at < cut) this.console.shift();
    let oldRequest = Infinity;
    for (const [id, r] of this.requests) { if (r.at < cut) this.requests.delete(id); else oldRequest = Math.min(oldRequest, r.at); }
    const places = [this.here(), ...this.steps.map((k) => k.step.url)];
    const pages = new Set(places.map(pageOf)), sites = new Set(places.map(siteOf));
    let guessed = Infinity;
    const secrets = forgetSecrets(this.fields, cut, (page, at) => {
      if (page && pages.has(page)) return true;
      if (at < now - HOLD_MS || !siteOf(page) || !sites.has(siteOf(page))) return false;
      guessed = Math.min(guessed, at);
      return true;
    });
    if (secrets.gone) this.mask = masker(secretsOf(this.fields));
    const oldest = Math.min(this.steps[0]?.step.at ?? Infinity, this.console[0]?.at ?? Infinity, oldRequest, secrets.oldest ?? Infinity);
    const next = Math.min(oldest + WINDOW_MS, guessed + HOLD_MS);
    return Number.isFinite(next) ? next : undefined;
  }

  shotBytes(): number { return this.steps.reduce((n, k) => n + (k.shot?.length ?? 0), 0); }
  heldSecrets(): number { return secretsOf(this.fields).length; }
  // The fields whose contents aren't kept, by css: no picture while one shows what it holds.
  masked(): string[] { return maskedCss(this.fields); }

  // What it holds as a report would have it: from `started` (the start of the window, or of the
  // buffer if that's later) to now, steps numbered from 1 with times counted from the start and
  // their pictures named by them. wrong: "this is where it went wrong", put in now.
  gathered(now: number, wrong?: { text: string }): Omit<Gathered, "send" | "viewport" | "scheme" | "userAgent"> {
    this.trim(now);
    const started = Math.max(this.since, now - WINDOW_MS);
    const shots = new Map<string, Buffer>();
    const steps = this.steps.map((k, i): ReportStep => {
      const n = i + 1;
      if (k.shot) shots.set(`${n}.jpg`, k.shot);
      const { shot: _, ...s } = k.step;
      return { ...s, n, at: Math.max(0, s.at - started), ...(k.shot ? { shot: `${n}.jpg` } : {}) } as ReportStep;
    });
    const here = tabNowOf(this.tab);
    if (wrong) steps.push({ kind: "note", text: this.mask.text(wrong.text, 2000), wrong: true, n: steps.length + 1, at: Math.max(0, now - started), url: this.mask.url(here?.url ?? "") });
    // Where it started: the page it was on when the buffer began, if that's still in the window;
    // else the page of the first step kept; else where the tab is now.
    const first = steps.find((s) => s.kind !== "note")?.url;
    // (A tab kept from blank, before its first page, started on that page.)
    const startUrl = this.since >= started && this.start.url ? this.start.url : first ?? here?.url ?? "";
    const start = { url: this.mask.url(startUrl), title: startUrl && startUrl === this.start.url ? this.start.title : startUrl && startUrl === here?.url ? here.title : "" };
    return {
      tab: this.tab, started, start, steps, cut: this.cut, shots,
      console: this.console.filter((l) => l.at >= started), requests: [...this.requests.values()].filter((r) => r.at >= started).map((r) => ({ ...r })),
      secrets: secretsOf(this.fields), masked: this.masked(),
    };
  }

  drop(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
    this.steps = []; this.console = []; this.requests.clear(); this.fields = noMaskedFields(); this.mask = masker([]);
  }
}

// Keep every tab's pictures together under the budget: the oldest go first.
export function trimShots(all: Iterable<TabLookback>, budget = SHOT_BUDGET): number {
  const shots = [...all].flatMap((b) => b.steps.filter((k) => k.shot));
  let total = shots.reduce((n, k) => n + k.shot!.length, 0);
  if (total <= budget) return total;
  shots.sort((a, b) => a.step.at - b.step.at);
  for (const k of shots) {
    if (total <= budget) break;
    total -= k.shot!.length;
    delete k.shot;
  }
  return total;
}

// ---- the buffer, live ----

let on = browserLookbackOn();
let paused = false;
let held = !!recordingNow();
let since = Date.now();
const kept = new Map<string, TabLookback>();
let trimmer: NodeJS.Timeout | null = null;
const active = () => on && !paused;

function publish() {
  setLookback(on ? { since, ...(paused ? { paused: true as const } : {}), ...(held ? { held: true as const } : {}) } : undefined);
}

// A tab of yours to keep: the page script put in (shared with a recording), and an empty buffer.
export async function keepTab(tab: string, send: Send): Promise<void> {
  if (!active() || kept.has(tab)) return;
  const now = tabNowOf(tab);
  if (now?.crew) return;
  const b = new TabLookback(tab, Date.now(), send, { url: web(now?.url) ? now!.url : "", title: now?.title ?? "" });
  kept.set(tab, b);
  try { await listen(tab, send, "lookback"); } catch (e) {
    if (kept.get(tab) === b) kept.delete(tab);
    console.error(`browser: couldn't keep the last five minutes of a tab: ${e instanceof Error ? e.message : e}`);
  }
}

const quiet = (tab: string) => {
  const b = kept.get(tab);
  kept.delete(tab);
  b?.drop();
  return unlisten(tab, "lookback");
};
// Everything dropped, and every tab's page script taken out.
async function dropAll(): Promise<void> {
  if (trimmer) { clearTimeout(trimmer); trimmer = null; }
  await Promise.all([...kept.keys()].map(quiet));
}
// Every tab of yours kept from now, each with an empty buffer.
async function keepAll(): Promise<void> {
  since = Date.now();
  for (const b of kept.values()) b.drop();
  kept.clear();
  for (const { id, send } of await yourTabs().catch(() => [])) await keepTab(id, send);
}
// Every tab's buffer emptied, the tabs still heard (after a report, or a recording).
function emptyAll(): void {
  since = Date.now();
  for (const [tab, b] of kept) { b.drop(); kept.set(tab, new TabLookback(tab, since, b.send, startOf(tab))); }
  if (trimmer) { clearTimeout(trimmer); trimmer = null; }
}
const startOf = (tab: string) => { const t = tabNowOf(tab); return { url: web(t?.url) ? t!.url : "", title: t?.title ?? "" }; };

// After something arrives: the one timer, set for when the oldest thing turns five minutes old.
function trimLater(): void {
  if (trimmer) return;
  let next = Infinity;
  for (const b of kept.values()) next = Math.min(next, b.trim() ?? Infinity);
  if (!Number.isFinite(next)) return;
  trimmer = setTimeout(() => { trimmer = null; trimLater(); }, Math.max(1000, next - Date.now() + 50));
  trimmer.unref();
}

// A picture a moment after a step, at most one a second per tab: a newer step takes the place of
// one still waiting for its picture. A masked step gets none, and nor does the one that was waiting.
function shootLater(b: TabLookback, k: Kept): void {
  if (b.pending) clearTimeout(b.pending.timer);
  b.pending = undefined;
  if (!pictured(k.step)) return;
  const wait = Math.max(SHOT_AFTER_MS, b.lastShot + SHOT_GAP_MS - Date.now());
  const timer = setTimeout(() => {
    b.pending = undefined;
    b.lastShot = Date.now();
    void picture(b.send, b.masked()).then((data) => {
      if (!data || kept.get(b.tab) !== b || !b.steps.includes(k) || !pictured(k.step)) return;
      k.shot = data;
      trimShots(kept.values());
    });
  }, wait);
  timer.unref();
  b.pending = { kept: k, timer };
}

lookbackHooks.heard = (tab, h) => {
  const b = kept.get(tab);
  if (!b || !active() || held) return;
  shootLater(b, b.hear(h));
  trimLater();
};
lookbackHooks.recording = (r) => {
  held = r;
  if (r) for (const b of kept.values()) b.drop();
  else emptyAll();
  publish();
};
tapBrowser({
  ready: (tab, send, crew) => (active() && !crew ? keepTab(tab, send) : undefined),
  console: (l) => { const b = kept.get(l.tab); if (b && !held) { b.line(l); trimLater(); } },
  requests: (tab, rows) => {
    const b = kept.get(tab);
    if (!b || held) return;
    for (const r of b.request(rows)) void postedBody(tab, b.send, r.id).then((raw) => { if (kept.get(tab) === b) b.body(r.id, raw); });
    trimLater();
  },
  navigated: (tab, how, to) => {
    const b = kept.get(tab);
    if (!b || held) return;
    shootLater(b, b.hear({ step: { kind: "navigate", to, how, at: 0, url: tabNowOf(tab)?.url ?? to }, when: Date.now() }));
    trimLater();
  },
  closed: (tab) => { const b = kept.get(tab); kept.delete(tab); b?.drop(); },
});

// ---- what the routes call ----

export const lookbackNow = (): BrowserLookback | undefined => (on ? { since, ...(paused ? { paused: true as const } : {}), ...(held ? { held: true as const } : {}) } : undefined);

// Turn it on or off (kept in the settings), or pause it for now. Off or paused, what it had is dropped at once.
export async function setLookbackMode(o: { on?: unknown; paused?: unknown }): Promise<BrowserLookback | undefined> {
  if (o.on !== undefined) {
    const want = o.on === true;
    if (want !== browserLookbackOn()) setBrowserLookback(want);
    if (want && !on) { on = true; paused = false; await keepAll(); }
    else if (!want && on) { on = false; paused = false; await dropAll(); }
  }
  if (o.paused !== undefined && on) {
    const want = o.paused === true;
    if (want && !paused) { paused = true; await dropAll(); }
    else if (!want && paused) { paused = false; await keepAll(); }
  }
  publish();
  return lookbackNow();
}

// "Report what just happened": the tab's last five minutes saved as a report, as stopping a
// recording saves one, and then (once it's saved) everything starts again, empty.
export async function reportLookback(tabId: unknown, form: ReportForm & { wrong?: unknown } = {}): Promise<BugReportSummary | null> {
  if (!on || paused) throw refuse(409, "The last five minutes aren't being kept: turn that on first.");
  if (held) throw refuse(409, "A recording is under way: stop it to save what it has.");
  const b = typeof tabId === "string" ? kept.get(tabId) : undefined;
  if (!b) throw refuse(409, "That tab isn't being kept: only your own tabs are, and it may have closed.");
  roomForReport();
  const { tab, viewport, userAgent } = await tabDriver(b.tab);
  // A picture still waiting is taken now.
  if (b.pending) {
    const { kept: k, timer } = b.pending;
    clearTimeout(timer);
    b.pending = undefined;
    const data = await picture(b.send, b.masked());
    if (data && b.steps.includes(k) && pictured(k.step)) k.shot = data;
  }
  const wrong = form.wrong === true || typeof form.wrong === "string" ? { text: noteText(form.wrong === true ? "" : form.wrong) } : undefined;
  const g = b.gathered(Date.now(), wrong);
  if (!g.steps.length && !g.console.length && !g.requests.length) throw refuse(409, "Nothing has happened on this tab in the last five minutes.");
  // Saved, everything starts again, empty. Not saved (the disk is full, say), the buffer is kept as
  // it was, so the same five minutes can be tried again.
  let saved: BugReportSummary | null;
  try {
    saved = await saveGathered({ ...g, send: b.send, viewport, scheme: tab.emulation?.scheme ?? "auto", userAgent }, form);
  } finally {
    g.secrets.length = 0;
  }
  emptyAll();
  publish();
  return saved;
}

// Memory held now, for the panel's measure and the tests.
export function lookbackSize(): { tabs: number; steps: number; shots: number; shotBytes: number; lines: number; requests: number; secrets: number } {
  const all = [...kept.values()];
  return {
    tabs: all.length, steps: all.reduce((n, b) => n + b.steps.length, 0), shots: all.reduce((n, b) => n + b.steps.filter((k) => k.shot).length, 0),
    shotBytes: all.reduce((n, b) => n + b.shotBytes(), 0), lines: all.reduce((n, b) => n + b.console.length, 0),
    requests: all.reduce((n, b) => n + b.requests.size, 0), secrets: all.reduce((n, b) => n + b.heldSecrets(), 0),
  };
}
export const keptTab = (tab: string) => kept.get(tab);

// When the server stops, or for a test: everything dropped (the setting stays as it is).
export function dropLookback(): void {
  if (trimmer) { clearTimeout(trimmer); trimmer = null; }
  for (const b of kept.values()) b.drop();
  kept.clear();
}
publish();
