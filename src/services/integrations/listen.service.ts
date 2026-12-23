// The ear: a clip of speech in, its words out. The page records you while you hold the dictation
// key (16 kHz mono 16-bit WAV, about 2 MB a minute) and sends the clip here; this sends it on to a
// speech provider with the key the outpost holds, so the key never reaches the page, the way
// reading aloud works (voice.service.ts).
//
// It keeps no audio. A clip is held in memory for the one call and let go with the answer: nothing
// is written to disk and nothing of it is logged. (What the provider keeps is its own terms: each
// one's `where` says, in a line the page shows.)
//
// Three providers, or a model on this machine (listenmachine.service.ts), and the outpost chooses
// which one hears (camp/listen.json, { provider, engine, model }; Gemini when nothing is chosen).
// A chosen one with no key, or the machine with no model fetched, isn't ready, and says so: the
// ear never moves to another by itself. Only a file that isn't there means "nothing is chosen": one
// that's there and can't be read, isn't JSON, or names a provider, engine or model this version
// doesn't know means nobody hears (kept() below), since the choice it held may have been "this
// machine", with its promise that nothing is sent anywhere. It says so, names the file, and stays
// that way until the file reads again or someone chooses again.
// - Gemini: Gemini Transcribe 1, through Google's own generateContent (the OpenAI-style address the
//   outpost chats with has no transcription). The key it chats with: camp/providers.json or GEMINI_API_KEY.
// - ElevenLabs: Scribe v3. The key that reads aloud (voice.service.ts), which needs the Speech to
//   Text permission as well.
// - OpenAI: gpt-transcribe (the older speech models shut down on 02/26/2027). The key it chats with:
//   camp/providers.json or OPENAI_API_KEY.
// Connecting a key is Settings → Models' and Settings → Voice's job, not this file's.

import { ProviderError, providerKey } from "../../providers/providers.provider.js";
import { campFile } from "../../config/paths.js";
import { existsSync } from "node:fs";
import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { elevenLabsKey } from "./voice.service.js";
import { CREW, outriderNow } from "../crew/crew.service.js";
import { DEFAULT_MACHINE_MODEL, MACHINE_WHERE, fetchModel, hearOnMachine, isMachineModel, machineState, removeModel, tryMachineAgain, type MachineModelId } from "./listenmachine.service.js";

// The most one clip may be: 10 MB, about five and a half minutes at 16 kHz mono 16-bit.
export const CLIP_MAX = 10 * 1024 * 1024;
const CALL_TIMEOUT_MS = 60_000;
let callTimeoutMs = CALL_TIMEOUT_MS;
export function setListenTimeoutForTests(ms: number | null) { callTimeoutMs = ms ?? CALL_TIMEOUT_MS; }

// Who hears: { provider, engine, model }. engine: "machine" for the model on this machine (model:
// which), else the provider.
export const LISTEN_PATH = campFile("listen.json");

// What it listens for. English only in the first build; the providers take many more.
export type Language = "en";
const LANGUAGE: Language = "en";
// Outpost's own words, which a speech model would otherwise hear as others ("work tree",
// "quarter master"). Crew, pack and project names come later.
export const OUR_WORDS = ["Outpost", "Quartermaster", "Scout", "Scribe", "Artificer", "Warden", "Wizard", "Surveyor", "worktree", "Barnstorm", "Orbit"];

// What Velocity listens for besides: its own views and words, and the crew by the names they go by
// now (the seven and Velocity's crew member as the pack in use calls them, and anyone you added), so
// a renamed crew is heard right too. Of the Velocity spike's 153 synthetic clips Gemini missed 8
// with OUR_WORDS alone ("hair" for Hare, "wipeout" for Whiteout) and none of them with these added.
export const VELOCITY_WORDS = ["Velocity", "Constellation", "Whiteout", "standup", "Today"];
// Within what every provider takes: Gemini and ElevenLabs take 1,000 terms (ElevenLabs of 50
// characters at most); OpenAI's gpt-transcribe publishes no limit, so the list stays far short.
const WORDS_MOST = 100, WORD_LONGEST = 50;
// The list a listen is sent: dictation's own, or for Velocity those and Velocity's, read from the
// crew as it is now. No word twice, whatever its capitals.
export function wordsFor(o: { velocity?: boolean } = {}): string[] {
  if (!o.velocity) return OUR_WORDS;
  const crew = [...Object.values(CREW).map((c) => c.name), outriderNow().name];
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of [...OUR_WORDS, ...VELOCITY_WORDS, ...crew]) {
    const w = String(raw ?? "").replace(/\s+/g, " ").trim(), k = w.toLowerCase();
    if (!w || w.length > WORD_LONGEST || seen.has(k)) continue;
    seen.add(k);
    out.push(w);
    if (out.length === WORDS_MOST) break;
  }
  return out;
}

