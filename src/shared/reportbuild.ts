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
// The page-side recorder's own answer to "is a masked field showing what it holds?"
// (locators.service.ts puts it there), for whoever shares its world of the page: the recorder
// extension asks it before a picture.
export const SHOWING_GLOBAL = "__outpostShowing";

// ---- steps ----

// A step as it arrives, before it has a number or a picture.
type Distribute<T> = T extends unknown ? Omit<T, "n" | "shot"> : never;
export type NewStep = Distribute<ReportStep>;

// One element's place on its page: its css path, after those of the shadow hosts it's inside (a
// css path is only one thing's within its own root), a line each.
const placeOn = (l: StepLocator): string => [...(l.hosts ?? []), l.css].join("\n");
const sameTarget = (a?: StepLocator, b?: StepLocator) => (a && b ? placeOn(a) === placeOn(b) : a === b);

// Add a step to the list. Typing in one field is one step however many keys it took (it holds what
// the field ended with), and so is scrolling one thing, or choosing again in one select. Answers
// the step as kept, or nothing once the list is full.
export const continues = (last: ReportStep | NewStep | undefined, s: NewStep): boolean =>
  !!last && last.kind === s.kind && last.url === s.url && (s.kind === "note"
    // (Focus going into the same frame again, with nothing done in the page between, is said once.)
    // (And keys typed at one web component are one note, however many keys.)
    ? ((!!s.frame && !!(last as { frame?: true }).frame) || (!!s.closed && !!(last as { closed?: true }).closed)) && (last as { text: string }).text === s.text
    : (s.kind === "type" || s.kind === "scroll" || s.kind === "select") && sameTarget((last as { target?: StepLocator }).target, s.target));
export function addStep(steps: ReportStep[], s: NewStep, max = MAX_STEPS): ReportStep | null {
  const last = steps.at(-1);
  if (last && continues(last, s)) {
    // (A picture taken before the field was known to be one that's masked doesn't stay with it.)
    const kept = { ...s, n: last.n, ...(last.shot && pictured(s) ? { shot: last.shot } : {}) } as ReportStep;
    steps[steps.length - 1] = kept;
    return kept;
  }
  if (steps.length >= max) return null;
  const kept = { ...s, n: steps.length + 1 } as ReportStep;
  steps.push(kept);
  return kept;
}

// Is a step one whose picture may be kept? Never a masked one: a card number or a one-time code
// shows in the field as it was typed.
export const pictured = (s: { kind: string; masked?: true }) => !(s.kind === "type" && s.masked);

// ---- masking ----

