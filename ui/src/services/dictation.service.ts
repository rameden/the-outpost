// Dictation: the page's half. While you hold the key or the mic button is on, the microphone's
// sound is taken as plain samples; when you let go they're made into one clip (16 kHz, one channel,
// 16-bit: a WAV file) and sent to the camp, which answers with the words (/api/listen/clip: the
// camp holds the speech provider's key, the page never does).
//
// Nothing is recorded outside that hold, the microphone is let go the moment listening ends, and
// the sound is never kept: the samples live in this page's memory until the clip is answered or
// thrown away, and nowhere else. A clip the camp couldn't write down (its request failed) stays in
// that memory, with its line, until you try it again or discard it (keptClip below): saying five
// minutes over again is the worse loss.
//
// The microphone goes off when the page is hidden or closed, whoever was listening (the message
// box's listen sends what it heard; Velocity's is thrown away, since half a command is no command).
// Leaving the conversation is the box's own to notice (components/Dictate.tsx). Every browser sends the same thing, whatever rate its microphone runs at:
// the samples are brought to 16 kHz here (resample), not by the browser.
//
// One listen at a time. What the message box shows of it is dictation() below; the words go to
// whoever started the listen (start's `into`), who puts them at the cursor (components/Dictate.tsx).
//
// Live words: where the camp's provider has a live service (its state says `live`) and Settings →
// Voice hasn't turned them off, the sound also goes to the camp as it's spoken, a tenth of a second
// at a time, and the words so far come back on an event stream (heard() below: the box shows them
// dimmed). Letting go asks for the final text, which goes in as a clip's would. The page keeps its
// own copy of the sound all the while, so a live listen that can't start, or fails before a word
// has shown, goes as a clip instead and nothing is lost.
//
// Who hears you is the camp's choice of speech provider (Gemini, ElevenLabs, OpenAI), made in
// Settings → Voice (settings/DictationSettings.tsx) or in the setup the box shows when the chosen
// one has no key. The camp says which it holds a key for; the page never sees a key.

import tapUrl from "./dictation.worklet.js?url";
import { ApiError, TOKEN, errorText, signOut, storeGet, storeSet } from "./api.service.ts";
import { player } from "./readaloud.service.ts";
import { inDesktopApp } from "./desktop.service.ts";
import { dictateLabel, onMac, velocityLabel } from "../config/shortcuts.ts";
import { dictateLive } from "../stores/prefs.store.ts";
import { fetchMachineModel, type ListenMachine } from "./listenmachine.service.ts";

export const RATE = 16_000;       // what the camp is sent, always
export const MAX_SECONDS = 300;   // a listen ends by itself here: about 9.6 MB, the most the page sends
const MIN_SECONDS = 0.2;          // a tap of the key: too short to hold a word, so it isn't sent
const SEND_TIMEOUT_MS = 60_000;
const STATE_TIMEOUT_MS = 10_000;
const FINAL_TIMEOUT_MS = 20_000;  // a live listen's final text: the camp gives its provider 8 s, then answers either way
export const PIECE = RATE / 10;   // live sound goes a tenth of a second at a time: 1,600 samples, 3,200 bytes

// ---------- The sound, as pure functions ----------

const ZEROS = 8; // how far the filter reaches, in its own zero crossings each side

// The filter that takes samples at one rate to another. Going down, what's above the new rate's
// reach is filtered out first (a windowed sinc), so it doesn't fold back into the speech as noise.
// make: output samples `first` on, `count` of them, from `samples`, which is the recording from its
// `base`th sample on. Where the filter reaches past either end of the recording there is silence.
function filter(from: number, to: number) {
  const cut = from > to ? (to / from) * 0.95 : 1;   // the pass band, as a share of the input's
  const half = Math.ceil(ZEROS / cut);              // input samples the filter spans each side
  // Output sample i sits at i × from / to in the input: a whole sample plus a fraction. Only a few
  // fractions ever come up (one for 48 → 16 kHz, 160 for 44.1 → 16), so each one's weights are worked out once.
  const weights = new Map<number, Float32Array>();
  const make = (samples: Float32Array, base: number, first: number, count: number): Float32Array => {
    const out = new Float32Array(count);
    for (let o = 0; o < count; o++) {
      const i = first + o, whole = Math.floor((i * from) / to), part = (i * from) % to;
      let k = weights.get(part);
      if (!k) {
        k = new Float32Array(2 * half);
        let sum = 0;
        for (let n = 0; n < k.length; n++) {
          const d = n - half + 1 - part / to; // how far this input sample is from the spot
          const x = Math.PI * d * cut;
          k[n] = (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * d) / half));
          sum += k[n];
        }
        for (let n = 0; n < k.length; n++) k[n] /= sum;
        weights.set(part, k);
      }
      const at = whole - half + 1 - base; // where the filter's first weight falls in `samples`
      let v = 0;
      for (let n = Math.max(0, -at); n < k.length && at + n < samples.length; n++) v += samples[at + n] * k[n];
      out[o] = v;
    }
    return out;
  };
  return { half, make };
}

// Samples at one rate, as samples at another.
export function resample(samples: Float32Array, from: number, to: number = RATE): Float32Array {
  from = Math.round(from);
  if (!samples.length || from === to || !(from > 0)) return Float32Array.from(samples);
  return filter(from, to).make(samples, 0, 0, Math.floor((samples.length * to) / from));
}

// The same, a piece at a time while the sound is still coming in (live words). give: a stretch at
// the microphone's rate in, the pieces that are now whole out (`size` samples each at the new
// rate). rest: what's left when the sound has ended. End to end, the pieces are sample for sample
// what resample() makes of the whole recording, so nothing is heard at the joins.
export function pieces(from: number, to: number = RATE, size: number = PIECE) {
  from = Math.round(from);
  const f = from === to || !(from > 0) ? null : filter(from, to);
  let held = new Float32Array(0), base = 0; // the input still needed, and where in the recording it starts
  let got = 0, made = 0;                    // input samples taken, output samples given
  const spot = (i: number) => (f ? Math.floor((i * from) / to) : i); // the input sample an output sample sits at
  const cut = (count: number) => {
    const out = f ? f.make(held, base, made, count) : held.slice(made - base, made - base + count);
    made += count;
    const keep = Math.max(base, f ? spot(made) - f.half + 1 : made); // the first input the next piece reaches for
    if (keep > base) { held = held.slice(keep - base); base = keep; }
    return out;
  };
  return {
    give(part: Float32Array): Float32Array[] {
      const all = new Float32Array(held.length + part.length);
      all.set(held);
      all.set(part, held.length);
      held = all;
      got += part.length;
      const out: Float32Array[] = [];
      // A piece is whole once the last input its last sample reaches for is in.
      while (got > spot(made + size - 1) + (f ? f.half : 0)) out.push(cut(size));
      return out;
    },
    rest(): Float32Array | null {
      const left = (f ? Math.floor((got * to) / from) : got) - made;
      return left > 0 ? cut(left) : null;
    },
  };
}

