// Keeping credentials out of the camp's records. The feed, transcripts, traces, the quest log,
// the error log and the archive are kept for a long time and read back to learn from, so a key
// that passed through a run (a .env read aloud, a token in a command's output) must not sit in
// them. Two things are replaced with [redacted:<kind>]:
//   - the exact value of any secret this process knows (keys in its environment, tokens handed
//     to registerSecret by whoever loaded them), wherever it shows up;
//   - text in the well-known shape of a credential (an Anthropic, GitHub or GitLab key, a JWT, a
//     private key block, a password inside a URL, curl's -u, a Cookie header…);
//   - a value given a credential's name (`GITHUB_TOKEN=…`, `password: …`, `"api_key": "…"`), but
//     only where the name ENDS in the word (so `max_tokens=4096` stays) and the value looks like
//     one: not a substitution (`$TOKEN`, `${…}`, `process.env.X`), not code (`getToken()`,
//     `config.token`), not a stand-in (`<your-token>`, `***`), and, when it isn't in quotes, with a
//     digit or a symbol in it, so the next word of a sentence ("the token: authentication…") stays.
// A note is read back into every prompt after, so a pasted key is worth losing a little code over;
// these checks keep that little. Working state a run resumes from (camp/runs, camp/spill) is not
// redacted; it has to match what the model saw.
//
// Safe to run over a line of JSON: no pattern can match across a string's closing quote, and
// what's put in its place needs no escaping.
//
// Nothing imported from the rest of the camp but the list of secret names (which imports nothing), so
// anything can use it without import cycles.

import { passwordIn, secretVar } from "./secretnames.js";

// Patterns in the shape of a credential.
// `keep` is what stays in front of the redacted part ($1: the scheme and user of a URL, the word Bearer).
// `secret`, where a pattern has one, decides from its value (group 2) whether this one is a credential;
// group 1 is kept in front of it. A match it says no to is left as it was.
//
// The vendor shapes, the labelled-value rule and the curl and cookie rules are adapted from
// agent-beacon's pkg/asymptoteobserve/privacy.go (https://github.com/asymptote-labs/agent-beacon),
// MIT License, Copyright (c) 2026 Asymptote Labs: its rules, rewritten for JS, not its engine.
type Pattern = { kind: string; re: RegExp; keep?: string; secret?: (value: string) => boolean };

// A key's name ends in one of these words: `GITHUB_TOKEN`, `api_key`, `"password"`, `AWS_SECRET_ACCESS_KEY`.
// It must END in it, so `max_tokens=4096` and `input_tokens: 812` stay as they were.
const LABEL = String.raw`[A-Za-z0-9_.-]*?(?:api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|token|secret|password|passwd|passphrase|credentials?)`;
// Between a name and its value: = and :, Go's :=, make's ::=, :::=, ?= and +=. Longest first. Before
// a quoted value, also the => of Ruby, PHP and Perl hashes (before a bare one it's mostly a JS arrow).
const OP = String.raw`(?::::=|::=|:=|\?=|\+=|[:=])`;
const OP_QUOTED = String.raw`(?::::=|::=|:=|=>|\?=|\+=|[:=])`;
// A name in quotes may close its quote (escaped too, inside a line of JSON) before the operator.
const LABEL_CLOSE = String.raw`(?:\\?["'])?`;