// Names that say a credential is held: of a request's parameter and of a field in a body, looked
// for anywhere in the name (masking the wrong parameter costs a value in a report). A field in the
// page is judged more carefully (credentialName): masking the wrong one costs every picture after it.
const SENSITIVE_KEY = /pass(word|wd)?|pwd|secret|token|api[-_ ]?key|authorization|credential|card[-_ ]?(num|number)|cvv|cvc|ssn|otp/i;
// And what only a parameter of an address or of a posted form is tested against: a signed link's
// signature (X-Amz-Signature) and a session's id, and whole, the names too short to look for
// inside longer ones (postcode, keyword, design): an OAuth code, a key, a sig.
const SENSITIVE_PARAM = /^(code|key|sig|auth|jwt|hmac)$|signature|sess(ion)?[-_ ]?id/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Is a field's name a credential's? The page gives a field's name and its id with a space between,
// and each is judged on its own: either saying so is enough. By its words, split where the case
// changes and at anything that isn't a letter: "passenger_name", "businessName" and "footprint"
// hold "pass", "ssn" and "otp" and are none of them. A name written as one lowercase word
// (userpwd, secretkey, creditcardnumber) has no such places to split at, so the stems that are
// nobody's ordinary word are looked for inside a word as well.
//
// The two ways of being wrong don't cost the same. A credential that's missed is in a report for
// whoever reads it; a field masked for nothing loses its value and holds pictures back. So a name
// that could be either is masked, and what's let off is only what says plainly it's something else.
//
// A word that is one, whole:
const CREDENTIAL_WORD = /^(pass|pw|mfa|otp|totp|ssn|cvv|cvc|credentials?|mnemonic|senha|sifre|parola|heslo|haslo|salasana)$/;
// A stem that is one wherever it's written in a word. (secret and token only at a word's end, otp
// at its start or end, and ssn, pass and pin at its start or after a word that says whose:
// "secretary", "tokenizer", "otpimize", "footprint", "businessname", "assn", "lessn", "compass",
// "spinner".)
const WHOSE = "new|old|user|current|confirm|my|your|login|account|admin|member|employee|customer|full|tax";
const CREDENTIAL_STEM = new RegExp([
  "password|passwd|passwort|kennwort|wachtwoord|losenord|contrasen|motdepasse|passcode|passphrase|pwd|apikey|secretkey|authorization|creditcard|cardnumber|verificationcode|securitycode|socialsecurity",
  `secret$|token$|^ssn|^(${WHOSE})ssn$|^(${WHOSE}|root|db)pass$|otp$|^otp(code|token|value|auth|secret|key|pass|pin|sms)$`,
  `^(${WHOSE}|card|atm|verify|security|debit|credit|sim|enter)pin$|pin(number|num|no)$`,
].join("|"));
// Words that are one together, written apart or run together, from where a word starts:
// api_key, accessKey, card-number, credit_card, one_time_code, twoFactorCode, verifyCode, mot_de_passe.
const CREDENTIAL_RUN = /^((api|access|private|secret|auth|encryption|signing)key|card(num|number|cvc|cvv|csc|code|pin)|cc(num|number|cvc|cvv|csc|code)|creditcard|debitcard|onetime|twofactor|motdepasse|socialsecurity|(seed|recovery|backup|mnemonic)phrase|(verify|verification|security|auth|access|sms|mfa|login|confirmation|recovery|backup)code)/;
// A PIN is one where the name ends with it or goes on to say so, and not where it's a pin on a
// map ("map_pin", "drop-pin", "pin-to-top"), nor a PIN code, which is a postcode in India and on
// every address form there. CSC is a card's code alone or as a code, and otherwise most often
// country, state and city; TAN is a bank's code the same way, and otherwise a colour.
const PIN_THEN = /^(number|num|no|confirm|confirmation|again|entry|digits?)$/, NOT_A_PIN = /^(map|drop|dropped|push|location|marker|geo|hair|safety|bowling)$/, CSC_THEN = /^(code|number|num|no)$/;
// What a name ends in when it's about a credential and can't be holding one, as a word or run on
// to the end of one (creditcardtype, pwdless). Only endings whose value is something else by its
// nature: a number of them or of their characters (count, length), a measure (strength), a time
// (expiry, expires, expiration, ttl), a yes or no (enabled, required), which kind out of a few
// (type: bearer, visa), and words that are shown to anyone who asks and aren't the credential (a
// hint, a security question; its answer is masked). Anything else it ends in could be where the
// credential itself goes (secret_url, token_link, otp_email, secret_name, password_mode), and is
// masked.
const ABOUT = "count|question|hint|length|strength|expiry|expires|expiration|ttl|types?|enabled|required";
const ABOUT_ONE = new RegExp(`^(${ABOUT})$`), ABOUT_RUN = new RegExp(`(password|passwd|pwd|token|secret|creditcard|card|key|otp|pin|mfa|code)(${ABOUT}|less)$`);
// And what only says what the element is: txtPasswordId, secret-input-id, password_field.
const ELEMENT_WORD = /^(id|input|field|box|txt|text|value|ctrl|control|el|elem|element)$/;
// (Written in other letters, where there are no words to split.)
const CREDENTIAL_ELSEWHERE = /пароль|密码|密碼|パスワード|비밀번호|كلمة|סיסמ/;
function credentialToken(token: string): boolean {
  if (CREDENTIAL_ELSEWHERE.test(token.toLowerCase())) return true;
  const latin = token.replace(/ł/g, "l").replace(/Ł/g, "L").replace(/ß/g, "ss").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/2fa/gi, " twofactor ");
  const words = latin.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  while (words.length > 1 && ELEMENT_WORD.test(words.at(-1)!)) words.pop();
  while (words.length > 1 && ELEMENT_WORD.test(words[0])) words.shift();
  const last = words.length - 1;
  const is = (w: string, i: number) =>
    CREDENTIAL_WORD.test(w) || CREDENTIAL_STEM.test(w) || CREDENTIAL_RUN.test(words.slice(i, i + 4).join(""))
    || (w === "pin" && (i === last || PIN_THEN.test(words[i + 1])) && !(i > 0 && NOT_A_PIN.test(words[i - 1])))
    || ((w === "csc" || w === "tan") && (i === last || CSC_THEN.test(words[i + 1])));
  const at = words.findIndex(is);
  if (at < 0) return false;
  // What it's about, unless the last word is itself one (password_reset_token).
  if (ABOUT_RUN.test(words[last])) return false;
  return !(at < last && ABOUT_ONE.test(words[last]) && !is(words[last], last));
}
export const credentialName = (name: string): boolean => name.split(/\s+/).some((token) => !!token && credentialToken(token));