// Samples (-1 to 1) as 16-bit PCM, low byte first, written into a file from `at` on.
function pcmInto(v: DataView, at: number, samples: Float32Array) {
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(at + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
}
// A piece of live sound as the camp takes it: the samples alone, no header.
export function pcm(samples: Float32Array): ArrayBuffer {
  const bytes = new ArrayBuffer(samples.length * 2);
  pcmInto(new DataView(bytes), 0, samples);
  return bytes;
}

// Samples (-1 to 1) as a WAV file: a 44-byte header, then 16-bit PCM, one channel.
export function wav(samples: Float32Array, rate: number = RATE): ArrayBuffer {
  const bytes = samples.length * 2;
  const file = new ArrayBuffer(44 + bytes), v = new DataView(file);
  const word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  word(0, "RIFF"); v.setUint32(4, 36 + bytes, true); word(8, "WAVE");
  word(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);          // PCM
  v.setUint16(22, 1, true);          // one channel
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);   // bytes a second
  v.setUint16(32, 2, true);          // bytes a sample
  v.setUint16(34, 16, true);         // bits a sample
  word(36, "data"); v.setUint32(40, bytes, true);
  pcmInto(v, 44, samples);
  return file;
}

// How loud a stretch of sound is, for the meter: 0 for silence, 1 for as loud as speech gets,
// even steps in between (decibels, since that's how loudness is heard).
const QUIET_DB = -55, LOUD_DB = -10;
export function levelOf(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  if (!(rms > 0)) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(rms) - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}

// The words as they go in between what's before the cursor and what's after it: a space where
// they'd otherwise run into a word either side, none before closing punctuation.
export function fit(before: string, said: string, after: string): string {
  const words = said.trim();
  if (!words) return "";
  const lead = before && !/[\s([{“‘]$/.test(before) && !/^[.,;:!?)\]}]/.test(words) ? " " : "";
  const trail = after && !/^[\s.,;:!?)\]}]/.test(after) ? " " : "";
  return lead + words + trail;
}

// ---------- The camp's ear ----------

// A speech provider as the camp tells of it: whether it can hear (it holds a key that works), why
// not in one line, and where your voice goes with it in one line.
export type ListenProvider = { id: string; name: string; ready: boolean; reason?: string; where?: string };
// What the camp says of its ear: whether the chosen provider can hear, who that is (providerName:
// "Gemini"), and every provider it could be. A camp from before there was a choice sends neither
// `where` nor `providers`: it's taken as having the one provider it names (providersOf).
// machine: the model on this machine, from a camp that has one (with it chosen, engine is "machine"
// and provider "machine", named "this machine").
// live: the chosen provider has words as you speak, and the camp has the routes for them. A camp
// from before them, a provider without them and the model on this machine all leave it out or false.
// unread: the camp's record of who hears (camp/listen.json) can't be read, so nobody does: engine
// and provider are "none", and reason says why, naming the file. Choosing again puts it right.
export type ListenState = { ready: boolean; engine?: string; provider?: string; providerName?: string; reason?: string; where?: string; providers?: ListenProvider[]; machine?: ListenMachine; live?: boolean; unread?: boolean };

// The chosen provider, as one of them.
export function chosenOf(s: ListenState): ListenProvider {
  const listed = (Array.isArray(s.providers) ? s.providers : []).find((p) => p?.id && p.id === s.provider);
  return { ...listed, id: s.provider || listed?.id || "gemini", name: s.providerName || listed?.name || "Gemini", ready: !!s.ready, reason: s.reason ?? listed?.reason, where: s.where ?? listed?.where };
}
// Every provider there is to choose from, the chosen one among them.
export function providersOf(s: ListenState): ListenProvider[] {
  const chosen = chosenOf(s);
  const listed = (Array.isArray(s.providers) ? s.providers : []).filter((p) => p && typeof p.id === "string" && p.id).map((p) => ({ ...p, name: p.name || p.id, ready: !!p.ready }));
  return listed.length ? listed.map((p) => (p.id === chosen.id ? chosen : p)) : [chosen];
}
// Where your voice goes with a provider, in one line: the camp's own, or the plain one.
export const whereOf = (p: Pick<ListenProvider, "name" | "where">) => p.where || `Your voice goes to ${p.name} to be turned into text.`;
// Where a provider's key is connected: ElevenLabs' is the one reading aloud uses (Settings → Voice),
// the others' are with the models' keys. Either is done on the outpost's own machine.
export const keyPlace = (id: string): { section: "voice" | "models"; label: string } => (id === "elevenlabs" ? { section: "voice", label: "Settings → Voice" } : { section: "models", label: "Settings → Models" });

const TOO_LONG = "That was too long to send in one go. Try a shorter stretch.";
const NO_EAR = "This outpost can't take dictation yet: its server is older than this page. Update it, then try again.";
const LATE = "The outpost didn't answer in time. Try again.";
const NO_CHOICE = "This outpost can't change who hears you yet: its server is older than this page. Update it, then try again.";
const NO_LISTEN = "The outpost has no such listen any more.";
const LEFT = "The outpost stopped listening: no sound reached it for a few seconds.";
const LOST = "The outpost stopped answering while it listened.";
const NOT_KEPT = "The words heard so far weren't kept.";

