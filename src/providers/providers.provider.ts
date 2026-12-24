import { legacyOnly } from "../services/chatgpt/scope.service.js";
// Other models: DeepSeek, Gemini, Groq, OpenAI (ChatGPT's models) and OpenRouter, beside Claude.
//
// All five accept the same request shape (OpenAI's chat completions), so one adapter serves
// them. A model from one of them is named "<provider>:<model>" wherever the camp names a model
// ("groq:llama-3.3-70b-versatile"), and anything named that way is sent here instead of to
// Claude. The camp's own loop stays the same: this file turns its request into the provider's
// shape and the provider's reply back into the camp's.
//
// Your keys are kept in camp/providers.json, readable only by you and off limits to every crew
// member, and are never sent to the page. Each one is checked with the provider before it's kept.
// DEEPSEEK_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY and OPENROUTER_API_KEY set where
// the camp starts are used instead.
//
// What these providers don't have: Claude's web search and fetch (those tools are left out for a
// crew member running on one), and mostly a listed price (costs.service.ts: DeepSeek's and OpenAI's
// models have one, and the rest count as $0, which no budget can stop, until you say what they
// cost in Settings → Models). Effort levels only where a model takes reasoning_effort (OpenAI's reasoning models, Groq's gpt-oss): efforts below.

import Anthropic from "@anthropic-ai/sdk";
import { rmSync } from "node:fs";
import { emit } from "../services/run/events.service.js";
import { providerApproved, setProviderApproved, type Effort } from "../services/outposts/settings.service.js";
import { mustHaveRead, readJsonFile, readJsonOr, writeJsonAtomic } from "../utils/atomic.js";
import { fileStamp } from "../utils/helpers.js";
import { campFile } from "../config/paths.js";
import { rememberToolRoute, toolRoute } from "../stores/toolroutes.store.js";
import { registerSecret } from "../utils/redact.js";
import { retryAfterMs } from "../utils/retryafter.js";
import { noteFree } from "../services/run/costs.service.js";
import { pdfTextKnown, readPdfs } from "../services/run/pdftext.service.js";

export const PROVIDERS_PATH = campFile("providers.json");
export type ProviderId = "deepseek" | "gemini" | "groq" | "openai" | "openrouter";
// check: a path that only answers a valid key. OpenRouter's model list is public, so listing it proves nothing about a key.
// thinks: its models reason before they answer, and want that reasoning sent back with every later
// request of a run (DeepSeek answers 400 without it once tools are in play). paid: you pay by the
// token, and its limit is on requests at once rather than a free tier's requests a minute.
// completionTokens: it wants the reply's allowance as max_completion_tokens (OpenAI's reasoning
// models answer 400 to max_tokens). chat: which of its listed models can hold a conversation here.
// maxOut: the most a model may be asked to write, where it's less than the camp asks for.
// reasons: this model thinks before it answers, and that thinking counts against the allowance.
// tools: how this model calls tools: "plain" through chat completions only with its thinking
// turned off, "responses" only through the provider's Responses API (responses: it has one).
// thinksUnasked: this model may think before it answers and there's no setting sent here to say how
// little, so a small job on it is given room for that and nothing else changes.
// sees: this model is one that takes pictures, going by its name, where the provider's list doesn't say.
// signs: its thinking models sign the tool calls they make (a thought signature), and want each
// signature back on its call in every later request of a run: Gemini 3 and later answer 400
// without it. efforts: the effort levels this model takes as reasoning_effort, which you can pick
// for it as you do for Claude's; one that takes any is sent medium when none is picked.
// headersLate: it sends nothing back on a streamed call, response headers included, until the
// first words of the reply are ready, so its thinking is spent before the headers and not after
// (Gemini's OpenAI endpoint, timed in December 2026: 2 s to headers on a one-word reply, 55 s on a
// hard question, the first event with them both times).
type Preset = { id: ProviderId; name: string; baseUrl: string; env: string; keysAt: string; privacy: string; check?: string; thinks?: true; signs?: true; paid?: true; headersLate?: true;
  completionTokens?: true; responses?: true; chat?: (id: string) => boolean; blind?: (id: string) => boolean; maxOut?: (id: string) => number | undefined; reasons?: (id: string) => boolean;
  thinksUnasked?: (id: string) => boolean; sees: (id: string) => boolean; tools?: (id: string) => "plain" | "responses" | undefined; efforts?: (id: string) => Effort[]; title?: (id: string) => string };
// OpenAI lists everything it sells under /models: images, speech, embeddings, moderation, and
// models that only its newer Responses API serves (the -pro and codex ones). Only the chat models
// are kept, and not their dated snapshots (gpt-4o-2024-08-06), which would crowd the pickers.
const openaiChat = (id: string) => /^(gpt-\d|chatgpt-|o[1-9])/.test(id) && !/^gpt-(3\.5|4)(-|$)/.test(id)
  && !/image|dall-e|moderation|realtime|audio|transcribe|tts|search|computer-use|instruct|codex|deep-research|embedding|cyber|rosalind|-pro(-|$)/.test(id)
  && !/-\d{4}(-\d{2}-\d{2})?$/.test(id);
// From OpenAI's model pages (developers.openai.com/api/docs/models, November 2026): GPT-6.1 Terra
// calls tools only through the Responses API; GPT-6 Luna, through chat completions, only with its
// reasoning effort set to none. GPT-6.2 Sol was the same as Luna until December 2026, when it
// began refusing none as well as tools while it reasons: it goes through the Responses API too.
// GPT-6.3 Astra is here by its own refusal (December 2026), which names only /v1/responses. A
// model not named here that refuses tools one way is asked again the other way, and if it refuses
// both, through the Responses API; the camp remembers which way it took (providerChat).
export const openaiTools = (id: string): "plain" | "responses" | undefined => (/^gpt-6(\.\d+)?-(terra|sol|astra)/.test(id) ? "responses" : /^gpt-6(\.\d+)?-luna/.test(id) ? "plain" : undefined);
const openaiReasons = (id: string) => /^(o[1-9]|gpt-([5-9]|\d{2}))/.test(id) && !/chat/.test(id);
// OpenAI's reasoning models take low, medium and high; GPT-5.2 and later take xhigh too.
const openaiEfforts = (id: string): Effort[] => (!openaiReasons(id) ? [] : /^gpt-(5\.[2-9]|[6-9]|\d{2})/.test(id) ? ["low", "medium", "high", "xhigh"] : ["low", "medium", "high"]);
export const PROVIDERS: Preset[] = [
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com", env: "DEEPSEEK_API_KEY", keysAt: "https://platform.deepseek.com/api_keys", thinks: true, paid: true, sees: () => false,
    privacy: "A Chinese company: its privacy policy says what it collects is kept in China. You pay up front, by the token. Check its terms cover your work before sending anything confidential." },
  { id: "gemini", name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", env: "GEMINI_API_KEY", keysAt: "https://aistudio.google.com/apikey", signs: true, headersLate: true, sees: () => true, thinksUnasked: (id) => /^gemini-(2\.5|[3-9]|\d{2})/.test(id),
    privacy: "On the free tier, Google may use what you send to improve its products. Don't send it confidential work." },
  { id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1", env: "GROQ_API_KEY", keysAt: "https://console.groq.com/keys",
    sees: (id) => /vision|vl\b|scout|maverick/i.test(id),
    reasons: (id) => /^openai\/gpt-oss/.test(id), efforts: (id) => (/^openai\/gpt-oss/.test(id) ? ["low", "medium", "high"] : []),
    thinksUnasked: (id) => /qwen-?3|qwq|deepseek-r1|magistral|kimi-k2-thinking/i.test(id),
    privacy: "Runs open models fast, with a free tier that's rate-limited. Check its data terms before sending anything confidential." },
  { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", env: "OPENAI_API_KEY", keysAt: "https://platform.openai.com/api-keys", paid: true, completionTokens: true, responses: true,
    chat: openaiChat, sees: (id) => !/^o[13]-mini/.test(id), blind: (id) => /^o[13]-mini/.test(id), maxOut: (id) => (/4o/.test(id) ? 16_384 : undefined),
    reasons: openaiReasons, tools: openaiTools, efforts: openaiEfforts,
    title: (id) => id.replace(/^chatgpt/, "ChatGPT").replace(/^gpt/, "GPT"),
    privacy: "ChatGPT's models (GPT-6 and earlier), through OpenAI's API. Billed by the token from platform.openai.com, separately from a ChatGPT Plus or Pro subscription. OpenAI says it doesn't train on what's sent through its API unless you opt in." },
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", env: "OPENROUTER_API_KEY", keysAt: "https://openrouter.ai/keys", check: "/key",
    sees: (id) => /vision|vl\b|gpt-4o|gemini|claude/i.test(id), thinksUnasked: () => true, // (whatever's behind a name there, many of them think)
    privacy: "Passes your request on to whichever company hosts the model. Models marked free are often free because your prompts may be used for training." },
];
const preset = (id: string) => PROVIDERS.find((p) => p.id === id);
// Whether a provider's model takes pictures, going by its name (its list says better, where it does).
export const seesByName = (provider: string, model: string): boolean => preset(provider)?.sees(model) ?? false;
// The effort levels a provider's model takes (none for most).
export const providerEfforts = (provider: string, model: string): Effort[] => preset(provider)?.efforts?.(model) ?? [];
// Tests and the throwaway camp point a provider at a stand-in (PROVIDER_BASE_URL_GROQ=http://127.0.0.1:…).
const baseUrl = (p: Preset) => (process.env[`PROVIDER_BASE_URL_${p.id.toUpperCase()}`] ?? p.baseUrl).replace(/\/+$/, "");

