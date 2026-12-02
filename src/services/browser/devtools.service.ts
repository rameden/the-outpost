// The in-app browser's devtools: what a tab's Console and Network lists are made of, from Chrome's
// own DevTools-protocol events. Nothing here talks to Chrome or to a page; browser.service.ts
// hands each event to these and sends on what changed.
//
// Console: a console.* call (Runtime.consoleAPICalled), something Chrome itself logged
// (Log.entryAdded) and an uncaught error (Runtime.exceptionThrown) each become a line with its
// level, text, source ("url:line") and, for an error, its stack.
//
// Network: each tab keeps its last NETWORK_KEEP requests (Requests), from the moment one is sent
// until it's answered and done or fails, with the headers both ways and the timing Chrome gives,
// for a row's details. Rows go to the page without headers; the crew only ever get the failures
// (failures()), never a header.

import type { BrowserConsoleLine, BrowserRequest, BrowserRequestDetails } from "../../shared/browser.js";

export const NETWORK_KEEP = 300;
const TEXT_MAX = 10_000;
const POST_MAX = 64 * 1024;

// ---- the console ----

// A value as Chrome describes it (a RemoteObject), with a preview for an object or array.
export type Remote = {
  type?: string; subtype?: string; value?: unknown; unserializableValue?: string; description?: string; className?: string;
  preview?: { type?: string; subtype?: string; description?: string; overflow?: boolean; properties?: { name: string; type: string; value?: string; subtype?: string }[] };
};
type Frame = { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number };
type Trace = { callFrames?: Frame[] };

export const consoleLevel = (type: string): BrowserConsoleLine["level"] =>
  type === "warning" ? "warn" : type === "error" || type === "assert" ? "error" : type === "info" ? "info" : type === "debug" ? "debug" : "log";
export const logLevel = (level: string): BrowserConsoleLine["level"] =>
  level === "warning" ? "warn" : level === "error" ? "error" : level === "verbose" ? "debug" : "info";

// A value in words, as a console shows it. quote: a string is shown in quotes (what you ran gave a
// string), as it is in a preview; a string logged on its own is shown as it is.
export function describe(a: Remote, quote = false): string {
  if (a.type === "string") return quote ? JSON.stringify(a.value) : String(a.value ?? "");
  if (a.type === "undefined") return "undefined";
  if (a.unserializableValue !== undefined) return a.unserializableValue;
  if (a.value !== undefined && a.type !== "object") return String(a.value);
  if (a.subtype === "null") return "null";
  const p = a.preview;
  if (p && (p.subtype === "array" || (a.type === "object" && !a.subtype && (a.description === "Object" || a.className === "Object")))) {
    const items = (p.properties ?? []).map((q) => {
      const v = q.type === "string" ? JSON.stringify(q.value ?? "") : q.type === "object" && q.subtype === "null" ? "null" : q.value ?? q.type;
      return p.subtype === "array" ? v : `${q.name}: ${v}`;
    });
    if (p.overflow) items.push("…");
    return p.subtype === "array" ? `${a.description && a.description !== "Array" ? `${a.description} ` : ""}[${items.join(", ")}]` : `{${items.join(", ")}}`;
  }
  if (a.value !== undefined) return JSON.stringify(a.value);
  return a.description ?? a.type ?? "";
}

// console.log's arguments as one line, with %s %d %i %f %o %O filled in and %c's styles dropped.
export function consoleText(args: Remote[]): string {
  if (!args.length) return "";
  const [first, ...rest] = args;
  let head = describe(first);
  if (first.type === "string" && /%[sdifoOc%]/.test(head)) {
    head = head.replace(/%([sdifoOc%])/g, (m, f: string) => {
      if (f === "%") return "%";
      const v = rest.shift();
      if (!v) return m;
      if (f === "c") return "";
      if (f === "d" || f === "i") return v.type === "number" ? String(Math.trunc(Number(v.value))) : "NaN";
      if (f === "f") return v.type === "number" ? String(v.value) : "NaN";
      return describe(v);
    });
  }
  return [head, ...rest.map((v) => describe(v))].join(" ");
}

// Where a line came from: "url:line" (lines counted from 1), or just the url.
export function sourceOf(url?: string, line?: number): string | undefined {
  if (!url) return undefined;
  return typeof line === "number" && line >= 0 ? `${url}:${line + 1}` : url;
}
const frameSource = (f?: Frame) => (f ? sourceOf(f.url, f.lineNumber) : undefined);
// A stack as Chrome would print it, "    at fn (url:line:col)", one frame a line.
export const stackText = (trace?: Trace): string | undefined =>
  trace?.callFrames?.length ? trace.callFrames.slice(0, 30).map((f) => `    at ${f.functionName || "(anonymous)"} (${f.url || "<anonymous>"}:${(f.lineNumber ?? 0) + 1}:${(f.columnNumber ?? 0) + 1})`).join("\n") : undefined;

