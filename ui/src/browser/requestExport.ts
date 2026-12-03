// A request from the devtools' Network list, taken out of the panel: as a cURL command to paste in
// a terminal (Copy as cURL), or the listed requests as a HAR 1.2 file (Save HAR), the format every
// browser's devtools and most HTTP tools read.
//
// Both are built from what the server keeps of a request (BrowserRequestDetails): its method,
// address, headers as they really went (cookies included), and the body it sent, up to 64 KB. The
// server keeps no answers' bodies (Chrome has them, for a while, when you open Response), so a HAR
// says so on each answer rather than leaving them out silently.
//
// What a request carries that signs whoever has it in as the user: cookies, sign-in headers
// (Authorization, Proxy-Authorization), and values that look like keys or tokens, named so in a
// header (X-Api-Key, X-CSRF-Token), a parameter of the address (?access_token=, in Location and
// Referer too) or a field of a JSON or form body: the names the bug reports mask
// (src/shared/reportbuild.ts). They're in by default, since replaying a request as it went is the
// point, and said to be; `secrets: false` takes the cookies and sign-in headers out, masks the
// rest, and leaves out a body that's neither JSON nor a form, since what's in it can't be looked for.
//
// Every part of a request is the page's to choose, so nothing in a cURL command reaches a terminal
// as a control character but a newline: an argument holding another (a tab too, which an
// interactive bash takes for completion even inside quotes) is written in $'…' form, its bytes as
// \xNN, and the command then needs bash or zsh (Curl.bash).

import type { BrowserRequestDetails } from "../../../src/shared/browser.ts";
import { credentialName, MASKED } from "../../../src/shared/reportbuild.ts";
import { isSecretHeader } from "./devtools.ts";

// ---- what signs a request in ----

// What the server keeps of a body it was sent (POST_MAX in devtools.service.ts): one this long was likely cut.
const POST_KEPT = 64 * 1024;

const header = (h: Record<string, string> | undefined, name: string) => {
  for (const [k, v] of Object.entries(h ?? {})) if (k.toLowerCase() === name) return v;
  return undefined;
};

// Is a name (of a header, a parameter or a field of a body) one a key or token goes in? As the bug
// reports judge a field's name (credentialName: by its words, so "passengers", "className" and
// "footprint" aren't), and the words that only a request's names hold a credential under: a
// session's id, a signature, an auth value, secrets in the plural, and "tokens", "code" or "key" as
// the whole name (max_tokens and prompt_tokens are counts, as an API names them). A CORS header
// (Access-Control-Allow-Credentials) only says whether credentials may be sent.
const REQUEST_WORD = /^(session|sess|sid|sessid|auth|jwt|hmac|sig|signature|secrets|csrf|xsrf)$/;
const wordsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export const secretName = (name: string): boolean => {
  let n = name;
  try { n = decodeURIComponent(name); } catch { /* as it is */ }
  if (/^access-control-/i.test(n)) return false;
  return credentialName(n) || wordsOf(n).some((w) => REQUEST_WORD.test(w)) || /^(code|key|tokens)$/i.test(n);
};

// A name that's a secret's but for what makes it read as a count: a plural (refresh_tokens,
// api_keys) or an ending that's a number by nature (access_token_max, token_limit, token_count).
// Whether it's a count is up to its value: max_tokens=1024 is, refresh_tokens=abc and
// {"api_tokens":["sk-…"]} aren't. (Judged by the name alone, as the bug reports must, it would be
// kept either way.)
const COUNT_END = /(count|max|total|limit|budget|length)$/;
const countName = (name: string): boolean => {
  if (secretName(name)) return false;
  let n = name;
  try { n = decodeURIComponent(name); } catch { /* as it is */ }
  const words = wordsOf(n), last = words.length - 1;
  const bare = words.map((w, i) => (i === last && i > 0 ? w.replace(COUNT_END, "") : w)).filter(Boolean).map((w) => w.replace(/([^s])s$/, "$1")).join("_");
  return bare !== words.join("_") && secretName(bare);
};
// A number, or a value that's only one: a few digits, as a query or a form writes it.
const isCount = (value: unknown) => typeof value === "number" || (typeof value === "string" && /^\d{1,12}$/.test(value.trim()));
// Does a name with this value hold a key or token?
export const secretField = (name: string, value: unknown): boolean => secretName(name) || (countName(name) && !isCount(value));

// A header that signs in by being there (taken out without secrets), and one whose value looks like a key (masked).
const signInHeader = (name: string) => isSecretHeader(name);
const keyHeader = (name: string, value: string) => !signInHeader(name) && secretField(name, value);
// Headers that carry an address, whose parameters may hold a token.
const ADDRESS_HEADERS = new Set(["location", "referer", "content-location"]);