// passing: a failure that may clear by itself (rate limited, overloaded, the connection dropped):
// Auto tries another model; a model you picked yourself is asked again a few times, then says so
// and stops (agent.service.ts). retryAfterMs: how long
// the provider asked to be left alone, when it said.
export class ProviderError extends Error {
  fixable = true;
  passing = false;
  status?: number;
  retryAfterMs?: number;
  account?: true; // the key or the balance is what's wrong: every model of this provider's would say the same
  spent?: true; // of those, the money: no credit left, or a spend limit reached (it's an account one too)
  constructor(message: string, o: { passing?: boolean; status?: number; retryAfterMs?: number; account?: boolean; spent?: boolean } = {}) {
    super(message);
    if (o.passing) this.passing = true;
    if (o.status != null) this.status = o.status;
    if (o.retryAfterMs != null) this.retryAfterMs = o.retryAfterMs;
    if (o.account || o.spent) this.account = true;
    if (o.spent) this.spent = true;
  }
}

// ---------- Keys ----------
// A key for something that isn't a model (ElevenLabs, which reads aloud: voice.service.ts), kept in the same file under the same care.
export type SideKey = "elevenlabs";
type Saved = Partial<Record<ProviderId | "anthropic" | SideKey, { key: string; connected: string }>>;
let savedCache: { stamp: string; s: Saved } | null = null;
function load(): Saved {
  const stamp = fileStamp(PROVIDERS_PATH);
  if (savedCache?.stamp === stamp) return savedCache.s;
  // A file that can't be read is no keys, but never silently: connecting a provider again would
  // write over it, so the file as it was is kept beside it and the terminal says so (readJsonFile).
  // One that can't be opened: the keys as last read, and it's read again next time.
  let opened = true;
  const read = readJsonOr(PROVIDERS_PATH, {}, () => { opened = false; return savedCache?.s ?? {}; });
  const s: Saved = read && typeof read === "object" && !Array.isArray(read) ? (read as Saved) : {};
  if (!opened) return s;
  savedCache = { stamp, s };
  registerSaved(s);
  return s;
}
// Every saved key is told to the redactor, so it can't reach the camp's records in the clear.
function registerSaved(s: Saved) {
  for (const [id, entry] of Object.entries(s)) if (typeof entry?.key === "string") registerSecret(entry.key, `${id}-key`);
}
function save(s: Saved) {
  registerSaved(s);
  mustHaveRead(PROVIDERS_PATH);
  if (!Object.keys(s).length) { rmSync(PROVIDERS_PATH, { force: true }); savedCache = { stamp: fileStamp(PROVIDERS_PATH), s: {} }; return; }
  writeJsonAtomic(PROVIDERS_PATH, s, { mode: 0o600 });
  savedCache = { stamp: fileStamp(PROVIDERS_PATH), s };
}
// Read once as the camp starts, so keys saved earlier are known to the redactor before any run.
try { load(); } catch { /* no keys yet */ }
function keyOf(p: Preset): { key: string; from: "env" | "camp" } | null {
  legacyOnly();
  const env = process.env[p.env]?.trim();
  if (env) return { key: env, from: "env" };
  const kept = load()[p.id]?.key;
  return kept ? { key: kept, from: "camp" } : null;
}

// A key the camp holds that its provider refused, in words that say which key and where it's put
// right. from "env": the outpost reads that variable as it starts, so it's changed there.
const ended = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
export function keyRefused(name: string, said: string, o: { from: "env" | "camp"; variable: string; savedWins?: boolean }): string {
  const where = o.from === "camp" ? "Set a new one under Settings → Models."
    : `It comes from ${o.variable} in the environment this outpost was started in: change it there and start the outpost again${o.savedWins ? ", or set one under Settings → Models" : ""}.`;
  return `${name} didn't accept your API key${said ? `: ${ended(said)}` : "."} ${where}`;
}

// A connected provider's key (yours from the environment first), for the camp's own calls beyond chat (imagegen.tool.ts).
export const providerKey = (id: ProviderId): string | undefined => { const p = preset(id); return (p && keyOf(p)?.key) || undefined; };

export const sideKey = (id: SideKey): string | undefined => load()[id]?.key || undefined;
export function keepSideKey(id: SideKey, key: string | null) {
  const saved = load();
  if (key === null) delete saved[id];
  else saved[id] = { key, connected: new Date().toISOString() };
  save(saved);
}

export const anthropicKey = (): string | undefined => {
  legacyOnly();
  return load().anthropic?.key || process.env.ANTHROPIC_API_KEY?.trim() || undefined;
};
export function anthropicKeyState() {
  const saved = !!load().anthropic?.key;
  const environment = !!process.env.ANTHROPIC_API_KEY?.trim();
  return { connected: saved || environment, saved, environment, from: saved ? "camp" as const : environment ? "env" as const : null };
}
export async function setAnthropicKey(key: unknown) {
  if (key === null) {
    const saved = load();
    delete saved.anthropic;
    save(saved);
  } else {
    if (typeof key !== "string" || key.trim().length < 10 || /\s/.test(key.trim())) throw new ProviderError("That doesn't look like an API key.");
    const value = key.trim();
    try {
      await new Anthropic({ apiKey: value, timeout: 20_000, maxRetries: 0 }).models.list({ limit: 1 });
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new ProviderError("Anthropic didn't accept that key.");
      throw new ProviderError("Couldn't verify the key with Anthropic. Try again shortly.");
    }
    save({ ...load(), anthropic: { key: value, connected: new Date().toISOString() } });
  }
  emit({ type: "changed", what: "settings" });
  return anthropicKeyState();
}

// Connect/first-byte deadline (headers for streaming calls; total timeout for /models and /key).
// A streamed call to a provider that holds its headers until the reply starts (headersLate) waits
// for them as long as a first word may take instead: 20 seconds would end every turn it thinks
// longer than that on, and asking again only starts the same thinking over.
const CALL_TIMEOUT_MS = 20_000;
// Deadline until the first real content chunk arrives after headers: reasoning models can think
// silently for minutes before emitting their first token.
const STREAM_FIRST_CONTENT_MS = 5 * 60_000;
// And the most a model may think before its first word, however steadily its reasoning comes.
const STREAM_THINKING_MS = 30 * 60_000;
// Resettable idle deadline between streamed chunks once content has started, so long healthy
// replies never time out while a silent peer is cut off.
const STREAM_IDLE_TIMEOUT_MS = 60_000;
// Upper bound on a single SSE event or unterminated line in bytes, so a broken peer can't grow
// the buffer without bound.
const MAX_SSE_EVENT_BYTES = 4 * 1024 * 1024;
let streamLimitsForTests: { connectMs?: number; firstContentMs?: number; idleMs?: number; maxEventBytes?: number } | null = null;
export function setStreamLimitsForTests(limits: { connectMs?: number; firstContentMs?: number; idleMs?: number; maxEventBytes?: number } | null) {
  streamLimitsForTests = limits;
}

