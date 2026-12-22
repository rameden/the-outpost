// The ear, live: sound in while the person speaks, the words so far out as they come, and the
// final text when they stop. listen.service.ts hears a clip once it's whole; this hears it going by.
//
// The page starts a listen, sends its sound in small pieces (16 kHz mono 16-bit PCM, about a tenth
// of a second each) and reads the reports on an event stream; this passes the sound to the chosen
// speech provider's live service over one connection held for the listen, with the key the outpost
// holds. The routes are routes/listenlive.routes.ts.
//
// It keeps no audio. A piece of sound is passed on and let go; what arrives before the provider is
// ready (a third of a second) waits in memory and goes when it is. Nothing is written to disk and
// nothing of the sound or the words is logged.
//
// A listen reports: start, words (all of them so far), level, and then one of final (the text),
// cancel (asked for, or the page left) or failed (one line a person can read). Anything in the
// server may hear every listen's reports with onListening(); the page's event stream is one such
// listener. startListening() is the same listen with no page: sound(), stop(), cancel().
//
// Only Gemini has a live service here so far: gemini-transcribe-live-1 over Google's Live API, a
// WebSocket reached with Node's own (no package). With ElevenLabs or OpenAI chosen there are no
// live words, and none with the model on this machine: /api/listen/state says so (live: false)
// and the page sends a clip instead.

import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { ProviderError, providerKey } from "../../providers/providers.provider.js";
import { hearerNow, listenState, onListenerChosen, wordsFor, type ListenState, type SpeechId } from "./listen.service.js";

// ---------- What a listen may be ----------
// The sound: 16 kHz, mono, 16-bit, so 32,000 bytes a second.
const BYTES_A_SECOND = 32_000;
// The most one listen may hear: five minutes, what the page records at most.
export const LIVE_MAX_SECONDS = 300;
// The most one piece of sound may be (about half a minute: a page that fell behind may catch up in one).
export const SOUND_MAX = 1024 * 1024;
// How many may listen at once: a few windows, not a queue of forgotten ones.
const AT_ONCE = 3;
const T = {
  // How long the provider has to open the line and say it's ready (it took 0.2 s, 12/19/2026).
  // Sound waits in memory meanwhile, so this is also the most that ever waits.
  readyWaitMs: 10_000,
  // No sound for this long and the page has gone: the listen is cancelled.
  quietMs: 5_000,
  // A piece that hasn't arrived by now isn't coming: the ones after it go on without it.
  pieceWaitMs: 1_000,
  // How long the provider has to send the final text after the sound ends. It took 0.3 s for a
  // few seconds of speech and 0.8 s for a minute of it (12/19/2026), so five minutes has room.
  finalWaitMs: 8_000,
  // After the provider says it has finished, how long words not yet final may still turn final.
  lateFinalMs: 700,
  // A listen is ended this long after it started, whatever came (the cap on its sound, and a minute).
  maxMs: (LIVE_MAX_SECONDS + 60) * 1000,
  maxBytes: LIVE_MAX_SECONDS * BYTES_A_SECOND,
  // How long a listen that's over is remembered, so a stop or a stream that comes late is answered.
  forgetMs: 60_000,
  // How often, at most, a listen that's taking sound looks at who is chosen to hear (camp/listen.json).
  hearerCheckMs: 250,
};
const TIMINGS = { ...T };
export function setLiveTimingsForTests(t: Partial<typeof T> | null) { Object.assign(T, TIMINGS, t ?? {}); }

// ---------- A line to a provider's live service ----------
// What a listen needs of one: sound in, an end, and letting go.
export interface LiveLine {
  sound(pcm: Buffer): void;
  // No more sound is coming: the provider is to finish, and done() follows.
  end(): void;
  // Let go of it at once. Nothing is reported after.
  close(): void;
}
export interface LiveHeard {
  // The words so far: all of them since the line opened.
  words(text: string): void;
  // The final text, after end(). "" when nothing was said.
  done(text: string): void;
  // It broke, in a line a person can read. Nothing follows.
  failed(err: ProviderError): void;
}
export interface LiveSpeech {
  name: string;
  key(): string | undefined;
  // words: names it should expect to hear.
  open(o: { key: string; words: string[] }, heard: LiveHeard): LiveLine;
}

