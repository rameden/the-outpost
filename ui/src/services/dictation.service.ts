// Dictation: the page's half. While you hold the key or the mic button is on, the microphone's
// sound is taken as plain samples; when you let go they're made into one clip (16 kHz, one channel,
// 16-bit: a WAV file) and sent to the camp, which answers with the words (/api/listen/clip: the
// camp holds the speech provider's key, the page never does).
//
// Nothing is recorded outside that hold, the microphone is let go the moment listening ends, and
// the sound is never kept: the samples live in this page's memory until the clip is sent or thrown
// away, and nowhere else. Every browser sends the same thing, whatever rate its microphone runs at:
// the samples are brought to 16 kHz here (resample), not by the browser.
//
// One listen at a time. What the message box shows of it is dictation() below; the words go to
// whoever started the listen (start's `into`), who puts them at the cursor (components/Dictate.tsx).
//
// Who hears you is the camp's choice of speech provider (Gemini, ElevenLabs, OpenAI), made in
// Settings → Voice (settings/DictationSettings.tsx) or in the setup the box shows when the chosen
// one has no key. The camp says which it holds a key for; the page never sees a key.

import tapUrl from "./dictation.worklet.js?url";
import { ApiError, TOKEN, errorText, signOut, storeGet, storeSet } from "./api.service.ts";
import { player } from "./readaloud.service.ts";
import { inDesktopApp } from "./desktop.service.ts";
import { dictateLabel, onMac } from "../config/shortcuts.ts";
import type { ListenMachine } from "./listenmachine.service.ts";

export const RATE = 16_000;       // what the camp is sent, always
export const MAX_SECONDS = 300;   // a listen ends by itself here: about 9.6 MB, the most the page sends
const MIN_SECONDS = 0.2;          // a tap of the key: too short to hold a word, so it isn't sent
const SEND_TIMEOUT_MS = 60_000;
const STATE_TIMEOUT_MS = 10_000;

// ---------- The sound, as pure functions ----------

const ZEROS = 8; // how far the filter reaches, in its own zero crossings each side

// Samples at one rate, as samples at another. Going down, what's above the new rate's reach is
// filtered out first (a windowed sinc), so it doesn't fold back into the speech as noise.
export function resample(samples: Float32Array, from: number, to: number = RATE): Float32Array {
  from = Math.round(from);
  if (!samples.length || from === to || !(from > 0)) return Float32Array.from(samples);
  const cut = from > to ? (to / from) * 0.95 : 1;   // the pass band, as a share of the input's
  const half = Math.ceil(ZEROS / cut);              // input samples the filter spans each side
  const out = new Float32Array(Math.floor((samples.length * to) / from));
  // Output sample i sits at i × from / to in the input: a whole sample plus a fraction. Only a few
  // fractions ever come up (one for 48 → 16 kHz, 160 for 44.1 → 16), so each one's weights are worked out once.
  const weights = new Map<number, Float32Array>();
  for (let i = 0; i < out.length; i++) {
    const whole = Math.floor((i * from) / to), part = (i * from) % to;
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
    const first = whole - half + 1;
    let v = 0;
    for (let n = Math.max(0, -first); n < k.length && first + n < samples.length; n++) v += samples[first + n] * k[n];
    out[i] = v;
  }
  return out;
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
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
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
export type ListenState = { ready: boolean; engine?: string; provider?: string; providerName?: string; reason?: string; where?: string; providers?: ListenProvider[]; machine?: ListenMachine };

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

// Every call to the camp's ear goes through here, so the three routes, what's sent and how an
// answer or a refusal is read are in one place. With a clip: POST /api/listen/clip (a WAV file; the
// answer is { text }, empty for silence). With a provider: POST /api/listen/set (the answer is
// { ok, listen }, the state as it is now). With neither: GET /api/listen/state.
async function ear<T>(send?: ArrayBuffer | { provider: string }, signal?: AbortSignal): Promise<T> {
  const choice = send && "provider" in send ? send : undefined, clip = send && !choice ? (send as ArrayBuffer) : undefined;
  const r = await fetch(clip ? "/api/listen/clip" : choice ? "/api/listen/set" : "/api/listen/state", clip
    ? { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "audio/wav" }, body: clip, signal }
    : choice ? { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(choice), signal }
    : { headers: { "x-camp-token": TOKEN }, signal });
  const text = await r.text();
  let j: { error?: string } = {};
  try { if (text) j = JSON.parse(text); } catch { /* not JSON: its status says what there is to say */ }
  if (r.status === 401 && TOKEN) signOut();
  if (!r.ok) throw new ApiError(r.status === 413 ? TOO_LONG : r.status === 404 ? (choice ? NO_CHOICE : NO_EAR) : j.error || r.statusText || "The outpost didn't answer.", r.status);
  return j as T;
}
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
export type Trouble = { what: "refused" | "insecure" | "no-mic" | "unsupported" | "secret" | "nothing" | "failed"; line: string };
// The chosen provider has no key: what the box offers in place of listening. chosen: who it is, and
// the camp's line on why not. others: the providers the outpost already holds a key for.
export type Setup = { chosen: ListenProvider; others: ListenProvider[]; error?: string };
// asking: the press is in, and the microphone (or the camp) hasn't answered yet. sending: you've let
// go, and the clip is with the camp. by: what started it: the key held (ended by letting go), the
// key tapped or the button (ended by the next press).
// tell: the provider to name before the first listen ("Gemini"), until you've said yes; where: the
// line on where your voice goes with it.
export type Dictation = { state: "idle" | "asking" | "listening" | "sending"; by?: "key" | "tap" | "button"; tell?: string; where?: string; setup?: Setup; trouble?: Trouble };