type Line = Omit<BrowserConsoleLine, "tab" | "at">;

// A console.* call.
export function apiLine(p: { type: string; args?: Remote[]; stackTrace?: Trace }): Line {
  const level = consoleLevel(p.type);
  const line: Line = { level, text: consoleText(p.args ?? []) };
  const source = frameSource(p.stackTrace?.callFrames?.[0]);
  if (source) line.source = source;
  // (console.error and console.trace carry where they were called from, as Chrome shows them.)
  if ((level === "error" || p.type === "trace") && p.stackTrace?.callFrames?.length) line.stack = stackText(p.stackTrace);
  return line;
}

// Something Chrome itself logged: a resource that failed to load, a violation, a deprecation.
export function logLine(entry: { level: string; text: string; url?: string; lineNumber?: number; stackTrace?: Trace }): Line {
  const line: Line = { level: logLevel(entry.level), text: entry.text };
  const source = sourceOf(entry.url, entry.lineNumber) ?? frameSource(entry.stackTrace?.callFrames?.[0]);
  if (source) line.source = source;
  return line;
}

export type ExceptionDetails = { text?: string; exception?: Remote; url?: string; lineNumber?: number; columnNumber?: number; stackTrace?: Trace };
// An uncaught error (or a rejected promise nobody handled): "Uncaught Error: boom", with its stack.
export function exceptionLine(d: ExceptionDetails): Line {
  const described = d.exception ? (d.exception.type === "object" ? d.exception.description ?? "" : describe(d.exception, true)) : "";
  // (An Error's description is its stack: its first line is the message, the rest the frames.)
  const [message, ...frames] = described.split("\n");
  const head = (d.text || "Uncaught").replace(/\s+$/, "");
  const text = message ? (head.endsWith(message) ? head : `${head} ${message}`) : head;
  const line: Line = { level: "error", text, kind: "exception" };
  const stack = frames.filter((l) => l.trim()).join("\n") || stackText(d.stackTrace);
  if (stack) line.stack = stack;
  const source = sourceOf(d.url, d.lineNumber) ?? frameSource(d.stackTrace?.callFrames?.[0]);
  if (source) line.source = source;
  return line;
}

// A line as kept: the tab's, now, and not too long.
export function keptLine(tab: string, l: Line, at = Date.now()): BrowserConsoleLine {
  const line: BrowserConsoleLine = { tab, level: l.level, text: l.text.slice(0, TEXT_MAX), at };
  if (l.source) line.source = l.source.slice(0, 2000);
  if (l.stack) line.stack = l.stack.slice(0, TEXT_MAX);
  if (l.kind) line.kind = l.kind;
  return line;
}

// ---- the network ----

type Headers = Record<string, string>;
// Chrome's timing for a response: seconds for requestTime, the rest milliseconds after it (-1: didn't happen).
type Timing = { requestTime: number; proxyStart?: number; dnsStart: number; dnsEnd: number; connectStart: number; connectEnd: number; sslStart: number; sslEnd: number; sendStart: number; sendEnd: number; receiveHeadersEnd: number };
type Response = { url: string; status: number; statusText?: string; headers?: Headers; mimeType?: string; remoteIPAddress?: string; remotePort?: number; fromDiskCache?: boolean; fromServiceWorker?: boolean; fromPrefetchCache?: boolean; protocol?: string; timing?: Timing };

type Kept = {
  row: BrowserRequest;
  started: number; // Chrome's clock (seconds) when it was sent
  requestHeaders: Headers;
  responseHeaders?: Headers;
  postData?: string;
  remote?: string;
  protocol?: string;
  timing?: Timing;
  ended?: number; // Chrome's clock when it was done
  redirects: number;
};

// A request that failed, as the crew's browser_network tool lists them: an answer of 400 or more,
// or none at all (error). Never its headers.
export type BrowserFailedRequest = { url: string; method: string; type?: string; status?: number; statusText?: string; error?: string; at: number };

export type SentEvent = {
  requestId: string; request: { url: string; method: string; headers?: Headers; postData?: string };
  timestamp: number; wallTime?: number; type?: string; frameId?: string; redirectResponse?: Response;
};

// One tab's requests, oldest first, at most `keep` of them. Each method takes one of Chrome's
// events and answers the rows it changed (none for a request it doesn't know, or no longer keeps).
export class Requests {
  private kept = new Map<string, Kept>();
  // Headers Chrome sends in an ...ExtraInfo event (with the cookies the plain event leaves out),
  // which may come before the request's own event.
  private early = new Map<string, { request?: Headers; response?: Headers }>();
  constructor(readonly tab: string, readonly keep = NETWORK_KEEP) {}

