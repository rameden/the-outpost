// What the recorder extension gathers while it records, and the report made of it: the half of
// the extension that needs no browser, so node's tests run it (capture.test.ts).
//
// It is the in-app browser's recorder (src/services/browser/recorder.service.ts) with the Chrome
// taken out: the same messages from the same page script (RECORDER_SCRIPT) go through the same
// shape checks (heardStep), become steps the same way (addStep), and the report is built by the
// same code (buildReport), all of it imported from src/shared. What a password or card field
// holds is kept apart, never in a step, and is taken out of everything else when the report is
// built; which fields those are, and that they stay so, is the shared code's too (heardMasked).

import type { BrowserConsoleLine } from "../../../src/shared/browser.ts";
import type { BugReport, ReportStep } from "../../../src/shared/bugreport.ts";
import { addStep, buildReport, heardMasked, heardStep, noMaskedFields, secretsOf, worthBodies, type MaskedFields, type NewStep, type RecordedRequest } from "../../../src/shared/reportbuild.ts";

const MAX_LINES = 400, MAX_REQUESTS = 600, MAX_BODIES = 30, MAX_RAW_BODY = 64_000;
// A page that moves just after a click or Enter moved because of it: that isn't a step of its own.
const PAGE_MOVED_MS = 2500;

export type Capture = {
  started: number;
  start: { url: string; title: string };
  viewport: { width: number; height: number; scale: number };
  userAgent: string;
  steps: ReportStep[];
  cut: boolean;
  fields: MaskedFields; // the fields whose contents aren't kept, and what they held
  console: BrowserConsoleLine[];
  requests: RecordedRequest[];
  acted: number; // when the last click or key was
};

const web = (url: unknown): url is string => typeof url === "string" && /^https?:/i.test(url);

export function newCapture(at: { url: string; title: string; viewport: Capture["viewport"]; userAgent: string }, now: number): Capture {
  const c: Capture = { started: now, start: { url: at.url, title: at.title }, viewport: at.viewport, userAgent: at.userAgent, steps: [], cut: false, fields: noMaskedFields(), console: [], requests: [], acted: 0 };
  if (web(at.url)) keep(c, { kind: "navigate", to: at.url, how: "start", at: 0, url: at.url }, now);
  return c;
}

function keep(c: Capture, st: NewStep, when: number): ReportStep | null {
  const kept = addStep(c.steps, { ...st, at: Math.max(0, when - c.started) });
  if (!kept) c.cut = true;
  return kept;
}

// One message from the page's recorder. Answers the step it became (for its picture), or nothing.
export function hear(c: Capture, payload: unknown, here: string, now: number): ReportStep | null {
  const heard = typeof payload === "string" ? heardStep(payload, here, now) : null;
  if (!heard) return null;
  const got = heardMasked(heard, c.fields, now);
  if (got.step.kind === "click" || got.step.kind === "key") c.acted = now;
  return keep(c, got.step, got.when);
}

// Your own words, put in where you are now. wrong: "this is where it went wrong".
export function note(c: Capture, text: unknown, wrong: unknown, here: string, now: number): ReportStep | null {
  const said = String(text ?? "").replace(/\r\n/g, "\n").trim().slice(0, 2000);
  if (!said && wrong !== true) return null;
  return keep(c, { kind: "note", text: said, ...(wrong === true ? { wrong: true as const } : {}), at: 0, url: here }, now);
}

// The tab went to another page. One you sent it to is a step; one a click or a key took it to isn't.
export function navigated(c: Capture, to: string, now: number): ReportStep | null {
  if (!web(to) || now - c.acted < PAGE_MOVED_MS) return null;
  const last = c.steps.at(-1);
  if (last?.kind === "navigate" && last.to === to) return null;
  return keep(c, { kind: "navigate", to, how: "address", at: 0, url: to }, now);
}

const LEVELS = ["log", "info", "warn", "error", "debug"];
const failed = (r: { status?: number; error?: string }) => !!r.error || (r.status ?? 0) >= 400;