// Not a value but where one comes from: `$TOKEN`, `${TOKEN}`, `$(gh auth token)`, `%TOKEN%`,
// `{{ secrets.TOKEN }}`, `process.env.TOKEN`; or a stand-in: `<your-token>`, `***`, `changeme`, or a
// marker something else already put in its place (`[masked]`, `[hidden]`).
const SUBSTITUTION = /^(?:\$\{?[A-Za-z_]|\$\(|%[A-Za-z_][\w]*%|\{\{|<[^>]*>?$|(?:process\.env|import\.meta\.env|os\.environ|env)[.[])/;
const PLACEHOLDER = /^(?:\[[\w :-]*\]?|\*+|x+|\.{3,}|…|true|false|null|none|nil|undefined|changeme|example|redacted|secret|password|your[-_ ].*)$/i;
const DOTTED = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/; // config.token, this.secret: code, not a value
const MIN_VALUE = 8;

// A value someone wrote in quotes: a literal, unless it's a substitution or a stand-in.
function quotedSecret(v: string): boolean {
  return v.length >= MIN_VALUE && !v.startsWith("[redacted:") && !SUBSTITUTION.test(v) && !PLACEHOLDER.test(v) && !DOTTED.test(v);
}
// A bare value: as above, and not code (`getToken()`, `config.token`), and not a plain word, which in
// a note is far more often the next word of a sentence ("the token: authentication happens…") than a
// password. A credential has a digit or a symbol in it.
function bareSecret(v: string): boolean {
  return quotedSecret(v) && !v.includes("(") && /[\d+/=!@#%^&*~_-]/.test(v);
}
// A cookie string is name=value pairs; anything else after "Cookie:" is prose or a file name.
const cookieSecret = (v: string) => v.includes("=") && !v.startsWith("[redacted:") && !SUBSTITUTION.test(v.trim());
const curlSecret = (v: string) => v.length >= 3 && !v.startsWith("[redacted:") && !SUBSTITUTION.test(v);

const PATTERNS: Pattern[] = [
  { kind: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[A-Za-z0-9+/=\s]|\\[nrt])+?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "api-key", re: /\bsk-(?:proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{32,}/g },
  { kind: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})/g },
  { kind: "gitlab-token", re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { kind: "slack-token", re: /\b(?:xox[abeposr]-|xapp-)[A-Za-z0-9-]{10,}/g },
  { kind: "aws-key", re: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { kind: "google-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "google-oauth", re: /\bya29\.(?:c\.)?[0-9A-Za-z_-]{20,}/g },
  { kind: "atlassian-token", re: /\bATATT3[A-Za-z0-9_=-]{20,}/g },
  { kind: "stripe-key", re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: "stripe-webhook", re: /\bwhsec_[A-Za-z0-9]{32,}/g },
  { kind: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}/g },
  { kind: "huggingface-token", re: /\bhf_[A-Za-z0-9]{30,}/g },
  { kind: "vault-token", re: /\bhv[sbr]\.[A-Za-z0-9_-]{24,}/g },
  { kind: "groq-key", re: /\bgsk_[A-Za-z0-9]{52}\b/g },
  { kind: "perplexity-key", re: /\bpplx-[A-Za-z0-9]{48}\b/g },
  { kind: "replicate-token", re: /\br8_[A-Za-z0-9_-]{37}/g },
  { kind: "xai-key", re: /\bxai-[A-Za-z0-9_]{80}\b/g },
  { kind: "langsmith-key", re: /\blsv2_(?:pt|sk)_[0-9a-f]{32}_[0-9a-f]{10}\b/g },
  { kind: "pinecone-key", re: /\bpcsk_[A-Za-z0-9]{5,6}_[A-Za-z0-9]{63}\b/g },
  { kind: "digitalocean-token", re: /\bdo[por]_v1_[0-9a-f]{64}\b/g },
  { kind: "databricks-token", re: /\bdapi[0-9a-f]{32}(?:-\d)?\b/g },
  { kind: "pypi-token", re: /\bpypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,}/g },
  { kind: "shopify-token", re: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g },
  { kind: "linear-key", re: /\blin_api_[A-Za-z0-9]{40}\b/g },
  { kind: "doppler-token", re: /\bdp\.pt\.[A-Za-z0-9]{43}\b/g },
  { kind: "sendgrid-key", re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g },
  { kind: "postman-key", re: /\bPMAK-[a-fA-F0-9]{24}-[a-fA-F0-9]{34}\b/g },
  { kind: "docker-token", re: /\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}/g },
  { kind: "supabase-key", re: /\b(?:sbp_(?:oauth_|v0_)?[a-f0-9]{40}\b|sb_secret_[A-Za-z0-9_-]{22}_[A-Za-z0-9_-]{8,})/g },
  { kind: "netlify-token", re: /\bnfp_[A-Za-z0-9_]{36}\b/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // "Bearer <token>": a token has a digit in it, which a sentence about bearer tokens doesn't.
  { kind: "bearer", re: /\b(Bearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}/g, keep: "$1" },
  { kind: "basic-auth", re: /\b(authorization\\?["']?\s*[:=]\s*\\?["']?Basic\s+)[A-Za-z0-9+/=]{8,}/gi, keep: "$1" },
  // (Not what an earlier pattern already replaced: a GitHub token in a URL keeps its own label.)
  { kind: "password", re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'\\]+:)(?!\[redacted:)[^\s@/"'\\]{3,}(?=@)/gi, keep: "$1" },
  // curl's basic auth (`-u user:pass`, `-uuser:pass`, `--user`, `--proxy-user`): the user and the colon
  // stay. Only on a curl line, so `docker run -u 1000:1000` is left alone.
  { kind: "curl-password", re: /(\bcurl\b[^\n]*?\s(?:-[a-z]*u\s*|--(?:proxy-)?user(?:=|\s+))["']?[^:\s"'\\]*:)([^\s"'\\]+)/gi, secret: curlSecret },
  // curl's cookie flag with cookies in it (`-b 'sid=x; csrf=y'`, `--cookie sid=x`); one with no `=`
  // names a cookie file, which stays.
  { kind: "cookie", re: /(\bcurl\b[^\n]*?\s(?:-[a-z]*b\s*|--cookie(?:=|\s+))(?:\\?["']))([^"'\n\\]+)/gi, secret: cookieSecret },
  { kind: "cookie", re: /(\bcurl\b[^\n]*?\s(?:-[a-z]*b\s*|--cookie(?:=|\s+)))([^\s"'\\]+)/gi, secret: cookieSecret },
  // A Cookie or Set-Cookie header, where a header can start (a line, a quote, curl's -H), so a
  // sentence with "cookie:" in it keeps its words. Its whole value is a session.
  { kind: "cookie", re: /((?:^|\\n|["']|(?:-H|--header)(?:=|\s+)\\?["']?)[ \t]*(?:set-)?cookie\\?["']?[ \t]*:[ \t]*\\?["']?)([^\n"'\\]+)/gim, secret: cookieSecret },
  // A value given a credential's name, in prose, shell, an env file, YAML, TOML or JSON:
  // `export GITHUB_TOKEN=…`, `password: …`, `{"api_key": "…"}`. Quoted, the value runs to its closing
  // quote (escaped or not); bare, to a blank or the punctuation that ends it, and never through a `\`,
  // so in a line of JSON it can't run past the string it's in. Last, so a value an earlier pattern
  // already replaced keeps that pattern's label.
  { kind: "secret", re: new RegExp(String.raw`(\b${LABEL}${LABEL_CLOSE}[ \t]*${OP_QUOTED}[ \t]*\\?")((?:[^"\\\n]|\\[^"'\n])+)`, "gi"), secret: quotedSecret },
  { kind: "secret", re: new RegExp(String.raw`(\b${LABEL}${LABEL_CLOSE}[ \t]*${OP_QUOTED}[ \t]*\\?')((?:[^'\\\n]|\\[^"'\n])+)`, "gi"), secret: quotedSecret },
  { kind: "secret", re: new RegExp(String.raw`(\b${LABEL}[ \t]*${OP}[ \t]*)([^\s"'\x60,;)}\]<>&\\]+)`, "gi"), secret: bareSecret },
];

// ---- secrets this process knows the value of ----

const MIN_SECRET = 12; // shorter than this and it would start hiding ordinary words
const known = new Map<string, string>(); // value → kind
let knownRe: RegExp | null = null;
let knownStale = false;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Tell the redactor about a secret's value (a token read from the keychain, a key from settings).
// Its JSON-escaped form is covered too, for records that are lines of JSON.
export function registerSecret(value: string | undefined | null, kind = "secret") {
  const v = value?.trim();
  if (!v || v.length < MIN_SECRET || known.has(v)) return;
  known.set(v, kind);
  const escaped = JSON.stringify(v).slice(1, -1);
  if (escaped !== v) known.set(escaped, kind);
  knownStale = true;
}

// Keys in the environment: a variable whose name says it's a credential and whose value looks
// like one (not a path, a URL or a sentence). Looked at again now and then: settings can add keys
// while the camp runs.
const SCAN_EVERY = 30_000;
let scanned = -Infinity;
function scanEnv(now: number) {
  if (now - scanned < SCAN_EVERY) return;
  scanned = now;
  for (const [name, value] of Object.entries(process.env)) {
    if (!value) continue;
    registerSecret(passwordIn(value), "secret"); // DATABASE_URL and the like: the password in the address
    if (!secretVar(name)) continue;
    if (value.length < 16 || /\s/.test(value) || /^(\/|~|\.|[a-z]+:\/\/)/i.test(value)) continue;
    registerSecret(value, "secret");
  }
}

function knownPattern(): RegExp | null {
  if (knownStale) {
    knownStale = false;
    // Longest first, so a secret that contains another is replaced whole.
    const values = [...known.keys()].sort((a, b) => b.length - a.length);
    knownRe = values.length ? new RegExp(values.map(escapeRe).join("|"), "g") : null;
  }
  return knownRe;
}

// The text with credentials replaced. Text with nothing to hide comes back as the same string.
export function redact(text: string, now = Date.now()): string {
  if (!text) return text;
  scanEnv(now);
  let out = text;
  const exact = knownPattern();
  if (exact) out = out.replace(exact, (m) => `[redacted:${known.get(m) ?? "secret"}]`);
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    if (!p.re.test(out)) continue;
    p.re.lastIndex = 0;
    const secret = p.secret;
    out = secret
      ? out.replace(p.re, (m: string, kept: string, value: string) => (secret(value) ? `${kept}[redacted:${p.kind}]` : m))
      : out.replace(p.re, `${p.keep ?? ""}[redacted:${p.kind}]`);
  }
  return out;
}

// Every string inside a value redacted (object keys are left as they are). For a record that is
// handed on as an object, not written as a line.
export function redactDeep<T>(value: T, now = Date.now()): T {
  if (typeof value === "string") return redact(value, now) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, now)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, now);
    return out as T;
  }
  return value;
}

// For JSON.stringify(value, redactJson): every string redacted as it's written, without a copy of
// the value being made first. A thinking block's signature, and a redacted thinking block's data,
// only work exactly as they came from the model (a transcript is sent back with them in it), so
// those two are never touched.
export function redactJson(this: unknown, key: string, value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (key === "signature" || (key === "data" && (this as { type?: unknown } | null)?.type === "redacted_thinking")) return value;
  return redact(value);
}

// ---- one secret a command was given, out of what it prints ----

// value: the secret itself. kind: what stands in for it says, [redacted:<kind>].
export type Hidden = { value: string; kind: string };
// The exact value of one secret replaced, and nothing else touched.
export const maskValue = (text: string, secret: string | undefined, kind = "secret"): string =>
  secret ? text.split(secret).join(`[redacted:${kind}]`) : text;

// The same for output that arrives in pieces, where the value can be cut in two. The end of a piece
// that could be the start of the value is held back until the next one settles it. `pause` is for
// when nothing more has come for a moment (a prompt that happens to end in the value's first letter):
// it gives back what's held when that's a few characters, and goes on holding more than that. `end`
// gives back the rest once nothing more is coming, or the marker when enough of the value is there to
// matter. With no secret it hands every piece straight through.
const TELLING = 8;
export type Mask = { push: (text: string) => string; pause: () => string; end: () => string; holding: () => boolean };
export function maskStream(secret: string | undefined, kind = "secret"): Mask {
  if (!secret) return { push: (text) => text, pause: () => "", end: () => "", holding: () => false };
  let held = "";
  const letGo = () => { const was = held; held = ""; return was; };
  return {
    push(text) {
      const all = maskValue(held + text, secret, kind);
      let n = Math.min(secret.length - 1, all.length);
      while (n > 0 && !all.endsWith(secret.slice(0, n))) n--;
      held = all.slice(all.length - n);
      return all.slice(0, all.length - n);
    },
    pause: () => (held.length < TELLING ? letGo() : ""),
    end: () => { const was = letGo(); return was.length < TELLING ? was : `[redacted:${kind}]`; },
    holding: () => held !== "",
  };
}

export function forgetSecretsForTests() { known.clear(); knownRe = null; knownStale = false; scanned = -Infinity; }