  sent(p: SentEvent, now = Date.now()): BrowserRequest[] {
    const changed: BrowserRequest[] = [];
    const was = this.kept.get(p.requestId);
    let redirects = 0;
    // A redirect: the same id again. The answer that sent it on is kept as a row of its own.
    if (was && p.redirectResponse) {
      redirects = was.redirects + 1;
      this.answered(was, p.redirectResponse);
      this.end(was, p.timestamp);
      const id = `${p.requestId}:${redirects}`;
      was.row = { ...was.row, id };
      this.kept.delete(p.requestId);
      this.put(id, was);
      changed.push({ ...was.row });
    }
    const at = typeof p.wallTime === "number" ? Math.round(p.wallTime * 1000) : now;
    const row: BrowserRequest = { tab: this.tab, id: p.requestId, url: p.request.url, method: p.request.method, type: p.type || "Other", at, done: false };
    if (p.type === "Document" && p.frameId === this.tab) row.nav = true;
    const k: Kept = { row, started: p.timestamp, requestHeaders: { ...(p.request.headers ?? {}) }, redirects };
    if (typeof p.request.postData === "string") k.postData = p.request.postData.slice(0, POST_MAX);
    const early = this.early.get(p.requestId);
    if (early) {
      this.early.delete(p.requestId);
      if (early.request) k.requestHeaders = early.request;
      if (early.response) k.responseHeaders = early.response;
    }
    this.kept.delete(p.requestId);
    this.put(p.requestId, k);
    changed.push({ ...row });
    return changed;
  }

  received(p: { requestId: string; response: Response; type?: string }): BrowserRequest[] {
    const k = this.kept.get(p.requestId);
    if (!k) return [];
    this.answered(k, p.response);
    if (p.type) k.row.type = p.type;
    return [{ ...k.row }];
  }

  finished(p: { requestId: string; timestamp: number; encodedDataLength?: number }): BrowserRequest[] {
    const k = this.kept.get(p.requestId);
    if (!k) return [];
    this.end(k, p.timestamp);
    if (typeof p.encodedDataLength === "number") k.row.size = Math.max(0, Math.round(p.encodedDataLength));
    return [{ ...k.row }];
  }

  failed(p: { requestId: string; timestamp: number; errorText?: string; canceled?: boolean; blockedReason?: string; type?: string }): BrowserRequest[] {
    const k = this.kept.get(p.requestId);
    if (!k) return [];
    this.end(k, p.timestamp);
    if (p.canceled) k.row.canceled = true;
    k.row.error = p.blockedReason ? `blocked: ${p.blockedReason}` : p.errorText || "failed";
    if (p.type) k.row.type = p.type;
    return [{ ...k.row }];
  }

  cached(requestId: string): BrowserRequest[] {
    const k = this.kept.get(requestId);
    if (!k) return [];
    k.row.cached = true;
    return [{ ...k.row }];
  }

  // The headers as they really went and came (cookies and all): kept for the details.
  extraRequest(p: { requestId: string; headers: Headers }) {
    const k = this.kept.get(p.requestId);
    if (k) k.requestHeaders = { ...p.headers };
    else this.early.set(p.requestId, { ...this.earlyOf(p.requestId), request: { ...p.headers } });
  }
  extraResponse(p: { requestId: string; headers: Headers }) {
    const k = this.kept.get(p.requestId);
    if (k) k.responseHeaders = { ...p.headers };
    else this.early.set(p.requestId, { ...this.earlyOf(p.requestId), response: { ...p.headers } });
  }

  list(): BrowserRequest[] { return [...this.kept.values()].map((k) => ({ ...k.row })); }
  get(id: string): BrowserRequest | undefined { const k = this.kept.get(id); return k ? { ...k.row } : undefined; }
  clear() { this.kept.clear(); this.early.clear(); }
  get size() { return this.kept.size; }

  details(id: string): BrowserRequestDetails | undefined {
    const k = this.kept.get(id);
    if (!k) return undefined;
    const d: BrowserRequestDetails = { ...k.row, requestHeaders: { ...k.requestHeaders } };
    if (k.responseHeaders) d.responseHeaders = { ...k.responseHeaders };
    if (k.postData !== undefined) d.postData = k.postData;
    if (k.remote) d.remote = k.remote;
    if (k.protocol) d.protocol = k.protocol;
    const timing = phases(k);
    if (timing) d.timing = timing;
    return d;
  }

  // The ones that failed, oldest first: what the crew's browser_network tool lists.
  failures(): BrowserFailedRequest[] {
    const out: BrowserFailedRequest[] = [];
    for (const { row } of this.kept.values()) {
      if (row.canceled || !(row.error || (row.status ?? 0) >= 400)) continue;
      out.push({ url: row.url, method: row.method, type: row.type, ...(row.status !== undefined && !row.error ? { status: row.status } : {}), ...(row.statusText && !row.error ? { statusText: row.statusText } : {}), ...(row.error ? { error: row.error } : {}), at: row.at });
    }
    return out;
  }