// Whatever was typed into a masked field, taken out of a text wherever it shows up (as typed, as a
// form posts it, as JSON writes it): a password is posted to the server in a request this report keeps.
//
// How much of a text a value takes with it goes by its length. Eight characters or more are taken
// out wherever they are. Four to seven only where they stand whole, with no letter or digit
// against them: the password "admin" is in {"pw":"admin"} and isn't in "administrator". An
// underscore isn't a letter (login_admin), and neither are the letters of an escape: the 2 of %22
// before it, or the n of \n. Fewer than four (a card's three digits) only as the whole of a
// posted form's or JSON's value.
//
// A text may hold a value encoded more than once (JSON inside a form's field inside a query): each
// stretch of it between spaces, quotes, & and = is decoded as an address and as JSON until it
// stops changing, and if a value turns up only then, the whole stretch goes.
//
// In an address (`url`), before the ? or #, a short value that's a plain word of letters is left:
// a path isn't where a field's value goes, and /admin/users with its first word masked is a page
// replay can't find. (One with a digit or a sign in it, a code in /verify/493021, still goes.)
const WORDY = /[\p{L}\p{N}]/u;
// (What's before it may be an escape, whose last characters are letters or digits and no part of
// a word: %22, the same encoded again however many times (%2522, %252522), \n, \v, \0, \x41,
// \u000a, \u{a}.)
const BEFORE = String.raw`(?:(?<![\p{L}\p{N}])|(?<=%(?:25)*[0-9A-Fa-f]{2})|(?<=\\[bfnrtv0])|(?<=\\x[0-9A-Fa-f]{2})|(?<=\\u[0-9A-Fa-f]{4})|(?<=\\u\{[0-9A-Fa-f]{1,6}\}))`;
const AFTER = String.raw`(?![\p{L}\p{N}])`;
const unJson = (s: string) => s.replace(/\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})|\\u\{([0-9a-fA-F]{1,6})\}/g, (m, a, b, c) => { try { return String.fromCodePoint(parseInt(a ?? b ?? c, 16)); } catch { return m; } })
  .replace(/\\([bfnrtv0"'\\/])/g, (_, c: string) => ({ b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", 0: "\0" } as Record<string, string>)[c] ?? c);