// What a line needs of a socket: the parts of the standard WebSocket it uses. Tests hand in a fake.
export interface LiveSocket {
  readyState: number;
  binaryType?: string;
  send(data: string): void;
  close(code?: number): void;
  addEventListener(type: "open" | "error", fn: (ev: unknown) => void): void;
  addEventListener(type: "message", fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: "close", fn: (ev: { code?: number; reason?: string }) => void): void;
}
export type LiveConnect = (url: string, headers: Record<string, string>) => LiveSocket;
// Node's own WebSocket takes headers in its second argument (undici's, not the browser's).
const reach: LiveConnect = (url, headers) => new (WebSocket as unknown as new (url: string, o: { headers: Record<string, string> }) => LiveSocket)(url, { headers });
let connect: LiveConnect = reach;
export function setLiveSocketForTests(fn: LiveConnect | null) { connect = fn ?? reach; }

const tidy = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

// ---------- Gemini ----------
// gemini-transcribe-live-1 on the Live API. As tried on 12/19/2026:
// - The key goes in the handshake's x-goog-api-key header (the docs show ?key= in the address;
//   the header is taken too, and keeps the key out of an address).
// - The first message is the setup; sound may follow once it answers setupComplete.
// - Voice detection is off (the person says when they start and stop), so the sound is wrapped
//   in activityStart and activityEnd.
// - interimInputTranscription is the words so far of the stretch being spoken, whole each time;
//   inputTranscription is a stretch's final words. With voice detection off the whole listen is
//   one stretch, and its final words come about 0.3 s after activityEnd.
// - generationComplete and a voiceActivity of ACTIVITY_END follow the final words. When nothing
//   was said (room noise) only the ACTIVITY_END comes.
// - An end with no sound before it is refused ("Precondition check failed"), so none is sent.
// - A key it refuses closes the socket with 1007 and "API key not valid…"; a rate limit with 1011.
// Tests point the address elsewhere (GEMINI_LIVE_URL) only to see it's used: they hand in a socket.
const geminiLiveUrl = () => process.env.GEMINI_LIVE_URL ?? "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const GEMINI_LIVE_MODEL = "gemini-transcribe-live-1";
// A tenth of a second, what Google asks for a piece of sound.
const PIECE = BYTES_A_SECOND / 10;

// Why Gemini closed the line, when it wasn't asked to.
function geminiClosed(code: number | undefined, reason: string, opened: boolean): ProviderError {
  if (/api key|credential|unauthenticated|permission/i.test(reason)) return new ProviderError("Gemini didn't accept the outpost's key. Connect it again in Settings → Models.", { status: 401 });
  if (/quota|rate limit|resource.?exhausted|too many/i.test(reason)) return new ProviderError("Gemini says you've hit its rate limit for live words. Wait a minute and try again, or use a billed Google Cloud project.", { status: 429, passing: true });
  if (!opened) return new ProviderError("Couldn't reach Gemini. Check the connection and try again.", { passing: true });
  // A setup it won't take (1007) or a model the key may not use (1008): its own words say which.
  if ((code === 1007 || code === 1008) && reason) return new ProviderError(`Gemini turned the live listen down: ${reason.slice(0, 200).replace(/\.?$/, ".")}`, { status: 400 });
  return new ProviderError("Gemini closed the connection before it had finished. Try again.", { passing: true });
}

