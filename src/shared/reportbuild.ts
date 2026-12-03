// Building a bug report from what a recorder gathered: the steps as a list, what mustn't be kept
// masked, credentials redacted, times counted from the start. It needs no Chrome and nothing of
// the server's, so it's the same code wherever a report is made: the in-app browser's recorder
// (services/browser/recorder.service.ts), the recorder extension a teammate runs in their own
// Chrome (extension/recorder, which is built from this file), and the import of a report that
// arrives from outside (services/browser/reportimport.service.ts), which is put through it again.
//
// The format is ./bugreport.ts. Nothing here may import what a browser can't run.

import { BUG_REPORT_VERSION, type BugReport, type ReportConsoleLine, type ReportRequest, type ReportStep, type StepLocator } from "./bugreport.js";
import type { BrowserConsoleLine, BrowserRequest } from "./browser.js";
import { redact } from "../utils/redact.js";
import { clip, flatTrim } from "../utils/text.js";

export const MAX_STEPS = 400;
export const MAX_TEXT = 5000;
export const MAX_BODY = 16_000;
const MAX_CONSOLE = 200, MAX_NETWORK = 300;
export const MASKED = "[masked]";

// ---- steps ----

// A step as it arrives, before it has a number or a picture.
type Distribute<T> = T extends unknown ? Omit<T, "n" | "shot"> : never;
export type NewStep = Distribute<ReportStep>;

const sameTarget = (a?: StepLocator, b?: StepLocator) => a?.css === b?.css;

// Add a step to the list. Typing in one field is one step however many keys it took (it holds what
// the field ended with), and so is scrolling one thing, or choosing again in one select. Answers
// the step as kept, or nothing once the list is full.
export const continues = (last: ReportStep | NewStep | undefined, s: NewStep): boolean =>
  !!last && last.kind === s.kind && last.url === s.url && (s.kind === "type" || s.kind === "scroll" || s.kind === "select") && sameTarget((last as { target?: StepLocator }).target, s.target);
export function addStep(steps: ReportStep[], s: NewStep, max = MAX_STEPS): ReportStep | null {
  const last = steps.at(-1);
  if (last && continues(last, s)) {
    const kept = { ...s, n: last.n, ...(last.shot ? { shot: last.shot } : {}) } as ReportStep;
    steps[steps.length - 1] = kept;
    return kept;
  }
  if (steps.length >= max) return null;
  const kept = { ...s, n: steps.length + 1 } as ReportStep;
  steps.push(kept);
  return kept;
}

// ---- masking ----

const SENSITIVE_KEY = /pass(word|wd)?|secret|token|api[-_]?key|authorization|credential|card[-_ ]?(num|number)|cvv|cvc|ssn|otp/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whatever was typed into a masked field, taken out of a text wherever it shows up (as typed, as a
// form posts it, as JSON writes it): a password is posted to the server in a request this report keeps.
export function scrubber(secrets: Iterable<string>): (text: string) => string {
  const forms = new Set<string>();
  for (const s of secrets) {
    if (s.length < 4) continue; // (shorter, and it would take ordinary words with it)
    forms.add(s); forms.add(encodeURIComponent(s)); forms.add(encodeURIComponent(s).replace(/%20/g, "+")); forms.add(JSON.stringify(s).slice(1, -1));
  }
  if (!forms.size) return (t) => t;
  const re = new RegExp([...forms].sort((a, b) => b.length - a.length).map(escapeRe).join("|"), "g");
  return (t) => (t ? t.replace(re, MASKED) : t);
}

// An address with the values of parameters named like credentials masked.
export function maskUrl(url: string): string {
  const q = url.indexOf("?");
  if (q < 0) return url;
  const hash = url.indexOf("#", q);
  const query = url.slice(q + 1, hash < 0 ? undefined : hash);
  const masked = query.split("&").map((pair) => { const [k, ...v] = pair.split("="); return v.length && SENSITIVE_KEY.test(decodeSafe(k)) ? `${k}=${MASKED}` : pair; }).join("&");
  return url.slice(0, q + 1) + masked + (hash < 0 ? "" : url.slice(hash));
}
const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// A request's or answer's body with the values of fields named like credentials masked: JSON, or a posted form.
export function maskBody(body: string): string {
  const t = body.trim();
  if (/^[[{]/.test(t)) {
    try {
      const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk)
        : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE_KEY.test(k) && (typeof x === "string" || typeof x === "number") ? MASKED : walk(x)]))
        : v;
      return JSON.stringify(walk(JSON.parse(t)));
    } catch { /* not JSON after all */ }
  }
  if (/^[^=&\s]+=[^&\s]*(?:&[^=&\s]+=[^&\s]*)*$/.test(t)) return maskUrl(`?${t}`).slice(1);
  return body;
}