// An answer from the camp's ear, read: its JSON, or its refusal as a line (the camp's own, or
// `missing` for a route it doesn't have).
async function answer<T>(r: Response, missing: string): Promise<T> {
  const text = await r.text();
  let j: { error?: string } = {};
  try { if (text) j = JSON.parse(text); } catch { /* not JSON: its status says what there is to say */ }
  if (r.status === 401 && TOKEN) signOut();
  if (!r.ok) throw new ApiError(r.status === 413 ? TOO_LONG : r.status === 404 ? missing : j.error || r.statusText || "The outpost didn't answer.", r.status);
  return j as T;
}

// Every call to the camp's ear goes through here and through live below, so the routes, what's
// sent and how an answer or a refusal is read are in one place. With a clip: POST /api/listen/clip
// (a WAV file; the answer is { text }, empty for silence). With a provider: POST /api/listen/set
// (the answer is { ok, listen }, the state as it is now). With neither: GET /api/listen/state.
// velocity: a clip of Velocity's (?velocity=1), which the camp hears with Velocity's words as well.
// spokenFor: who the page said would hear a clip (?for=): the camp sends it to nobody else (a 409).
async function ear<T>(send?: ArrayBuffer | { provider: string }, signal?: AbortSignal, velocity?: boolean, spokenFor?: string): Promise<T> {
  const choice = send && "provider" in send ? send : undefined, clip = send && !choice ? (send as ArrayBuffer) : undefined;
  const query = [velocity ? "velocity=1" : "", spokenFor ? `for=${encodeURIComponent(spokenFor)}` : ""].filter(Boolean).join("&");
  const r = await fetch(clip ? `/api/listen/clip${query ? `?${query}` : ""}` : choice ? "/api/listen/set" : "/api/listen/state", clip
    ? { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "audio/wav" }, body: clip, signal }
    : choice ? { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(choice), signal }
    : { headers: { "x-camp-token": TOKEN }, signal });
  return answer<T>(r, choice ? NO_CHOICE : NO_EAR);
}

// Words as you speak: the camp's live routes. A listen is started (the answer names it: { id }),
// sent its sound a piece at a time, and stopped for its final text ({ text }, empty when nothing
// was said) or cancelled; what it hears meanwhile comes on its event stream.
const live = {
  call<T>(what: "start" | "stop" | "cancel", body: object, signal?: AbortSignal): Promise<T> {
    // keepalive: a cancel sent as the page goes still arrives.
    return fetch(`/api/listen/live/${what}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body), signal, keepalive: what === "cancel" })
      .then((r) => answer<T>(r, NO_LISTEN));
  },
  // A piece of sound: raw 16-bit PCM at 16 kHz, numbered from 0 so the camp can put them in order
  // (and drop one it already has, so a piece may be sent again). The answer is its status: 200, or
  // 409 (404 once the camp has forgotten it) when the listen is over.
  async sound(id: string, seq: number, bytes: ArrayBuffer, signal?: AbortSignal): Promise<number> {
    const r = await fetch(`/api/listen/live/sound?id=${encodeURIComponent(id)}&seq=${seq}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/octet-stream" }, body: bytes, signal });
    if (r.status === 401 && TOKEN) signOut();
    return r.status;
  },
  // The listen's events, each handed to `on` by name with its data, until the stream ends. Read
  // with fetch and the key in a header, not an EventSource, which could only carry it in the address.
  async events(id: string, on: (name: string, data: Record<string, unknown>) => void, signal: AbortSignal): Promise<void> {
    const r = await fetch(`/api/listen/live/events?id=${encodeURIComponent(id)}`, { headers: { "x-camp-token": TOKEN, accept: "text/event-stream" }, signal });
    if (!r.ok || !r.body) return void (await answer(r, NO_LISTEN));
    const reader = r.body.getReader(), utf8 = new TextDecoder();
    let held = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      held += utf8.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
      for (let end = held.indexOf("\n\n"); end >= 0; end = held.indexOf("\n\n")) { // an event ends at an empty line
        const lines = held.slice(0, end).split("\n");
        held = held.slice(end + 2);
        const name = lines.find((l) => l.startsWith("event:"))?.slice(6).trim() ?? "message";
        const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue; // a comment (": ping"), there to keep the stream open
        let said: unknown;
        try { said = JSON.parse(data); } catch { continue; }
        if (said && typeof said === "object") on(name, said as Record<string, unknown>);
      }
    }
  },
};
async function soon<T>(send?: { provider: string }): Promise<T> {
  const asking = new AbortController();
  const late = setTimeout(() => asking.abort(), STATE_TIMEOUT_MS);
  try { return await ear<T>(send, asking.signal); }
  catch (e) { throw (e as { name?: string })?.name === "AbortError" ? new ApiError(LATE, 0) : e; }
  finally { clearTimeout(late); }
}
export const listenState = (): Promise<ListenState> => soon<ListenState>();
// Choose who hears you. The answer is the camp's ear as it is with that choice.
export async function chooseProvider(id: string): Promise<ListenState> {
  const r = await soon<{ listen?: ListenState }>({ provider: id });
  return r.listen ?? listenState();
}

// ---------- What the message box shows ----------

// Why there's no listening: the microphone was refused, the page isn't a secure one (LAN mode over
// plain HTTP), there's no microphone, this browser can't record, the words would go into a key or
// password field, nothing was said, or something else went wrong. Each is a line that says what
// to do next.
// elsewhere: nothing went wrong, and the words went (or couldn't go) somewhere other than the box in front of you.
// keep: the line holds something of yours (words that had nowhere to go), so it stays until it's closed.
export type Trouble = { what: "refused" | "insecure" | "no-mic" | "unsupported" | "secret" | "nothing" | "failed" | "elsewhere"; line: string; keep?: boolean };
// The chosen provider can't hear (no key, or the model on this machine isn't here yet): what the
// box offers in place of listening. chosen: who it is, and the camp's line on why not. others: the
// providers the outpost already holds a key for. machine: the model on this machine, from a camp
// that has one, as its state tells of it.
// unread: nobody is chosen, because the camp's record of the choice can't be read (chosen.reason says so).
export type Setup = { chosen: ListenProvider; others: ListenProvider[]; machine?: ListenMachine; error?: string; unread?: boolean };
// asking: the press is in, and the microphone (or the camp) hasn't answered yet. sending: you've let
// go, and the clip is with the camp (or a live listen's final text is on its way). by: what started it: the key held (ended by letting go), the
// key tapped or the button (ended by the next press).
// tell: the provider to name before the first listen ("Gemini"), until you've said yes; where: the
// line on where your voice goes with it.
// velocity: it's Velocity's (ui/src/velocity/), not the message box's: the box draws none of it,
// and the Velocity bar draws all of it, what to say first and what went wrong included.
export type Dictation = { state: "idle" | "asking" | "listening" | "sending"; by?: "key" | "tap" | "button"; tell?: string; where?: string; setup?: Setup; trouble?: Trouble; velocity?: boolean };

