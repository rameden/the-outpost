// A bug report's own logic, none of it needing Chrome: turning what the recorder heard into a
// list of steps, masking what mustn't be kept, and what a finished report is turned into (its
// text for the crew, a ticket's draft, a Playwright test).
//
// Recording itself is recorder.service.ts; replaying one is replay.service.ts; where they're kept
// is stores/bugreports.store.ts. The format is src/shared/bugreport.ts.

import { BUG_REPORT_VERSION, isFailed, stepLine, type BugReport, type BugTicketDraft, type ReportConsoleLine, type ReportRequest, type ReportStep, type StepLocator } from "../../shared/bugreport.js";
import type { BrowserConsoleLine, BrowserRequest } from "../../shared/browser.js";
import { date } from "../../shared/dates.js";
import { redact } from "../../utils/redact.js";
import { clip, flatTrim } from "../../utils/helpers.js";
import { playwrightLocator } from "./locators.service.js";
export { stepLine } from "../../shared/bugreport.js";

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

// ---- what went wrong ----

// The step that had just been done when something happened `at` ms in.
export const stepBefore = (report: BugReport, at: number): number => report.steps.filter((s) => s.at <= at && s.kind !== "note").at(-1)?.n ?? 0;
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };
const answer = (r: ReportRequest) => (r.status ? `${r.status}${r.statusText ? ` ${r.statusText}` : ""}` : r.error || "no answer");
export const requestLine = (r: ReportRequest) => `${r.method} ${pathOf(r.url)} → ${answer(r)}`;

// What the recording caught going wrong: requests that failed and errors in the console, oldest
// first, and the step you marked. (A favicon nobody has is left out: it isn't the bug.)
export function failuresOf(report: BugReport): { requests: ReportRequest[]; errors: ReportConsoleLine[]; wrong?: Extract<ReportStep, { kind: "note" }> } {
  const requests = report.network.filter((r) => isFailed(r) && !/\/favicon\.ico(\?|$)/.test(r.url));
  // (Chrome logs a line for each failed request: the request itself says more.)
  const errors = report.console.filter((l) => l.level === "error" && !/^Failed to load resource:/.test(l.text));
  const wrong = report.steps.find((s): s is Extract<ReportStep, { kind: "note" }> => s.kind === "note" && !!s.wrong);
  return { requests, errors, ...(wrong ? { wrong } : {}) };
}

// ---- for the crew ----

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

// The report as text: what the crew's bug_report tool reads. Everything in it came from a page and
// from the user's notes: the tool marks it as data.
export function reportText(report: BugReport): string {
  const f = failuresOf(report);
  const out = [
    `Bug report ${report.id}: ${report.title}`,
    `Recorded ${report.created} starting at ${report.start.url}, ending at ${report.end.url}. Viewport ${report.viewport.width}×${report.viewport.height}${report.scheme !== "auto" ? `, ${report.scheme} scheme` : ""}. ${report.steps.length} steps over ${seconds(report.duration)}${report.cut ? " (cut short: it ran past the most steps a report holds)" : ""}.`,
    report.actual ? `What happened: ${report.actual}` : "", report.expected ? `What was expected: ${report.expected}` : "",
    "", "Steps:", ...report.steps.map((s) => `${s.n}. [${seconds(s.at)}] ${stepLine(s)}${s.kind !== "navigate" && s.kind !== "note" ? `  (on ${pathOf(s.url)})` : ""}`),
  ];
  if (f.requests.length) {
    out.push("", `Requests that failed (${f.requests.length}):`);
    for (const r of f.requests.slice(0, 20)) {
      out.push(`- after step ${stepBefore(report, r.at)}: ${requestLine(r)} (${r.type})`);
      if (r.requestBody) out.push(`  sent: ${flatTrim(r.requestBody, 600)}`);
      if (r.responseBody) out.push(`  answered: ${flatTrim(r.responseBody, 1200)}`);
    }
  }
  if (f.errors.length) {
    out.push("", `Console errors (${f.errors.length}):`);
    for (const l of f.errors.slice(0, 20)) out.push(`- after step ${stepBefore(report, l.at)}: ${flatTrim(l.text, 600)}${l.source ? ` (${l.source})` : ""}${l.stack ? `\n  ${l.stack.split("\n").slice(0, 3).join("\n  ")}` : ""}`);
  }
  if (!f.requests.length && !f.errors.length) out.push("", "No request failed and nothing was logged as an error while recording.");
  return out.filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

// ---- a ticket's draft ----

const fence = (s: string) => `\`\`\`\n${s.replace(/```/g, "ʼʼʼ")}\n\`\`\``;