// What went wrong is said for this long, then put away by itself (the box's snackbar: Dictate.tsx).
export const TROUBLE_MS = 10_000;

let now: Dictation = { state: "idle" };
let fade: ReturnType<typeof setTimeout> | undefined;
const watching = new Set<() => void>();
const set = (d: Dictation) => {
  now = d;
  clearTimeout(fade);
  const said = d.trouble;
  if (said) fade = setTimeout(() => { if (now.trouble === said) set({ state: "idle" }); }, TROUBLE_MS);
  for (const f of watching) f();
};
export const dictation = () => now;
export const onDictation = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };

// The meter's level (0 to 1), apart from the rest: it moves many times a second, and only the meter draws it.
let loud = 0;
const metering = new Set<() => void>();
const setLevel = (v: number) => { if (v === loud) return; loud = v; for (const f of metering) f(); };
export const level = () => loud;
export const onLevel = (f: () => void) => { metering.add(f); return () => { metering.delete(f); }; };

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
  into: (text: string) => void;
  over: boolean;                    // let go, ended or thrown away: nothing more is taken from the microphone
  cleared?: boolean;                // the camp has said it can hear, and you know who will
  stream?: MediaStream;
  ctx?: AudioContext;
  node?: AudioWorkletNode;
  rate: number;                     // the microphone's own, as the browser runs it
  heard: Float32Array[];            // the sound so far, at that rate
  frames: number;
  flushed?: () => void;
  limit?: ReturnType<typeof setTimeout>;
  sending?: AbortController;
};
let current: Listen | null = null;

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
  if (current !== l) return;
  current = null;
  setLevel(0);
  set({ state: "idle", ...rest });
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
// key that repeats while held can't start another.
export async function start(by: "key" | "tap" | "button", into: (text: string) => void, field?: Element | null): Promise<void> {
  if (current) return;
  if (secretField(field)) return set({ state: "idle", trouble: SECRET });
  const cant = support();
  if (cant) return set({ state: "idle", trouble: cant });
  const l: Listen = { by, into, over: false, rate: 0, heard: [], frames: 0 };
  current = l;
  set({ state: "asking", by });
  try {
    // Told before who hears you: the microphone opens while the camp is asked whether it can hear,
    // so no word is lost to the wait. The first time, the camp is asked first, and the microphone
    // (with the browser's own prompt) waits for your yes.
    const before = told();
    const mic = before ? open(l) : null;
    mic?.catch(() => {}); // read below, if it gets that far
    const state = await listenState();
    if (current !== l) return; // thrown away meanwhile
    // (A key let go already still gets its answer here: what the outpost needs to hear, or who would.)
    const chosen = chosenOf(state);
    if (!state.ready) return end(l, { setup: { chosen, others: providersOf(state).filter((p) => p.ready && p.id !== chosen.id) } });
    if (before !== chosen.name) return end(l, { tell: chosen.name, where: whereOf(chosen) });
    if (l.over) return end(l); // let go before the microphone had opened
    l.cleared = true;
    await mic;
    if (current !== l || l.over) return;
    set({ state: "listening", by });
    l.limit = setTimeout(() => { if (current === l) void stop(); }, MAX_SECONDS * 1000);
  } catch (e) {
    if (current === l) end(l, { trouble: troubleOf(e) });
  }
}

