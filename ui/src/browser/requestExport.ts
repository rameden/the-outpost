// A request from the devtools' Network list, taken out of the panel: as a cURL command to paste in
// a terminal (Copy as cURL), or the listed requests as a HAR 1.2 file (Save HAR), the format every
// browser's devtools and most HTTP tools read.
//
// Both are built from what the server keeps of a request (BrowserRequestDetails): its method,
// address, headers as they really went (cookies included), and the body it sent, up to 64 KB. The
// server keeps no answers' bodies (Chrome has them, for a while, when you open Response), so a HAR
// says so on each answer rather than leaving them out silently.
//
// Cookies and sign-in headers are the user's secrets. They're in by default, since replaying a
// request as it went is the point; `secrets: false` leaves out Cookie, Set-Cookie, Authorization and
// Proxy-Authorization.

import type { BrowserRequestDetails } from "../../../src/shared/browser.ts";
import { isSecretHeader } from "./devtools.ts";

// ---- cURL ----

// A word for a POSIX shell: in single quotes, where nothing is special but the quote itself, which
// is closed, escaped and opened again ('\''). Newlines and any other characters go as they are.
export const shellQuote = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

// Text that isn't: a byte Chrome couldn't decode (U+FFFD) or a control character other than tab,
// newline and carriage return. Such a body can't be pasted into a shell, so it's left out.
const BINARY = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F�]/;
export const looksBinary = (s: string) => BINARY.test(s);

// Headers a browser adds that make no sense in a replay: HTTP/2's pseudo-headers (:authority,
// :method…), and the ones curl works out for itself from the address and the body.
const replayless = (low: string) => low.startsWith(":") || low === "content-length" || low === "host";

// What became of the body: sent along, left out (binary), not kept by the server, or there was none.
export type BodyFate = "sent" | "binary" | "not kept" | "none";
export type Curl = { command: string; secrets: boolean; body: BodyFate };

const header = (h: Record<string, string>, name: string) => {
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === name) return v;
  return undefined;
};

// The body: what was sent, if the server kept it and it's text.
function bodyOf(d: BrowserRequestDetails): { fate: BodyFate; text?: string } {
  if (d.postData !== undefined && d.postData !== "") return looksBinary(d.postData) ? { fate: "binary" } : { fate: "sent", text: d.postData };
  // (Chrome gives no text for a body it holds as a file or as bytes: the length says there was one.)
  const length = Number(header(d.requestHeaders, "content-length") ?? 0);
  return { fate: length > 0 ? "not kept" : "none" };
}

// secrets: whether the command carries cookies and sign-in headers (it does unless told not to);
// the answer says whether there were any.
export function curlOf(d: BrowserRequestDetails, o: { secrets?: boolean } = {}): Curl {
  const keep = o.secrets !== false;
  const args: string[] = [];
  let secrets = false, compressed = false;
  for (const [name, value] of Object.entries(d.requestHeaders)) {
    const low = name.toLowerCase();
    if (replayless(low)) continue;
    // (Asked for compressed: curl asks the same and unpacks the answer, rather than printing it packed.)
    if (low === "accept-encoding") { if (value.trim() && !/^identity$/i.test(value.trim())) compressed = true; continue; }
    if (isSecretHeader(low)) { if (!keep) continue; secrets = true; }
    args.push(`-H ${shellQuote(`${name}: ${value}`)}`);
  }
  const body = bodyOf(d);
  const method = d.method.toUpperCase();
  // curl sends GET, or POST once it has data: anything else is said.
  const implied = body.fate === "sent" ? "POST" : "GET";
  const how = method === "HEAD" ? ["--head"] : method !== implied ? [`-X ${shellQuote(method)}`] : [];
  if (body.text !== undefined) args.push(`--data-raw ${shellQuote(body.text)}`);
  if (compressed) args.push("--compressed");
  const note = body.fate === "binary" ? "# The request's body is binary, so it's left out.\n"
    : body.fate === "not kept" ? "# The request had a body the outpost didn't keep, so it's left out.\n" : "";
  return { command: `${note}${[`curl ${shellQuote(d.url)}`, ...how, ...args].join(" \\\n  ")}`, secrets, body: body.fate };
}

// ---- HAR ----

type HarPair = { name: string; value: string; comment?: string };
export type HarEntry = {
  startedDateTime: string; time: number;
  request: { method: string; url: string; httpVersion: string; cookies: HarPair[]; headers: HarPair[]; queryString: HarPair[];
    postData?: { mimeType: string; text: string; comment?: string }; headersSize: number; bodySize: number };
  response: { status: number; statusText: string; httpVersion: string; cookies: HarPair[]; headers: HarPair[];
    content: { size: number; mimeType: string; comment?: string }; redirectURL: string; headersSize: number; bodySize: number; _error?: string };
  cache: Record<string, never>;
  timings: { blocked: number; dns: number; connect: number; ssl: number; send: number; wait: number; receive: number };
  serverIPAddress?: string;
  comment?: string;
};
export type Har = { log: { version: "1.2"; creator: { name: string; version: string }; entries: HarEntry[] } };

// What the server keeps of a body it was sent (POST_MAX in devtools.service.ts): one this long was likely cut.
const POST_KEPT = 64 * 1024;

const httpVersion = (protocol: string | undefined) =>
  !protocol ? "" : /^h2$/i.test(protocol) ? "HTTP/2.0" : /^h3/i.test(protocol) ? "HTTP/3" : protocol.toUpperCase();