const unUrl = (s: string) => s.replace(/\+/g, " ").replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
export function scrubber(secrets: Iterable<string>): (text: string, url?: boolean) => string {
  const anywhere = new Set<string>(), whole = new Set<string>(), wordless = new Set<string>(), value = new Set<string>();
  for (const s of secrets) {
    if (!s) continue;
    const forms = [s, encodeURIComponent(s), encodeURIComponent(s).replace(/%20/g, "+"), JSON.stringify(s).slice(1, -1)];
    for (const form of forms) (s.length >= 8 ? anywhere : s.length >= 4 ? whole : value).add(form);
    if (s.length >= 4 && s.length < 8 && !/^\p{L}+$/u.test(s)) for (const form of forms) wordless.add(form);
  }
  const longest = (forms: Set<string>) => [...forms].sort((a, b) => b.length - a.length);
  const stands = (f: string) => `${WORDY.test(f[0]) ? BEFORE : ""}${escapeRe(f)}${WORDY.test(f.at(-1)!) ? AFTER : ""}`;
  const any = longest(anywhere).map(escapeRe);
  const valued = longest(value).map(escapeRe).map((f) => `(?<=":\\s*")${f}(?=")|(?<=":\\s*)${f}(?=\\s*[,}\\]])|(?<==)${f}(?=[&\\s"']|$)`);
  const re = (parts: string[]) => (parts.length ? new RegExp(parts.join("|"), "gu") : null);
  const all = re([...any, ...longest(whole).map(stands), ...valued]), path = re([...any, ...longest(wordless).map(stands)]);
  if (!all) return (t) => t;
  // What's found as it's written, then what only shows once a stretch is decoded.
  const take = (t: string, by: RegExp | null): string => {
    if (!by) return t;
    const plain = t.replace(by, MASKED);
    if (!/[%\\+]/.test(plain)) return plain;
    return plain.split(/([\s"'&=?#<>,;]+)/).map((piece, i) => {
      if (i % 2 || !/[%\\+]/.test(piece)) return piece;
      // (Decoded until there's nothing left to decode, however many times it was encoded: each
      // round that changes it shortens it, so it ends.)
      let was = piece;
      for (let round = 0; round < 64; round++) {
        const now = unJson(unUrl(was));
        if (now === was) break;
        was = now;
        by.lastIndex = 0;
        if (by.test(was)) return MASKED;
      }
      return piece;
    }).join("");
  };
  return (t, url) => {
    if (!t) return t;
    if (!url) return take(t, all);
    const cut = t.search(/[?#]/);
    return take(cut < 0 ? t : t.slice(0, cut), path) + (cut < 0 ? "" : take(t.slice(cut), all));
  };
}

const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
// Is a parameter's name (of an address or a posted form), or a header's, one a credential goes in?
export const sensitiveParam = (k: string) => { const name = decodeSafe(k); return SENSITIVE_KEY.test(name) || SENSITIVE_PARAM.test(name); };
// name=value pairs joined by &, the values of those named like credentials masked.
const maskPairs = (pairs: string) => pairs.split("&").map((pair) => { const [k, ...v] = pair.split("="); return v.length && sensitiveParam(k) ? `${k}=${MASKED}` : pair; }).join("&");

// An address with the values of parameters named like credentials masked: in its query, and in
// its fragment when that carries parameters (#access_token=…, which is where a sign-in hands a
// token back, or a hash router's #/callback?code=…).
export function maskUrl(url: string): string {
  const hash = url.indexOf("#");
  const before = hash < 0 ? url : url.slice(0, hash);
  const q = before.indexOf("?");
  const head = q < 0 ? before : before.slice(0, q + 1) + maskPairs(before.slice(q + 1));
  if (hash < 0) return head;
  const fragment = url.slice(hash + 1), fq = fragment.indexOf("?");
  return `${head}#${fq >= 0 ? fragment.slice(0, fq + 1) + maskPairs(fragment.slice(fq + 1)) : fragment.includes("=") ? maskPairs(fragment) : fragment}`;
}

// A request's or answer's body with the values of fields named like credentials masked: JSON, or a posted form.
export const maskBody = (body: string): string => maskedBodyOf(body) ?? body;
// The same, or undefined for a body that is neither, whose credentials can't be looked for.
export function maskedBodyOf(body: string): string | undefined {
  const t = body.trim();
  if (/^[[{]/.test(t)) {
    try {
      const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk)
        : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SENSITIVE_KEY.test(k) && (typeof x === "string" || typeof x === "number") ? MASKED : walk(x)]))
        : v;
      return JSON.stringify(walk(JSON.parse(t)));
    } catch { /* not JSON after all */ }
  }
  if (/^[^=&\s]+=[^&\s]*(?:&[^=&\s]+=[^&\s]*)*$/.test(t)) return maskPairs(t);
  return t ? undefined : body;
}

// Masking as a report does it, in one place: what was typed into masked fields taken out, then
// whatever redaction knows as a credential, then cut short. A recording does this when it saves;
// the last five minutes' buffer (lookback.service.ts) as each thing arrives, so it never holds a
// secret, and then again when it saves, which changes nothing that was already masked.
export function masker(secrets: Iterable<string>) {
  const scrub = scrubber(secrets);
  const text = (s: string, max = MAX_TEXT) => redact(scrub(s)).slice(0, max);
  const url = (u: string) => redact(scrub(maskUrl(u), true)).slice(0, 2000);
  const locator = (l: StepLocator): StepLocator => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => text(String(x), 600)) : text(String(v), 600)])) as StepLocator;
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