// In the setup: use a provider the outpost already holds a key for. The camp is told, and the press
// that brought the setup up goes ahead with it (as the button's: the box says where your voice
// goes with it first, as for any provider you haven't used here).
export async function switchTo(id: string, into: (text: string) => void, field?: Element | null): Promise<void> {
  const setup = now.setup;
  if (!setup || current) return;
  try {
    await chooseProvider(id);
    if (now.setup !== setup) return; // put away meanwhile
    set({ state: "idle" });
    return start("button", into, field);
  } catch (e) {
    if (now.setup === setup) set({ state: "idle", setup: { ...setup, error: e instanceof ApiError ? e.message : errorText(e) } });
  }
}

// Yes to "Your voice goes to …": remembered, and the listen it was holding up starts (as the button's:
// it's on until pressed again).
export function agree(into: (text: string) => void, field?: Element | null): Promise<void> {
  const name = now.tell;
  if (!name || current) return Promise.resolve();
  toldHere = name;
  storeSet(TOLD_KEY, name);
  set({ state: "idle" });
  return start("button", into, field);
}

// Put away what the box is saying: who hears you or the setup (under it), or what went wrong (the snackbar over it).
export function dismiss(): void {
  if (!current && (now.tell || now.setup || now.trouble)) set({ state: "idle" });
}

// Listening ends: the microphone is let go, and what was heard goes to the camp. The words it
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
  set({ state: "sending", by: l.by });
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
    return end(l, { trouble: { what: "nothing", line: l.by === "key" ? `Hold ${dictateLabel()} while you speak, and let go when you're done.` : "Nothing was heard." } });
  }
  const sound = new Float32Array(l.frames);
  let at = 0;
  for (const part of l.heard) { sound.set(part, at); at += part.length; }
  l.heard = [];
  const clip = wav(resample(sound, l.rate));
  const sending = l.sending = new AbortController();
  const late = setTimeout(() => sending.abort(), SEND_TIMEOUT_MS);
  try {
    const { text } = await ear<{ text?: string }>(clip, sending.signal);
    if (current !== l) return;
    const said = String(text ?? "").trim();
    end(l, said ? {} : { trouble: { what: "nothing", line: "Nothing was heard." } });
    if (said) l.into(said);
  } catch (e) {
    if (current === l) end(l, { trouble: troubleOf(e) });
  } finally { clearTimeout(late); }
}

// Throw it away (Esc): the microphone is let go, the sound dropped, a clip on its way forgotten.
// Nothing goes into the box.
export function cancel(): void {
  const l = current;
  if (!l) return;
  end(l);
  l.sending?.abort();
}

// For tests: as the page is when it's first opened (nothing on, nobody told who hears them).
export function forgetDictation(): void {
  cancel();
  toldHere = null;
  set({ state: "idle" });
}