// What went wrong is said for this long, then put away by itself (the box's snackbar: Dictate.tsx).
export const TROUBLE_MS = 10_000;

let now: Dictation = { state: "idle" };
let fade: ReturnType<typeof setTimeout> | undefined;
const watching = new Set<() => void>();
const set = (d: Dictation) => {
  now = d;
  clearTimeout(fade);
  const said = d.trouble;
  if (said && !said.keep) fade = setTimeout(() => { if (now.trouble === said) set({ state: "idle" }); }, TROUBLE_MS);
  for (const f of watching) f();
};
export const dictation = () => now;
// Whose it is, carried on every state of a listen and what it ends with.
const mine = (o: { velocity?: boolean }): { velocity?: true } => (o.velocity ? { velocity: true } : {});
export const onDictation = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };

// Say a line in the box's snackbar, when nothing is listening: where the words went, when it wasn't the box.
export function note(trouble: Trouble): void {
  if (!current) set({ state: "idle", trouble });
}

// The meter's level (0 to 1), apart from the rest: it moves many times a second, and only the meter draws it.
let loud = 0;
const metering = new Set<() => void>();
const setLevel = (v: number) => { if (v === loud) return; loud = v; for (const f of metering) f(); };
export const level = () => loud;
export const onLevel = (f: () => void) => { metering.add(f); return () => { metering.delete(f); }; };

// The words so far of a live listen ("" when there are none): what the box shows dimmed where they'll
// land. Apart from the rest for the same reason, and because they're no part of the message: they
// reach the box only as this, never through `into`.
let sofar = "";
const hearing = new Set<() => void>();
const setHeard = (words: string) => { if (words === sofar) return; sofar = words; for (const f of hearing) f(); };
export const heard = () => sofar;
export const onHeard = (f: () => void) => { hearing.add(f); return () => { hearing.delete(f); }; };

const INSECURE: Trouble = { what: "insecure", line: "Dictation is off here: a browser gives the microphone to secure pages only, and this one is plain HTTP (LAN mode). Open this outpost on its own machine, or through the desktop app's remote mode." };
const UNSUPPORTED: Trouble = { what: "unsupported", line: "This browser can't record sound for dictation. Use a current Chrome, Safari or Firefox, or the desktop app." };
const SECRET: Trouble = { what: "secret", line: "Dictation stays out of key and password fields. Type or paste this one." };

// Whether this page can listen at all (null: it can). A browser gives the microphone to secure pages only.
export function support(): Trouble | null {
  if (typeof window === "undefined") return UNSUPPORTED;
  if (window.isSecureContext === false) return INSECURE;
  if (!navigator.mediaDevices?.getUserMedia) return window.isSecureContext ? UNSUPPORTED : INSECURE;
  if (typeof AudioContext !== "function" || typeof AudioWorkletNode !== "function") return UNSUPPORTED;
  return null;
}

// A field that holds a key, a token or a password: dictation never writes into one (the words
// would be sent to a speech provider on their way, and a spoken secret is a wrong one anyway).
export function secretField(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement && el.type === "password") return true;
  if (/\b(current-password|new-password|one-time-code|cc-number|cc-csc)\b/.test(el.getAttribute("autocomplete") ?? "")) return true;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  return /\b(api[ _-]?key|key|token|secret|password|passphrase)\b/i.test([el.name, el.id, el.getAttribute("aria-label"), el.placeholder].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2"));
}

// The microphone was refused: how to allow it again, for where this page is (the desktop app or a
// browser, on a Mac or on Linux).
export function refusedLine(mac = onMac(), app = inDesktopApp()): string {
  const again = "then press the mic again";
  if (app) return mac
    ? `The microphone was refused. Turn Outpost on in System Settings → Privacy & Security → Microphone (your terminal there instead, if you started Outpost from one), reopen the app, ${again}.`
    : `The microphone was refused. Check that your system's sound settings let apps use it, ${again}.`;
  return `The microphone was refused. Allow it for this page from the icon at the left of the address bar${mac ? ", and check your browser is on in System Settings → Privacy & Security → Microphone" : ""}, ${again}.`;
}

function troubleOf(e: unknown): Trouble {
  const name = e instanceof Error || (typeof DOMException === "function" && e instanceof DOMException) ? (e as { name: string }).name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return { what: "refused", line: refusedLine() };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { what: "no-mic", line: `No microphone found. Plug one in or turn one on${onMac() ? " (System Settings → Sound → Input lists what the Mac can hear)" : " (your system's sound settings list what it can hear)"}, then press the mic again.` };
  if (name === "AbortError") return { what: "failed", line: LATE }; // only a wait that ran out gets here: Esc ends the listen first
  if (name === "NotReadableError") return { what: "failed", line: "The microphone couldn't be read: another app may be holding it. Close what's using it, then press the mic again." };
  return { what: "failed", line: e instanceof ApiError ? e.message : `Dictation didn't work: ${errorText(e)}` };
}

// ---------- Listening ----------

// Which provider you've been told hears you (kept in this browser; in memory too, for a private window).
const TOLD_KEY = "camp-dictation-told";
let toldHere: string | null = null;
const told = () => toldHere ?? storeGet(TOLD_KEY);