// ---- what masked fields held ----

// The fields of one recording whose contents aren't kept, by their key (the page they're on and
// their css there, after those of any shadow hosts: a css path is only one thing's in its own
// root, on its own page), each with every value it
// held when something else was done (a click, a key, typing somewhere else): the one that was
// posted and then corrected as much as the one it ended with. Kept in memory only, and only to
// take those values out of everything else (scrubber). A field stays here once it's in, however it
// describes itself later: "show password" makes a password field a text one. open: the field being
// typed in now, whose last value the next keystroke replaces. past: what fields held that have
// since made way for newer ones. Plain data, so the extension can keep it in its session's storage.
type HeldValue = { text: string; at: number };
export type MaskedFields = { held: Record<string, HeldValue[]>; open?: string; past?: HeldValue[] };
export const noMaskedFields = (): MaskedFields => ({ held: {} });
const MAX_MASKED_FIELDS = 60, MAX_FIELD_VALUES = 10, MAX_PAST_VALUES = 200;
const has = (f: MaskedFields, css: string) => Object.prototype.hasOwnProperty.call(f.held, css);
// The page an address is of: where it is, without what was asked of it (?…) or where in it (#…).
export const pageOf = (url: string): string => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return ""; } };
// One field's key among those of a recording, a line each: the page it's on, the shadow hosts it's
// inside there (if any), then its css.
export const fieldKey = (url: string, l: StepLocator): string => `${pageOf(url)}\n${placeOn(l)}`;
const pageOfKey = (key: string) => key.slice(0, Math.max(0, key.indexOf("\n")));
// Are two texts within `k` changes of each other (a character put in, taken out or swapped)?
function within(a: string, b: string, k: number): boolean {
  if (Math.abs(a.length - b.length) > k) return false;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) { next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); least = Math.min(least, next[j]); }
    if (least > k) return false;
    row = next;
  }
  return row[b.length] <= k;
}
// Is what's typed into a field nobody knows as masked what a masked field of the same page held,
// or near it: with more typed after it, some of it gone, its case changed, or a character or two
// put in, taken out or swapped? Then it's that field drawn again as another element (a page that
// shows a password by putting a text field in the password field's place, under a new id), being
// corrected, and it's masked as the first was. (Near is one change, two from eight characters:
// "past" typed on a page whose password is "pass" is masked for nothing, which is the cheaper way
// to be wrong.)
const MAX_NEAR = 200;
function holdsMasked(f: MaskedFields, url: string, typed: string): boolean {
  if (typed.length < 4) return false;
  const page = pageOf(url), text = typed.toLowerCase();
  for (const key of Object.keys(f.held)) {
    if (pageOfKey(key) !== page) continue;
    for (const v of f.held[key]) {
      const held = v.text.toLowerCase();
      if (held.length < 4) continue;
      if (text.includes(held) || held.includes(text)) return true;
      if (text.length <= MAX_NEAR && held.length <= MAX_NEAR && within(text, held, Math.min(text.length, held.length) >= 8 ? 2 : 1)) return true;
    }
  }
  return false;
}