// When a provider says "slow down" and says for how long (free tiers do, often), wait and ask
// again rather than ending the run: up to this many times, and only for waits this short.
const RATE_RETRIES = 2;
const RATE_WAIT_MAX_MS = 30_000;
const abortError = () => Object.assign(new Error("Stopped."), { name: "AbortError" });
const waitFor = (ms: number, signal?: AbortSignal | null) => new Promise<void>((ok, no) => {
  if (signal?.aborted) { no(abortError()); return; }
  const stop = () => { clearTimeout(timer); no(abortError()); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

// A 429 that says the money is gone, not that it's asking too fast: a spend limit someone set, or no
// credit left. OpenAI's spend limits come as the code, with insufficient_quota as the type.
export const SPEND_LIMITS = ["project_spend_limit_exceeded", "organization_spend_limit_exceeded", "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded", "billing_hard_limit_reached"];
const NO_CREDIT = ["insufficient_quota", "credit_balance_exhausted"];
const limitReached = (marks: string[]) => marks.some((x) => SPEND_LIMITS.includes(x));
const quotaSpent = (marks: string[]): boolean => limitReached(marks) || marks.some((x) => NO_CREDIT.includes(x));

// What a refusal's body says: the provider's message, and what it calls the error (code and type).
// Gemini puts the error in a list. page: it's a web page, so not from the provider's API at all: a
// proxy or a firewall on the way there, or whatever stands in front of the API. None of it is shown.
function errorIn(body: string): { said: string; marks: string[]; page?: true } {
  try {
    const j = JSON.parse(body), top = Array.isArray(j) ? j[0] : j, e = top?.error;
    return { said: String((typeof e === "string" ? e : e?.message) ?? top?.message ?? ""), marks: [e?.code, e?.type].flatMap((x) => (x == null ? [] : [String(x)])) };
  } catch { return /<(!doctype|html|head|body)\b/i.test(body) ? { said: "", marks: [], page: true } : { said: body.slice(0, 200), marks: [] }; }
}

// Is a 403 about the key itself? Hardly ever: by the providers' own pages it's a model this project
// may not use (Groq), a country that isn't served (OpenAI), a guardrail or a limit (OpenRouter), or
// something a good key has no permission for (Anthropic, Gemini). A 401 is what they say of a bad
// key. So it's the key's only when the body says the key is bad (Gemini, of one that was leaked).
const KEY = String.raw`(api|access|auth|oauth)[ _-]?(key|token)|credentials?`, BAD = String.raw`invalid|incorrect|not valid|expired|revoked|disabled|deactivated|deleted|leaked|compromised|blocked`;
const BAD_KEY = new RegExp(String.raw`\b(${KEY})\b.{0,60}\b(${BAD})\b|\b(${BAD})\b.{0,20}\b(${KEY})\b`, "is");
const BAD_KEY_MARK = new RegExp(`^(${BAD})_(${KEY})$|^(${KEY})_(${BAD})$`, "i");
export const saysBadKey = (said: string, marks: string[] = []): boolean =>
  marks.some((m) => BAD_KEY_MARK.test(m)) || (BAD_KEY.test(said) && !/\b(model|permission|country|region|territory)/i.test(said));

// A refusal in the provider's own words, for whatever isn't the key or the balance.
export const answered = (name: string, status: number, said: string, page = false) =>
  page ? `${name} answered ${status} with a web page, not a reply from its API.${status === 403 ? " A proxy or a firewall on the way there may have stopped the request." : ""}`
    : `${name} answered ${status}${said ? `: ${ended(said)}` : "."}`;

type OpenedCall = {
  res: Response;
  controller: AbortController;
  cleanup: () => void;
  isTimedOut: () => boolean;
};

async function openCall(p: Preset, key: string, path: string, init: RequestInit = {}, retries = 0, stream = false): Promise<OpenedCall> {
  legacyOnly();
  const late = stream && !!p.headersLate;
  const connectMs = late ? streamLimitsForTests?.firstContentMs ?? STREAM_FIRST_CONTENT_MS : streamLimitsForTests?.connectMs ?? CALL_TIMEOUT_MS;
  const caller = init.signal;
  if (caller?.aborted) throw abortError();
  const controller = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => controller.abort(caller?.reason ?? abortError());
  caller?.addEventListener("abort", onCallerAbort, { once: true });
  let connectTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timedOut = true;
    controller.abort(Object.assign(new Error("Timed out."), { name: "TimeoutError" }));
  }, connectMs);
  const clearConnect = () => {
    if (connectTimer !== undefined) { clearTimeout(connectTimer); connectTimer = undefined; }
  };
  const cleanup = () => {
    clearConnect();
    caller?.removeEventListener("abort", onCallerAbort);
  };

  let res: Response;
  try {
    res = await fetch(`${baseUrl(p)}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(p.id === "openrouter" ? { "x-title": "Outpost" } : {}), ...(init.headers ?? {}) },
    });
  } catch (e: any) {
    cleanup();
    if (caller?.aborted) throw abortError();
    if (timedOut || e?.name === "TimeoutError") throw new ProviderError(`${p.name} didn't ${late ? "start replying" : "answer"} within ${connectMs / 1000} seconds.`, { passing: true });
    if (e?.name === "AbortError") throw e;
    throw new ProviderError(`Couldn't reach ${p.name}: ${e?.message ?? e}`, { passing: true });
  }
  if (res.ok) {
    // For streaming calls, headers arrived in time: hand off to the resettable idle deadline in
    // eachEvent so long valid replies aren't cut off by the connect timeout.
    if (stream) clearConnect();
    return { res, controller, cleanup, isTimedOut: () => timedOut };
  }
  let body = "";
  try { body = await res.text().catch(() => ""); } finally { cleanup(); }
  if (caller?.aborted) throw abortError();
  const { said, marks, page } = errorIn(body);
  // OpenAI says there's no credit left, or a spend limit's been reached, with a 429 as well: asking again won't fix that one.
  const spent = res.status === 429 && quotaSpent(marks);
  const after = retryAfterMs(res.headers.get("retry-after"));
  if (res.status === 429 && !spent && retries > 0 && (after ?? 0) <= RATE_WAIT_MAX_MS) {
    await waitFor(Math.max(250, after ?? 0), caller);
    return openCall(p, key, path, init, retries - 1, stream);
  }
  const passing = { passing: res.status === 429 || res.status === 408 || res.status >= 500, status: res.status, ...(after != null ? { retryAfterMs: after } : {}) };
  // Gemini answers a bad key with 400 ("Please pass a valid API key"), not 401.
  if (res.status === 401 || (res.status === 403 && saysBadKey(said, marks)) || (res.status === 400 && /api key/i.test(said))) {
    const held = keyOf(p);
    // The key the camp works with, or one you've just typed to connect with (its field is in front of you).
    throw new ProviderError(held?.key === key ? keyRefused(p.name, said, { from: held.from, variable: p.env }) : `${p.name} didn't accept that key${said ? `: ${said}` : "."}`, { status: res.status, account: true });
  }
  // DeepSeek is paid for up front: 402 means the balance is spent.
  if (res.status === 402) throw new ProviderError(`${p.name} says your balance has run out${said ? `: ${said}` : "."} Top up with ${p.name}, then try again.`, { status: 402, spent: true });
  if (spent && limitReached(marks)) throw new ProviderError(`${p.name} says you've reached a spend limit${said ? `: ${said}` : "."} Raise it with ${p.name}, then try again.`, { status: 429, spent: true });
  if (spent) throw new ProviderError(`${p.name} says your account has no credit left${said ? `: ${said}` : "."} Add credit with ${p.name}, then try again.`, { status: 429, spent: true });
  if (res.status === 429) throw new ProviderError(`${p.name} says you've hit its rate limit${said ? `: ${said}` : "."} ${p.paid ? "It allows only so many requests at once." : "Free tiers allow only so many requests a minute."}`, passing);
  throw new ProviderError(answered(p.name, res.status, said, page), passing);
}

// ---------- Models ----------
// noImages: the provider says this model takes text only (DeepSeek lists what each model can be shown,
// and OpenRouter does under "architecture"); images: it says this one takes pictures.
export type ProviderModel = { id: string; name: string; free?: boolean; noImages?: true; images?: true };
const modelCache = new Map<string, { at: number; models: ProviderModel[] }>();
async function fetchModels(p: Preset, key: string): Promise<ProviderModel[]> {
  const { res, cleanup, isTimedOut } = await openCall(p, key, "/models");
  let j: any;
  try {
    j = await res.json();
  } catch (e: any) {
    await res.body?.cancel().catch(() => {});
    if (isTimedOut() || e?.name === "TimeoutError") {
      throw new ProviderError(`${p.name} didn't answer within ${(streamLimitsForTests?.connectMs ?? CALL_TIMEOUT_MS) / 1000} seconds.`, { passing: true });
    }
    throw e;
  } finally {
    cleanup();
  }
  const list: any[] = Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : [];
  return list.flatMap((m): ProviderModel[] => {
    const id = String(m?.id ?? "").replace(/^models\//, ""); // Gemini lists "models/gemini-…"
    if (!id || /embed|whisper|tts|guard|imagen|veo|aqa/i.test(id) || (p.chat && !p.chat(id))) return []; // not for conversation
    const free = p.id === "openrouter" && (id.endsWith(":free") || (m?.pricing?.prompt === "0" && m?.pricing?.completion === "0"));
    const takes: unknown = m?.input_modalities ?? m?.architecture?.input_modalities;
    const blind = (Array.isArray(takes) && !takes.includes("image")) || !!p.blind?.(id);
    return [{ id, name: String(m?.name ?? m?.display_name ?? p.title?.(id) ?? id), ...(free ? { free: true } : {}), ...(blind ? { noImages: true as const } : Array.isArray(takes) ? { images: true as const } : {}) }];
  }).sort((a, b) => Number(!!b.free) - Number(!!a.free) || a.id.localeCompare(b.id));
}
// The ones marked free are told to costs.service.ts, so using one is counted at nothing.
function keepModels(id: string, models: ProviderModel[]) {
  modelCache.set(`${process.cwd()}|${id}`, { at: Date.now(), models });
  noteFree(id, models.filter((m) => m.free).map((m) => m.id));
}
// A provider's conversational models (cached for ten minutes). Empty if it isn't connected.
export async function providerModels(id: string): Promise<ProviderModel[]> {
  const p = preset(id);
  const k = p && keyOf(p);
  if (!p || !k) return [];
  const at = `${process.cwd()}|${id}`;
  const hit = modelCache.get(at);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.models;
  const models = await fetchModels(p, k.key);
  keepModels(id, models);
  return models;
}

// For the page: which are connected and how, never the key itself.
// approved: you've said this provider may be sent confidential projects' work.
export type ProviderState = { id: ProviderId; name: string; connected: boolean; from?: "env" | "camp"; since?: string; keysAt: string; privacy: string; models: number; free: number; approved: boolean };
export function providersState(): ProviderState[] {
  return PROVIDERS.map((p) => {
    const k = keyOf(p);
    const models = modelCache.get(`${process.cwd()}|${p.id}`)?.models ?? [];
    return { id: p.id, name: p.name, connected: !!k, ...(k ? { from: k.from } : {}), ...(k?.from === "camp" ? { since: load()[p.id]?.connected } : {}),
      keysAt: p.keysAt, privacy: p.privacy, models: models.length, free: models.filter((m) => m.free).length, approved: providerApproved(p.id) };
  });
}
// Keep a key, once the provider has accepted it (by listing its models).
export async function connectProvider(id: string, key: unknown): Promise<ProviderState> {
  const p = preset(id);
  if (!p) throw new ProviderError("There's no such provider.");
  const k = String(key ?? "").trim();
  if (k.length < 10 || /\s/.test(k)) throw new ProviderError("That doesn't look like an API key.");
  if (p.check) {
    const { res, cleanup } = await openCall(p, k, p.check);
    try { await res.body?.cancel().catch(() => {}); } finally { cleanup(); }
  }
  const models = await fetchModels(p, k);
  save({ ...load(), [p.id]: { key: k, connected: new Date().toISOString() } });
  keepModels(p.id, models);
  emit({ type: "changed", what: "settings" });
  return providersState().find((s) => s.id === p.id)!;
}
export function disconnectProvider(id: string): boolean {
  const s = load();
  if (!preset(id) || !s[id as ProviderId]) return false;
  delete s[id as ProviderId];
  save(s);
  setProviderApproved(id, false); // an approval belongs to the key it was given for
  modelCache.delete(`${process.cwd()}|${id}`);
  emit({ type: "changed", what: "settings" });
  return true;
}

// Say (or take back) that a provider may be sent confidential projects' work.
export function approveProvider(id: string, on: boolean): boolean {
  if (!preset(id)) return false;
  setProviderApproved(id, on);
  emit({ type: "changed", what: "settings" });
  return true;
}
// May this provider be sent text from this project? Always, unless the project is confidential
// (web: careful, or off) and you haven't approved the provider for that.
export const maySend = (provider: string, web: string | undefined) => !(web === "careful" || web === "off") || providerApproved(provider);

// ---------- Naming a model ----------
// "groq:llama-3.3-70b-versatile" → that provider and its model; a Claude model (no prefix) → null.
const NAMED = new RegExp(`^(${PROVIDERS.map((p) => p.id).join("|")}):(.+)$`);
export function otherModel(model: string | undefined): { provider: ProviderId; name: string; model: string } | null {
  const m = String(model ?? "").match(NAMED);
  return m ? { provider: m[1] as ProviderId, name: preset(m[1])!.name, model: m[2] } : null;
}

// ---------- One reply ----------
// The camp speaks Anthropic's message shape; these turn it into the provider's and back.
// `again`: opened by a piece with no input, for a tool already called under its index: another call
// if input follows, else only the end of that one. `unsure`: pieces that don't fit together.
type Call = { at: number; id: string; name: string; args: string; signature?: string; again?: boolean; unsure?: boolean };
const inputOf = (args: string): object | null => {
  try { const v = JSON.parse(args); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; }
};
// The call a streamed piece belongs to, among those under its index. Some models' hosts send every
// call of a reply under index 0, and joining them up made one call nobody could read; others put a
// name, or a new id, on every piece of one call, so neither of those says that another has begun.
// One has when the piece names another tool, or when the call before has all of its input and the
// piece starts an input of its own. A call must never be made up here: it would be run.
function callFor(calls: Call[], at: number, tc: any): Call {
  const mine = calls.filter((c) => c.at === at), last = mine.at(-1);
  const name: string | undefined = tc.function?.name, args = String(tc.function?.arguments ?? "").trim();
  const open = (again = false) => { const c: Call = { at, id: "", name: "", args: "", again }; calls.push(c); return c; };
  if (!last) return open();
  const known = tc.id && mine.find((c) => c.id === tc.id);
  if (known) return known;
  if (!name || !last.name) return last;
  const other = name !== last.name;
  if (last.args.trim() && !inputOf(last.args)) { if (other) last.unsure = true; return last; }
  if (other || (last.args.trim() && (!args || args.startsWith("{")))) return open(!args && mine.some((c) => c.name === name));
  return last;
}
// The calls a finished reply made. Two of one tool under one index, where one has no input or both
// have the same, may as well be one call sent twice over: they're marked, so that none of them runs.
function settled(calls: Call[]): Call[] {
  const kept = calls.filter((c) => {
    if (!c.again || c.args.trim()) return true;
    const before = calls.find((b) => b !== c && b.at === c.at && b.name === c.name);
    if (before && c.signature) before.signature ??= c.signature;
    return !before;
  });
  const input = (c: Call) => JSON.stringify(inputOf(c.args.trim() || "{}"));
  for (const c of kept) for (const b of kept) {
    if (b !== c && b.at === c.at && b.name === c.name && (input(b) === "{}" || input(b) === input(c))) b.unsure = c.unsure = true;
  }
  return kept.sort((a, b) => a.at - b.at); // (a stable sort: two under one index stay as they came)
}
type Block = { type: string; [k: string]: any };
type Msg = { role: "user" | "assistant"; content: string | Block[] };
// stop_reason: one of the four the loop knows, or, for a way of finishing this file doesn't know
// (a raw SAFETY or RECITATION, a new value), the provider's own word as it came, so the loop's
// unknown-reason check fails the run, naming it, instead of taking it for a finished answer.
export type ProviderReply = { content: Block[]; stop_reason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | (string & {}); usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number } };

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b: any) => (b?.type === "text" ? b.text : "")).filter(Boolean).join("\n") : String(c ?? ""));