type Listen = {
  by: "key" | "tap" | "button";
  velocity?: boolean;               // Velocity's: the camp hears it with Velocity's words as well as dictation's
  into: (text: string) => void;
  over: boolean;                    // let go, ended or thrown away: nothing more is taken from the microphone
  cleared?: boolean;                // the camp has said it can hear, and you know who will
  spokenFor?: string;               // who that is (a provider's id, or "machine"): its sound goes to nobody else
  stream?: MediaStream;
  ctx?: AudioContext;
  node?: AudioWorkletNode;
  rate: number;                     // the microphone's own, as the browser runs it
  heard: Float32Array[];            // the sound so far, at that rate
  frames: number;
  flushed?: () => void;
  limit?: ReturnType<typeof setTimeout>;
  sending?: AbortController;
  live?: Live;                      // set while the sound also goes to the camp as it's spoken
  again?: Keeping;                  // not a listen at all: a kept clip, with the camp again
};
// A listen's live half: the camp's listen that hears the same sound as it's spoken.
type Live = {
  id?: string;                      // the camp's name for it, once start has answered
  started: Promise<void>;           // start has answered (or failed, and the listen has become a clip's)
  cut: ReturnType<typeof pieces>;   // the sound, a tenth of a second at a time
  waiting: ArrayBuffer[];           // pieces made before the camp had named the listen
  sent: number;                     // sound posts made: the next piece's number
  words: string;                    // the words so far, as last reported
  calls: AbortController;           // its event stream and every call of it still out
  letGo?: boolean;                  // you've let go: the final text is being asked for
  asked?: boolean;                  // the camp has been asked how it ended
  over?: boolean;                   // done with, however: nothing more of it is read
  clip?: Promise<void>;             // it became a clip after you let go: that clip, on its way
};
let current: Listen | null = null;

// ---------- A clip the camp couldn't write down ----------
// Kept in this page's memory, with the line on what went wrong, until it's tried again (the same
// clip, to whoever hears now) or discarded. One for the message box and one for Velocity: each is
// drawn by its own (Dictate.tsx's snackbar, the Velocity bar). While the box has one, the mic
// starts nothing new: the clip is tried or discarded first, so a slip of the key can't lose it. A
// new hold of Velocity's discards Velocity's: speaking again is how a command is said again.
// seconds: how long it is. trying: it's with the camp again now.
//
// A kept clip is for whoever was chosen to hear when it was spoken. Trying it again asks the camp
// who hears now first: if that's someone else (the choice was changed since, or the file that
// holds it was removed and the default stepped in), the box's clip isn't sent until you've read
// where your voice would go and said yes (ask); Velocity's is let go, to be said again. The camp
// checks the same on its side (?for=), so a change between the ask and the send is refused there.
export type KeptClip = { line: string; seconds: number; trying?: boolean; ask?: { id: string; name: string; where: string } };
type Keeping = { clip: ArrayBuffer; into: (text: string) => void; velocity?: boolean; spokenFor?: string; view: KeptClip };
const keeping: { box?: Keeping; velocity?: Keeping } = {};
const keepWatch = new Set<() => void>();
const slot = (velocity?: boolean) => (velocity ? "velocity" : "box") as "velocity" | "box";
const keptChanged = () => { for (const f of keepWatch) f(); };
export const keptClip = (velocity = false): KeptClip | undefined => keeping[slot(velocity)]?.view;
export const onKept = (f: () => void) => { keepWatch.add(f); return () => { keepWatch.delete(f); }; };
function keep(l: Listen, clip: ArrayBuffer, line: string) {
  keeping[slot(l.velocity)] = { clip, into: l.into, ...(l.velocity ? { velocity: true } : {}), spokenFor: l.spokenFor, view: { line, seconds: Math.max(1, Math.round((clip.byteLength - 44) / 2 / RATE)) } };
  keptChanged();
}
// Throw a kept clip away. One that's with the camp again right now is given up on too.
export function discard(velocity = false): void {
  const k = keeping[slot(velocity)];
  if (!k) return;
  delete keeping[slot(velocity)];
  if (current?.again === k) cancel();
  keptChanged();
}
// Send a kept clip again: the same sound, its words to where the listen that made it would have
// put them. It stays kept until the camp has answered, so Esc or another failure loses nothing.
// agree: yes to the ask (the one named in it hears this clip, and is who you've been told of).
export async function tryAgain(velocity = false, o: { agree?: boolean } = {}): Promise<void> {
  const who = slot(velocity), k = keeping[who];
  if (!k || current || k.view.trying) return;
  const show = (view: KeptClip) => { if (keeping[who] === k) { k.view = view; keptChanged(); } };
  const { line, seconds } = k.view, asked = k.view.ask;
  show({ ...k.view, trying: true });
  // Who hears now: never taken from what the page knew when the clip was made.
  let state: ListenState;
  try { state = await listenState(); }
  catch (e) { return show({ line: troubleOf(e).line, seconds, ...(asked ? { ask: asked } : {}) }); }
  if (keeping[who] !== k) return; // discarded meanwhile
  if (current) return show({ line, seconds, ...(asked ? { ask: asked } : {}) });
  const chosen = chosenOf(state);
  if (!state.ready) return show({ line: chosen.reason || `${chosen.name} can't hear right now.`, seconds });
  if (k.spokenFor !== chosen.id) {
    if (!(o.agree && asked?.id === chosen.id)) {
      if (!velocity) return show({ line, seconds, ask: { id: chosen.id, name: chosen.name, where: whereOf(chosen) } });
      delete keeping[who];
      keptChanged();
      return set({ state: "idle", velocity: true, trouble: { what: "failed", line: "Who hears you changed since you said that, so it wasn't sent. Say it again." } });
    }
    k.spokenFor = chosen.id;
    toldHere = chosen.name;
    storeSet(TOLD_KEY, chosen.name);
  }
  const l: Listen = { by: "button", into: k.into, over: true, rate: RATE, heard: [], frames: 0, again: k, spokenFor: k.spokenFor, ...(k.velocity ? { velocity: true } : {}) };
  current = l;
  set({ state: "sending", by: "button", ...mine(l) });
  try { await deliver(l, k.clip); }
  finally {
    if (keeping[who] === k && k.view.trying) show({ line: k.view.line, seconds: k.view.seconds });
  }
}