const geminiLive: LiveSpeech = {
  name: "Gemini",
  key: () => providerKey("gemini"),
  open({ key, words }, heard) {
    let ready = false, ending = false, endSent = false, over = false, opened = false;
    let sent = 0;
    // Sound that came before it was ready.
    let held: Buffer[] = [];
    const finals: string[] = [];
    let interim = "";
    let late: NodeJS.Timeout | undefined;
    let notReady: NodeJS.Timeout | undefined;
    let ws: LiveSocket | undefined;

    const text = () => tidy([...finals, interim].join(" "));
    const send = (o: unknown) => { try { if (ws?.readyState === 1) ws.send(JSON.stringify(o)); } catch { /* it's closing: the close says so */ } };
    const finish = (then: () => void) => {
      if (over) return;
      over = true;
      held = [];
      clearTimeout(late);
      clearTimeout(notReady);
      try { ws?.close(1000); } catch { /* already closed */ }
      then();
    };
    const push = (pcm: Buffer) => {
      for (let at = 0; at < pcm.length; at += PIECE) send({ realtimeInput: { audio: { data: pcm.subarray(at, at + PIECE).toString("base64"), mimeType: "audio/pcm;rate=16000" } } });
      sent += pcm.length;
    };
    const endNow = () => {
      if (!sent) return finish(() => heard.done(""));
      endSent = true;
      send({ realtimeInput: { activityEnd: {} } });
    };
    // It has finished. Words not yet final get a moment to turn final, and are the text if they don't.
    const settle = () => {
      if (!interim) return finish(() => heard.done(text()));
      late ??= setTimeout(() => finish(() => heard.done(text())), T.lateFinalMs);
      late.unref();
    };

    try {
      ws = connect(geminiLiveUrl(), { "x-goog-api-key": key });
    } catch {
      queueMicrotask(() => finish(() => heard.failed(geminiClosed(undefined, "", false))));
      return { sound() {}, end() {}, close() { over = true; } };
    }
    notReady = setTimeout(() => finish(() => heard.failed(geminiClosed(undefined, "", false))), T.readyWaitMs);
    notReady.unref();
    // Its frames are JSON sent as binary.
    ws.binaryType = "arraybuffer";
    ws.addEventListener("open", () => {
      opened = true;
      send({ setup: {
        model: `models/${GEMINI_LIVE_MODEL}`,
        generationConfig: { responseModalities: ["TEXT"] },
        realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
        inputAudioTranscription: { languageCodes: ["en-US"], customVocabulary: words },
      } });
    });
    ws.addEventListener("message", (ev) => {
      if (over) return;
      let j: any;
      try { j = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString("utf8")); } catch { return; }
      if (!j || typeof j !== "object") return;
      if (j.setupComplete) {
        ready = true;
        clearTimeout(notReady);
        send({ realtimeInput: { activityStart: {} } });
        for (const b of held) push(b);
        held = [];
        if (ending) endNow();
        return;
      }
      const c = j.serverContent;
      let changed = false;
      if (c?.interimInputTranscription) { interim = String(c.interimInputTranscription.text ?? ""); changed = true; }
      if (c?.inputTranscription) { finals.push(String(c.inputTranscription.text ?? "")); interim = ""; changed = true; }
      if (changed) heard.words(text());
      if (endSent && (c?.generationComplete || c?.turnComplete || j.voiceActivity?.type === "ACTIVITY_END" || (late && !interim))) settle();
    });
    ws.addEventListener("error", () => { /* a close follows, and says why */ });
    ws.addEventListener("close", (ev) => finish(() => heard.failed(geminiClosed(ev?.code, String(ev?.reason ?? ""), opened))));

    return {
      sound(pcm) { if (over || ending) return; if (ready) push(pcm); else held.push(pcm); },
      end() { if (over || ending) return; ending = true; if (ready) endNow(); },
      close() { finish(() => {}); },
    };
  },
};

