// The ear: a clip of speech in, its words out. The page records you while you hold the dictation
// key (16 kHz mono 16-bit WAV, about 2 MB a minute) and sends the clip here; this sends it on to a
// speech provider with the key the outpost holds, so the key never reaches the page, the way
// reading aloud works (voice.service.ts).
//
// It keeps no audio. A clip is held in memory for the one call and let go with the answer: nothing
// is written to disk and nothing of it is logged. (What Google keeps is its terms: on the free tier it may use what it hears.)
//
// One provider today, Gemini (Gemini Transcribe 1, through Google's own generateContent: the
// OpenAI-style address the outpost chats with has no transcription). Its key is the one the
// outpost already keeps for chat: camp/providers.json, or GEMINI_API_KEY where the camp starts
// (providers.provider.ts). Connecting one is Settings → Models' job, not this file's. Another
// provider is one more Speech below.

import { ProviderError, providerKey } from "../../providers/providers.provider.js";

// The most one clip may be: 10 MB, about five and a half minutes at 16 kHz mono 16-bit.
export const CLIP_MAX = 10 * 1024 * 1024;
const CALL_TIMEOUT_MS = 60_000;
let callTimeoutMs = CALL_TIMEOUT_MS;
export function setListenTimeoutForTests(ms: number | null) { callTimeoutMs = ms ?? CALL_TIMEOUT_MS; }

// What it listens for. English only in the first build; the providers take many more.
export type Language = "en";
const LANGUAGE: Language = "en";
// Outpost's own words, which a speech model would otherwise hear as others ("work tree",
// "quarter master"). Crew, pack and project names come later.
export const OUR_WORDS = ["Outpost", "Quartermaster", "Scout", "Scribe", "Artificer", "Warden", "Wizard", "worktree", "Barnstorm", "Orbit"];

export type SpeechId = "gemini";
// A speech provider: who it is, whether the outpost holds its key, and how it hears a clip.
export interface Speech {
  id: SpeechId;
  name: string;
  // The key it's asked with, or nothing when the outpost holds none.
  key(): string | undefined;
  // Why it can't hear, when there's no key: one line for the page.
  noKey: string;
  // A WAV clip's words, "" for none. Throws a ProviderError a person can read.
  // words: names it should expect to hear.
  hear(clip: Buffer, o: { key: string; language: Language; words: string[]; signal: AbortSignal }): Promise<string>;
}

// ---------- Gemini ----------
// Tests point this at a stand-in (GEMINI_SPEECH_BASE_URL=http://127.0.0.1:…).
const geminiBase = () => (process.env.GEMINI_SPEECH_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
const GEMINI_LANGUAGES: Record<Language, string> = { en: "en-US" };

// What Google said went wrong, in its words when it gave any: { error: { message } }, sometimes in an array.
async function said(res: Response): Promise<string> {
  try {
    const j: any = await res.json();
    return String((Array.isArray(j) ? j[0] : j)?.error?.message ?? "").slice(0, 300);
  } catch { return ""; }
}

const gemini: Speech = {
  id: "gemini",
  name: "Gemini",
  key: () => providerKey("gemini"),
  noKey: "Connect a Gemini key in Settings → Models to dictate.",
  async hear(clip, { key, language, words, signal }) {
    let res: Response;
    try {
      res = await fetch(`${geminiBase()}/v1beta/models/gemini-transcribe-1:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ inline_data: { mime_type: "audio/wav", data: clip.toString("base64") } }] }],
          generationConfig: { audioTranscriptionConfig: { languageCodes: [GEMINI_LANGUAGES[language]], customVocabulary: words } },
        }),
        signal,
      });
    } catch (e) {
      if (signal.aborted) throw new ProviderError(`Gemini didn't answer within ${Math.round(callTimeoutMs / 1000)} seconds. Try again.`, { passing: true });
      throw new ProviderError("Couldn't reach Gemini. Check the connection and try again.", { passing: true });
    }
    if (!res.ok) {
      const why = await said(res);
      // Google answers a bad key with 400 ("API key not valid"), not 401.
      if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(why))) throw new ProviderError("Gemini didn't accept the outpost's key. Connect it again in Settings → Models.", { status: res.status });
      if (res.status === 429) throw new ProviderError(`Gemini says you've hit its rate limit${why ? `: ${why}` : "."} Wait a moment and try again.`, { status: 429, passing: true });
      throw new ProviderError(`Gemini couldn't hear that clip${why ? `: ${why}` : ` (it answered ${res.status}).`}`, { status: res.status, passing: res.status >= 500 });
    }
    const j: any = await res.json().catch(() => null);
    if (!j || typeof j !== "object") throw new ProviderError("Gemini sent back something that isn't an answer. Try again.", { passing: true });
    // The words are the text of its first candidate's parts. A clip with nothing said in it has none.
    const parts: any[] = Array.isArray(j.candidates?.[0]?.content?.parts) ? j.candidates[0].content.parts : [];
    return parts.filter((p) => typeof p?.text === "string").map((p) => p.text).join(" ");
  },
};

const SPEECH: Record<SpeechId, Speech> = { gemini };
// The provider that hears. Only Gemini for now; which one becomes a setting when there are more.
const chosen = (): Speech => SPEECH.gemini;

// ---------- The ear ----------
// What the page may know: whether it can dictate, through what, and why not. Never the key.
export function listenState() {
  const s = chosen();
  const ready = !!s.key();
  return { ready, engine: "provider" as const, provider: s.id, providerName: s.name, ...(ready ? {} : { reason: s.noKey }) };
}
export type ListenState = ReturnType<typeof listenState>;

// The sound in a WAV clip: where its samples are, and their format when it's plain PCM.
// Nothing at all (no sound recorded) is null; something that isn't a WAV file throws.
function samplesOf(clip: Buffer): { pcm16: boolean; data: Buffer } | null {
  if (!clip.length) return null;
  if (clip.length < 12 || clip.toString("latin1", 0, 4) !== "RIFF" || clip.toString("latin1", 8, 12) !== "WAVE") throw new ProviderError("That isn't a WAV clip.");
  let pcm16 = false;
  for (let at = 12; at + 8 <= clip.length;) {
    const id = clip.toString("latin1", at, at + 4);
    // A recorder that writes as it goes may leave the length unknown (0xFFFFFFFF): the rest of the file, then.
    const size = Math.min(clip.readUInt32LE(at + 4), clip.length - at - 8);
    if (id === "fmt " && size >= 16) pcm16 = clip.readUInt16LE(at + 8) === 1 && clip.readUInt16LE(at + 22) === 16;
    if (id === "data") return { pcm16, data: clip.subarray(at + 8, at + 8 + size) };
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

// A clip's words. An empty or silent clip is "" and isn't sent anywhere.
export async function hear(clip: Buffer): Promise<{ text: string }> {
  if (clip.length > CLIP_MAX) throw Object.assign(new ProviderError(tooLong()), { tooBig: true });
  const samples = samplesOf(clip);
  if (!samples || nothingSaid(samples)) return { text: "" };
  const s = chosen();
  const key = s.key();
  if (!key) throw new ProviderError(s.noKey);
  const text = await s.hear(clip, { key, language: LANGUAGE, words: OUR_WORDS, signal: AbortSignal.timeout(callTimeoutMs) });
  return { text: text.replace(/\s+/g, " ").trim() };
}
export const tooLong = () => `That clip is too long to send (${CLIP_MAX / 1024 / 1024} MB at most, about five minutes). Dictate in shorter goes.`;