// What the page's own script saw (inpage.js): a console line or a request that finished. The page
// can say anything here, so only what has the right shape is kept, cut to length, and no more of
// either than a recording holds.
export function seen(c: Capture, payload: unknown, now: number): void {
  if (typeof payload !== "string" || payload.length > 200_000) return;
  let m: Record<string, unknown>;
  try { m = JSON.parse(payload); } catch { return; }
  if (!m || typeof m !== "object") return;
  const str = (k: string, max: number) => (typeof m[k] === "string" && m[k] ? (m[k] as string).slice(0, max) : undefined);
  const int = (k: string, hi: number) => (typeof m[k] === "number" && Number.isFinite(m[k]) && (m[k] as number) >= 0 && (m[k] as number) <= hi ? Math.round(m[k] as number) : undefined);
  if (m.k === "console" && LEVELS.includes(m.level as string) && typeof m.text === "string") {
    const source = str("source", 2000), stack = str("stack", 4000);
    c.console.push({ tab: "", at: now, level: m.level as "log", text: m.text.slice(0, 5000), ...(source ? { source } : {}), ...(stack ? { stack } : {}), ...(m.exception === true ? { kind: "exception" as const } : {}) });
    if (c.console.length > MAX_LINES) c.console.shift();
  } else if (m.k === "request" && typeof m.method === "string" && /^[A-Za-z]{1,16}$/.test(m.method) && web(m.url) && typeof m.type === "string") {
    // When it was sent, by the page's clock (the same one), if that's believable.
    const at = typeof m.at === "number" && m.at >= c.started - 60_000 && m.at <= now + 1000 ? m.at : now;
    const status = int("status", 999), ms = int("ms", 86_400_000), size = int("size", 1e12);
    const statusText = str("statusText", 100), error = str("error", 300), mimeType = str("mimeType", 100);
    const r: RecordedRequest = { tab: "", id: String(c.requests.length + 1), done: true, at, method: m.method.toUpperCase(), url: m.url.slice(0, 2000), type: m.type.slice(0, 40),
      ...(status ? { status } : {}), ...(statusText ? { statusText } : {}), ...(error ? { error } : {}), ...(ms !== undefined ? { ms } : {}), ...(size !== undefined ? { size } : {}), ...(mimeType ? { mimeType } : {}) };
    // Bodies as the in-app recorder keeps them: what a failed request sent and was answered, and
    // what the page's own API calls sent. No more than MAX_BODIES requests keep theirs: what failed
    // first, then the newest.
    const api = (r.type === "XHR" || r.type === "Fetch") && r.method !== "GET";
    if (failed(r) || api) {
      const sent = str("requestBody", MAX_RAW_BODY), answered = failed(r) ? str("responseBody", MAX_RAW_BODY) : undefined;
      if (sent) r.requestBody = sent;
      if (answered) r.responseBody = answered;
    }
    c.requests.push(r);
    if (c.requests.length > MAX_REQUESTS) c.requests.shift();
    const holding = c.requests.filter((q) => q.requestBody || q.responseBody);
    if (holding.length > MAX_BODIES) {
      const worth = worthBodies(holding, MAX_BODIES);
      for (const q of holding) if (!worth.has(q)) { delete q.requestBody; delete q.responseBody; }
    }
  }
}

// The report: everything masked and redacted, by the code the outpost's own recorder uses.
export function finish(c: Capture, end: { url: string; title: string; at: number; shot?: boolean }, form: { id: string; title?: string; expected?: string; actual?: string }): BugReport {
  return buildReport({
    started: c.started, ended: end.at, start: c.start, end: { url: end.url || c.start.url, title: end.title },
    viewport: c.viewport, scheme: "auto", userAgent: c.userAgent, steps: c.steps, cut: c.cut, ...(end.shot ? { endShot: "end.jpg" } : {}),
    console: c.console, requests: c.requests, secrets: secretsOf(c.fields),
  }, form);
}

// An id in the shape a report's has. The outpost that takes the report in gives it one of its own.
export const newId = (random: (n: number) => Uint8Array) => `br-${[...random(8)].map((b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("")}`;

const INBOX = "/api/report-inbox";
// An upload link, as the outpost's owner made it: the address of the outpost's inbox, with the
// link's token after the #. Answers where to post and the token, or says what's wrong with it.
export function readLink(link: unknown): { url: string; origin: string; token: string } {
  let u: URL;
  try { u = new URL(String(link ?? "").trim()); } catch { throw new Error("That isn't an upload link: paste the whole link you were sent."); }
  const token = u.hash.slice(1);
  if (!/^https?:$/.test(u.protocol) || u.pathname !== INBOX || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new Error("That isn't an upload link: paste the whole link you were sent.");
  return { url: u.origin + INBOX, origin: u.origin, token };
}

// A send that waits for your leave to reach the link's address (the browser asks, and may close
// the popup to do it). It waits a couple of minutes, no longer: leave given later, for something
// else, sends nothing.
export type PendingSend = { form: { title?: string; expected?: string; actual?: string }; link: string; origin: string; at: number };
export const PENDING_SEND_MS = 2 * 60_000;
// The send that leave for these origins ("https://mae.example.com/*") lets go, if one is waiting on it.
export function waitingSend(pending: PendingSend | undefined, origins: unknown, now: number): PendingSend | null {
  if (!pending || now - pending.at > PENDING_SEND_MS || !Array.isArray(origins)) return null;
  return origins.includes(`${pending.origin}/*`) ? pending : null;
}

// What to tell the person when the upload was refused. An outpost reached from outside sits behind
// its relay, and the relay has a door of its own in front of every path, this one included: a
// Google sign-in (it answers 401 marked X-Outpost-Relay) or a password (401 with WWW-Authenticate).
// Neither answer came from the outpost, so the link has not been used and is still good. `door` is
// the address to sign in at, when signing in there in this browser is what lets the upload through.
export class Refused extends Error {
  door?: string;
  constructor(message: string, door?: string) { super(message); this.door = door; }
}
export function refused(origin: string, status: number, header: (name: string) => string | null, said: string): Refused {
  let host = origin;
  try { host = new URL(origin).host; } catch { /* as given */ }
  if (status === 401 && header("x-outpost-relay")) return new Refused(`${host} asks for a sign-in at its door, so the report hasn't been sent and the link is still good. Open ${host} in this browser and sign in with the Google account that whoever sent the link added for you. The page you land on asks for a key: you don't need one, come back here and press Send again. Or save the report as a file and send that instead.`, origin);
  if (status === 401 && header("www-authenticate")) return new Refused(`${host} has a password at its door, which a report can't be sent through. Save the report as a file and send that instead.`);
  if (status === 401 && said === "Missing or wrong camp token") return new Refused("That link isn't waiting for a report any more. Ask for a new one.");
  return new Refused(said || `${host} answered ${status}.`);
}
