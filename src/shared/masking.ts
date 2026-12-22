// What's taken out of an address, a line of text or a body before it leaves the page it was on: for
// a model, a bug report, the crew's own browser tools, a copied request. An address carries secrets
// in what's asked of it (?token=, a signed link's signature) and where in it (#access_token=); a
// body in the fields it posts. Which names say so is src/utils/secretnames.ts's one list.
//
// What can't be known from a name isn't masked: a secret that is part of the path (/reset/3f9a…, a
// webhook's address), one under a name nobody would call one (?x=3f9a…), one inside a body that
// isn't text. Keep an address like that out of what you share.
//
// Used by the page and by the recorder extension too, so nothing here needs Node.

import { redact } from "../utils/redact.js";
import { readsAsWords, secretParam, signInValue } from "../utils/secretnames.js";

export const MASKED = "[masked]";

type Judge = (name: string, value: string) => boolean;
const byName: Judge = (name, value) => secretParam(name) || signInValue(name, value);

const unUrl = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

// Does a value carry a secret of its own: an address with a token in it (?next=https%3A%2F%2F…%3Ftoken%3D…),
// or JSON with a password? However many times it was encoded.
function carries(value: string, secret: Judge): boolean {
  let was = value;
  for (let round = 0; round < 8; round++) {
    for (const m of was.matchAll(/(?:^|[?&#;])([^=&?#;\s]{1,100})=([^&#;]*)/g)) if (m[2] && m[2] !== MASKED && secret(m[1], m[2])) return true;
    for (const m of was.matchAll(/["']([^"'\\]{1,100})\\*["']\s*:\s*(?!null|true|false|\s*["']?\[masked\])/g)) if (secretField(m[1], was.slice(m.index + m[0].length, m.index + m[0].length + 60))) return true;
    const now = unUrl(was);
    if (now === was) return false;
    was = now;
  }
  return true; // (still encoded after that many rounds: what's in it can't be known)
}

// Parts joined by & (or ;, which some servers take for it), those named like credentials masked.
const maskPairs = (pairs: string, secret: Judge) => pairs.split(/([&;])/).map((pair) => {
  const i = pair.indexOf("=");
  if (i < 0 || /^[^=]+={1,2}$/.test(pair)) return maskBare(pair);
  const name = pair.slice(0, i), value = pair.slice(i + 1);
  return value && (secret(name, value) || carries(value, secret)) ? `${name}=${MASKED}` : pair;
}).join("");
// A long run of letters and digits with no name to it (?3f9a…) is as likely a key as anything.
const BARE_KEY = /^(?=[^&=]*\d)(?=[^&=]*[a-z])[\w.~+/-]{24,}={0,2}$/i;

// One in what comes after a # (or beside named ones: ?page=2&3f9a…), where a heading's own name is as
// usual (#step-2-install-the-app, #issuecomment-2345678901), so what reads as words is left. Each
// part of a path by itself, as a hash router writes one: #/token/3f9a….
const bareKey = (p: string) => {
  let v = p;
  try { v = decodeURIComponent(p); } catch { /* as it is */ }
  return /^(?=.*\d)(?=.*[a-z])[\w.~+/-]{16,}={0,2}$/i.test(v) && !readsAsWords(v);
};
const maskBare = (s: string) => s.split("/").map((p) => (bareKey(p) ? MASKED : p)).join("/");
// What's before the @ is a sign-in and not somebody's address or a label in front of one.
const ADDRESSEE = "(?:mailto|sips?|xmpp|acct|to|cc|bcc|from|reply-to|e-?mail)";
const SIGN_IN = new RegExp(`^(\\s*)(?!${ADDRESSEE}:)[^/\\\\?#@\\s:]+:[^/\\\\?#]*@`, "i");

// The one function an address goes through. By itself: where it is and nothing more, its origin and
// its path, which is all that's said of a tab of yours. With `keep: "names"`: its query and its
// fragment too, the values of what's named like a credential masked, for a report and for a crew
// member's own page, where what was asked for is part of what happened. Either way a sign-in in
// the address itself (https://me:pass@…) and a session's id in the path (;jsessionid=…) are gone.
export function trimAddress(url: string, o: { keep?: "names"; secret?: Judge } = {}): string {
  const secret = o.secret ?? byName;
  // An address that holds its own page, or only a script: what's in it is content, not a place.
  const own = /^\s*(data|javascript):/i.exec(url);
  if (own) return `${own[1].toLowerCase()}:${/^\s*data:([\w.+-]+\/[\w.+-]+)/i.exec(url)?.[1] ?? ""}…`;
  if (/^\s*(blob|view-source|filesystem):/i.test(url)) { const at = url.indexOf(":") + 1; return url.slice(0, at) + trimAddress(url.slice(at), o); }
  const cut = url.search(/[?#]/), names = o.keep === "names";
  const path = (cut < 0 ? url : url.slice(0, cut))
    .replace(/^(\s*(?:[a-z][a-z0-9+.-]*:)?(?:\\?[\\/]){2})[^/\\?#]*@/i, "$1")
    .replace(SIGN_IN, "$1") // (me:pass@host, with no scheme written)
    .replace(/;([^=/;?#]+)=([^/;?#]*)/g, (m, name: string, value: string) => (!names ? "" : value && secret(name, value) ? `;${name}=${MASKED}` : m));
  if (cut < 0 || !names) return path;
  const rest = url.slice(cut), hash = rest.indexOf("#");
  const query = hash < 0 ? rest : rest.slice(0, hash);
  const asked = query && `?${BARE_KEY.test(query.slice(1)) ? MASKED : maskPairs(query.slice(1), secret)}`;
  if (hash < 0) return path + asked;
  // (A hash router's own address: #/callback?code=…)
  const [where, ...more] = rest.slice(hash + 1).split("?");
  return `${path}${asked}#${[where, ...(more.length ? [more.join("?")] : [])].map((p) => maskPairs(p, secret)).join("?")}`;
}
// Whose site it is and nothing else: all that's said of a tab that isn't the asker's own. A path
// names a document, a person or an order, and may be the secret itself (/reset/3f9a…).
export function siteOf(url: string): string {
  if (/^\s*(blob|view-source|filesystem):/i.test(url)) { const at = url.indexOf(":") + 1; return url.slice(0, at).trim() + siteOf(url.slice(at)); }
  try {
    const u = new URL(url);
    return u.host ? `${u.protocol}//${u.host}` : u.href === "about:blank" ? u.href : `${u.protocol}…`;
  } catch { return "…"; }
}
export const maskUrl = (url: string): string => trimAddress(url, { keep: "names" });

// Is a title only the page's address over again (which is what a page with none of its own is
// called)? Then it's trimmed as the address is.
export function trimTitle(title: string, o: { keep?: "names" } = {}): string {
  const t = title.trim();
  if (!/\s/.test(t) && /^([a-z][a-z0-9+.-]*:|[\w-]+(\.[\w-]+)+(:\d+)?[/?#]|localhost(:\d+)?[/?#])/i.test(t)) return trimAddress(t, o);
  return maskText(title);
}

// The addresses inside a line of text (a console line, a stack, an error), each as above with its
// names kept; and what's left of one that isn't written whole ("GET /cb?token=…").
// A page written into its own address (data:text/html,…) goes but for what kind it is; one with its
// tags as they are has no end that can be known, so the line goes with it. And a sign-in in front of
// a host goes whatever the scheme (postgres://me:pass@db), or with none.
const SIGNED_HOST = new RegExp(`(?<![\\w.%+~:/@-])(?!${ADDRESSEE}:)[\\w.%+~!$*-]{1,100}:[^\\s@/\\\\"'<>]{1,200}@(?=(?:[a-z0-9-]+\\.)+[a-z]{2,}(?![\\w-])|localhost\\b|\\d+(?:\\.\\d+){3}\\b|\\[[\\da-f:]+\\]|[a-z][\\w-]*:\\d{2,5}(?!\\w))`, "gi");
export const maskText = (text: string): string => (/[=@?#]|data:/i.test(text) ? text
  .replace(/\bdata:(?:[\w.+-]+\/[\w.+-]+)?(?:;[\w.+-]+(?:=[^\s;,"'<>]*)?)*,[^\s"'<>`]*(?:<[^\n]*)?/gi, (u) => trimAddress(u))
  .replace(/\b(?:https?|wss?|file|blob|ftp):(?:\\?\/){2}(?:\\\/|[^\s"'<>`\\])+|\bblob:https?:[^\s"'<>`\\]+/gi, (u) => {
    const end = /[),.\]}]*$/.exec(u)![0]; // (what closes the sentence it's in)
    return maskUrl(u.slice(0, u.length - end.length)) + end;
  })
  .replace(/((?:\\?\/){2})[^\s/\\?#"'<>`]*@/g, "$1")
  .replace(SIGNED_HOST, `${MASKED}@`)
  .replace(/([?&#]|&amp;|\\u0026)([^=&?#;\s"'<>()\\]{1,100})=([^&#\s"'<>()\\]+)/g, (m, before: string, name: string, value: string) => (value !== MASKED && byName(name, value) ? `${before}${name}=${MASKED}` : m))
  .replace(/([?&#]|&amp;|\\u0026)([^=&?#;,\s"'<>()\\]{16,}={0,2})(?![^&?#;,\s"'<>()\\])/g, (_, before: string, bare: string) => {
    const end = /[.:!]*$/.exec(bare)![0];
    return before + maskBare(bare.slice(0, bare.length - end.length)) + end;
  }) : text);

// A card's number, as it's typed or posted: 13 to 19 digits that add up as a card's do (Luhn), and
// start as one. (A time in milliseconds starts with a 1.)
export const maskCards = (text: string): string => text.replace(/(?<![\w.-])[2-6](?:(?:[ +-]|%20)?\d){12,18}(?![\w-]|\.\d)/g, (m) => {
  const digits = m.replace(/%20|\D/g, "");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { let d = Number(digits[digits.length - 1 - i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0 ? MASKED : m;
});

// ---- bodies ----

// In a body, "code" is an error's as often as a sign-in's and "key" is mostly the name of
// something. A code is left where it reads as an error's: an answer's status, or words joined
// up (not_found, auth/user-not-found, ERR_ABORTED); a key, unless it's long and mixed as keys are.
const ERROR_CODE = /^(0|1|-\d+|[1-5]\d\d|[a-z]+([._/-][a-z]+)+|[A-Z]+(_[A-Z]+)+)$/;
export function secretField(name: string, value: string): boolean {
  const n = name.trim().toLowerCase(), v = value.trim();
  if (n === "code") return !!v && !/\s/.test(v) && !ERROR_CODE.test(v);
  if (n === "key" || n === "policy") return !v.startsWith("[redacted:") && /^(?=\S*\d)(?=\S*[a-z])\S{16,}$/i.test(v);
  return byName(name, value);
}
// Under a name like this everything is taken, lists and objects too. Not by what the name merely
// has in it: the "pass" of passengers costs a number, and shouldn't cost the whole list.
const holdsOnly = (name: string) => /^(pin|sid|session|sess|csrf|xsrf|auth|cookies?|tokens?|secrets?|credentials?|passwords?|passcodes?|codes|otps?)$/i.test(name) || /(token|secret|password|credential|passcode|recovery_?code|backup_?code|api_?key)s?$/i.test(name);

const NAMES = ["name", "key", "field", "id", "label"], VALUES = ["value", "val", "content", "text", "data"];
const leaf = (v: unknown): v is string | number => typeof v === "string" || typeof v === "number";
const hide = (v: unknown): unknown => (leaf(v) ? MASKED : Array.isArray(v) ? v.map(hide) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hide(x)])) : v);
function walk(v: unknown): unknown {
  if (typeof v === "string") return maskFieldsOf(v);
  if (typeof v === "number") return maskCards(String(v)) === MASKED ? MASKED : v;
  if (Array.isArray(v)) return v.map(walk);
  if (!v || typeof v !== "object") return v;
  const all = Object.entries(v);
  // {"name": "password", "value": "…"}: a form as a list of its fields.
  const said = (value: string) => all.some(([k, x]) => NAMES.includes(k.toLowerCase()) && typeof x === "string" && x.length < 100 && byName(x, value) && !/^(key|policy)$/i.test(x));
  return Object.fromEntries(all.map(([k, x]) => [k,
    leaf(x) ? (secretField(k, String(x)) || (VALUES.includes(k.toLowerCase()) && said(String(x))) ? MASKED : walk(x))
      : holdsOnly(k) ? hide(x) : walk(x)]));
}

// Where a list or an object ends, from where it opens: its closing bracket, or the end of what there is.
function closes(s: string, at: number): number {
  let deep = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "[" || s[i] === "{") deep++;
    else if ((s[i] === "]" || s[i] === "}") && --deep === 0) return i + 1;
    else if (s[i] === '"') { for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === "\\") i++; }
  }
  return s.length;
}
// JSON that doesn't parse: cut short, several lines of it, with something in front of it, or written
// inside a string (its quotes escaped, however many times). Read as far as it goes: each name in
// quotes with a colon after it, and its value to where that ends, or to the end of what there is.
function maskFields(s: string): string {
  let out = "", done = 0;
  const field = /(\\*)(["'])((?:(?!\\*["'])[^\n]){1,100})\1\2\s*(?::|=>)\s*/g;
  for (let m = field.exec(s); m; m = field.exec(s)) {
    const at = m.index + m[0].length, [, esc, , name] = m;
    const open = /^(\\*)(["'])/.exec(s.slice(at, at + esc.length + 2));
    let from = at, to: number;
    if (open && open[1] === esc) {
      from = at + open[0].length;
      for (to = from; to < s.length; to++) {
        if (s[to] !== open[2]) continue;
        let slashes = 0;
        while (s[to - 1 - slashes] === "\\" && to - 1 - slashes >= from) slashes++;
        // (The quote that closes it has as many before it as the one that opened it, after any that are its own.)
        if (slashes < esc.length || (slashes - esc.length) % (2 * (esc.length + 1)) === 0) { to -= Math.min(slashes, esc.length); break; }
      }
      if (secretField(name, s.slice(from, to))) { out += s.slice(done, from) + MASKED; done = to; }
      else to = from; // (it may hold fields of its own)
    } else if (s[at] === "[" || s[at] === "{") {
      if (!holdsOnly(name)) continue;
      to = closes(s, at);
      out += `${s.slice(done, at)}${esc}"${MASKED}${esc}"`; done = to;
    } else {
      to = at + /^[^\s,}\]&]*/.exec(s.slice(at, at + 400))![0].length;
      const value = s.slice(at, to);
      if (value && !/^(null|true|false)$/.test(value) && secretField(name, value)) { out += `${s.slice(done, at)}${esc}"${MASKED}${esc}"`; done = to; }
    }
    field.lastIndex = Math.max(to, at);
  }
  return out + s.slice(done);
}

// Text that's neither JSON nor a form, by each way a field is written in one: a posted form with
// files (multipart), XML, a page's hidden fields, and lines of name: value.
function maskLoose(s: string): string {
  let t = s;
  if (/name=/i.test(t)) {
    if (/form-data/i.test(t)) t = t.replace(/(\bname=(?:"([^"\r\n]*)"|([^\s;"]+))[^\r\n]*(?:\r?\n[^\r\n]+)*\r?\n\r?\n)([^]*?)(?=\r?\n--|$)/gi, (m, head: string, quoted: string, plain: string, value: string) => (value && secretField(quoted ?? plain, value) ? head + MASKED : m));
    t = t.replace(/<(?:input|meta|param|field|button|textarea)\b[^<>]*>/gi, (tag) => {
      const names = [...tag.matchAll(/\b(?:name|id|property)\s*=\s*["']?([^"'\s>]+)/gi)].map((n) => n[1]);
      return tag.replace(/\b(value|content)(\s*=\s*)("[^"]*"?|'[^']*'?|[^\s>]+)/gi, (m, k: string, eq: string, v: string) => (names.some((n) => byName(n, v.replace(/^["']|["']$/g, ""))) ? `${k}${eq}"${MASKED}"` : m));
    });
  }
  if (t.includes("<")) t = t.replace(/<([\w:.-]+)(\s[^<>]*)?>(<!\[CDATA\[[^]*?(?:\]\]>|$)|[^<]+)/g, (m, tag: string, rest: string | undefined, value: string) => (value.trim() && secretField(tag.replace(/^.*:/, ""), value) ? `<${tag}${rest ?? ""}>${MASKED}` : m));
  return t.replace(/(^|[\s,{;&?(])([A-Za-z_][\w.[\]-]{0,60})(\s*[:=]\s*)("[^"\n]*"?|'[^'\n]*'?|[^\s,;&}"'<>)]+)/g, (m, before: string, name: string, eq: string, value: string, at: number, whole: string) => {
    // (A sentence, not a field: "Invalid password: must be longer".)
    if (/:\s+$/.test(eq) && /^[a-z']+$/i.test(value) && /^ [a-z]/i.test(whole.slice(at + m.length, at + m.length + 2))) return m;
    const bare = value.replace(/^["']|["']$/g, "");
    return bare && !/^(null|true|false|undefined)$/.test(bare) && secretField(name, bare) ? `${before}${name}${eq}${value[0] === '"' || value[0] === "'" ? `${value[0]}${MASKED}${value[0]}` : MASKED}` : m;
  });
}

const FORM = /^[^=&\s<>{}"']+(?:=[^&\s]*)?(?:&[^=&\s]*(?:=[^&\s]*)?)*$/;
// A request's or answer's body with the values of fields named like credentials masked, and card
// numbers wherever they are. JSON and a posted form are read as what they are; anything else, and
// JSON that was cut before it got here, by how its fields are written.
export const maskBody = (body: string): string => maskFieldsOf(redact(body)); // (what's a key by its look is said to be one, whatever its name)
function maskFieldsOf(body: string): string {
  const t = body.trim();
  if (!t) return body;
  if (/^[[{"]/.test(t)) {
    try {
      const was = JSON.parse(t) as unknown, now = walk(was);
      return JSON.stringify(was) === JSON.stringify(now) ? body : JSON.stringify(now);
    } catch { /* not JSON after all, or not all of it */ }
  }
  if (t.includes("=") && FORM.test(t) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return maskCards(maskPairs(t, (name, value) => (/^(code|key)$/i.test(name) ? true : secretField(name, value))));
  return maskCards(maskLoose(maskFields(maskText(body))));
}