// A ticket drafted from a report, from the report alone (no model is asked): a title, the steps to
// reproduce, expected and actual from your notes, and the failing request or console error called
// out. Nothing is filed: the ticket's form opens with it for you to change and save.
export function ticketDraftOf(report: BugReport): BugTicketDraft {
  const f = failuresOf(report);
  const first = f.requests[0], err = f.errors[0];
  const steps = report.steps.filter((s) => s.kind !== "note" && s.kind !== "scroll");
  const called = first ? `\`${requestLine(first)}\`` : err ? `the console error “${flatTrim(err.text, 100)}”` : "";
  const title = report.title.startsWith("Bug on ") && called
    ? flatTrim(`Fix ${first ? `${requestLine(first)}` : flatTrim(err!.text, 80)} on ${hostAndPath(report.end.url)}`, 120)
    : report.title;
  const actual = [report.actual, f.wrong ? `Marked while recording, after step ${stepBefore(report, f.wrong.at)}: ${f.wrong.text || "this is where it went wrong."}` : ""].filter(Boolean).join("\n\n");
  const failed: string[] = [];
  for (const r of f.requests.slice(0, 5)) {
    failed.push(`- \`${requestLine(r)}\` after step ${stepBefore(report, r.at)}` + (r.requestBody ? `\n\n  Sent:\n\n${fence(clip(r.requestBody, 800))}` : "") + (r.responseBody ? `\n\n  Answered:\n\n${fence(clip(r.responseBody, 1200))}` : ""));
  }
  for (const l of f.errors.slice(0, 5)) failed.push(`- Console error after step ${stepBefore(report, l.at)}: ${flatTrim(l.text, 400)}${l.source ? ` (\`${l.source}\`)` : ""}`);
  const notes = report.steps.filter((s) => s.kind === "note" && !s.wrong).map((s) => `- After step ${stepBefore(report, s.at)}: ${(s as { text: string }).text}`);
  const description = [
    `Bug report \`${report.id}\`, recorded ${date(report.created)} in the Browser panel. It can be read with \`bug_report\` and replayed with \`bug_report_replay\`.`,
    `## Steps to reproduce\n${steps.map((s, i) => `${i + 1}. ${stepLine(s)}`).join("\n") || "_Nothing was done on the page while recording._"}`,
    `## Expected\n${report.expected || "_Not said in the report._"}`,
    `## Actual\n${actual || "_Not said in the report._"}`,
    failed.length ? `## What failed\n${failed.join("\n")}` : "",
    notes.length ? `## Notes from the recording\n${notes.join("\n")}` : "",
    `## Where\n${report.start.url}, at ${report.viewport.width}×${report.viewport.height}${report.scheme !== "auto" ? ` (${report.scheme})` : ""}.`,
  ].filter(Boolean).join("\n\n");
  const criteria = [
    called ? `Following the steps no longer ends in ${first ? requestLine(first) : "the console error"}` : "Following the steps to reproduce no longer shows the bug",
    ...(report.expected ? [flatTrim(report.expected, 280)] : []),
    "A test covers the steps, so it can't come back unnoticed",
  ];
  return { title, criteria, description, labels: ["bug"], priority: "medium", from: { kind: "report", id: report.id, title: report.title } };
}

// ---- a Playwright test ----

const KEY_MODS: Record<string, string> = { alt: "Alt", ctrl: "Control", meta: "Meta", shift: "Shift" };
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[^/]*\.localhost|[^/]*\.test)(:\d+)?(\/|$)/i;