// The providers that have a live service here.
const LIVE: Partial<Record<SpeechId, LiveSpeech>> = { gemini: geminiLive };
// Who would hear a live listen, as the ear's state has it: a provider with a live service, and
// its id. Nobody when the model on this machine hears (listenmachine.service.ts): it takes a
// clip whole and has no words to give as you speak, whichever provider is kept beside it.
// Nobody either when the choice can't be read (the state's engine and provider are then "none",
// and it says unread): no listen is started and no sound goes to anyone.
type Hearer = Pick<ListenState, "engine" | "provider"> & { unread?: boolean };
function liveFor(state: Hearer): { id: SpeechId; speech: LiveSpeech } | undefined {
  if (state.unread || state.engine !== "provider" || state.provider === "machine" || state.provider === "none") return undefined;
  const speech = LIVE[state.provider];
  return speech && { id: state.provider, speech };
}

// Whether live words are on offer now: a provider hears, it has a live service and the outpost
// holds its key. When not, the page records a clip (listen.service.ts).
export function liveOffered(state: Hearer & Pick<ListenState, "ready"> = listenState()): boolean {
  return state.ready && !!liveFor(state)?.speech.key();
}
// The ear's state with that said in it, for the page.
export const withLive = <S extends Hearer & Pick<ListenState, "ready">>(state: S): S & { live: boolean } => ({ ...state, live: liveOffered(state) });

// ---------- The reports ----------
export type ListenReport =
  | { type: "start"; id: string; provider: SpeechId; providerName: string; maxSeconds: number }
  // All the words so far, not what's new.
  | { type: "words"; id: string; text: string }
  // How loud the last piece of sound was, 0 to 1.
  | { type: "level"; id: string; level: number }
  // ms: from the stop to the text.
  | { type: "final"; id: string; text: string; ms: number }
  | { type: "cancel"; id: string; why: "asked" | "left" }
  | { type: "failed"; id: string; error: string };
type Ended = Extract<ListenReport, { type: "final" | "cancel" | "failed" }>;

const hearing = new Set<(r: ListenReport) => void>();
// Hear every listen's reports, the page's and any other's. Returns what stops it.
export function onListening(fn: (r: ListenReport) => void): () => void {
  hearing.add(fn);
  return () => { hearing.delete(fn); };
}
function report(r: ListenReport) {
  for (const fn of [...hearing]) { try { fn(r); } catch { /* one listener's trouble isn't the listen's */ } }
}

// How loud a piece of sound is, on the page's own scale (ui dictation.service.ts, levelOf):
// 0 at -55 dBFS, 1 at -10, even steps of decibels between.
const QUIET_DB = -55, LOUD_DB = -10;
export function levelOf(pcm: Buffer): number {
  const n = pcm.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const s = pcm.readInt16LE(i * 2) / 32768; sum += s * s; }
  const rms = Math.sqrt(sum / n);
  if (!(rms > 0)) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(rms) - QUIET_DB) / (LOUD_DB - QUIET_DB)));
}
// Never louder than a breath (-50 dBFS), the clip ear's own measure: nothing was said.
const BREATH = 100;
function louderThanABreath(pcm: Buffer): boolean {
  for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > BREATH) return true;
  return false;
}

// ---------- A listen ----------
interface Listen {
  id: string;
  provider: SpeechId;
  speech: LiveSpeech;
  line: LiveLine;
  // The words so far, as last reported.
  words: string;
  // How it ended, once it has.
  over?: Ended;
  failure?: ProviderError;
  // The next piece due, and the later ones that came before it.
  next: number;
  waiting: Map<number, Buffer>;
  gap?: NodeJS.Timeout;
  // How much sound it has heard, and whether any of it was more than a breath.
  heard: number;
  loud: boolean;
  // Stop was asked (at stopAt), for this many pieces when the page said; soundEnded once the provider was told.
  stopping: boolean;
  stopAt: number;
  pieces: number | null;
  soundEnded: boolean;
  answer: Promise<{ text: string }>;
  settle: { ok(v: { text: string }): void; no(e: Error): void };
  quiet?: NodeJS.Timeout;
  pieceWait?: NodeJS.Timeout;
  finalWait?: NodeJS.Timeout;
  cap?: NodeJS.Timeout;
  streams: number;
}
const listens = new Map<string, Listen>();