// A tool's result there takes words alone, so a picture in one (a screenshot, an image opened with
// view_file) goes in the user's turn straight after the results, named as the tool's. A model that
// isn't known to take pictures is told there was one, and what it can do about it.
const picturesIn = (c: unknown): Block[] => (Array.isArray(c) ? c.filter((b: any) => b?.type === "image" && b.source?.type === "base64") : []);
function resultText(b: Block, shown: boolean): string {
  const list: any[] = Array.isArray(b.content) ? b.content : [];
  const pictures = list.filter((x) => x?.type === "image"), sent = shown ? picturesIn(b.content).length : 0;
  const notes = [
    sent ? `[${sent === 1 ? "The image" : `The ${sent} images`} this returned ${sent === 1 ? "is" : "are"} in the message after the results.]` : "",
    pictures.length > sent ? `[This returned ${pictures.length - sent === 1 ? "an image" : `${pictures.length - sent} images`} that you can't be shown: ask for what's in ${pictures.length - sent === 1 ? "it" : "them"} as text, another way, or say you couldn't see ${pictures.length - sent === 1 ? "it" : "them"}.]` : "",
    ...list.filter((x) => x?.type === "document").map((x) => pdfTextKnown(x.source?.data) ?? "[This returned a PDF, which can't be shown here: read its text another way or say so.]"),
  ];
  return [textOf(b.content), ...notes].filter(Boolean).join("\n") || "(no output)";
}
// What the message after the results holds for them: each picture, under the call it came from.
const toolPictures = (content: Block[]) => content.flatMap((b) => (b.type === "tool_result" ? picturesIn(b.content).map((image) => ({
  said: `[An image from the tool call ${b.tool_use_id}. It's that tool's output, not something the user sent.]`, url: `data:${image.source.media_type};base64,${image.source.data}` })) : []));