// The microphone itself: let go (its light goes out) without waiting for anything else.
function letGo(l: Listen) {
  for (const t of l.stream?.getTracks() ?? []) t.stop();
  l.stream = undefined;
}
function close(l: Listen) {
  letGo(l);
  if (l.node) { l.node.port.onmessage = null; try { l.node.disconnect(); } catch { /* never connected */ } l.node = undefined; }
  if (l.ctx) { void l.ctx.close().catch(() => {}); l.ctx = undefined; }
}
// The listen is over, however it went: the microphone let go, the sound dropped, the box told.
function end(l: Listen, rest: Pick<Dictation, "tell" | "where" | "setup" | "trouble"> = {}) {
  l.over = true;
  clearTimeout(l.limit);
  close(l);
  l.heard = [];
  l.frames = 0;
  if (l.live) leave(l.live);
  l.live = undefined;
  if (current !== l) return;
  current = null;
  setLevel(0);
  setHeard("");
  set({ state: "idle", ...rest, ...mine(l) });
}

// Open the microphone and start taking its sound. A stream that arrives after the listen is over
// (the key was let go while the browser was still asking) is let go at once: nothing is taken from it.
function open(l: Listen): Promise<void> {
  player.stop(); // reading aloud gives way
  return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(async (stream) => {
    l.stream = stream;
    if (l.over) return letGo(l);
    const ctx = l.ctx = new AudioContext(); // at the device's own rate: the samples are brought to 16 kHz here
    await ctx.audioWorklet.addModule(tapUrl);
    if (l.over) return close(l);
    const node = l.node = new AudioWorkletNode(ctx, "outpost-dictation-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers" });
    node.port.onmessage = (ev: MessageEvent) => {
      if (ev.data === "end") return l.flushed?.();
      if (l.over || !(ev.data instanceof Float32Array)) return;
      l.heard.push(ev.data);
      l.frames += ev.data.length;
      if (l.live) feed(l.live, ev.data);
      setLevel(Math.max(levelOf(ev.data), loud * 0.8)); // up at once, down gently
    };
    // Through a silent gain to the output, so the browser keeps the tap running; nothing is played.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    l.rate = ctx.sampleRate;
    if (ctx.state === "suspended") await ctx.resume();
    if (l.over) close(l);
  });
}

// Start listening: by the key held (stop() when it's let go), or by the key tapped or the button
// (stop() on the next press). into: where the words go once they're back. field: the element
// they'd be written into, when the caller has one: a key or password field is refused before
// anything is heard. A press while a listen is on, or its clip is being sent, does nothing, so a
// key that repeats while held can't start another. o.velocity: a listen of Velocity's, clip or live,
// which the camp hears with Velocity's words (its views and the crew's names) as well as dictation's.
// o.here: whether the box the words belong to is on screen (components/Dictate.tsx). The microphone
// is never opened, and never left open, for a box that isn't: whatever brought this start about
// (a press, a yes, a provider switched in the setup) may have been answered after you left.
export async function start(by: "key" | "tap" | "button", into: (text: string) => void, field?: Element | null, o: { velocity?: boolean; here?: () => boolean } = {}): Promise<void> {
  if (current) return;
  const there = () => !o.here || o.here();
  if (!there()) return;
  // A clip that's kept: the box's is tried again or discarded before the box listens again;
  // Velocity's gives way to the new hold.
  if (o.velocity) discard(true);
  else if (keeping.box) return;
  if (secretField(field)) return set({ state: "idle", trouble: SECRET, ...mine(o) });
  const cant = support();
  if (cant) return set({ state: "idle", trouble: cant, ...mine(o) });
  const l: Listen = { by, into, over: false, rate: 0, heard: [], frames: 0, ...(o.velocity ? { velocity: true } : {}) };
  current = l;
  set({ state: "asking", by, ...mine(l) });
  try {
    // Told before who hears you: the microphone opens while the camp is asked whether it can hear,
    // so no word is lost to the wait. The first time, the camp is asked first, and the microphone
    // (with the browser's own prompt) waits for your yes.
    const before = told();
    const mic = before ? open(l) : null;
    mic?.catch(() => {}); // read below, if it gets that far
    const state = await listenState();
    if (current !== l) return; // thrown away meanwhile
    if (!there()) return end(l); // you've left: no microphone, and nothing said about it where you are now
    // (A key let go already still gets its answer here: what the outpost needs to hear, or who would.)
    const chosen = chosenOf(state);
    l.spokenFor = chosen.id;
    if (!state.ready) return end(l, { setup: { chosen, others: providersOf(state).filter((p) => p.ready && p.id !== chosen.id), machine: state.machine, ...(state.unread ? { unread: true } : {}) } });
    if (before !== chosen.name) return end(l, { tell: chosen.name, where: whereOf(chosen) });
    if (l.over) return end(l); // let go before the microphone had opened
    l.cleared = true;
    await mic;
    if (current !== l || l.over) return;
    if (!there()) return end(l);
    set({ state: "listening", by, ...mine(l) });
    l.limit = setTimeout(() => { if (current === l) void stop(); }, MAX_SECONDS * 1000);
    if (state.live === true && dictateLive.get()) goLive(l);
  } catch (e) {
    if (current === l) end(l, { trouble: troubleOf(e) });
  }
}

// ---------- Live words ----------

// Start the live half of a listen that has just begun: the camp is asked for a listen of its own,
// and the sound goes to it from the first sample, held here until the camp has named it. Nothing
// waits on the camp's provider: the camp holds what arrives before that's ready.
function goLive(l: Listen) {
  const calls = new AbortController();
  const v: Live = l.live = { cut: pieces(l.rate), waiting: [], sent: 0, words: "", calls, started: Promise.resolve() };
  for (const part of l.heard) feed(v, part); // what the microphone gave before now
  v.started = live.call<{ id?: string }>("start", { ...(l.velocity ? { velocity: true } : {}), ...(l.spokenFor ? { for: l.spokenFor } : {}) }, calls.signal).then(({ id }) => {
    if (!id) throw new ApiError(NO_LISTEN, 0);
    if (v.over) return void live.call("cancel", { id }).catch(() => {}); // thrown away meanwhile: the camp drops it too
    v.id = id;
    void live.events(id, (name, data) => {
      if (v.over) return;
      if (name === "words") { v.words = String(data.text ?? ""); setHeard(v.words); }
      else if (name === "final") settle(l, v, { text: String(data.text ?? "") });
      else if (name === "failed") settle(l, v, { error: String(data.error || "The live listen failed.") });
      else if (name === "cancel") settle(l, v, { error: data.why === "left" ? LEFT : "That listen was cancelled." });
    }, calls.signal).catch(() => { /* no stream, or it broke: no words show, and the sound posts say if the listen is over */ });
    for (const bytes of v.waiting.splice(0)) post(l, v, bytes);
  }).catch(() => { fallBack(l, v); }); // the camp wouldn't start one: this listen is a clip's
}

