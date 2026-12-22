// A stand-in microphone and a stand-in ear, for the dictation tests (the service's, the message
// box's and Settings'): the browser's getUserMedia, AudioContext and AudioWorkletNode, and the camp's
// listen routes: the state, the choice and the clip, the live listen (start, its event stream, its
// sound, stop and cancel) and the model on this machine.
// No sound is made or heard: a test "speaks" by handing samples to the tap, as the worklet would.
import { ReadableStream } from "node:stream/web"; // (jsdom has none of its own)
import { vi } from "vitest";
import type { ListenState } from "./dictation.service.ts";
import type { ListenMachine } from "./listenmachine.service.ts";

export type FakeMic = ReturnType<typeof fakeMic>;

// rate: what the pretend device runs at. Call inside a test or beforeEach; vi.unstubAllGlobals()
// and mic.remove() put the page back.
export function fakeMic({ rate = 48_000 }: { rate?: number } = {}) {
  const tracks: { stopped: boolean; stop: () => void }[] = [];
  const taps: { port: { onmessage: ((ev: { data: unknown }) => void) | null; postMessage: (d: unknown) => void } }[] = [];
  const contexts: { closed: boolean }[] = [];
  let refusal: string | null = null;
  let waiting: (() => void)[] | null = null; // set: getUserMedia waits (the browser's prompt is up) until allow()

  const stream = () => {
    const t = { stopped: false, stop() { t.stopped = true; } };
    tracks.push(t);
    return { getTracks: () => [t] } as unknown as MediaStream;
  };
  const getUserMedia = vi.fn((_: MediaStreamConstraints) => new Promise<MediaStream>((give, refuse) => {
    const answer = () => (refusal ? refuse(new DOMException("no", refusal)) : give(stream()));
    if (waiting) waiting.push(answer); else answer();
  }));

  class Tap {
    port = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      // The worklet answers "end" with what it still holds, then "end" (here: nothing more).
      postMessage: (d: unknown) => { if (d === "end") queueMicrotask(() => this.port.onmessage?.({ data: "end" })); },
    };
    constructor() { taps.push(this); }
    connect() {}
    disconnect() {}
  }
  class Context {
    sampleRate = rate;
    state = "running";
    destination = {};
    closed = false;
    audioWorklet = { addModule: async () => {} };
    constructor() { contexts.push(this); }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createMediaStreamSource() { return { connect() {} }; }
    async resume() {}
    async close() { this.closed = true; }
  }
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("AudioWorkletNode", Tap);
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });

  return {
    getUserMedia,
    // The browser's prompt: hold() leaves it up, allow() answers it.
    hold() { waiting = []; },
    allow() { const all = waiting ?? []; waiting = null; for (const answer of all) answer(); },
    // The next ask is refused, as the browser names it: NotAllowedError, NotFoundError…
    refuse(name: string) { refusal = name; },
    // Sound reaches the page: seconds of a 440 Hz tone at the device's rate, a stretch at a time.
    speak(seconds = 1, loud = 0.3) {
      const tap = taps.at(-1);
      if (!tap) throw new Error("The microphone isn't open.");
      const total = Math.round(seconds * rate);
      for (let from = 0; from < total; from += 1024) {
        const part = new Float32Array(Math.min(1024, total - from));
        for (let i = 0; i < part.length; i++) part[i] = loud * Math.sin((2 * Math.PI * 440 * (from + i)) / rate);
        tap.port.onmessage?.({ data: part });
      }
    },
    opened: () => tracks.length,
    // Whether any microphone the page was given is still open.
    live: () => tracks.some((t) => !t.stopped),
    closed: () => contexts.length > 0 && contexts.every((c) => c.closed),
    insecure() { vi.stubGlobal("isSecureContext", false); delete (navigator as { mediaDevices?: unknown }).mediaDevices; },
    remove() { delete (navigator as { mediaDevices?: unknown }).mediaDevices; },
  };
}

// A camp from before there was a choice of provider: it names the one it has, and nothing more.
export const READY: ListenState = { ready: true, engine: "provider", provider: "gemini", providerName: "Gemini" };
export const NO_KEY: ListenState = { ready: false, engine: "provider", provider: "gemini", providerName: "Gemini", reason: "This outpost has no Gemini key." };