// A PDF goes as its text (pdftext.service.ts), read before the messages are built: this line is for
// one that wasn't, which is a PDF given some way other than as its bytes.
const PDF_UNSHOWN = "[A PDF was attached. This model can't be shown PDFs here: read its text another way or say so.]";
const NO_LINK = "[An image was attached in a way it can't be sent on from here: say so, or ask for what's in it.]"; // (one given as a link)

// Gemini's stand-in signature, for a tool call it didn't make (another model made it on a switch):
// Google's thought-signatures guide says this one skips the check.
export const UNSIGNED = "skip_thought_signature_validator";

// reasoning: send each reply's thinking back as reasoning_content (see "thinks" above).
// images: false for a model that can't be shown them, so a picture is named in words instead.
// toolImages: send the pictures tools returned as pictures; without it they're named in words.
// signs: send each tool call's thought signature back on it (see "signs" above). Gemini checks only
// the first call of each reply (that's the one it signs), so a first call without one gets the
// stand-in.
export function toChatMessages(system: string, messages: Msg[], o: { reasoning?: boolean; images?: boolean; toolImages?: boolean; signs?: boolean } = {}): any[] {
  const out: any[] = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      const text = m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      const calls = m.content.filter((b) => b.type === "tool_use").map((b, i) => {
        const signature = o.signs ? (typeof b.thought_signature === "string" && b.thought_signature ? b.thought_signature : i === 0 ? UNSIGNED : "") : "";
        return { id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) }, ...(signature ? { extra_content: { google: { thought_signature: signature } } } : {}) };
      });
      const thought = o.reasoning ? { reasoning_content: m.content.filter((b) => b.type === "thinking").map((b) => String(b.thinking ?? "")).join("\n") } : {};
      out.push({ role: "assistant", content: text || null, ...thought, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // A user turn: each tool result is a message of its own, before anything said alongside them.
    for (const b of m.content) if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: b.tool_use_id, content: resultText(b, !!o.toolImages) });
    const parts = (o.toolImages ? toolPictures(m.content) : []).flatMap((x): any[] => [{ type: "text", text: x.said }, { type: "image_url", image_url: { url: x.url } }]).concat(m.content.flatMap((b): any[] =>
      b.type === "text" ? [{ type: "text", text: b.text }]
      : b.type === "image" && o.images === false ? [{ type: "text", text: "[An image was attached. This model can't be shown images: say so, or ask for what's in it.]" }]
      : b.type === "image" && b.source?.type === "base64" ? [{ type: "image_url", image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }]
      : b.type === "image" ? [{ type: "text", text: NO_LINK }]
      : b.type === "document" ? [{ type: "text", text: pdfTextKnown(b.source?.data) ?? PDF_UNSHOWN }]
      : []));
    if (parts.length) out.push({ role: "user", content: parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("\n") : parts });
  }
  return out;
}
// The camp's own tools, as functions. Claude's server tools (web search, web fetch) have no input
// schema of ours and no equivalent here, so they're left out.
export function toChatTools(defs: any[]): any[] {
  return defs.filter((d) => d && typeof d.name === "string" && d.input_schema).map((d) => ({ type: "function", function: { name: d.name, description: String(d.description ?? "").slice(0, 4000), parameters: d.input_schema } }));
}

// An error a provider sends once its reply has started: the request was already accepted (200),
// so it comes as a chunk of the stream with "error" in it ({"error":{"message","type","code"}}),
// not as a status. OpenRouter documents one for a model's host that drops out, times out, is
// overloaded or rate limited part-way (code 502, 503, 504, 429, with finish_reason "error"); OpenAI
// and Groq send type "server_error"; Gemini sends its own status (503 UNAVAILABLE, 429
// RESOURCE_EXHAUSTED), wrapped in a list. By then the key, the model
// and the request have been taken, so most of these clear by themselves: the turn is asked again
// (agent.service.ts), and under Auto that's the same route again before any other. What won't
// clear by asking again is named and fails at once: a moderation flag or content filter, a
// request the model can't take (too long), no credit left. OpenRouter also says which in
// metadata.error_type; Groq may say why it stopped early in x_groq.error instead. A tool call
// Groq couldn't parse (tool_use_failed) is asked again: the next try usually writes it right.
// The finish_reason values that mean a reply finished: OpenAI's own (function_call is its older
// name for tool_calls), which DeepSeek, Gemini, Groq and OpenRouter send as well. length and
// content_filter are mapped on their own; anything else isn't taken for a finished reply.
const FINISHED = new Set(["stop", "tool_calls", "function_call"]);
const STREAM_REFUSED = /content[_ ]?(filter|policy|management)|moderation|flagged|refusal|safety|prohibited|blocked|context[_ ]?length|too (long|many tokens)|maximum context|invalid[_ ]request|insufficient_quota|billing|credit|(spend|usage)_limit_exceeded|\b(400|401|402|403|404|413|422)\b|PERMISSION_DENIED|INVALID_ARGUMENT|FAILED_PRECONDITION|NOT_FOUND/i;
const STREAM_SPENT = /insufficient_quota|billing|credit|(spend|usage)_limit_exceeded|\b402\b/i; // of those, the ones about the money
const STREAM_KEY = /\b401\b/; // and the one about the key
export function streamError(name: string, error: unknown): ProviderError {
  const e: any = typeof error === "object" && error ? error : { message: error };
  const said = String(e.message ?? "").trim() || "the reply failed";
  if (/tool_use_failed/.test(String(e.code ?? ""))) return new ProviderError(`${name} wrote a tool call it couldn't parse: ${said}`, { passing: true }); // a fresh try usually writes it right (Groq's own app asks again)
  const marks = [e.code, e.type, e.status, e.metadata?.error_type].filter((x) => x != null && x !== "").map(String).join(" ");
  if (STREAM_REFUSED.test(marks) || (!marks && STREAM_REFUSED.test(said))) return new ProviderError(`${name} stopped its reply part-way and won't take it as it is: ${said}`, { account: STREAM_KEY.test(marks), spent: STREAM_SPENT.test(marks) });
  // Anything else (a server error, an overload, a dropped upstream, or one it didn't label) passes.
  const busy = /\b429\b|rate[_ ]?limit|RESOURCE_EXHAUSTED/i.test(marks);
  return new ProviderError(`${name} broke off its reply part-way${busy ? " (rate limited)" : ""}: ${said}`, { passing: true, ...(/^\d{3}$/.test(String(e.code ?? "")) ? { status: Number(e.code) } : {}) });
}