  private earlyOf(id: string) {
    const e = this.early.get(id) ?? {};
    // (Only a few of these wait at once; one whose request never comes isn't kept for long.)
    if (!this.early.has(id) && this.early.size >= 100) this.early.delete(this.early.keys().next().value!);
    return e;
  }

  private put(id: string, k: Kept) {
    this.kept.set(id, k);
    while (this.kept.size > this.keep) this.kept.delete(this.kept.keys().next().value!);
  }

  private answered(k: Kept, r: Response) {
    k.row.status = r.status;
    if (r.statusText) k.row.statusText = r.statusText;
    else delete k.row.statusText;
    if (r.mimeType) k.row.mimeType = r.mimeType;
    if (r.fromDiskCache || r.fromPrefetchCache || r.fromServiceWorker) k.row.cached = true;
    // (The ExtraInfo headers, if they came first, are the truer ones: keep them.)
    if (!k.responseHeaders && r.headers) k.responseHeaders = { ...r.headers };
    if (r.remoteIPAddress) k.remote = `${r.remoteIPAddress.includes(":") ? `[${r.remoteIPAddress}]` : r.remoteIPAddress}${r.remotePort ? `:${r.remotePort}` : ""}`;
    if (r.protocol) k.protocol = r.protocol;
    if (r.timing) k.timing = r.timing;
  }

  private end(k: Kept, timestamp: number) {
    k.row.done = true;
    k.ended = timestamp;
    if (typeof timestamp === "number" && typeof k.started === "number" && timestamp >= k.started) k.row.ms = Math.round((timestamp - k.started) * 1000);
  }
}

// How long each part of a request took, in milliseconds, from Chrome's timing.
function phases(k: Kept): BrowserRequestDetails["timing"] | undefined {
  const t = k.timing;
  if (!t) return undefined;
  const span = (a: number, b: number) => (a >= 0 && b >= a ? Math.round((b - a) * 10) / 10 : undefined);
  const out: NonNullable<BrowserRequestDetails["timing"]> = {};
  const first = [t.dnsStart, t.connectStart, t.sendStart].find((x) => x >= 0);
  const queued = (t.requestTime - k.started) * 1000;
  if (first !== undefined) { const b = Math.round((Math.max(0, queued) + first) * 10) / 10; if (b > 0) out.blocked = b; }
  const dns = span(t.dnsStart, t.dnsEnd); if (dns !== undefined) out.dns = dns;
  const connect = span(t.connectStart, t.connectEnd); if (connect !== undefined) out.connect = connect;
  const ssl = span(t.sslStart, t.sslEnd); if (ssl !== undefined) out.ssl = ssl;
  const send = span(t.sendStart, t.sendEnd); if (send !== undefined) out.send = send;
  const wait = span(t.sendEnd, t.receiveHeadersEnd); if (wait !== undefined) out.wait = wait;
  if (k.ended !== undefined && t.receiveHeadersEnd >= 0) {
    const download = Math.round((k.ended * 1000 - (t.requestTime * 1000 + t.receiveHeadersEnd)) * 10) / 10;
    if (download >= 0) out.download = download;
  }
  return Object.keys(out).length ? out : undefined;
}

// An answer's body as the page is sent it: text up to 1 MB, binary (base64) up to 2 MB; past that
// it's cut (and binary isn't sent at all, since half a picture is nothing).
export const BODY_MAX = 1024 * 1024;
export function bodyOf(r: { body: string; base64Encoded: boolean }, mimeType?: string): { body: string; base64: boolean; cut: boolean; size: number; mimeType?: string } {
  const size = r.base64Encoded ? Math.floor((r.body.length * 3) / 4) - (r.body.endsWith("==") ? 2 : r.body.endsWith("=") ? 1 : 0) : Buffer.byteLength(r.body);
  const base = mimeType ? { mimeType } : {};
  if (r.base64Encoded) {
    // Text that came as base64 (some servers' JSON, say) is turned back into text.
    if (mimeType && /^(text\/|application\/(json|javascript|xml|.*\+json|.*\+xml))/.test(mimeType)) {
      const text = Buffer.from(r.body.slice(0, Math.ceil((BODY_MAX * 4) / 3) + 4), "base64").toString("utf8");
      return { body: text.slice(0, BODY_MAX), base64: false, cut: size > BODY_MAX, size, ...base };
    }
    return size > 2 * BODY_MAX ? { body: "", base64: true, cut: true, size, ...base } : { body: r.body, base64: true, cut: false, size, ...base };
  }
  return { body: r.body.slice(0, BODY_MAX), base64: false, cut: r.body.length > BODY_MAX, size, ...base };
}