// Sound for the live listen: cut into pieces, each sent as soon as it's whole.
function feed(v: Live, part: Float32Array) {
  if (v.over) return;
  for (const piece of v.cut.give(part)) v.waiting.push(pcm(piece));
  if (v.id && current?.live === v) for (const bytes of v.waiting.splice(0)) post(current, v, bytes);
}
// One piece to the camp. They go without waiting for each other: the camp puts them in order. A
// piece that doesn't get there is tried once more; a listen the camp says is over is asked how it ended.
function post(l: Listen, v: Live, bytes: ArrayBuffer) {
  const seq = v.sent++, id = v.id!;
  const send = (again: boolean): Promise<void> => live.sound(id, seq, bytes, v.calls.signal).then((status) => {
    if (v.over || status === 200) return;
    if (status === 409 || status === 404) return void ended(l, v);
    settle(l, v, { error: LOST });
  }, () => {
    if (v.over) return;
    if (again) return new Promise<void>((go) => setTimeout(go, 150)).then(() => (v.over ? undefined : send(false)));
    settle(l, v, { error: LOST });
  });
  void send(true);
}
// The camp says the listen is over while it was still being sent sound (its cap, a failure, a
// cancel): how it ended is what stop answers, however often it's asked.
async function ended(l: Listen, v: Live) {
  if (v.asked || v.over) return;
  v.asked = true;
  try {
    const { text } = await live.call<{ text?: string }>("stop", { id: v.id, pieces: v.sent }, v.calls.signal);
    settle(l, v, { text: String(text ?? "") });
  } catch (e) { settle(l, v, { error: lineOf(e) }); }
}
const lineOf = (e: unknown) => ((e as { name?: string })?.name === "AbortError" ? LATE : e instanceof ApiError ? e.message : `Dictation didn't work: ${errorText(e)}`);

// How a live listen ended, from whichever says so first: its event stream, stop's answer, or a
// sound post. With a final text, that's the listen's words, wherever it had got to (the camp ends
// one itself at its cap). Without one: before any words had shown, the same recording goes as a
// clip; after, the recording is kept as a clip to try again, with what went wrong (too short a
// one to hold a word isn't, and it says the words so far weren't kept).
function settle(l: Listen, v: Live, how: { text: string } | { error: string }) {
  if (v.over || current !== l) return;
  if ("error" in how && !v.words) return fallBack(l, v);
  v.over = true;
  v.calls.abort(); // the stream is closed; the camp's listen is already over
  if ("error" in how) {
    // The words that showed are gone with the live listen, but the page has all of the sound:
    // it's kept as a clip, to try again.
    const clip = l.frames >= MIN_SECONDS * l.rate ? clipOf(l) : null;
    if (!clip) return end(l, { trouble: { what: "failed", line: `${how.error} ${NOT_KEPT}` } });
    keep(l, clip, how.error);
    return end(l);
  }
  const said = how.text.trim();
  end(l, said ? {} : { trouble: { what: "nothing", line: "Nothing was heard." } });
  if (said) l.into(said);
}

// A live listen is done with on this side: its stream and calls are closed, and the camp is told to drop it.
function leave(v: Live) {
  if (v.over) return;
  v.over = true;
  v.calls.abort();
  if (v.id) void live.call("cancel", { id: v.id }).catch(() => {});
}
// Live words didn't work before any had shown: the listen goes on as a clip's, with the same
// sound (the page has kept all of it). If you've let go already, the clip goes now.
function fallBack(l: Listen, v: Live) {
  if (v.over) return;
  leave(v);
  if (l.live !== v || current !== l) return;
  l.live = undefined;
  setHeard("");
  if (v.letGo) v.clip = sendClip(l);
}
// You've let go of a live listen: the last of the sound goes, and the camp is asked for the final text.
async function finish(l: Listen, v: Live): Promise<void> {
  v.letGo = true;
  const rest = v.cut.rest();
  if (rest) v.waiting.push(pcm(rest));
  await v.started; // a short hold: the camp may not have named the listen yet
  if (v.over) return v.clip;
  for (const bytes of v.waiting.splice(0)) post(l, v, bytes);
  if (v.asked) return; // a sound post has already asked how it ended
  v.asked = true;
  const late = setTimeout(() => settle(l, v, { error: LATE }), FINAL_TIMEOUT_MS);
  try {
    const { text } = await live.call<{ text?: string }>("stop", { id: v.id, pieces: v.sent }, v.calls.signal);
    settle(l, v, { text: String(text ?? "") });
  } catch (e) {
    settle(l, v, { error: lineOf(e) });
  } finally { clearTimeout(late); }
  return v.clip;
}

// In the setup: use a provider the outpost already holds a key for. The camp is told, and the press
// that brought the setup up goes ahead with it (as the button's: the box says where your voice
// goes with it first, as for any provider you haven't used here).
// here: as start's. Once you've left, the choice still stands (it's the outpost's), but nothing listens.
export async function switchTo(id: string, into: (text: string) => void, field?: Element | null, here?: () => boolean): Promise<void> {
  const setup = now.setup, o = { ...mine(now), here };
  if (!setup || current) return;
  try {
    await chooseProvider(id);
    if (now.setup !== setup) return; // put away meanwhile
    set({ state: "idle" });
    return start("button", into, field, o);
  } catch (e) {
    if (now.setup === setup) set({ state: "idle", setup: { ...setup, error: e instanceof ApiError ? e.message : errorText(e) }, ...o });
  }
}