// name=value pairs joined by &, as written: does one hold a secret, and the same with those values
// masked (the rest untouched, not decoded and encoded again).
const secretPair = (p: string) => { const i = p.indexOf("="); return i > 0 && secretField(p.slice(0, i), p.slice(i + 1)); };
const secretPairs = (pairs: string) => pairs.split("&").some(secretPair);
const maskPairs = (pairs: string) => pairs.split("&").map((p) => (secretPair(p) ? `${p.slice(0, p.indexOf("="))}=${MASKED}` : p)).join("&");
// An address's parameters, in its query and in a fragment that carries them (#access_token=…, where
// a sign-in hands a token back, or a hash router's #/callback?code=…).
function paramsOf(url: string): { at: number; pairs: string }[] {
  const out: { at: number; pairs: string }[] = [];
  const hash = url.indexOf("#");
  const before = hash < 0 ? url : url.slice(0, hash);
  const q = before.indexOf("?");
  if (q >= 0) out.push({ at: q + 1, pairs: before.slice(q + 1) });
  if (hash >= 0) {
    const fragment = url.slice(hash + 1), fq = fragment.indexOf("?");
    if (fq >= 0) out.push({ at: hash + 1 + fq + 1, pairs: fragment.slice(fq + 1) });
    else if (fragment.includes("=")) out.push({ at: hash + 1, pairs: fragment });
  }
  return out;
}
const secretAddress = (url: string) => paramsOf(url).some((p) => secretPairs(p.pairs));
const maskAddress = (url: string) => paramsOf(url).reverse().reduce((u, p) => u.slice(0, p.at) + maskPairs(p.pairs) + u.slice(p.at + p.pairs.length), url);