// Masking as a report does it, in one place: what was typed into masked fields taken out, then
// whatever redaction knows as a credential, then cut short. A recording does this when it saves;
// the last five minutes' buffer (lookback.service.ts) as each thing arrives, so it never holds a
// secret, and then again when it saves, which changes nothing that was already masked.
export function masker(secrets: Iterable<string>) {
  const scrub = scrubber(secrets);
  const text = (s: string, max = MAX_TEXT) => redact(scrub(s)).slice(0, max);
  const url = (u: string) => text(maskUrl(u), 2000);
  const locator = (l: StepLocator): StepLocator => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, text(String(v), 600)])) as StepLocator;
  const body = (b: string | undefined) => (b ? clip(text(maskBody(b), MAX_BODY * 2), MAX_BODY) : undefined);
  function step<S extends ReportStep | NewStep>(s: S): S {
    const base = { ...s, url: url(s.url), ...("target" in s && s.target ? { target: locator(s.target) } : {}) } as S & ReportStep;
    if (base.kind === "navigate") return { ...base, to: url(base.to) };
    if (base.kind === "type") return base.masked ? { ...base, text: "" } : { ...base, text: text(base.text) };
    if (base.kind === "select") return { ...base, value: text(base.value, 500), ...(base.option ? { option: text(base.option, 120) } : {}) };
    if (base.kind === "note") return { ...base, text: text(base.text, 2000) };
    return base;
  }
  return { text, url, locator, body, step };
}

// ---- the report ----

export type RecordedRequest = BrowserRequest & { requestBody?: string; responseBody?: string };
// What a recording gathered, as the recorder hands it over. secrets: what was typed into masked
// fields, kept only in memory and only to take it out of everything else here.
export type Recorded = {
  started: number; ended: number;
  start: { url: string; title: string }; end: { url: string; title: string };
  viewport: { width: number; height: number; scale: number }; scheme: BugReport["scheme"]; userAgent: string;
  steps: ReportStep[]; cut?: boolean; endShot?: string;
  console: BrowserConsoleLine[]; requests: RecordedRequest[]; secrets: string[];
};

const hostAndPath = (url: string) => { try { const u = new URL(url); return `${u.host}${u.pathname === "/" ? "" : u.pathname}`; } catch { return url; } };

// The report that's saved: everything masked and redacted, times counted from the start.
export function buildReport(r: Recorded, form: { id: string; title?: string; expected?: string; actual?: string }): BugReport {
  const { text: tidy, url, body, step } = masker(r.secrets);
  const steps = r.steps.map(step);
  const rel = (at: number) => Math.max(0, Math.round(at - r.started));
  const lines: ReportConsoleLine[] = r.console.filter((l) => l.kind !== "input" && l.kind !== "result" && l.at >= r.started).slice(-MAX_CONSOLE)
    .map((l) => ({ at: rel(l.at), level: l.level, text: tidy(l.text), ...(l.source ? { source: url(l.source) } : {}), ...(l.stack ? { stack: tidy(l.stack, 4000) } : {}), ...(l.kind === "exception" ? { exception: true as const } : {}) }));
  const network: ReportRequest[] = r.requests.filter((q) => q.at >= r.started).slice(-MAX_NETWORK).map((q) => {
    const reqBody = body(q.requestBody), resBody = body(q.responseBody);
    return { at: rel(q.at), method: q.method, url: url(q.url), type: q.type,
      ...(q.status !== undefined ? { status: q.status } : {}), ...(q.statusText ? { statusText: q.statusText } : {}), ...(q.error ? { error: tidy(q.error, 300) } : {}),
      ...(q.ms !== undefined ? { ms: q.ms } : {}), ...(q.size !== undefined ? { size: q.size } : {}), ...(q.mimeType ? { mimeType: q.mimeType } : {}),
      ...(reqBody ? { requestBody: reqBody } : {}), ...(resBody ? { responseBody: resBody } : {}) };
  });
  const actual = clip(tidy(form.actual ?? ""), 2000), expected = clip(tidy(form.expected ?? ""), 2000);
  const title = flatTrim(tidy(form.title ?? ""), 120) || flatTrim(actual.split("\n")[0], 80) || `Bug on ${hostAndPath(url(r.end.url || r.start.url))}`;
  return {
    version: BUG_REPORT_VERSION, id: form.id, title, created: new Date(r.started).toISOString(), duration: Math.max(0, Math.round(r.ended - r.started)),
    start: { url: url(r.start.url), title: tidy(r.start.title, 200) }, end: { url: url(r.end.url), title: tidy(r.end.title, 200) },
    viewport: { ...r.viewport }, scheme: r.scheme, userAgent: r.userAgent.slice(0, 300),
    ...(expected ? { expected } : {}), ...(actual ? { actual } : {}),
    steps, ...(r.cut ? { cut: true as const } : {}), console: lines, network, ...(r.endShot ? { endShot: r.endShot } : {}),
  };
}