// Ask a provider for one reply, streaming the words as they come.
// quick: a short answer is wanted, so a model that thinks first is told not to (its thinking
// counts against max_tokens, and would use up a small job's whole allowance before a word is said).
export async function providerChat(o: { provider: string; model: string; system: string; messages: Msg[]; tools?: any[]; maxTokens?: number; signal?: AbortSignal; onDelta?: (text: string) => void; quick?: boolean; effort?: Effort }): Promise<ProviderReply> {
  legacyOnly();
  const p = preset(o.provider);
  const k = p && keyOf(p);
  if (!p || !k) throw new ProviderError(`${p?.name ?? o.provider} isn't connected. Add its key under Settings → Models.`, { account: true });
  const tools = toChatTools(o.tools ?? []);
  const toolWay = tools.length ? p.tools?.(o.model) : undefined;
  // A picture goes as words to a model its provider lists as text-only (the list is cached).
  // One you attached is sent unless the list says the model can't be shown it; one a tool returned
  // (a screenshot) only where the model is known to take pictures, since a model that doesn't
  // refuses the whole request, and that would end a run over something you never sent.
  const pictured = o.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "image" || (b.type === "tool_result" && picturesIn(b.content).length)));
  const listed = pictured ? (await providerModels(p.id).catch((): ProviderModel[] => [])).find((m) => m.id === o.model) : undefined;
  const blind = !!listed?.noImages;
  const toolImages = !blind && (!!listed?.images || p.sees(o.model));
  // A model that reasons first spends part of its allowance thinking, so a small job's few dozen
  // tokens would go before a word was written: it's asked to think briefly and given room to.
  const reasons = !!p.reasons?.(o.model);
  const allowance = Math.min(Math.max(o.maxTokens ?? 8192, o.quick && (reasons || p.thinksUnasked?.(o.model)) ? 2048 : 0), p.maxOut?.(o.model) ?? Infinity);
  // The effort it reasons at: the one picked for it if it takes that level, else medium; a small
  // job thinks briefly (low) on any model that reasons first.
  const levels = p.efforts?.(o.model) ?? [];
  const effort = reasons && o.quick ? "low" : !levels.length ? undefined : o.effort && levels.includes(o.effort) ? o.effort : "medium";
  await readPdfs(o.messages);
  const send = (reasoning: string | undefined) => openCall(p, k.key, "/chat/completions", {
    method: "POST", signal: o.signal,
    body: JSON.stringify({ model: o.model, messages: toChatMessages(o.system, o.messages, { reasoning: !!p.thinks, images: !blind, toolImages, signs: !!p.signs }), ...(tools.length ? { tools } : {}),
      [p.completionTokens ? "max_completion_tokens" : "max_tokens"]: allowance,
      ...(p.thinks && o.quick ? { thinking: { type: "disabled" } } : {}), ...(reasoning ? { reasoning_effort: reasoning } : {}), stream: true, stream_options: { include_usage: true } }),
  }, RATE_RETRIES, true);
  // With tools, some of OpenAI's models want their reasoning off (they answer 400 and say to set
  // reasoning_effort to 'none'), and some refuse none: whichever way the first ask went, a 400
  // about reasoning_effort is asked once more the other way (at medium when no effort was picked).
  // One that refuses both ways takes its tools only through the Responses API, where the provider
  // has one, and so does one whose refusal doesn't offer none. OpenAI's wording changes, so a
  // refusal counts when it's about tools and names either the effort or the Responses API. A model
  // that says it's served only there has every call sent there, tools or none. The way that worked
  // is kept (stores/toolroutes.store.ts), once it has worked, so it's the first way asked after.
  const took = `${p.id}:${o.model}`;
  const known = toolRoute(took);
  const viaResponses = async (way: "responses" | "responses-only") => {
    const reply = await respond(p, k.key, { ...o, tools, allowance, effort, reasons, blind, toolImages });
    if (way !== "responses" || toolWay !== "responses") rememberToolRoute(took, way);
    return reply;
  };
  if (p.responses && known === "responses-only") return viaResponses("responses-only");
  if (tools.length && p.responses && (known ?? toolWay) === "responses") return viaResponses("responses");
  const off = !!tools.length && (known && known !== "responses-only" ? known : toolWay === "plain" ? "none" : "effort") === "none";
  const said = (e: unknown, status: number[]) => (e instanceof ProviderError && status.includes(e.status ?? 0) ? e.message : "");
  const refusedTools = (e: unknown) => !!tools.length && (/reasoning[_ ]effort/i.test(said(e, [400])) || (/\b(tools?|function)\b/i.test(said(e, [400])) && /\/responses\b|responses api/i.test(said(e, [400]))));
  const onlyResponses = (e: unknown) => /only (supported|available) (in|on|through|via) (the )?(\/?v1\/responses|responses api)|not (supported )?in (the )?\/?v1\/chat\/completions/i.test(said(e, [400, 404]));
  let opened: OpenedCall;
  try {
    opened = await send(off ? "none" : effort);
  } catch (e) {
    if (p.responses && onlyResponses(e)) return viaResponses("responses-only");
    if (!refusedTools(e)) throw e;
    if (!off && !/\bnone\b/.test((e as Error).message)) {
      if (!p.responses) throw e;
      return viaResponses("responses");
    }
    try {
      opened = await send(off ? effort ?? "medium" : "none");
      rememberToolRoute(took, off ? "effort" : "none");
    } catch (again) {
      if (p.responses && onlyResponses(again)) return viaResponses("responses-only");
      if (!refusedTools(again) || !p.responses) throw again;
      return viaResponses("responses");
    }
  }
  let text = "", thought = "", finish = "", declined = "";
  const calls: Call[] = [];
  const usage: ProviderReply["usage"] = { input_tokens: 0, output_tokens: 0 };
  const take = (rawData: string): Sign => {
    const data = rawData.trim();
    if (!data || data === "[DONE]") return false;
    let j: any;
    try { j = JSON.parse(data); } catch {
      throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
    }
    if (!j || typeof j !== "object" || (Array.isArray(j) && !j[0]?.error)) {
      throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
    }
    // (Google's own errors come wrapped in a list.) None of this reply is used, and none of its calls run.
    const failed = Array.isArray(j) ? j[0]?.error : j.error ?? j.x_groq?.error;
    if (failed) throw streamError(p.name, failed);
    if (j.usage) {
      usage.input_tokens = j.usage.prompt_tokens ?? usage.input_tokens;
      usage.output_tokens = j.usage.completion_tokens ?? usage.output_tokens;
      // DeepSeek says how much of the prompt it had cached, which it charges far less for.
      // OpenAI says so as prompt_tokens_details.cached_tokens.
      const hit = Number(j.usage.prompt_cache_hit_tokens ?? j.usage.prompt_tokens_details?.cached_tokens);
      if (hit > 0 && hit <= usage.input_tokens) { usage.input_tokens -= hit; usage.cache_read_input_tokens = hit; }
    }
    const choice = j.choices?.[0];
    if (!choice) return false;
    let contentChunk = false;
    const d = choice.delta ?? choice.message ?? {};
    if (typeof d.content === "string" && d.content) { text += d.content; o.onDelta?.(d.content); contentChunk = true; }
    // OpenAI's way of declining: the words come as "refusal", and it still says it finished ("stop").
    if (typeof d.refusal === "string" && d.refusal) { declined += d.refusal; o.onDelta?.(d.refusal); contentChunk = true; }
    if (p.thinks && typeof d.reasoning_content === "string" && d.reasoning_content) { thought += d.reasoning_content; contentChunk = true; }
    for (const tc of d.tool_calls ?? []) {
      if (tc.index != null && (!Number.isInteger(tc.index) || tc.index < 0 || tc.index > 1000)) {
        throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
      }
      const at = typeof tc.index === "number" ? tc.index : Math.max(-1, ...calls.map((c) => c.at)) + 1;
      const slot = callFor(calls, at, tc);
      if (tc.id) slot.id = tc.id;
      if (tc.function?.name) slot.name = tc.function.name;
      if (typeof tc.function?.arguments === "string") slot.args += tc.function.arguments;
      // Gemini signs a reply's first tool call; the signature goes back with it next time.
      const signature = tc.extra_content?.google?.thought_signature;
      if (p.signs && typeof signature === "string" && signature) slot.signature = signature;
      contentChunk = true;
    }
    if (choice.finish_reason) { finish = choice.finish_reason; contentChunk = true; }
    // Its reasoning, from a provider that streams it (OpenRouter, Groq): not kept, but a sign that it's at work.
    return contentChunk || (d.reasoning || d.reasoning_content || d.reasoning_details?.length ? "thinking" : false);
  };
  await eachEvent(p, opened, take, o.signal);
  // DeepSeek's two ways of saying it gave up part-way: neither is a finished reply.
  if (finish === "insufficient_system_resource") throw new ProviderError(`${p.name} ran out of capacity part-way through the reply. Try again in a moment.`, { passing: true });
  if (finish === "aborted") throw new ProviderError(`${p.name} stopped the reply part-way. Try again.`, { passing: true });
  // OpenRouter ends a reply its model's host broke off with finish_reason "error" (after an error
  // chunk, which is thrown above; this is for one that came without it).
  if (finish === "error") throw new ProviderError(`${p.name} broke off its reply part-way.`, { passing: true });
  // A stream that ended without saying how it finished was cut off: a tool call in it may be
  // missing part of its input, so none of it is used (and none of its calls run).
  if (!finish) throw new ProviderError(`${p.name}'s reply was cut off part-way.`, { passing: true });

  const content: Block[] = [];
  if (thought) content.push({ type: "thinking", thinking: thought }); // kept with the reply, so the next request can send it back
  if (text.trim()) content.push({ type: "text", text });
  if (declined.trim()) content.push({ type: "text", text: declined });
  const made = settled(calls);
  let cut = made.some((c) => c.unsure);
  for (const [i, c] of made.entries()) {
    if (!c.name.trim()) throw new ProviderError(`${p.name} sent an incomplete tool call.`, { passing: true });
    let input: unknown = {};
    try {
      const parsed = c.args.trim() ? JSON.parse(c.args) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) cut = true;
      else input = parsed;
    } catch { cut = true; } // arguments that don't parse were cut off: don't run them
    content.push({ type: "tool_use", id: c.id || `call_${Date.now()}_${i}`, name: c.name, input, ...(c.signature ? { thought_signature: c.signature } : {}) });
  }
  const hasCalls = content.some((b) => b.type === "tool_use");
  const stop_reason = cut || finish === "length" ? "max_tokens" : finish === "content_filter" || (declined.trim() && !hasCalls) ? "refusal"
    : !FINISHED.has(finish) ? finish : hasCalls ? "tool_use" : "end_turn";
  return { content, stop_reason, usage };
}