// A camp with the choice: Gemini, ElevenLabs and OpenAI, each with whether it can hear, why not,
// and where your voice goes with it. ready: the ids the outpost holds a working key for.
export const WHERE: Record<string, string> = {
  gemini: "Your voice goes to Google to be turned into text by Gemini.",
  elevenlabs: "Your voice goes to ElevenLabs, which keeps audio unless your account says otherwise.",
  openai: "Your voice goes to OpenAI to be turned into text.",
};
const NAMES: Record<string, string> = { gemini: "Gemini", elevenlabs: "ElevenLabs", openai: "OpenAI" };
const WHY: Record<string, string> = {
  gemini: "Connect a Gemini key in Settings → Models to dictate.",
  elevenlabs: "The ElevenLabs key has no Speech to Text permission.",
  openai: "Connect an OpenAI key in Settings → Models to dictate.",
};
export function three(chosen = "gemini", ready: string[] = ["gemini", "elevenlabs", "openai"]): ListenState {
  const providers = Object.keys(NAMES).map((id) => ({ id, name: NAMES[id], ready: ready.includes(id), where: WHERE[id], ...(!ready.includes(id) && { reason: WHY[id] }) }));
  const now = providers.find((p) => p.id === chosen)!;
  return { ready: now.ready, engine: "provider", provider: now.id, providerName: now.name, where: now.where, ...(now.reason && { reason: now.reason }), providers };
}

// A camp whose chosen provider (Gemini) has words as you speak.
export const LIVE: ListenState = { ...three(), live: true };
// The camp's record of who hears can't be read: nobody is chosen, and the three are there to choose from.
export const UNREAD_WHY = "Dictation is off: camp/listen.json, which says who hears you, is damaged (it isn't whole JSON). Nothing you say is sent anywhere meanwhile. Choose who hears you again in Settings → Voice.";
export const UNREAD: ListenState = { ...three(), ready: false, engine: "none", provider: "none", providerName: "nobody", reason: UNREAD_WHY, where: "Nothing you say is sent anywhere until someone is chosen to hear it.", live: false, unread: true };

// The model on this machine, as the camp tells of it: three to choose from, none fetched, Moonshine
// base the one it would use.
export const MACHINE_WHERE = "Your voice stays on this machine: the model runs here, and nothing is sent anywhere.";
export const MODELS: ListenMachine["models"] = [
  { id: "moonshine-base", name: "Moonshine base", about: "Quick, and good for most dictation.", bytes: 286_929_760, fetched: false, words: false },
  { id: "moonshine-tiny", name: "Moonshine tiny", about: "The lightest.", bytes: 123_967_539, fetched: false, words: false },
  { id: "parakeet", name: "Parakeet", about: "The most accurate.", bytes: 661_288_526, fetched: false, words: true },
];
export function machine(over: Partial<ListenMachine> = {}): ListenMachine {
  return { ready: false, reason: "Download Moonshine base in Settings → Voice to dictate on this machine.", state: "missing", model: "moonshine-base", models: MODELS.map((m) => ({ ...m })), language: "en", languages: "English only for now.", where: MACHINE_WHERE, ...over };
}
// A camp's state with a machine: beside the providers of `base`, or chosen (chosen: true).
export function withMachine(base: ListenState, m: ListenMachine, chosen = false): ListenState {
  return chosen
    ? { ...base, ready: m.ready, engine: "machine", provider: "machine", providerName: "this machine", reason: m.reason, where: MACHINE_WHERE, live: false, machine: m }
    : { ...base, machine: m };
}