// What a route answers by: there's no such listen, it's over, or too many are going.
type Refused = "none" | "over" | "busy";
const refused = (live: Refused, message: string) => Object.assign(new ProviderError(message), { live });
const NONE = "There's no such listen: it ended a while ago, or the outpost has restarted since.";
const noSuch = () => refused("none", NONE);

const startOf = (l: Listen) => ({ id: l.id, provider: l.provider, providerName: l.speech.name, maxSeconds: LIVE_MAX_SECONDS });

function finish(l: Listen, ended: Ended, failure?: ProviderError) {
  if (l.over) return;
  l.over = ended;
  l.failure = failure;
  for (const t of [l.gap, l.quiet, l.pieceWait, l.finalWait, l.cap]) clearTimeout(t);
  l.waiting.clear();
  l.line.close();
  if (ended.type === "final") l.settle.ok({ text: ended.text });
  else l.settle.no(failure ?? refused("over", "That listen was cancelled."));
  report(ended);
  setTimeout(() => listens.delete(l.id), T.forgetMs).unref();
}
const final = (l: Listen, text: string) => finish(l, { type: "final", id: l.id, text, ms: Math.max(0, Math.round(performance.now() - l.stopAt)) });
const fail = (l: Listen, err: ProviderError) => finish(l, { type: "failed", id: l.id, error: err.message }, err);

// The watch for a page that has gone: no sound for a while, and nobody asked to stop.
function watchQuiet(l: Listen) {
  clearTimeout(l.quiet);
  if (l.over || l.stopping) return;
  l.quiet = setTimeout(() => finish(l, { type: "cancel", id: l.id, why: "left" }), T.quietMs);
  l.quiet.unref();
}

// A listen is for the provider that was chosen when it started. Once someone else is chosen (or
// the choice can't be read any more), no more of its sound goes to that provider: the listen
// fails with a line saying so, and the page keeps what was said (it has all of the sound).
// Looked at when a choice is made here, and as sound comes in, since the file can change under us.
let hearerSeen = { at: -Infinity, who: "" as string };
function stillHears(l: Listen): boolean {
  const now = performance.now();
  if (now - hearerSeen.at >= T.hearerCheckMs) hearerSeen = { at: now, who: hearerNow() };
  return hearerSeen.who === l.provider;
}
const moved = (l: Listen) => new ProviderError(`Who hears you changed while you were speaking, so ${l.speech.name} was sent no more of it.`, { status: 409 });
onListenerChosen(() => {
  hearerSeen = { at: -Infinity, who: "" };
  for (const l of [...listens.values()]) if (!l.over && !stillHears(l)) fail(l, moved(l));
});

// One piece of sound, in its turn.
function take(l: Listen, pcm: Buffer) {
  if (l.over || l.soundEnded || !pcm.length) return;
  if (!stillHears(l)) return fail(l, moved(l));
  const room = T.maxBytes - l.heard;
  const part = pcm.length > room ? pcm.subarray(0, room - (room % 2)) : pcm;
  if (part.length) {
    l.heard += part.length;
    if (!l.loud && louderThanABreath(part)) l.loud = true;
    report({ type: "level", id: l.id, level: levelOf(part) });
    l.line.sound(part);
  }
  // The cap: it stops by itself, with what it heard.
  if (l.heard >= T.maxBytes - 1) stop(l, null);
}
// The pieces that are due, in order.
function drain(l: Listen) {
  for (let b = l.waiting.get(l.next); b && !l.over; b = l.waiting.get(l.next)) { l.waiting.delete(l.next); l.next++; take(l, b); }
  clearTimeout(l.gap);
  l.gap = undefined;
  if (l.over || l.soundEnded) return;
  if (l.waiting.size) {
    // One is missing. It gets a moment, then the rest go on without it.
    l.gap = setTimeout(() => { l.gap = undefined; l.next = Math.min(...l.waiting.keys()); drain(l); }, T.pieceWaitMs);
    l.gap.unref();
  }
  if (l.stopping && l.pieces !== null && l.next >= l.pieces) endSound(l);
}
function sound(l: Listen, pcm: Buffer, seq?: number) {
  if (l.over || l.soundEnded) throw refused("over", "That listen has ended.");
  if (pcm.length % 2) throw new ProviderError("Sound comes as 16-bit samples, and that piece ended with half of one.");
  watchQuiet(l);
  if (seq === undefined) { l.next++; take(l, pcm); return; }
  // One it already has: a POST sent again.
  if (seq < l.next || l.waiting.has(seq)) return;
  if (l.waiting.size >= 64) throw new ProviderError("Too many pieces of sound came out of order.");
  l.waiting.set(seq, pcm);
  drain(l);
}

