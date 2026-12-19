// A stand-in microphone and a stand-in ear, for the dictation tests (the service's, the message
// box's and Settings'): the browser's getUserMedia, AudioContext and AudioWorkletNode, and the camp's
// three routes.
// No sound is made or heard: a test "speaks" by handing samples to the tap, as the worklet would.
import { vi } from "vitest";
import type { ListenState } from "./dictation.service.ts";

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

// The camp's ear: answers the three listen routes (undefined for any other address, so a test's own
// fetch can go on to its other routes), and keeps each clip it was sent and each provider chosen.
// A camp from before the choice (its state has no `providers`) has no /api/listen/set: a 404.
export function fakeEar({ state = READY, text = "hello there", status = 200, error }: { state?: ListenState; text?: string; status?: number; error?: string } = {}) {
  const clips: { type: string; bytes: ArrayBuffer }[] = [];
  const chosen: string[] = [];
  let hold: ((r: Response) => void)[] | null = null; // set: a clip's answer waits until land()
  const ear = {
    state, text, status, error, clips, chosen, asked: 0,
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
        ear.state = three(provider, ear.state.providers.filter((p) => p.ready).map((p) => p.id));
        return Promise.resolve(new Response(JSON.stringify({ ok: true, listen: ear.state })));
      }
      if (url !== "/api/listen/clip") return undefined;
      clips.push({ type: new Headers(init?.headers).get("content-type") ?? "", bytes: init?.body as ArrayBuffer });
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