// In the order the page lists them.
export const SPEECH_IDS = ["gemini", "elevenlabs", "openai"] as const;
export type SpeechId = (typeof SPEECH_IDS)[number];
const isSpeechId = (v: unknown): v is SpeechId => typeof v === "string" && (SPEECH_IDS as readonly string[]).includes(v);

// A speech provider: who it is, whether the outpost holds its key, and how it hears a clip.
export interface Speech {
  id: SpeechId;
  name: string;
  // The key it's asked with, or nothing when the outpost holds none.
  key(): string | undefined;
  // Why it can't hear, when there's no key: one line for the page.
  noKey: string;
  // Where your voice goes with it, in one plain line from the provider's own data terms.
  where: string;
  // A WAV clip's words, "" for none. Throws a ProviderError a person can read.
  // words: names it should expect to hear.
  hear(clip: Buffer, o: { key: string; language: Language; words: string[]; signal: AbortSignal }): Promise<string>;
}

// ---------- Asking a provider ----------
// The call, with a timeout or a dropped connection said plainly.
async function ask(name: string, url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal });
  } catch {
    if (signal.aborted) throw new ProviderError(`${name} didn't answer within ${Math.round(callTimeoutMs / 1000)} seconds. Try again.`, { passing: true });
    throw new ProviderError(`Couldn't reach ${name}. Check the connection and try again.`, { passing: true });
  }
}
// What a provider said went wrong, in its words when it gave any: Google's and OpenAI's
// { error: { message, code | status } } (Google's sometimes in an array), ElevenLabs'
// { detail: { type, code, status, message } } or { detail: "…" }. codes: its machine words, when it
// gave any (ElevenLabs gives code "unauthorized" and status "missing_permissions" side by side).
async function said(res: Response): Promise<{ message: string; codes: string[] }> {
  try {
    const j: any = await res.json();
    const e = (Array.isArray(j) ? j[0] : j) ?? {};
    const d = typeof e.detail === "string" ? { message: e.detail } : Array.isArray(e.detail) ? { message: e.detail.map((x: any) => x?.msg).filter(Boolean).join("; ") } : e.detail;
    const at = e.error ?? d ?? {};
    const reason = Array.isArray(at.details) ? at.details.map((x: any) => x?.reason).find(Boolean) : undefined;
    return { message: String(at.message ?? "").slice(0, 300), codes: [at.code, reason, at.status, at.type].filter((c) => typeof c === "string" && c) };
  } catch { return { message: "", codes: [] }; }
}
// A message as the tail of a sentence: "" when there's none.
const tail = (why: string) => (why ? `: ${why.replace(/\.?$/, ".")}` : ".");
// A clip as a file in a form.
const asFile = (clip: Buffer) => new Blob([new Uint8Array(clip)], { type: "audio/wav" });
// What's left: the provider's own failure, passing when it's on their side.
const couldnt = (name: string, res: Response, why: string) =>
  new ProviderError(`${name} couldn't hear that clip${why ? tail(why) : ` (it answered ${res.status}).`}`, { status: res.status, passing: res.status >= 500 });