// No more sound: whatever came out of order goes in as it is, and the provider is told.
function endSound(l: Listen) {
  if (l.over || l.soundEnded) return;
  clearTimeout(l.pieceWait);
  clearTimeout(l.gap);
  for (const seq of [...l.waiting.keys()].sort((a, b) => a - b)) take(l, l.waiting.get(seq)!);
  l.waiting.clear();
  l.soundEnded = true;
  // Under a tenth of a second, or never more than a breath: nothing said, as with a clip.
  if (l.heard < PIECE || !l.loud) return final(l, "");
  l.line.end();
  l.finalWait = setTimeout(() => {
    // It heard words and then went silent on us: they're better than nothing, and the person reads them before sending.
    if (l.words) final(l, l.words);
    else fail(l, new ProviderError(`${l.speech.name} didn't send the final text within ${Math.round(T.finalWaitMs / 1000)} seconds. Try again.`, { passing: true }));
  }, T.finalWaitMs);
  l.finalWait.unref();
}

// pieces: how many pieces the page sent, when it counts them, so one still on its way is waited for.
function stop(l: Listen, pieces: number | null): Promise<{ text: string }> {
  if (l.over || l.stopping) return l.answer;
  l.stopping = true;
  l.stopAt = performance.now();
  l.pieces = pieces;
  clearTimeout(l.quiet);
  if (pieces === null || l.next >= pieces) endSound(l);
  else { l.pieceWait = setTimeout(() => endSound(l), T.pieceWaitMs); l.pieceWait.unref(); }
  return l.answer;
}