// ---- what the page's recorder says ----

// What sort of field something is, as the page describes it (fieldOf in locators.service.ts).
export type FieldInfo = { tag: string; type: string; auto: string; name: string; editable: boolean };

// Is it a field whose contents are never kept or typed by anyone but the user: a password, a
// one-time code, a card's details? Answers what to call it, or null.
export function sensitiveField(f: FieldInfo | null): string | null {
  if (!f) return null;
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (s(f.type) === "password" || /(^|\s)(current-password|new-password|one-time-code)\b/.test(s(f.auto))) return "a password field";
  if (/(^|\s)cc-/.test(s(f.auto)) || /\b(card.?num|cc.?num|cvv|cvc|card.?code|security.?code)/i.test(s(f.name).replace(/[-_]/g, " ").replace(/\s+/g, " "))) return "a card details field";
  return null;
}

// What a page said a locator is, kept only if it has the right shape (the page isn't trusted).
export function tidyLocator(v: unknown): StepLocator | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const s = (k: string, max: number) => (typeof o[k] === "string" && o[k] ? String(o[k]).slice(0, max) : undefined);
  const css = s("css", 600), tag = s("tag", 40);
  if (!css || !tag) return undefined;
  const out: StepLocator = { tag, css };
  for (const k of ["testId", "role", "name", "label", "placeholder", "text"] as const) { const x = s(k, 120); if (x) out[k] = x; }
  return out;
}

export const MAX_MESSAGE = 30_000;
const web = (url: unknown) => typeof url === "string" && /^(https?|file):/i.test(url);

// One message from the page's recorder (RECORDER_SCRIPT), as the step it stands for. The page
// isn't trusted: only what has the right shape is kept. here: the page's address as the browser
// knows it, for a message that doesn't say. when: the time it happened in the page if that's near
// now (the same clock), so a request a click set off comes after the click. secret: what a masked
// field holds, with the css of the field, for the recorder to keep in memory only and take out
// of everything else once it stops. ear: when given, only a message tagged with it is heard (the
// in-app recorder tags its script with the setting-up of the page it belongs to).
export function heardStep(payload: string, here: string, now = Date.now(), ear?: string): { step: NewStep; when: number; secret?: { css: string; text: string } } | null {
  if (typeof payload !== "string" || payload.length > MAX_MESSAGE) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(payload); } catch { return null; }
  if (!m || typeof m !== "object" || (ear !== undefined && m.g !== ear)) return null;
  const url = web(m.url) ? String(m.url).slice(0, 2000) : here;
  const target = tidyLocator(m.target);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : 0);
  const when = typeof m.t === "number" && Math.abs(m.t - now) < 5000 ? m.t : now;
  if (m.kind === "click" && target) return { when, step: { kind: "click", target, x: num(m.x), y: num(m.y), at: 0, url } };
  if (m.kind === "type" && target && typeof m.text === "string") {
    if (sensitiveField(m.field && typeof m.field === "object" ? (m.field as FieldInfo) : null)) return { when, step: { kind: "type", target, text: "", masked: true, at: 0, url }, secret: { css: target.css, text: m.text } };
    return { when, step: { kind: "type", target, text: m.text.slice(0, MAX_TEXT), at: 0, url } };
  }
  if (m.kind === "select" && target && typeof m.value === "string") return { when, step: { kind: "select", target, value: m.value.slice(0, 500), ...(typeof m.option === "string" && m.option ? { option: m.option.slice(0, 120) } : {}), at: 0, url } };
  if (m.kind === "key" && typeof m.key === "string" && m.key.length <= 20) {
    const modifiers = (Array.isArray(m.modifiers) ? m.modifiers : []).filter((x): x is string => ["alt", "ctrl", "meta", "shift"].includes(x as string));
    return { when, step: { kind: "key", key: m.key, code: typeof m.code === "string" ? m.code.slice(0, 20) : "", modifiers, ...(target ? { target } : {}), at: 0, url } };
  }
  if (m.kind === "scroll") return { when, step: { kind: "scroll", x: num(m.x), y: num(m.y), ...(target ? { target } : {}), at: 0, url } };
  return null;
}
