// Tells the camp when the page itself breaks (a render crash, an uncaught error, a promise nobody
// caught), so the problem is in its records and not only in this browser's console. It must never
// make things worse: it never throws, never loops, and sends little (the same message once a
// minute, ten a minute in all, text capped). The camp answers 204; a failed send is ignored.

import { TOKEN } from "./api.service.ts";

export type ErrorSource = "render" | "window" | "promise";

const MESSAGE_MAX = 2000;
const STACK_MAX = 8000;
const WINDOW_MS = 60_000;
const PER_MINUTE = 10;
// What a browser raises as an error when nothing is broken: a layout it finished a frame late.
const NOTICES = [/^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/];

const seen = new Map<string, number>(); // message -> when it was last sent
let sent: number[] = []; // when each recent report went
let reporting = false;
let view: (() => string | undefined) | undefined;

// The app says which view is open, so a report can name it.
export function setErrorView(get: () => string | undefined) { view = get; }

// Forget what was sent (tests).
export function resetReporter() { seen.clear(); sent = []; reporting = false; view = undefined; }

export function reportError(error: unknown, source: ErrorSource) {
  if (reporting) return; // an error from inside the reporter is dropped, not reported
  reporting = true;
  try {
    const e = error as { message?: unknown; stack?: unknown } | null | undefined;
    const message = String(e && typeof e === "object" && "message" in e ? e.message : error ?? "Unknown error").slice(0, MESSAGE_MAX);
    const stack = e && typeof e === "object" && typeof e.stack === "string" ? e.stack.slice(0, STACK_MAX) : undefined;
    if (stack?.split("\n").slice(0, 3).some((l) => /report-error\.ts/.test(l))) return; // thrown inside the reporter
    if (NOTICES.some((re) => re.test(message))) return; // not an error: it would only bury the real ones
    const now = Date.now();
    for (const [k, t] of seen) if (now - t >= WINDOW_MS) seen.delete(k);
    sent = sent.filter((t) => now - t < WINDOW_MS);
    if (seen.has(message) || sent.length >= PER_MINUTE) return;
    seen.set(message, now);
    sent.push(now);
    let v: string | undefined;
    try { v = view?.(); } catch { /* no view name */ }
    const body = { message, ...(stack ? { stack } : {}), source, ...(v ? { view: v } : {}) };
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "x-camp-token": TOKEN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch { /* never throw */ }
  finally { reporting = false; }
}

// Once, as the page starts: errors nothing else caught.
let installed = false;
export function installErrorReporting() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (ev) => reportError(ev.error ?? ev.message, "window"));
  window.addEventListener("unhandledrejection", (ev) => reportError(ev.reason, "promise"));
}