// Start a listen with the chosen provider. Throws a line a person can read when there are no live
// words to be had (no live service, no key) or too many are listening. velocity: a listen of
// Velocity's, sent its words as well as dictation's (wordsFor in listen.service.ts).
// spokenFor: who the page said would hear (a provider's id): a listen for anyone else isn't started.
export function startListening(o: { velocity?: boolean; spokenFor?: string } = {}) {
  const state = listenState();
  // Who hears isn't known (camp/listen.json can't be read): its line says so and names the file.
  if (state.unread) throw new ProviderError(state.reason ?? "Dictation is off: who hears you couldn't be read.");
  const hearer = liveFor(state);
  if (!hearer) throw new ProviderError(`${state.engine === "machine" ? "The model on this machine" : state.providerName} has no live words in Outpost yet. Dictation with it sends a clip when you let go.`);
  const { speech } = hearer;
  if (o.spokenFor && o.spokenFor !== hearer.id) throw new ProviderError(`${speech.name} hears now, and that isn't who this was to be said to, so no listen was started.`, { status: 409 });
  const key = speech.key();
  if (!key) throw new ProviderError(state.reason ?? `Connect a ${speech.name} key to dictate with ${speech.name}.`);
  if ([...listens.values()].filter((x) => !x.over).length >= AT_ONCE) throw refused("busy", `${AT_ONCE} are listening at once already, which is the most. Stop one and try again.`);

  let ok!: (v: { text: string }) => void, no!: (e: Error) => void;
  const answer = new Promise<{ text: string }>((res, rej) => { ok = res; no = rej; });
  // Nobody may be waiting for it (a listen that's cancelled before any stop).
  answer.catch(() => {});
  const l: Listen = {
    id: randomBytes(12).toString("hex"), provider: hearer.id, speech, line: { sound() {}, end() {}, close() {} },
    words: "", next: 0, waiting: new Map(), heard: 0, loud: false,
    stopping: false, stopAt: performance.now(), pieces: null, soundEnded: false,
    answer, settle: { ok, no }, streams: 0,
  };
  listens.set(l.id, l);
  l.line = speech.open({ key, words: wordsFor(o) }, {
    words(text) {
      const t = tidy(text);
      if (l.over || t === l.words) return;
      l.words = t;
      report({ type: "words", id: l.id, text: t });
    },
    done(text) { final(l, tidy(text)); },
    failed(err) { fail(l, err); },
  });
  l.cap = setTimeout(() => { void stop(l, null); }, T.maxMs);
  l.cap.unref();
  watchQuiet(l);
  report({ type: "start", ...startOf(l) });
  return {
    ...startOf(l),
    // Sound, in the order it's given.
    sound: (pcm: Buffer) => sound(l, pcm),
    // The final text. Rejects with a line when it was cancelled or failed.
    stop: () => stop(l, null),
    cancel: () => finish(l, { type: "cancel", id: l.id, why: "asked" }),
  };
}

// ---------- By id, for the routes ----------
const found = (id: string) => { const l = listens.get(id); if (!l) throw noSuch(); return l; };

export function liveSound(id: string, seq: number, pcm: Buffer): void {
  if (!Number.isInteger(seq) || seq < 0) throw new ProviderError("seq says which piece of sound this is, counting from 0.");
  sound(found(id), pcm, seq);
}
export function liveStop(id: string, pieces: unknown): Promise<{ text: string }> {
  return stop(found(id), typeof pieces === "number" && Number.isInteger(pieces) && pieces >= 0 ? pieces : null);
}
// Also for one that's over, or that there's none of: there's nothing left to cancel either way.
export function liveCancel(id: string): void {
  const l = listens.get(id);
  if (l) finish(l, { type: "cancel", id: l.id, why: "asked" });
}

const sse = (res: ServerResponse, event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
// The page's stream of one listen's reports: its start, the words so far, then each as it comes,
// and it ends with the listen. The last stream of a listen closing before a stop is the page
// leaving: the listen is cancelled. False when there's no such listen.
export function streamListening(id: string, res: ServerResponse, onClose: (fn: () => void) => void): boolean {
  const l = listens.get(id);
  if (!l) return false;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-content-type-options": "nosniff" });
  const tell = ({ type, id: _id, ...data }: ListenReport) => sse(res, type, data);
  tell({ type: "start", ...startOf(l) });
  if (l.words) tell({ type: "words", id, text: l.words });
  if (l.over) { tell(l.over); res.end(); return true; }
  l.streams++;
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  ping.unref();
  let closed = false;
  const off = onListening((r) => {
    if (r.id !== id || closed) return;
    tell(r);
    if (r.type === "final" || r.type === "cancel" || r.type === "failed") res.end();
  });
  onClose(() => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    off();
    l.streams--;
    if (!l.over && !l.stopping && l.streams === 0) finish(l, { type: "cancel", id: l.id, why: "left" });
  });
  return true;
}

// The camp is stopping: every line to a provider goes with it.
export function closeAllListening() { for (const l of [...listens.values()]) finish(l, { type: "cancel", id: l.id, why: "left" }); }
process.once("exit", closeAllListening);
// Tests start from nothing.
export function forgetListeningForTests() { closeAllListening(); listens.clear(); hearing.clear(); }