// ---------- Gemini ----------
// Tests point this at a stand-in (GEMINI_SPEECH_BASE_URL=http://127.0.0.1:…).
const geminiBase = () => (process.env.GEMINI_SPEECH_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
const GEMINI_LANGUAGES: Record<Language, string> = { en: "en-US" };

const gemini: Speech = {
  id: "gemini",
  name: "Gemini",
  key: () => providerKey("gemini"),
  noKey: "Connect a Gemini key in Settings → Models to dictate with Gemini.",
  // Google's Gemini API terms and pricing page, 12/19/2026: paid services aren't used to improve its
  // products; unpaid ones are, and human reviewers may read them.
  where: "Your voice goes to Google. On a billed Google Cloud project Google doesn't use it to improve its products; on the free tier it does, and people at Google may review it.",
  async hear(clip, { key, language, words, signal }) {
    const res = await ask("Gemini", `${geminiBase()}/v1beta/models/gemini-transcribe-1:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: "audio/wav", data: clip.toString("base64") } }] }],
        generationConfig: { audioTranscriptionConfig: { languageCodes: [GEMINI_LANGUAGES[language]], customVocabulary: words } },
      }),
    }, signal);
    if (!res.ok) {
      const why = await said(res);
      // Google answers a bad key with 400 ("API key not valid", reason API_KEY_INVALID), not 401.
      if (res.status === 401 || res.status === 403 || (res.status === 400 && (why.codes.includes("API_KEY_INVALID") || /api key/i.test(why.message)))) throw new ProviderError("Gemini didn't accept the outpost's key. Connect it again in Settings → Models.", { status: res.status });
      // Per Google Cloud project, not per key: the free tier's 30 a minute and 300 a day, reset at midnight Pacific.
      if (res.status === 429) throw new ProviderError("Gemini says you've hit its rate limit. Its free tier allows 300 clips a day and 30 a minute, which may be why: wait a minute, or until midnight Pacific time, or use a billed Google Cloud project.", { status: 429, passing: true });
      throw couldnt("Gemini", res, why.message);
    }
    const j: any = await res.json().catch(() => null);
    if (!j || typeof j !== "object") throw new ProviderError("Gemini sent back something that isn't an answer. Try again.", { passing: true });
    // The words are the text of its first candidate's parts. A clip with nothing said in it has none.
    const parts: any[] = Array.isArray(j.candidates?.[0]?.content?.parts) ? j.candidates[0].content.parts : [];
    return parts.filter((p) => typeof p?.text === "string").map((p) => p.text).join(" ");
  },
};

// ---------- ElevenLabs ----------
// Scribe v3 on POST /v1/speech-to-text, a multipart form. Tests point it at a stand-in
// (ELEVENLABS_BASE_URL, the one reading aloud uses).
const elevenBase = () => (process.env.ELEVENLABS_BASE_URL ?? "https://api.elevenlabs.io").replace(/\/+$/, "");

const elevenlabs: Speech = {
  id: "elevenlabs",
  name: "ElevenLabs",
  key: elevenLabsKey,
  noKey: "Connect an ElevenLabs key in Settings → Voice to dictate with ElevenLabs.",
  // ElevenLabs' zero retention page ("By default, ElevenLabs retains data"; speech to text's
  // default retention: enabled) and its help page on training ("uses certain data you provide to us
  // to improve the quality of our audio models", "Anyone can opt out"), 12/19/2026.
  where: "Your voice goes to ElevenLabs, which keeps the audio and its text by default and may use them to improve its models unless you turn that off under Data use in your ElevenLabs account.",
  async hear(clip, { key, language, words, signal }) {
    const form = new FormData();
    form.append("model_id", "scribe_v3");
    form.append("file", asFile(clip), "clip.wav");
    form.append("language_code", language);
    // Dictation wants words, not "(laughter)".
    form.append("tag_audio_events", "false");
    // Its word list: up to 1,000 terms of up to 50 characters (it adds a fifth to the price).
    for (const w of words) form.append("keyterms", w);
    const res = await ask("ElevenLabs", `${elevenBase()}/v1/speech-to-text`, { method: "POST", headers: { "xi-api-key": key }, body: form }, signal);
    if (!res.ok) {
      const why = await said(res);
      // A key made for reading aloud only: "The API key you used is missing the permission speech_to_text…".
      if ((res.status === 401 || res.status === 403) && (why.codes.includes("missing_permissions") || /permission/i.test(why.message))) throw new ProviderError("This ElevenLabs key can read aloud but not listen: give it the Speech to Text permission at elevenlabs.io → Developers → API Keys.", { status: res.status });
      if (res.status !== 422 && (why.codes.includes("quota_exceeded") || /quota|credits/i.test(why.message))) throw new ProviderError("Your ElevenLabs account is out of credits. Add more at elevenlabs.io, or choose another provider for dictation.", { status: res.status });
      if (res.status === 401 || res.status === 403) throw new ProviderError("ElevenLabs didn't accept the outpost's key. Connect it again in Settings → Voice.", { status: res.status });
      if (res.status === 429) throw new ProviderError("ElevenLabs says you've hit its rate limit, or sent too many clips at once. Wait a moment and try again.", { status: 429, passing: true });
      throw couldnt("ElevenLabs", res, why.message);
    }
    const j: any = await res.json().catch(() => null);
    if (!j || typeof j !== "object") throw new ProviderError("ElevenLabs sent back something that isn't an answer. Try again.", { passing: true });
    return typeof j.text === "string" ? j.text : "";
  },
};

// ---------- OpenAI ----------
// gpt-transcribe on POST /v1/audio/transcriptions, a multipart form. Tests point it at a stand-in
// (PROVIDER_BASE_URL_OPENAI, the one chat and pictures use).
const openaiBase = () => (process.env.PROVIDER_BASE_URL_OPENAI ?? "https://api.openai.com/v1").replace(/\/+$/, "");
// OpenAI's 429s that a wait won't clear: a limit someone set, or no credit left.
const SPEND_LIMITS = ["project_spend_limit_exceeded", "organization_spend_limit_exceeded", "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded"];

const openai: Speech = {
  id: "openai",
  name: "OpenAI",
  key: () => providerKey("openai"),
  noKey: "Connect an OpenAI key in Settings → Models to dictate with OpenAI.",
  // OpenAI's "Your data" page, 12/19/2026: "data sent to the OpenAI API is not used to train or
  // improve OpenAI models (unless you explicitly opt in…)"; /v1/audio/transcriptions: not used for training.
  where: "Your voice goes to OpenAI, which says it doesn't train its models on what's sent through its API unless you opt in.",
  async hear(clip, { key, language, words, signal }) {
    const form = new FormData();
    form.append("model", "gpt-transcribe");
    form.append("file", asFile(clip), "clip.wav");
    // gpt-transcribe takes languages and keywords as lists (not language, which is for the older models).
    form.append("languages[]", language);
    for (const w of words) form.append("keywords[]", w);
    form.append("response_format", "json");
    const res = await ask("OpenAI", `${openaiBase()}/audio/transcriptions`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form }, signal);
    if (!res.ok) {
      const why = await said(res);
      if (res.status === 401 || res.status === 403) throw new ProviderError("OpenAI didn't accept the outpost's key. Connect it again in Settings → Models.", { status: res.status });
      if (res.status === 429 && why.codes.includes("project_spend_limit_exceeded")) throw new ProviderError("Your OpenAI project is at its spend limit. Raise it at platform.openai.com → Settings → Project → Limits, or choose another provider for dictation.", { status: 429 });
      if (res.status === 429 && why.codes.some((c) => SPEND_LIMITS.includes(c))) throw new ProviderError("Your OpenAI account is at a spend limit. Raise it at platform.openai.com → Settings → Limits, or choose another provider for dictation.", { status: 429 });
      if (res.status === 429 && (why.codes.includes("credit_balance_exhausted") || why.codes.includes("insufficient_quota"))) throw new ProviderError("Your OpenAI account is out of credit. Add some at platform.openai.com → Settings → Billing, or choose another provider for dictation.", { status: 429 });
      if (res.status === 429) throw new ProviderError("OpenAI says you've hit its rate limit. Wait a moment and try again.", { status: 429, passing: true });
      throw couldnt("OpenAI", res, why.message);
    }
    const j: any = await res.json().catch(() => null);
    if (!j || typeof j !== "object") throw new ProviderError("OpenAI sent back something that isn't an answer. Try again.", { passing: true });
    return typeof j.text === "string" ? j.text : "";
  },
};

const SPEECH: Record<SpeechId, Speech> = { gemini, elevenlabs, openai };
// What's kept of the choice, each part as it should be. unread: the file is there and what it says
// can't be gone by, in a line for the page; then nobody hears, and the rest is only what a new
// choice starts from.
type Kept = { provider: SpeechId; engine: "provider" | "machine"; model: MachineModelId; unread?: string };
const NOTHING_CHOSEN = { provider: "gemini", engine: "provider", model: DEFAULT_MACHINE_MODEL } as const;
const NOT_THERE = Symbol("no listen.json");
const quoted = (v: unknown) => `"${String(typeof v === "string" ? v : JSON.stringify(v)).slice(0, 40)}"`;
const off = (why: string, then: string) => `Dictation is off: ${LISTEN_PATH}, which says who hears you, ${why}. Nothing you say is sent anywhere meanwhile. ${then}`;
const CHOOSE_AGAIN = "Choose who hears you again in Settings → Voice.";
function kept(): Kept {
  let k: unknown;
  try {
    k = readJsonFile(LISTEN_PATH, NOT_THERE);
  } catch (err) {
    // There, and it can't be opened. (readJsonFile has it among the files the page is told of, and
    // nothing is saved over it until it reads.)
    const cause = (err as { cause?: { message?: string } })?.cause?.message ?? (err as Error)?.message ?? String(err);
    return { ...NOTHING_CHOSEN, unread: off(`couldn't be read (${String(cause).slice(0, 200)})`, "Check the file's permissions and the disk, or remove the file and choose again in Settings → Voice.") };
  }
  if (k === NOT_THERE) {
    // No file is the one case that means "the default". The fallback also comes back for a file
    // that's there and isn't JSON (readJsonFile has set a copy of it aside).
    if (!existsSync(LISTEN_PATH)) return { ...NOTHING_CHOSEN };
    return { ...NOTHING_CHOSEN, unread: off("is damaged (it isn't whole JSON)", CHOOSE_AGAIN) };
  }
  if (!k || typeof k !== "object" || Array.isArray(k)) return { ...NOTHING_CHOSEN, unread: off("doesn't hold a choice", CHOOSE_AGAIN) };
  // A part that's left out is the default (a file from before there was a machine has only the
  // provider). A part that's there and isn't known (another version's provider or model, a typo)
  // is not: guessing who was meant is how sound would go where it wasn't sent.
  // A file that names neither a provider nor an engine says nothing of who hears, so it isn't the
  // default either: with a model in it, it leans to this machine (nothing is sent anywhere); with
  // none, nobody. And "a provider" with none named is nobody, not Gemini.
  const o = k as Record<string, unknown>;
  const has = (part: string) => o[part] !== undefined && o[part] !== null;
  if (!has("provider") && !has("engine")) {
    if (isMachineModel(o.model)) return { ...NOTHING_CHOSEN, engine: "machine", model: o.model };
    if (!has("model")) return { ...NOTHING_CHOSEN, unread: off("doesn't hold a choice", CHOOSE_AGAIN) };
  }
  if (!has("provider") && o.engine === "provider") return { ...NOTHING_CHOSEN, unread: off("doesn't say which provider hears you", CHOOSE_AGAIN) };
  if (has("provider") && !isSpeechId(o.provider)) return { ...NOTHING_CHOSEN, unread: off(`names a provider this version of Outpost doesn't know (${quoted(o.provider)})`, CHOOSE_AGAIN) };
  if (has("engine") && o.engine !== "provider" && o.engine !== "machine") return { ...NOTHING_CHOSEN, unread: off(`names a way of hearing this version of Outpost doesn't know (${quoted(o.engine)})`, CHOOSE_AGAIN) };
  if (has("model") && !isMachineModel(o.model)) return { ...NOTHING_CHOSEN, unread: off(`names an on-machine model this version of Outpost doesn't know (${quoted(o.model)})`, CHOOSE_AGAIN) };
  return { provider: isSpeechId(o.provider) ? o.provider : NOTHING_CHOSEN.provider, engine: o.engine === "machine" ? "machine" : "provider", model: isMachineModel(o.model) ? o.model : NOTHING_CHOSEN.model };
}

// ---------- The ear ----------
// What the page may know: whether it can dictate, through what, where your voice goes, and why
// not; and the same of every provider, for the page to offer the others. Never a key.
function readiness(s: Speech) {
  const ready = !!s.key();
  return { id: s.id, name: s.name, ready, ...(ready ? {} : { reason: s.noKey }), where: s.where };
}
// With the machine chosen, the top-level fields are the machine's: provider "machine", named "this
// machine", so a page from before there was a machine still says who hears you. machine: the
// models, their sizes, which are fetched, and a fetch's progress, whichever engine is chosen.
//
// With a choice that can't be read (kept), nobody hears: engine and provider are "none", so
// nothing that reads this state can take it for a provider's or the machine's, and unread says so.
export function listenState() {
  const k = kept();
  const machine = machineState(k.model);
  const providers = SPEECH_IDS.map((id) => readiness(SPEECH[id]));
  type Engine = "provider" | "machine" | "none";
  type Who = SpeechId | "machine" | "none";
  if (k.unread) {
    return { ready: false, engine: "none" as Engine, provider: "none" as Who, providerName: "nobody", reason: k.unread, where: "Nothing you say is sent anywhere until someone is chosen to hear it.", providers, machine, unread: true };
  }
  if (k.engine === "machine") {
    return { ready: machine.ready, engine: "machine" as Engine, provider: "machine" as Who, providerName: "this machine", ...(machine.reason ? { reason: machine.reason } : {}), where: MACHINE_WHERE, providers, machine };
  }
  const s = SPEECH[k.provider];
  const { ready, reason } = readiness(s);
  return { ready, engine: "provider" as Engine, provider: s.id as Who, providerName: s.name, ...(reason ? { reason } : {}), where: s.where, providers, machine };
}
// Choose who hears: a provider (provider; "machine" for the model on this machine, as a page that
// only knows providers would send it), the engine ("provider" goes back to the provider chosen
// before), and which model the machine uses. One without a key, or a model not fetched, may be
// chosen: it says it isn't ready.
export function chooseListener(provider: unknown, more: { engine?: unknown; model?: unknown } = {}): ListenState {
  const k = kept();
  const { engine, model } = more;
  if (provider == null && engine == null && model == null) throw new ProviderError("Say who should hear you: a provider, or this machine.");
  if (provider != null && provider !== "machine" && !isSpeechId(provider)) throw new ProviderError(`There's no speech provider called "${String(provider).slice(0, 40)}". Choose Gemini, ElevenLabs, OpenAI or this machine.`);
  if (engine != null && engine !== "provider" && engine !== "machine") throw new ProviderError(`Dictation hears through a provider or on this machine, not "${String(engine).slice(0, 40)}".`);
  if (model != null && !isMachineModel(model)) throw new ProviderError(`There's no on-machine model called "${String(model).slice(0, 40)}".`);
  const next: Kept = { provider: k.provider, engine: k.engine, model: k.model };
  if (k.unread) {
    // What was chosen before isn't known, so this choice has to say who hears by itself. A model
    // alone is taken as this machine (a choice that sends nothing anywhere); "a provider" alone
    // would be whichever was kept before, and that's the part that's lost.
    if (!isSpeechId(provider) && provider !== "machine" && engine !== "machine" && !isMachineModel(model)) throw new ProviderError(`${k.unread} Say which provider, or this machine.`);
    if (isMachineModel(model)) next.engine = "machine";
  }
  if (isSpeechId(provider)) Object.assign(next, { provider, engine: "provider" });
  if (provider === "machine") next.engine = "machine";
  if (engine === "provider" || engine === "machine") next.engine = engine;
  if (isMachineModel(model)) next.model = model;
  if (k.unread && engine === "provider" && !isSpeechId(provider)) throw new ProviderError(`${k.unread} Say which provider, or this machine.`);
  // Never over a file that couldn't be opened: writeAtomic refuses, and its line names the file.
  writeJsonAtomic(LISTEN_PATH, next);
  // Settings was touched: a model that wouldn't start a moment ago is tried again by the next clip.
  tryMachineAgain();
  for (const fn of [...choiceWatch]) { try { fn(); } catch { /* a watcher's trouble isn't the choice's */ } }
  return listenState();
}
// Told each time someone is chosen to hear (the live ear ends a listen that was for someone else).
const choiceWatch = new Set<() => void>();
export function onListenerChosen(fn: () => void): () => void { choiceWatch.add(fn); return () => { choiceWatch.delete(fn); }; }

// Who would hear sound right now, as one word: a provider's id, "machine", or "none" when the
// choice can't be read. Read from the file each time: it may have changed under us.
export type Hearer = SpeechId | "machine" | "none";
export function hearerNow(): Hearer {
  const k = kept();
  return k.unread ? "none" : k.engine === "machine" ? "machine" : k.provider;
}
const hearerName = (h: string) => (h === "machine" ? "this machine" : h === "none" ? "nobody" : isSpeechId(h) ? SPEECH[h].name : `"${h.slice(0, 40)}"`);
export type ListenState = ReturnType<typeof listenState>;

// Fetch an on-machine model (the one chosen, unless another is named), only when the person asks.
// It comes in behind this: the state says how far it's got.
export function fetchListenModel(model: unknown): ListenState {
  if (model != null && !isMachineModel(model)) throw new ProviderError(`There's no on-machine model called "${String(model).slice(0, 40)}".`);
  fetchModel(isMachineModel(model) ? model : kept().model);
  return listenState();
}
// Remove an on-machine model's files from this machine (a fetch partway through too).
export async function removeListenModel(model: unknown): Promise<ListenState> {
  if (!isMachineModel(model)) throw new ProviderError(`Say which on-machine model to remove${model == null ? "" : `: there's none called "${String(model).slice(0, 40)}"`}.`);
  await removeModel(model);
  return listenState();
}

// The sound in a WAV clip: where its samples are, and their format when it's plain PCM.
// Nothing at all (no sound recorded) is null; something that isn't a WAV file throws.
function samplesOf(clip: Buffer): { pcm16: boolean; rate: number; channels: number; data: Buffer } | null {
  if (!clip.length) return null;
  if (clip.length < 12 || clip.toString("latin1", 0, 4) !== "RIFF" || clip.toString("latin1", 8, 12) !== "WAVE") throw new ProviderError("That isn't a WAV clip.");
  let pcm16 = false, rate = 0, channels = 0;
  for (let at = 12; at + 8 <= clip.length;) {
    const id = clip.toString("latin1", at, at + 4);
    // A recorder that writes as it goes may leave the length unknown (0xFFFFFFFF): the rest of the file, then.
    const size = Math.min(clip.readUInt32LE(at + 4), clip.length - at - 8);
    if (id === "fmt " && size >= 16) { pcm16 = clip.readUInt16LE(at + 8) === 1 && clip.readUInt16LE(at + 22) === 16; channels = clip.readUInt16LE(at + 10); rate = clip.readUInt32LE(at + 12); }
    if (id === "data") return { pcm16, rate, channels, data: clip.subarray(at + 8, at + 8 + size) };
    at += 8 + size + (size % 2);
  }
  return null;
}
// Under a tenth of a second, or never louder than a breath (-50 dBFS): nothing said, so nothing to send.
const QUIET = 100;
function nothingSaid(s: { pcm16: boolean; data: Buffer }): boolean {
  if (s.data.length < 3200) return true;
  if (!s.pcm16) return false;
  for (let i = 0; i + 1 < s.data.length; i += 2) if (Math.abs(s.data.readInt16LE(i)) > QUIET) return false;
  return true;
}

// A clip's words. An empty or silent clip is "" and isn't sent anywhere. velocity: a clip of
// Velocity's, heard with its words as well as dictation's (wordsFor).
// spokenFor: who the page had said would hear when the microphone opened (a provider's id, or
// "machine"). If someone else would hear it now (the choice changed while you spoke, or since a
// clip was kept to try again), it goes to nobody: the page asks first, and sends it again as
// spoken for whoever you then agree to.
export async function hear(clip: Buffer, o: { velocity?: boolean; spokenFor?: string } = {}): Promise<{ text: string }> {
  if (clip.length > CLIP_MAX) throw Object.assign(new ProviderError(tooLong()), { tooBig: true });
  const samples = samplesOf(clip);
  if (!samples || nothingSaid(samples)) return { text: "" };
  const k = kept();
  // Who hears isn't known: the clip goes nowhere, not to the default and not to the machine.
  if (k.unread) throw new ProviderError(k.unread);
  const now = k.engine === "machine" ? "machine" : k.provider;
  if (o.spokenFor && o.spokenFor !== now) throw Object.assign(new ProviderError(`That was said for ${hearerName(o.spokenFor)} to hear, and ${hearerName(now)} hears now, so it wasn't sent.`), { status: 409, hearer: now });
  const words = wordsFor(o);
  if (k.engine === "machine") {
    // The model reads plain 16-bit sound, as the page records it, at any rate (it resamples).
    if (!samples.pcm16 || !samples.channels || samples.rate < 8000) throw new ProviderError("The on-machine model hears plain 16-bit WAV sound, and this clip isn't that.");
    const text = await hearOnMachine({ rate: samples.rate, channels: samples.channels, data: samples.data }, { model: k.model, words });
    return { text: text.replace(/\s+/g, " ").trim() };
  }
  const s = SPEECH[k.provider];
  const key = s.key();
  if (!key) throw new ProviderError(s.noKey);
  const text = await s.hear(clip, { key, language: LANGUAGE, words, signal: AbortSignal.timeout(callTimeoutMs) });
  return { text: text.replace(/\s+/g, " ").trim() };
}
export const tooLong = () => `That clip is too long to send (${CLIP_MAX / 1024 / 1024} MB at most, about five minutes). Dictate in shorter goes.`;