// A Playwright test that follows the report's steps and then expects what the recording caught
// going wrong not to happen: it fails while the bug is there and passes once it's fixed. Only the
// text of a test: where it goes (the project's own Playwright setup, or on its own) is for whoever
// writes it to the project. A local page's origin comes from BASE_URL, so it runs wherever the app does.
export function playwrightSpec(report: BugReport): string {
  const f = failuresOf(report);
  const q = (s: string) => JSON.stringify(s);
  let origin = "";
  try { const u = new URL(report.start.url); if (LOCAL.test(report.start.url)) origin = u.origin; } catch { /* not an address */ }
  const address = (url: string) => (origin && url.startsWith(origin) ? `BASE + ${q(url.slice(origin.length) || "/")}` : q(url));
  const lines: string[] = [];
  let secrets = 0;
  for (const s of report.steps) {
    lines.push(`  // ${s.n}. ${stepLine(s).replace(/\s+/g, " ")}`);
    if (s.kind === "navigate") lines.push(s.how === "reload" ? "  await page.reload();" : `  await page.goto(${address(s.to)});`);
    else if (s.kind === "click") lines.push(`  await ${playwrightLocator(s.target)}.click();`);
    else if (s.kind === "type") lines.push(s.masked
      ? `  await ${playwrightLocator(s.target)}.fill(process.env.BUG_REPORT_SECRET_${++secrets} ?? ""); // masked in the report: set it in the environment`
      : `  await ${playwrightLocator(s.target)}.fill(${q(s.text)});`);
    else if (s.kind === "select") lines.push(`  await ${playwrightLocator(s.target)}.selectOption(${q(s.value)});`);
    else if (s.kind === "key") {
      const key = [...s.modifiers.map((m) => KEY_MODS[m] ?? m), s.key === " " ? "Space" : s.key].join("+");
      lines.push(s.target ? `  await ${playwrightLocator(s.target)}.press(${q(key)});` : `  await page.keyboard.press(${q(key)});`);
    } else if (s.kind === "scroll") lines.push(s.target
      ? `  await ${playwrightLocator(s.target)}.evaluate((e, [x, y]) => e.scrollTo(x, y), [${s.x}, ${s.y}]);`
      : `  await page.evaluate(([x, y]) => window.scrollTo(x, y), [${s.x}, ${s.y}]);`);
  }
  const expects: string[] = [];
  // (Without the status's words: HTTP/2 has none, so they'd differ from one server to the next.)
  const bare = (r: ReportRequest) => `${r.method} ${pathOf(r.url)} → ${r.status || r.error || "no answer"}`;
  for (const line of [...new Set(f.requests.map(bare))].slice(0, 5)) expects.push(`  expect(failed, "a request the recording saw fail").not.toContain(${q(line)});`);
  for (const text of [...new Set(f.errors.map((l) => flatTrim(l.text, 160).replace(/…$/, "")))].slice(0, 5)) expects.push(`  expect(errors.join("\\n"), "an error the recording saw in the console").not.toContain(${q(text)});`);
  if (!expects.length) expects.push(`  // The recording caught no failing request and no console error: say here what should be true instead.`, report.expected ? `  // Expected: ${report.expected.replace(/\s+/g, " ")}` : "", `  expect(errors, "console errors").toEqual([]);`);
  const comment = (label: string, s?: string) => (s ? `// ${label}: ${s.replace(/\s+/g, " ")}\n` : "");
  return `import { test, expect } from "@playwright/test";

// Reproduces bug report ${report.id}: ${report.title.replace(/\s+/g, " ")}
${comment("Expected", report.expected)}${comment("Actual", report.actual)}// It fails while the bug is there and passes once it's fixed.
${origin ? `const BASE = process.env.BASE_URL ?? ${q(origin)};\n` : ""}
test(${q(report.title)}, async ({ page }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const path = (url: string) => { const u = new URL(url); return u.pathname + u.search; };
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400) failed.push(\`\${r.request().method()} \${path(r.url())} → \${r.status()}\`); });
  page.on("requestfailed", (r) => failed.push(\`\${r.method()} \${path(r.url())} → \${r.failure()?.errorText ?? "no answer"}\`));
  await page.setViewportSize({ width: ${report.viewport.width}, height: ${report.viewport.height} });

${lines.join("\n")}

  await page.waitForLoadState("networkidle");
${expects.filter(Boolean).join("\n")}
});
`;
}