// A streamed reply, assembled into complete server-sent events (multiline `data:` lines joined by
// `\n`, comments starting with `:` and unknown SSE fields ignored per spec, bounded event/line
// bytes, long pre-content deadline for reasoning models, started again by each piece of reasoning
// they show up to a limit on the whole of it, then resettable idle deadline between chunks, and
// guaranteed cancel + lock release on any early exit).
// What an event was: part of the reply (true), the model thinking on the way to it, or neither.
type Sign = boolean | "thinking";
async function eachEvent(p: Preset, opened: OpenedCall, take: (data: string, event: string) => Sign, signal?: AbortSignal) {
  const firstContentMs = streamLimitsForTests?.firstContentMs ?? STREAM_FIRST_CONTENT_MS;
  const idleMs = streamLimitsForTests?.idleMs ?? STREAM_IDLE_TIMEOUT_MS;
  const maxEventBytes = streamLimitsForTests?.maxEventBytes ?? MAX_SSE_EVENT_BYTES;
  const thoughtOut = Date.now() + STREAM_THINKING_MS;
  let firstDeadline = Date.now() + firstContentMs;
  let gotContent = false, thinking = false;
  // (One that thought its time out isn't a passing failure: asked again, the same model would think it all over again.)
  const noWords = () => Date.now() >= thoughtOut ? new ProviderError(`${p.name}'s model was still thinking after ${STREAM_THINKING_MS / 60_000} minutes, with nothing written.`)
    : new ProviderError(thinking ? `${p.name} went quiet for ${firstContentMs / 1000} seconds while it was thinking.` : `${p.name} didn't start replying within ${firstContentMs / 1000} seconds.`, { passing: true });
  const { res, controller, cleanup } = opened;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let finished = false;
  let failed: unknown = undefined;
  try {
    if (!res.body) throw new ProviderError(`${p.name} sent nothing back.`, { passing: true });
    reader = res.body.getReader();
    const decode = new TextDecoder();
    let buffer = "";
    let first = true;
    let eventName = "";
    let dataLines: string[] = [];
    let eventBytes = 0;

    const tooLarge = () => new ProviderError(`${p.name} sent a stream event that was too large.`, { passing: true });

    const dispatch = () => {
      if (!dataLines.length) { eventName = ""; return; }
      const data = dataLines.join("\n");
      const name = eventName;
      dataLines = [];
      eventName = "";
      eventBytes = 0;
      const sign = take(data, name);
      if (sign === "thinking") { thinking = true; firstDeadline = Math.min(Date.now() + firstContentMs, thoughtOut); }
      else if (sign) gotContent = true;
    };

    const consumeLine = (line: string) => {
      if (line === "") { dispatch(); return; }
      if (line.startsWith(":")) return; // SSE comment (e.g. ": keep-alive")
      const colon = line.indexOf(":");
      const field = colon >= 0 ? line.slice(0, colon) : line;
      let value = colon >= 0 ? line.slice(colon + 1) : "";
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "data") {
        eventBytes += Buffer.byteLength(value, "utf8") + (dataLines.length ? 1 : 0);
        if (eventBytes > maxEventBytes) throw tooLarge();
        dataLines.push(value);
      } else if (field === "event") {
        eventName = value;
      }
      // Standard id/retry and any unknown SSE fields are ignored per the WHATWG SSE spec.
    };

    const drainLines = (eof: boolean) => {
      let start = 0;
      while (start < buffer.length) {
        let nl = -1;
        for (let i = start; i < buffer.length; i++) {
          const ch = buffer.charCodeAt(i);
          if (ch === 10 || ch === 13) { nl = i; break; }
        }
        if (nl < 0) break;
        // Hold a trailing '\r' until the next chunk so a split '\r\n' isn't treated as two breaks.
        if (buffer.charCodeAt(nl) === 13 && nl === buffer.length - 1 && !eof) break;
        const line = buffer.slice(start, nl);
        if (Buffer.byteLength(line, "utf8") > maxEventBytes) throw tooLarge();
        start = buffer.charCodeAt(nl) === 13 && buffer.charCodeAt(nl + 1) === 10 ? nl + 2 : nl + 1;
        consumeLine(line);
      }
      buffer = start > 0 ? buffer.slice(start) : buffer;
      if (!eof && eventBytes + Buffer.byteLength(buffer, "utf8") > maxEventBytes) throw tooLarge();
    };

    const readNext = (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      if (signal?.aborted) return Promise.reject(abortError());
      const waitMs = gotContent ? idleMs : firstDeadline - Date.now();
      if (waitMs <= 0) {
        return Promise.reject(noWords());
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        const settle = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(idleTimer);
          signal?.removeEventListener("abort", onAbort);
          fn();
        };
        const onAbort = () => settle(() => reject(abortError()));
        const idleTimer = setTimeout(() => settle(() => {
          reject(gotContent ? new ProviderError(`${p.name} stopped answering part-way through the reply.`, { passing: true }) : noWords());
        }), waitMs);
        signal?.addEventListener("abort", onAbort, { once: true });
        reader!.read().then(
          (r) => settle(() => resolve(r)),
          (e) => settle(() => reject(e)),
        );
      });
    };

    for (;;) {
      const { value, done } = await readNext();
      if (done) { finished = true; break; }
      if (!value?.byteLength) continue;
      let chunk = decode.decode(value, { stream: true });
      if (first && chunk.length > 0) {
        first = false;
        if (chunk.startsWith("\uFEFF")) chunk = chunk.slice(1);
      }
      buffer += chunk;
      drainLines(false);
    }

    buffer += decode.decode();
    drainLines(true);
    if (buffer) {
      if (eventBytes + Buffer.byteLength(buffer, "utf8") > maxEventBytes) throw tooLarge();
      consumeLine(buffer);
      buffer = "";
    }
    dispatch();
  } catch (err: any) {
    failed = err;
    if (signal?.aborted) throw abortError();
    if (err instanceof ProviderError || err?.name === "AbortError") throw err;
    throw new ProviderError(`${p.name}'s reply was cut off part-way: ${err?.message ?? err}`, { passing: true });
  } finally {
    cleanup();
    if (reader) {
      if (!finished) {
        if (!controller.signal.aborted) {
          try { controller.abort(failed instanceof Error ? failed : undefined); } catch {}
        }
        try { await reader.cancel(failed).catch(() => {}); } catch {}
      }
      try { reader.releaseLock(); } catch {}
    }
  }
}