// What was heard, as this recording keeps it: typing into a field already known as masked is
// masked whatever the field says it is now, and what a masked field holds is remembered.
// (`was` is what the field held before the first edit heard in it: a redrawn field that held the
// secret is that field whatever is typed over it. It's looked at here and goes no further.)
export function heardMasked<H extends { step: NewStep; secret?: { css: string; text: string }; was?: string }>(h: H, f: MaskedFields, now = Date.now()): H {
  const was = h.was;
  if (was !== undefined) { h = { ...h }; delete h.was; }
  let out = h;
  if (h.step.kind === "type" && !h.step.masked && (has(f, fieldKey(h.step.url, h.step.target)) || holdsMasked(f, h.step.url, h.step.text) || (!!was && holdsMasked(f, h.step.url, was)))) out = { ...h, step: { ...h.step, text: "", masked: true as const }, secret: { css: fieldKey(h.step.url, h.step.target), text: h.step.text } };
  if (!out.secret) { delete f.open; return out; }
  const { css, text } = out.secret;
  if (!has(f, css)) {
    // Full: the oldest field that holds nothing makes way, or else the oldest, whose values are
    // kept to be taken out of the report all the same (it's no longer known as a field).
    const keys = Object.keys(f.held);
    if (keys.length >= MAX_MASKED_FIELDS) {
      const gone = keys.find((k) => !f.held[k].length) ?? keys[0];
      if (f.held[gone].length) f.past = [...(f.past ?? []), ...f.held[gone]].slice(-MAX_PAST_VALUES);
      delete f.held[gone];
    }
    f.held[css] = [];
  }
  const values = f.held[css], value = { text: text.slice(0, MAX_TEXT), at: now };
  if (f.open === css && values.length) values[values.length - 1] = value;
  else { values.push(value); if (values.length > MAX_FIELD_VALUES) values.shift(); }
  f.open = css;
  return out;
}
export const maskedCss = (f: MaskedFields): string[] => Object.keys(f.held);
// What to take out of everything else: every value a field held, the one that was posted and
// then corrected as much as the one it ended with, and what the fields that made way held. (How
// much of a text a short one takes with it is the scrubber's to decide.)
export const secretsOf = (f: MaskedFields): string[] => [...new Set([...Object.values(f.held).flat(), ...(f.past ?? [])].map((x) => x.text).filter(Boolean))];
// Values last typed before `cut` are forgotten (the fields stay known), except what a field on a
// page that `stays` holds now: typed six minutes ago, it's still in the field, and the request
// that posts it is yet to come. Answers whether any were forgotten, and when the oldest of those
// that will be was typed.
export function forgetSecrets(f: MaskedFields, cut: number, stays: (page: string, at: number) => boolean = () => false): { gone: boolean; oldest?: number } {
  let gone = false, oldest = Infinity;
  for (const css of Object.keys(f.held)) {
    const all = f.held[css], last = all.at(-1);
    const keep = all.filter((v) => v.at >= cut || (v === last && stays(pageOfKey(css), v.at)));
    if (keep.length !== all.length) { gone = true; f.held[css] = keep; if (f.open === css && !keep.length) delete f.open; }
    for (const v of keep) if (v.at >= cut) oldest = Math.min(oldest, v.at);
  }
  if (f.past?.length) {
    const keep = f.past.filter((v) => v.at >= cut);
    if (keep.length !== f.past.length) { gone = true; f.past = keep; }
    for (const v of keep) oldest = Math.min(oldest, v.at);
  }
  return { gone, ...(Number.isFinite(oldest) ? { oldest } : {}) };
}

// What a page answered when asked, before a picture of it, whether it's showing something that
// isn't kept (showing, in locators.service.ts): one of the recording's masked fields holding
// something readable, or any field on it that says by its own attributes what it is (a card
// number typed before Record was pressed, or into a field the page has since drawn again
// somewhere else). No answer, or one that isn't a plain no, is a yes.
export function showsSecret(answer: unknown): boolean {
  const a = answer as { held?: unknown; fields?: unknown } | null;
  if (!a || typeof a !== "object" || a.held !== false || !Array.isArray(a.fields)) return true;
  return a.fields.some((f) => !f || typeof f !== "object" || !!maskedField(f as FieldInfo));
}

// ---- which bodies are kept ----

