// Keeping credentials out of the camp's records. The feed, transcripts, traces, the quest log,
// the error log and the archive are kept for a long time and read back to learn from, so a key
// that passed through a run (a .env read aloud, a token in a command's output) must not sit in
// them. Two things are replaced with [redacted:<kind>]:
//   - the exact value of any secret this process knows (keys in its environment, tokens handed
//     to registerSecret by whoever loaded them), wherever it shows up;
//   - text in the well-known shape of a credential (an Anthropic or GitHub key, a JWT, a private
//     key block, a password inside a URL…).
// It is deliberately narrow: nothing is guessed from a name like "token = …", because in a
// codebase that hides ordinary code and leaves the record useless. Working state a run resumes
// from (camp/runs, camp/spill) is not redacted; it has to match what the model saw.
//
// Safe to run over a line of JSON: no pattern can match across a string's closing quote, and
// what's put in its place needs no escaping.
//
// No imports from the rest of the camp, so anything can use it without import cycles.

type Pattern = { kind: string; re: RegExp; keep?: string };

// `keep` is what stays in front of the redacted part ($1: the scheme and user of a URL, the word Bearer).
const PATTERNS: Pattern[] = [
  { kind: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[A-Za-z0-9+/=\s]|\\[nrt])+?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "api-key", re: /\bsk-(?:proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{32,}/g },
  { kind: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { kind: "slack-token", re: /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "aws-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "google-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "atlassian-token", re: /\bATATT3[A-Za-z0-9_=-]{20,}/g },
  { kind: "stripe-key", re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  // "Bearer <token>": a token has a digit in it, which a sentence about bearer tokens doesn't.
  { kind: "bearer", re: /\b(Bearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}/g, keep: "$1" },
  { kind: "basic-auth", re: /\b(authorization\\?["']?\s*[:=]\s*\\?["']?Basic\s+)[A-Za-z0-9+/=]{8,}/gi, keep: "$1" },
  // (Not what an earlier pattern already replaced: a GitHub token in a URL keeps its own label.)
  { kind: "password", re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'\\]+:)(?!\[redacted:)[^\s@/"'\\]{3,}(?=@)/gi, keep: "$1" },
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
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i;
const SCAN_EVERY = 30_000;
let scanned = -Infinity;
function scanEnv(now: number) {
  if (now - scanned < SCAN_EVERY) return;
  scanned = now;
  for (const [name, value] of Object.entries(process.env)) {
    if (!value || !SECRET_NAME.test(name)) continue;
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
    out = out.replace(p.re, `${p.keep ?? ""}[redacted:${p.kind}]`);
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

export function forgetSecretsForTests() { known.clear(); knownRe = null; knownStale = false; scanned = -Infinity; }