// A body's own shape: JSON, a posted form, or neither (whose keys and tokens can't be looked for).
// One that starts as JSON does and doesn't parse is neither, whatever else it looks like.
const FORM = /^[^=&\s]+=[^&\s]*(?:&[^=&\s]+=[^&\s]*)*$/;
function shapeOf(body: string): { json: unknown } | "form" | "other" {
  const t = body.trim();
  if (/^[[{]/.test(t)) { try { return { json: JSON.parse(t) }; } catch { return "other"; } }
  return FORM.test(t) ? "form" : "other";
}
// A JSON value with a key or token in it anywhere, however deep.
const secretJson = (v: unknown): boolean => Array.isArray(v) ? v.some(secretJson)
  : !!v && typeof v === "object" && Object.entries(v).some(([k, x]) => secretField(k, x) || secretJson(x));
const secretBody = (body: string) => { const s = shapeOf(body); return s === "form" ? secretPairs(body.trim()) : s !== "other" && secretJson(s.json); };

// Does the request carry anything that signs whoever has it in: a cookie, a sign-in header, or a
// value that looks like a key or token (in a header, the address, or a JSON or form body)?
export function holdsSecrets(d: BrowserRequestDetails): boolean {
  const headers = [...Object.entries(d.requestHeaders), ...Object.entries(d.responseHeaders ?? {})];
  if (headers.some(([k, v]) => signInHeader(k) || keyHeader(k, v))) return true;
  if (secretAddress(d.url)) return true;
  if (headers.some(([k, v]) => ADDRESS_HEADERS.has(k.toLowerCase()) && secretAddress(v))) return true;
  return !!d.postData && secretBody(d.postData);
}

// The headers as they're given out: as they went, or without the sign-in ones and with key-like values masked.
function headersOut(h: Record<string, string> | undefined, keep: boolean): [string, string][] {
  return Object.entries(h ?? {}).flatMap(([k, v]): [string, string][] => {
    if (keep) return [[k, v]];
    if (signInHeader(k)) return [];
    if (keyHeader(k, v)) return [[k, MASKED]];
    return [[k, ADDRESS_HEADERS.has(k.toLowerCase()) ? maskAddress(v) : v]];
  });
}

// Text that isn't: a byte Chrome couldn't decode (U+FFFD) or a control character other than tab,
// newline and carriage return. Such a body is left out.
const BINARY = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFD]/;
export const looksBinary = (s: string) => BINARY.test(s);

// What became of the body: sent along, left out (binary; cut when it was kept; without secrets, a
// JSON body with a key or token in it, or one that isn't JSON or a form, which can't be looked
// through), not kept by the server, or there was none.
export type BodyFate = "sent" | "binary" | "cut" | "secret" | "unchecked" | "not kept" | "none";

// The body as it's given out, and what became of it: as it was sent, byte for byte, but for a
// form's key- and token-like values masked without secrets. partial: a body that was cut may be
// given out (marked cut), as a HAR can say so beside it; a command to run can't.
function bodyOf(d: BrowserRequestDetails, keep: boolean, partial = false): { fate: BodyFate; text?: string; cut?: true } {
  const length = Number(header(d.requestHeaders, "content-length") ?? 0) || 0;
  const posted = d.postData;
  if (posted === undefined || posted === "") return { fate: length > 0 ? "not kept" : "none" }; // (Chrome gives no text for a body it holds as a file or as bytes)
  if (looksBinary(posted)) return { fate: "binary" };
  // (At the length the server cuts at, and not said by Content-Length to be whole: what's kept is only the start.)
  const cut = posted.length >= POST_KEPT && length !== new TextEncoder().encode(posted).length;
  if (cut && !partial) return { fate: "cut" };
  const marked = cut ? { cut: true as const } : {};
  if (keep) return { fate: "sent", text: posted, ...marked };
  const shape = shapeOf(posted);
  if (shape === "form") return { fate: "sent", text: maskPairs(posted), ...marked };
  if (shape === "other") return { fate: "unchecked" };
  return secretJson(shape.json) ? { fate: "secret" } : { fate: "sent", text: posted, ...marked };
}

// How it's said, in the confirmations and the buttons' titles.
export const signsIn = (who: string) => `what signs ${who} in (cookies, sign-in headers, keys or tokens)`;
export const TAKEN_OUT = "cookies, sign-in headers and values that look like keys or tokens";

// What to say of a body that wasn't given out, after "Its body …" / "The body …".
export const BODY_LEFT_OUT: Partial<Record<BodyFate, string>> = {
  binary: "is binary, so it's left out",
  cut: "was cut at 64 KB when it was kept, so it's left out",
  secret: "has a key or token in it, so it's left out",
  unchecked: "couldn't be checked for keys and tokens, so it's left out",
  "not kept": "wasn't kept, so it's left out",
};

// ---- cURL ----

// Control characters but newline: C0, DEL and C1. Never written raw: a terminal acts on them as
// they're pasted (Ctrl-U kills the line typed so far; ESC [201~ ends a bracketed paste; a tab is
// completion to an interactive bash without bracketed paste, even inside quotes, and two of them
// ask a question that eats what's pasted next).
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
const hex = (n: number) => `\\x${n.toString(16).padStart(2, "0")}`;

// A word for a shell. In single quotes, where nothing is special but the quote itself, which is
// closed, escaped and opened again ('\''); newlines go as they are. One holding any other control
// character (a tab too) is written $'…' instead (bash, zsh and ksh), with it as its UTF-8 bytes (\x15;
// U+0085 is \xc2\x85), and a quote as \x27: there's no quote in it at all, so a shell without $'…'
// (dash, which is sh on Debian and Ubuntu) can't be made to end it early, and reads only a wrong
// word, never a command.
export const needsBash = (s: string) => CONTROL.test(s);
export function shellQuote(s: string): string {
  if (!needsBash(s)) return `'${s.replace(/'/g, "'\\''")}'`;
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    out += c < 0x20 || c === 0x7f || c === 0x27 ? hex(c) : c >= 0x80 && c <= 0x9f ? hex(0xc2) + hex(c) : ch === "\\" ? "\\\\" : ch;
  }
  return `$'${out}'`;
}

// Headers a browser adds that make no sense in a replay: HTTP/2's pseudo-headers (:authority,
// :method…), and the ones curl works out for itself from the address and the body.
const replayless = (low: string) => low.startsWith(":") || low === "content-length" || low === "host";

// secrets: whether there was anything in it that signs whoever runs it in as the user (kept or
// not). bash: a word of it is written $'…', which sh (dash) doesn't read.
export type Curl = { command: string; secrets: boolean; body: BodyFate; bash: boolean };