// A report keeps what only so many requests sent and were answered. Which ones: those that failed
// first (they're what the report is about), then the newest, so a chatty page's early calls don't
// use it all up before the one that went wrong.
export function worthBodies<R extends { at: number; status?: number; error?: string }>(requests: R[], max: number): Set<R> {
  const failed = (r: R) => !!r.error || (r.status ?? 0) >= 400;
  return new Set([...requests].sort((a, b) => Number(failed(b)) - Number(failed(a)) || b.at - a.at).slice(0, max));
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

// Is it a field whose contents a recording doesn't keep? Those above, and one named like a
// credential (an API key pasted into <input name="api_key">): wider than what the crew is kept
// out of, since leaving out too much of a report costs little.
export function maskedField(f: FieldInfo | null): string | null {
  const known = sensitiveField(f);
  if (known || !f) return known;
  return typeof f.name === "string" && credentialName(f.name) ? "a field named like a credential" : null;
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
  // (All of the chain or none of it: part of one leads somewhere else.)
  const hosts = o.hosts;
  if (Array.isArray(hosts) && hosts.length && hosts.length <= MAX_HOSTS && hosts.every((h) => typeof h === "string" && h && h.length <= 600 && !h.includes("\n"))) out.hosts = [...hosts];
  return out;
}
export const MAX_HOSTS = 8;

// A frame that looks, by its title, name or address, like one that takes a payment or a sign-in:
// what's typed in it isn't heard, so it can't be masked, and no picture is kept while it shows.
const GUARDED_FRAME = /pay|card|checkout|billing|stripe|braintree|adyen|klarna|log[-_ ]?in|sign[-_ ]?in|oauth|\bauth(entication|orize|orization)?\b|\bsso\b|passw|passcode|one[-_ ]?time|\botp\b|captcha/i;
// (hidden: the frame is inside a closed shadow root, so the page's recorder is told of the element
// holding the root and can't see the frame at all, its address included. What it takes can't be
// guessed at, so it's kept as a guarded one is.)
export function frameNote(m: { title?: unknown; name?: unknown; src?: unknown; hidden?: unknown }): { text: string; guarded: boolean } {
  if (m.hidden === true) return { guarded: true, text: frameText("", "hidden") };
  const s = (v: unknown) => (typeof v === "string" ? v.slice(0, 2000) : "");
  let host = "", path = "";
  try { const u = new URL(s(m.src)); if (/^https?:$/.test(u.protocol)) { host = u.host; path = u.pathname; } } catch { /* about:blank, srcdoc, or nothing */ }
  const guarded = GUARDED_FRAME.test(`${s(m.title)} ${s(m.name)} ${host}${path}`);
  return { guarded, text: frameText(host, guarded) };
}
// (Only the frame's site is named: its title is the page's to write, and a note reads as yours.)
const FRAME_GUARDED = " It looks like one that takes a payment or a sign-in, so no picture is kept while it's showing.";
const FRAME_HIDDEN = " It's inside a part of the page the recorder can't see into, so no picture is kept while that part is on the page.";
const frameText = (host: string, guarded: boolean | "hidden") => `Focus went into a frame here${host ? ` (${host})` : ""}: what's done inside a frame isn't recorded, so there may be steps missing.${guarded === "hidden" ? FRAME_HIDDEN : guarded ? FRAME_GUARDED : ""}`;

// A key that types a character, pressed where the recorder can't tell what's being typed into.
// A page can keep a field in a closed shadow root, and then the page's recorder is told of the
// element that holds the root and never of the field: it can't know a password field from a
// search box, so every key would be kept as a plain key step, a password's included. So none is:
// the keys become one note, and the element is held with the masked fields (holding nothing) so
// pictures wait while it shows. A key that types nothing (Enter, Tab, an arrow) and a shortcut
// are still steps.
//
// Which key types a character: one character, with no ctrl or meta held, or with ctrl and alt
// together (AltGr, which is how @ and € are typed on many keyboards, is both).
export const typesCharacter = (key: string, modifiers: string[]): boolean =>
  [...key].length === 1 && !modifiers.includes("meta") && (!modifiers.includes("ctrl") || modifiers.includes("alt"));
// Where a closed root can be: any custom element, and the plain elements attachShadow takes.
const CAN_HOST = /^(article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/;
export const canHostShadow = (tag: string): boolean => tag.includes("-") || CAN_HOST.test(tag);
// Going by the step alone, with no word from the page on what it could see (a report from a file,
// or a page's recorder from before it said): a typing key at anything that could hold a closed
// root, or at a field itself (an older recorder kept Alt- and AltGr-typed characters as key steps
// even there, and what a field takes is its type step's to hold).
export const typedBlind = (s: { key: string; modifiers: string[]; target?: StepLocator }): boolean =>
  !!s.target && typesCharacter(s.key, s.modifiers) && (canHostShadow(s.target.tag) || /^(input|textarea)$/.test(s.target.tag));
const COMPONENT = /^[a-z][a-z0-9._-]{0,60}$/;
const CLOSED_SAID = "A page can keep a field there where the recorder can't tell what it is, so the keys aren't recorded";
const CLOSED_HELD = ", and no picture is kept while it's showing.";
// held: pictures wait while it shows (it's sure, or likely by its name, that a field is hidden there).
export const closedNote = (tag: string, held = true) =>
  `Keys were typed at ${COMPONENT.test(tag) ? `<${tag}>` : "a part of the page"} here. ${CLOSED_SAID}${held ? CLOSED_HELD : "."}`;

// The recorder's own notes as a report from a file has them, in the recorder's words again: such
// a note is shown as the recorder's and not as "Note: …", so its words aren't the file's to choose.
// Only which site a frame was on, whether it looked guarded, and which component, are taken from it.
export function recorderNote(kind: "frame" | "closed", text: string): string {
  if (kind === "closed") return closedNote(/^Keys were typed at <([^<>\s]{1,61})> here\./.exec(text)?.[1] ?? "", !text.endsWith(`${CLOSED_SAID}.`));
  const host = /^Focus went into a frame here \(([a-z0-9.-]{1,253}(?::\d{1,5})?)\): /i.exec(text)?.[1] ?? "";
  return frameText(host.toLowerCase(), text.endsWith(FRAME_HIDDEN) ? "hidden" : text.endsWith(FRAME_GUARDED));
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
export function heardStep(payload: string, here: string, now = Date.now(), ear?: string): { step: NewStep; when: number; secret?: { css: string; text: string }; was?: string } | null {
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
    if (maskedField(m.field && typeof m.field === "object" ? (m.field as FieldInfo) : null)) return { when, step: { kind: "type", target, text: "", masked: true, at: 0, url }, secret: { css: fieldKey(url, target), text: m.text } };
    return { when, step: { kind: "type", target, text: m.text.slice(0, MAX_TEXT), at: 0, url }, ...(typeof m.was === "string" && m.was ? { was: m.was.slice(0, MAX_TEXT) } : {}) };
  }
  if (m.kind === "select" && target && typeof m.value === "string") return { when, step: { kind: "select", target, value: m.value.slice(0, 500), ...(typeof m.option === "string" && m.option ? { option: m.option.slice(0, 120) } : {}), at: 0, url } };
  if (m.kind === "key" && typeof m.key === "string" && m.key.length <= 20) {
    const modifiers = (Array.isArray(m.modifiers) ? m.modifiers : []).filter((x): x is string => ["alt", "ctrl", "meta", "shift"].includes(x as string));
    // The page says whether it could see what the key was typed into (blind: it couldn't, and then
    // it doesn't say which key either). A page that doesn't say is judged by the step alone.
    // (A typing key at a field is never a step: the field's text is, masked or not.)
    if (m.blind !== true && target && /^(input|textarea)$/.test(target.tag) && typesCharacter(m.key, modifiers)) return null;
    const blind = m.blind === true || (m.blind !== false && typedBlind({ key: m.key, modifiers, target }));
    if (blind) {
      const at: StepLocator = target ?? { tag: "body", css: "body" };
      // Pictures wait while it shows when a field is surely hidden there (sure: the element can't
      // have taken the key itself, or Chrome said so), or when it has the name of something that
      // takes a payment or a sign-in. An element that takes keys itself, and may or may not hide
      // a field, keeps its pictures: only the keys go.
      const held = m.sure !== false || GUARDED_FRAME.test(typeof m.hint === "string" ? m.hint.slice(0, 400) : "");
      return { when, step: { kind: "note", text: closedNote(at.tag, held), closed: true, at: 0, url }, ...(held ? { secret: { css: fieldKey(url, at), text: "" } } : {}) };
    }
    if (!m.key) return null;
    const seen = m.blind === false && typedBlind({ key: m.key, modifiers, target });
    return { when, step: { kind: "key", key: m.key, code: typeof m.code === "string" ? m.code.slice(0, 20) : "", modifiers, ...(target ? { target } : {}), ...(seen ? { seen: true as const } : {}), at: 0, url } };
  }
  if (m.kind === "scroll") return { when, step: { kind: "scroll", x: num(m.x), y: num(m.y), ...(target ? { target } : {}), at: 0, url } };
  // Focus went into a frame: a note in the recorder's words, and, for one that may be typed a
  // card or a password, the frame kept with the masked fields (holding nothing) so pictures wait.
  if (m.kind === "frame" && target) {
    const { text, guarded } = frameNote(m);
    return { when, step: { kind: "note", text, frame: true, at: 0, url }, ...(guarded ? { secret: { css: fieldKey(url, target), text: "" } } : {}) };
  }
  return null;
}