const pairs = (h: Record<string, string> | undefined, keep: boolean): HarPair[] =>
  Object.entries(h ?? {}).filter(([k]) => keep || !isSecretHeader(k)).map(([name, value]) => ({ name, value }));

// "a=1; b=2" → a, b. (A Set-Cookie header Chrome joined with newlines → one cookie a line: its name and value.)
const requestCookies = (v: string | undefined): HarPair[] =>
  (v ?? "").split(";").map((c) => c.trim()).filter(Boolean).map((c) => { const i = c.indexOf("="); return i < 0 ? { name: "", value: c } : { name: c.slice(0, i), value: c.slice(i + 1) }; });
const responseCookies = (v: string | undefined): HarPair[] =>
  (v ?? "").split("\n").map((c) => c.split(";")[0].trim()).filter(Boolean).map((c) => { const i = c.indexOf("="); return i < 0 ? { name: "", value: c } : { name: c.slice(0, i), value: c.slice(i + 1) }; });

const queryOf = (url: string): HarPair[] => {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; }
};

const NOT_KEPT = "The outpost doesn't keep answers' bodies: open the request in the browser panel to see this one, while Chrome still has it.";

function entryOf(d: BrowserRequestDetails, keep: boolean): HarEntry {
  const reqHeaders = d.requestHeaders, resHeaders = d.responseHeaders;
  const body = bodyOf(d);
  const contentType = header(reqHeaders, "content-type") ?? "";
  const postData = body.fate === "sent" ? { mimeType: contentType, text: body.text!, ...(body.text!.length >= POST_KEPT ? { comment: "Cut at 64 KB: the outpost keeps no more of a body than that." } : {}) }
    : body.fate === "binary" ? { mimeType: contentType, text: "", comment: "The body is binary, so it's left out." }
    : body.fate === "not kept" ? { mimeType: contentType, text: "", comment: "The outpost didn't keep this body." }
    : undefined;
  const t = d.timing ?? {};
  const timings = {
    blocked: t.blocked ?? -1, dns: t.dns ?? -1, connect: t.connect ?? -1, ssl: t.ssl ?? -1,
    send: t.send ?? 0, wait: t.wait ?? 0, receive: t.download ?? 0,
  };
  // (HAR's connect includes the TLS time; ours are apart.)
  if (timings.connect >= 0 && timings.ssl >= 0) timings.connect = Math.round((timings.connect + timings.ssl) * 10) / 10;
  const summed = Object.entries(timings).filter(([k, v]) => k !== "ssl" && v > 0).reduce((n, [, v]) => n + v, 0);
  const answered = d.status !== undefined && !d.error;
  const location = header(resHeaders ?? {}, "location");
  let redirectURL = "";
  if (location && answered && d.status! >= 300 && d.status! < 400) { try { redirectURL = new URL(location, d.url).href; } catch { redirectURL = location; } }
  const version = httpVersion(d.protocol);
  const comment = d.error ? `No answer: ${d.error}${d.canceled ? " (canceled)" : ""}.` : !d.done ? "Not finished when this was saved." : undefined;
  const reqBytes = body.fate === "sent" ? new TextEncoder().encode(body.text!).length : Number(header(reqHeaders, "content-length") ?? 0) || 0;
  return {
    startedDateTime: new Date(d.at).toISOString(),
    time: Math.round((d.ms ?? summed) * 10) / 10,
    request: {
      method: d.method, url: d.url, httpVersion: version,
      cookies: keep ? requestCookies(header(reqHeaders, "cookie")) : [],
      headers: pairs(reqHeaders, keep), queryString: queryOf(d.url),
      ...(postData ? { postData } : {}),
      headersSize: -1, bodySize: reqBytes,
    },
    response: {
      status: answered ? d.status! : 0, statusText: answered ? d.statusText ?? "" : "", httpVersion: answered ? version : "",
      cookies: keep && answered ? responseCookies(header(resHeaders ?? {}, "set-cookie")) : [],
      headers: answered ? pairs(resHeaders, keep) : [],
      content: { size: answered ? d.size ?? 0 : 0, mimeType: d.mimeType ?? "x-unknown", ...(answered && d.done ? { comment: NOT_KEPT } : {}) },
      redirectURL, headersSize: -1, bodySize: answered && d.done ? d.size ?? -1 : -1,
      ...(d.error ? { _error: d.error } : {}),
    },
    cache: {},
    timings,
    ...(d.remote ? { serverIPAddress: d.remote.replace(/^\[?([^\]]*?)\]?(:\d+)?$/, "$1") } : {}),
    ...(comment ? { comment } : {}),
  };
}

// The requests, oldest first, as a HAR 1.2 log.
export function harOf(list: BrowserRequestDetails[], o: { secrets?: boolean; version?: string } = {}): Har {
  const keep = o.secrets !== false;
  const entries = [...list].sort((a, b) => a.at - b.at).map((d) => entryOf(d, keep));
  return { log: { version: "1.2", creator: { name: "Outpost", version: o.version ?? "1.0" }, entries } };
}

// What the file is called: the front page's host and the day, month first (<host>-<month>-<day>-<year>.har).
export function harName(url: string | undefined, at: Date): string {
  let host = "";
  try { host = new URL(url ?? "").host; } catch { /* not an address */ }
  host = host.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "requests";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${host}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${at.getFullYear()}.har`;
}