// ---------- The Responses API (OpenAI's) ----------
// Some of OpenAI's models call tools only through it (openaiTools above). It's asked statelessly
// (store: false): each request carries the whole conversation, as chat completions does, so
// nothing of yours is kept at OpenAI beyond its usual API terms. A reasoning model's reasoning
// comes back encrypted and goes back with every later request of the run, on the thinking block
// it's kept on (openai_reasoning); a run that moves to another model drops it (agent.service.ts).
// Item ids are left out of what's sent back: with nothing stored, there is nothing for one to name.
export function toResponsesInput(messages: Msg[], o: { images?: boolean; toolImages?: boolean } = {}): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === "assistant") {
      for (const b of m.content) {
        const r = b.type === "thinking" ? b.openai_reasoning : undefined;
        if (r && typeof r.encrypted_content === "string") out.push({ type: "reasoning", summary: Array.isArray(r.summary) ? r.summary : [], encrypted_content: r.encrypted_content });
        else if (b.type === "text" && b.text) out.push({ role: "assistant", content: b.text });
        else if (b.type === "tool_use") out.push({ type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      }
      continue;
    }
    for (const b of m.content) if (b.type === "tool_result") out.push({ type: "function_call_output", call_id: b.tool_use_id, output: resultText(b, !!o.toolImages) });
    const parts = (o.toolImages ? toolPictures(m.content) : []).flatMap((x): any[] => [{ type: "input_text", text: x.said }, { type: "input_image", image_url: x.url }]).concat(m.content.flatMap((b): any[] =>
      b.type === "text" ? [{ type: "input_text", text: b.text }]
      : b.type === "image" && o.images === false ? [{ type: "input_text", text: "[An image was attached. This model can't be shown images: say so, or ask for what's in it.]" }]
      : b.type === "image" && b.source?.type === "base64" ? [{ type: "input_image", image_url: `data:${b.source.media_type};base64,${b.source.data}` }]
      : b.type === "image" ? [{ type: "input_text", text: NO_LINK }]
      : b.type === "document" ? [{ type: "input_text", text: pdfTextKnown(b.source?.data) ?? PDF_UNSHOWN }]
      : []));
    if (parts.length) out.push({ role: "user", content: parts });
  }
  return out;
}

async function respond(p: Preset, key: string, o: { model: string; system: string; messages: Msg[]; tools: any[]; allowance: number; effort?: string; reasons: boolean; blind: boolean; toolImages: boolean; signal?: AbortSignal; onDelta?: (text: string) => void }): Promise<ProviderReply> {
  await readPdfs(o.messages);
  const opened = await openCall(p, key, "/responses", {
    method: "POST", signal: o.signal,
    body: JSON.stringify({ model: o.model, ...(o.system ? { instructions: o.system } : {}), input: toResponsesInput(o.messages, { images: !o.blind, toolImages: o.toolImages }),
      ...(o.tools.length ? { tools: o.tools.map((t) => ({ type: "function", name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false })) } : {}),
      max_output_tokens: o.allowance, ...(o.effort ? { reasoning: { effort: o.effort } } : {}),
      store: false, ...(o.reasons ? { include: ["reasoning.encrypted_content"] } : {}), stream: true }),
  }, RATE_RETRIES, true);
  const items: any[] = [];
  let streamed = "", status = "", why = "";
  const usage: ProviderReply["usage"] = { input_tokens: 0, output_tokens: 0 };
  await eachEvent(p, opened, (rawData): Sign => {
    const data = rawData.trim();
    if (!data || data === "[DONE]") return false;
    let j: any;
    try { j = JSON.parse(data); } catch {
      throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
    }
    if (!j || typeof j !== "object" || Array.isArray(j)) {
      throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
    }
    switch (j.type) {
      case "response.output_text.delta":
        if (typeof j.delta === "string" && j.delta) { streamed += j.delta; o.onDelta?.(j.delta); return true; }
        return false;
      case "response.function_call_arguments.delta":
        return typeof j.delta === "string" && j.delta.length > 0;
      case "response.output_item.done":
        if (j.output_index != null && (!Number.isInteger(j.output_index) || j.output_index < 0 || j.output_index > 1000)) {
          throw new ProviderError(`${p.name} sent a damaged stream event.`, { passing: true });
        }
        if (j.item) {
          items[typeof j.output_index === "number" ? j.output_index : items.length] = j.item;
          return j.item.type !== "reasoning" || "thinking";
        }
        return false;
      case "response.completed": case "response.incomplete": {
        const r = j.response ?? {};
        status = String(r.status ?? (j.type === "response.completed" ? "completed" : "incomplete"));
        why = String(r.incomplete_details?.reason ?? "");
        const hit = Number(r.usage?.input_tokens_details?.cached_tokens);
        usage.input_tokens = Number(r.usage?.input_tokens ?? 0);
        usage.output_tokens = Number(r.usage?.output_tokens ?? 0);
        if (hit > 0 && hit <= usage.input_tokens) { usage.input_tokens -= hit; usage.cache_read_input_tokens = hit; }
        return true;
      }
      // None of this reply is used, and none of its calls run.
      case "response.failed": throw streamError(p.name, j.response?.error ?? { message: "the reply failed" });
      case "error": throw streamError(p.name, j.error ?? j);
    }
    return /^response\.reasoning.*\.delta$/.test(String(j.type)) ? "thinking" : false;
  }, o.signal);
  // A stream that ended without saying how it finished was cut off: none of it is used.
  if (!status) throw new ProviderError(`${p.name}'s reply was cut off part-way.`, { passing: true });

  const content: Block[] = [];
  let refused = false, cut = false, said = false;
  for (const [i, item] of items.entries()) {
    if (!item) continue;
    if (item.type === "reasoning") {
      const summary = Array.isArray(item.summary) ? item.summary : [];
      const thinking = summary.map((x: any) => String(x?.text ?? "")).filter(Boolean).join("\n");
      if (typeof item.encrypted_content === "string") content.push({ type: "thinking", thinking, openai_reasoning: { encrypted_content: item.encrypted_content, summary } });
      else if (thinking) content.push({ type: "thinking", thinking });
    } else if (item.type === "message") {
      for (const part of Array.isArray(item.content) ? item.content : []) {
        const t = part?.type === "output_text" ? part.text : part?.type === "refusal" ? part.refusal : "";
        if (part?.type === "refusal") refused = true;
        if (typeof t === "string" && t.trim()) { content.push({ type: "text", text: t }); said = true; }
      }
    } else if (item.type === "function_call") {
      if (!item.name || !String(item.name).trim()) throw new ProviderError(`${p.name} sent an incomplete tool call.`, { passing: true });
      let input: unknown = {};
      if (item.status === "incomplete") cut = true;
      try {
        const rawArgs = String(item.arguments ?? "").trim();
        const parsed = rawArgs ? JSON.parse(rawArgs) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) cut = true;
        else input = parsed;
      } catch { cut = true; } // arguments that don't parse were cut off: don't run them
      content.push({ type: "tool_use", id: item.call_id || `call_${Date.now()}_${i}`, name: item.name, input });
    }
  }
  // Words that streamed in without their item (it was cut off before the item closed) still count.
  if (!said && streamed.trim()) content.push({ type: "text", text: streamed });
  const hasCalls = content.some((b) => b.type === "tool_use");
  const stop_reason = cut || why === "max_output_tokens" ? "max_tokens" : why === "content_filter" || (refused && !hasCalls) ? "refusal"
    : status !== "completed" ? `${status}${why ? `: ${why}` : ""}` : hasCalls ? "tool_use" : "end_turn";
  return { content, stop_reason, usage };
}