// In the setup: dictate on this machine. The camp is told to use its own model, and when that
// model isn't here yet its download is started (it comes in behind this: Settings → Voice shows how
// far it's got). The answer: "heard" when the machine can hear now, and the press has gone ahead as
// switchTo's does; "settings" when it can't yet, the setup is put away and the caller sends you to
// Settings → Voice; "" when nothing came of it (the setup says why, or was put away meanwhile).
export async function switchToMachine(into: (text: string) => void, field?: Element | null, here?: () => boolean): Promise<"heard" | "settings" | ""> {
  const setup = now.setup, machine = setup?.machine, o = { ...mine(now), here };
  if (!setup || !machine || current) return "";
  try {
    let state = await chooseProvider("machine");
    const model = state.machine?.models.find((m) => m.id === state.machine?.model);
    if (!state.ready && model && !model.fetched && !(state.machine?.fetch && !state.machine.fetch.failed)) state = await fetchMachineModel(model.id);
    if (now.setup !== setup) return ""; // put away meanwhile
    set({ state: "idle" });
    if (!state.ready) return "settings";
    if (here && !here()) return "";
    void start("button", into, field, o);
    return "heard";
  } catch (e) {
    if (now.setup === setup) set({ state: "idle", setup: { ...setup, error: e instanceof ApiError ? e.message : errorText(e) }, ...o });
    return "";
  }
}

// Yes to "Your voice goes to …": remembered, and the listen it was holding up starts (as the button's:
// it's on until pressed again).
export function agree(into: (text: string) => void, field?: Element | null, here?: () => boolean): Promise<void> {
  const name = now.tell, o = { ...mine(now), here };
  if (!name || current) return Promise.resolve();
  toldHere = name;
  storeSet(TOLD_KEY, name);
  set({ state: "idle" });
  return start("button", into, field, o);
}

// Put away what the box is saying: who hears you or the setup (under it), or what went wrong (the snackbar over it).
export function dismiss(): void {
  if (!current && (now.tell || now.setup || now.trouble)) set({ state: "idle" });
}

// Listening ends: the microphone is let go, and what was heard goes to the camp (a live listen is
// asked for its final text instead: the camp has heard it all already). The words it
// answers with go to `into`. Before the microphone had opened there's nothing to send: it's let go
// as soon as it arrives, and the press ends (once the camp has said whether it could have heard).
export async function stop(): Promise<void> {
  const l = current;
  if (!l || l.over) return;
  if (now.state === "asking") {
    l.over = true;
    close(l);
    if (l.cleared) end(l);
    return;
  }
  if (now.state !== "listening") return;
  clearTimeout(l.limit);
  set({ state: "sending", by: l.by, ...mine(l) });
  letGo(l);
  // The last few milliseconds are still with the tap: ask for them, and don't wait long.
  await new Promise<void>((done) => {
    const t = setTimeout(done, 150);
    l.flushed = () => { clearTimeout(t); done(); };
    l.node?.port.postMessage("end");
  });
  if (current !== l) return; // thrown away meanwhile
  close(l);
  setLevel(0);
  if (l.frames < MIN_SECONDS * l.rate) {
    return end(l, { trouble: { what: "nothing", line: l.by === "key" ? `Hold ${l.velocity ? velocityLabel() : dictateLabel()} while you speak, and let go when you're done.` : "Nothing was heard." } });
  }
  return l.live ? finish(l, l.live) : sendClip(l);
}

// What a listen heard, as one clip: a WAV file at the rate the camp takes.
function clipOf(l: Listen): ArrayBuffer {
  const sound = new Float32Array(l.frames);
  let at = 0;
  for (const part of l.heard) { sound.set(part, at); at += part.length; }
  return wav(resample(sound, l.rate));
}
// What was heard, as one clip to the camp, and its words to `into`.
function sendClip(l: Listen): Promise<void> {
  const clip = clipOf(l);
  l.heard = [];
  return deliver(l, clip);
}
// A clip to the camp, and its words to `into`. If the request fails (the provider, the
// connection, a wait that ran out, a choice that can't be read), the clip is kept to try again.
// One too long to send would be too long again, so that one isn't.
async function deliver(l: Listen, clip: ArrayBuffer): Promise<void> {
  const sending = l.sending = new AbortController();
  const late = setTimeout(() => sending.abort(), SEND_TIMEOUT_MS);
  const forget = () => { if (l.again && keeping[slot(l.velocity)] === l.again) { delete keeping[slot(l.velocity)]; keptChanged(); } };
  try {
    const { text } = await ear<{ text?: string }>(clip, sending.signal, l.velocity, l.spokenFor);
    if (current !== l) return;
    forget();
    const said = String(text ?? "").trim();
    end(l, said ? {} : { trouble: { what: "nothing", line: "Nothing was heard." } });
    if (said) l.into(said);
  } catch (e) {
    if (current !== l) return; // thrown away meanwhile (Esc): a new clip is gone, a kept one stays kept
    const trouble = troubleOf(e);
    if (e instanceof ApiError && e.status === 413) { forget(); return end(l, { trouble }); }
    keep(l, clip, trouble.line);
    end(l);
  } finally { clearTimeout(late); }
}

// Throw it away (Esc): the microphone is let go, the sound dropped, a clip on its way forgotten,
// a live listen cancelled at the camp and its words so far cleared. Nothing goes into the box.
export function cancel(): void {
  const l = current;
  if (!l) return;
  end(l);
  l.sending?.abort();
}

// The page is hidden (another tab, the window put away) or going: the microphone goes off. The
// message box's listen ends as letting go ends it, so what was said gets to the box; Velocity's is
// thrown away. A clip already on its way is left to arrive.
function pageHidden() {
  const l = current;
  if (!l || l.again || (now.state !== "asking" && now.state !== "listening")) return;
  if (l.velocity) cancel(); else void stop();
}
// The page is going for good: nothing can come back to it, so everything is let go (a live listen
// is cancelled at the camp, with a request that outlives the page).
function pageGone() {
  if (current && !current.again) cancel();
}
if (typeof document !== "undefined" && typeof window !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") pageHidden(); });
  window.addEventListener("pagehide", pageGone);
}

// For tests: as the page is when it's first opened (nothing on, nobody told who hears them).
export function forgetDictation(): void {
  cancel();
  delete keeping.box;
  delete keeping.velocity;
  keptChanged();
  toldHere = null;
  set({ state: "idle" });
}