// keep (secrets, by default): the command carries the request as it went, cookies and all;
// without, it carries no cookies or sign-in headers and has key-like values masked.
export function curlOf(d: BrowserRequestDetails, o: { secrets?: boolean } = {}): Curl {
  const keep = o.secrets !== false;
  const args: string[] = [];
  let compressed = false, bash = false;
  const q = (s: string) => { if (needsBash(s)) bash = true; return shellQuote(s); };
  for (const [name, value] of headersOut(d.requestHeaders, keep)) {
    const low = name.toLowerCase();
    if (replayless(low)) continue;
    // (Asked for compressed: curl asks the same and unpacks the answer, rather than printing it packed.)
    if (low === "accept-encoding") { if (value.trim() && !/^identity$/i.test(value.trim())) compressed = true; continue; }
    // (An empty value is written "Name;": "Name:" with nothing after it tells curl to leave the header out.)
    args.push(`-H ${q(value === "" ? `${name};` : `${name}: ${value}`)}`);
  }
  const body = bodyOf(d, keep);
  const method = d.method.toUpperCase();
  // curl sends GET, or POST once it has data: anything else is said.
  const implied = body.fate === "sent" ? "POST" : "GET";
  const how = method === "HEAD" ? ["--head"] : method !== implied ? [`-X ${q(method)}`] : [];
  if (body.text !== undefined) args.push(`--data-raw ${q(body.text)}`);
  if (compressed) args.push("--compressed");
  const url = keep ? d.url : maskAddress(d.url);
  // ([] and {} are curl's own ranges and sets in an address, unless it's told they aren't.)
  const glob = /[[\]{}]/.test(url) ? ["--globoff"] : [];
  return { command: [`curl ${q(url)}`, ...glob, ...how, ...args].join(" \\\n  "), secrets: holdsSecrets(d), body: body.fate, bash };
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

const httpVersion = (protocol: string | undefined) =>
  !protocol ? "" : /^h2$/i.test(protocol) ? "HTTP/2.0" : /^h3/i.test(protocol) ? "HTTP/3" : protocol.toUpperCase();

const pairs = (h: [string, string][]): HarPair[] => h.map(([name, value]) => ({ name, value }));

// "a=1; b=2" → a, b. (A Set-Cookie header Chrome joined with newlines → one cookie a line: its name and value.)
const cookie = (c: string): HarPair => { const i = c.indexOf("="); return i < 0 ? { name: "", value: c } : { name: c.slice(0, i), value: c.slice(i + 1) }; };
const requestCookies = (v: string | undefined): HarPair[] => (v ?? "").split(";").map((c) => c.trim()).filter(Boolean).map(cookie);
const responseCookies = (v: string | undefined): HarPair[] => (v ?? "").split("\n").map((c) => c.split(";")[0].trim()).filter(Boolean).map(cookie);

const queryOf = (url: string): HarPair[] => {
  try { return [...new URL(url).searchParams].map(([name, value]) => ({ name, value })); } catch { return []; }
};

const NOT_KEPT = "The outpost doesn't keep answers' bodies: open the request in the browser panel to see this one, while Chrome still has it.";

function entryOf(d: BrowserRequestDetails, keep: boolean): HarEntry {
  const body = bodyOf(d, keep, true);
  const contentType = header(d.requestHeaders, "content-type") ?? "";
  const left = BODY_LEFT_OUT[body.fate];
  const postData = body.text !== undefined ? { mimeType: contentType, text: body.text, ...(body.cut ? { comment: "Cut at 64 KB: the outpost keeps no more of a body than that." } : {}) }
    : left ? { mimeType: contentType, text: "", comment: `The body ${left}.` }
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
  const url = keep ? d.url : maskAddress(d.url);
  const location = header(d.responseHeaders, "location");
  let redirectURL = "";
  if (location && answered && d.status! >= 300 && d.status! < 400) { try { redirectURL = new URL(location, d.url).href; } catch { redirectURL = location; } }
  if (!keep) redirectURL = maskAddress(redirectURL);
  const version = httpVersion(d.protocol);
  const comment = d.error ? `No answer: ${d.error}${d.canceled ? " (canceled)" : ""}.` : !d.done ? "Not finished when this was saved." : undefined;
  const reqBytes = body.fate === "sent" ? new TextEncoder().encode(d.postData!).length : Number(header(d.requestHeaders, "content-length") ?? 0) || 0;
  return {
    startedDateTime: new Date(d.at).toISOString(),
    time: Math.round((d.ms ?? summed) * 10) / 10,
    request: {
      method: d.method, url, httpVersion: version,
      cookies: keep ? requestCookies(header(d.requestHeaders, "cookie")) : [],
      headers: pairs(headersOut(d.requestHeaders, keep)), queryString: queryOf(url),
      ...(postData ? { postData } : {}),
      headersSize: -1, bodySize: reqBytes,
    },
    response: {
      status: answered ? d.status! : 0, statusText: answered ? d.statusText ?? "" : "", httpVersion: answered ? version : "",
      cookies: keep && answered ? responseCookies(header(d.responseHeaders, "set-cookie")) : [],
      headers: answered ? pairs(headersOut(d.responseHeaders, keep)) : [],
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

const HOST_MAX = 80;
// What the file is called: the front page's host and the day, month first (<host>-<month>-<day>-<year>.har).
export function harName(url: string | undefined, at: Date): string {
  let host = "";
  try { host = new URL(url ?? "").host; } catch { /* not an address */ }
  host = host.replace(/[^\w.-]+/g, "-").replace(/^[-.]+/, "").slice(0, HOST_MAX).replace(/[-.]+$/, "") || "requests";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${host}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${at.getFullYear()}.har`;
}