// The camp's live listen, for fakeEar: one at a time, named L1, L2… A test says what it hears
// (words), how it ends by itself (final: its cap, failed, left) and what start does (refuse).
function fakeLive() {
  const utf8 = new TextEncoder();
  let stream: { enqueue: (bytes: Uint8Array) => void; close: () => void; error: (e: unknown) => void } | null = null;
  let early: Uint8Array[] = [];
  let made = 0;
  const emit = (name: string, data: object) => {
    const bytes = utf8.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
    if (stream) stream.enqueue(bytes); else early.push(bytes);
  };
  const shut = () => { try { stream?.close(); } catch { /* the page closed it first */ } stream = null; };
  const json = (body: object, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  const live = {
    text: "hello there",               // the final text stop answers with
    refuse: null as { status: number; error: string } | null, // set: start is turned down with this
    id: "",                            // the listen there is (or was last)
    over: null as null | { text: string } | { error: string; status: number }, // how it ended, once it has
    starts: 0,
    started: [] as Record<string, unknown>[], // each start's body, in order
    streams: [] as { url: string; token: string | null; open: boolean }[],
    sound: [] as { id: string; seq: number; bytes: ArrayBuffer }[],
    stops: [] as { id: string; pieces: number }[],
    cancels: [] as string[],
    // The camp reports the words so far.
    words(text: string) { emit("words", { text }); },
    // The camp ends the listen itself with its final text (its cap).
    final(text: string) { live.over = { text }; emit("final", { text, ms: 300 }); shut(); },
    // The provider fails: the event says so, and stop answers the same line.
    failed(error: string, status = 502) { live.over = { error, status }; emit("failed", { error }); shut(); },
    // No sound reached the camp for a while: it lets the listen go.
    left() { live.over = { error: "That listen was cancelled.", status: 409 }; emit("cancel", { why: "left" }); shut(); },
    // Every piece of sound the page sent, in order, as one run of samples.
    samples(): Int16Array {
      const parts = [...live.sound].sort((a, b) => a.seq - b.seq).map((p) => new Int16Array(p.bytes));
      const all = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      return all;
    },
    answer(url: string, init?: RequestInit): Promise<Response> | undefined {
      const at = new URL(url, "http://camp.test"), route = at.pathname.replace("/api/listen/live/", "");
      if (!at.pathname.startsWith("/api/listen/live/")) return undefined;
      const body = () => JSON.parse(String(init?.body ?? "{}")) as { id?: string; pieces?: number };
      const known = (id: string | null | undefined) => !!id && id === live.id;
      if (route === "start") {
        live.starts++;
        live.started.push(JSON.parse(String(init?.body ?? "{}")));
        if (live.refuse) return json({ error: live.refuse.error }, live.refuse.status);
        live.id = `L${++made}`; live.over = null; stream = null; early = [];
        return json({ id: live.id, provider: "gemini", providerName: "Gemini", maxSeconds: 300 });
      }
      if (route === "events") {
        if (!known(at.searchParams.get("id"))) return json({ error: "No such listen." }, 404);
        const seen = { url, token: new Headers(init?.headers).get("x-camp-token"), open: true };
        live.streams.push(seen);
        return Promise.resolve(new Response(new ReadableStream({
          start(c) {
            stream = c;
            // The page closing its stream is how the camp knows it has gone.
            init?.signal?.addEventListener("abort", () => { seen.open = false; if (stream === c) stream = null; try { c.error(new DOMException("aborted", "AbortError")); } catch { /* already closed */ } });
            emit("start", { provider: "gemini", providerName: "Gemini", maxSeconds: 300 });
            for (const bytes of early.splice(0)) c.enqueue(bytes);
            if (live.over) shut();
          },
        }) as unknown as BodyInit, { headers: { "content-type": "text/event-stream" } }));
      }
      if (route === "sound") {
        const id = at.searchParams.get("id");
        if (!known(id)) return json({ error: "No such listen." }, 404);
        if (live.over) return json({ error: "That listen has ended." }, 409);
        live.sound.push({ id: id!, seq: Number(at.searchParams.get("seq")), bytes: init?.body as ArrayBuffer });
        return json({ ok: true });
      }
      if (route === "stop") {
        const { id, pieces } = body();
        if (!known(id)) return json({ error: "No such listen." }, 404);
        live.stops.push({ id: id!, pieces: Number(pieces) });
        if (live.over && "error" in live.over) return json({ error: live.over.error }, live.over.status);
        if (!live.over) { live.over = { text: live.text }; emit("final", { text: live.text, ms: 300 }); shut(); }
        return json({ text: (live.over as { text: string }).text });
      }
      if (route === "cancel") {
        const { id } = body();
        live.cancels.push(String(id));
        if (known(id) && !live.over) { live.over = { error: "That listen was cancelled.", status: 409 }; emit("cancel", { why: "asked" }); shut(); }
        return json({ ok: true });
      }
      return json({ error: "Not found" }, 404);
    },
  };
  return live;
}

// The camp's ear: answers the listen routes (undefined for any other address, so a test's own
// fetch can go on to its other routes), and keeps each clip it was sent and each provider chosen.
// A camp from before the choice (its state has no `providers`) has no /api/listen/set: a 404; one
// whose state has no `live` has no live routes either, and one with no `machine` nothing to fetch.
export function fakeEar({ state = READY, text = "hello there", status = 200, error }: { state?: ListenState; text?: string; status?: number; error?: string } = {}) {
  const clips: { type: string; bytes: ArrayBuffer; url: string }[] = [];
  const chosen: string[] = [];
  const fetched: string[] = [];
  const live = fakeLive();
  let hold: ((r: Response) => void)[] | null = null; // set: a clip's answer waits until land()
  const ear = {
    state, text, status, error, clips, chosen, fetched, live, asked: 0,
    refuse: "" as string, // set: the next choice is turned down with this
    wait() { hold = []; },
    land() { const all = hold ?? []; hold = null; for (const answer of all) answer(new Response(JSON.stringify({ text: ear.text }))); },
    answer(url: string, init?: RequestInit): Promise<Response> | undefined {
      if (url === "/api/listen/state") { ear.asked++; return Promise.resolve(new Response(JSON.stringify(ear.state))); }
      if (url === "/api/listen/set") {
        if (!ear.state.providers) return Promise.resolve(new Response("Not found", { status: 404 }));
        if (ear.refuse) return Promise.resolve(new Response(JSON.stringify({ error: ear.refuse }), { status: 400 }));
        const { provider } = JSON.parse(String(init?.body)) as { provider: string };
        chosen.push(provider);
        const ready = ear.state.providers.filter((p) => p.ready).map((p) => p.id), m = ear.state.machine;
        ear.state = provider === "machine" && m ? withMachine(three("gemini", ready), m, true) : { ...three(provider, ready), ...(m && { machine: m }) };
        return Promise.resolve(new Response(JSON.stringify({ ok: true, listen: ear.state })));
      }
      // A model for this machine starts coming in.
      if (url === "/api/listen/fetch") {
        const m = ear.state.machine;
        if (!m) return Promise.resolve(new Response("Not found", { status: 404 }));
        if (ear.refuse) return Promise.resolve(new Response(JSON.stringify({ error: ear.refuse }), { status: 400 }));
        const { model } = JSON.parse(String(init?.body)) as { model: string };
        fetched.push(model);
        const name = m.models.find((x) => x.id === model)?.name ?? model;
        ear.state = withMachine(ear.state, { ...m, state: "fetching", reason: `${name} is still coming in. It can listen once it's here.`, fetch: { model, got: 0, bytes: m.models.find((x) => x.id === model)?.bytes ?? 0 } }, ear.state.engine === "machine");
        return Promise.resolve(new Response(JSON.stringify({ ok: true, listen: ear.state })));
      }
      if (url.startsWith("/api/listen/live/")) return ear.state.live === undefined ? Promise.resolve(new Response("Not found", { status: 404 })) : live.answer(url, init);
      if (new URL(url, "http://camp.test").pathname !== "/api/listen/clip") return undefined;
      clips.push({ type: new Headers(init?.headers).get("content-type") ?? "", bytes: init?.body as ArrayBuffer, url });
      if (ear.status !== 200) return Promise.resolve(new Response(JSON.stringify({ error: ear.error }), { status: ear.status }));
      if (hold) {
        return new Promise<Response>((answer, fail) => {
          hold!.push(answer);
          init?.signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")));
        });
      }
      return Promise.resolve(new Response(JSON.stringify({ text: ear.text })));
    },
  };
  return ear;
}
