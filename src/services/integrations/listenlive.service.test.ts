// The ear, live (listenlive.service.ts), and its routes: sound sent in pieces gives the words so
// far and then the final text, a listen can be cancelled, one whose page has gone is let go, one
// stops by itself at the cap, what the provider says went wrong is passed on as a line, and
// nothing of the sound is left on disk. A stand-in plays Gemini's live service on a socket handed
// in, so nothing here reaches the network; the routes are mounted in a server here.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { holdPort } from "../../../tests/helpers/port.ts";

const camp = enterSandbox("listen-live");
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);
for (const k of ["GEMINI_API_KEY", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "GEMINI_LIVE_URL"]) delete process.env[k];

const live = await import("./listenlive.service.ts");
const { startListening, onListening, liveOffered, levelOf, setLiveSocketForTests, setLiveTimingsForTests, forgetListeningForTests, LIVE_MAX_SECONDS, SOUND_MAX } = live;
type ListenReport = import("./listenlive.service.ts").ListenReport;
type LiveSocket = import("./listenlive.service.ts").LiveSocket;
const { chooseListener, listenState, wordsFor, OUR_WORDS, LISTEN_PATH } = await import("./listen.service.ts");
const crew = await import("../crew/crew.service.ts");
const { PROVIDERS_PATH } = await import("../../providers/providers.provider.ts");
const { writeJsonAtomic } = await import("../../utils/atomic.ts");
const { listener } = await import("../../routes/router.ts");
const { listenRoutes } = await import("../../routes/listen.routes.ts");
const { listenLiveRoutes } = await import("../../routes/listenlive.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");

const KEY = "AIza-good-key-1234567890";
const useKeys = (keys: Record<string, string>) =>
  writeJsonAtomic(PROVIDERS_PATH, Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, { key, connected: new Date().toISOString() }])), { mode: 0o600 });

// ---------- The stand-in: Gemini's live service on a socket ----------
// It plays the service as it was seen on 12/19/2026: setupComplete after the setup, the words so
// far as sound comes in (one word more for each piece), the final words and generationComplete
// after activityEnd, and a close with a reason for a key it doesn't know.
class StandIn implements LiveSocket {
  readyState = 0;
  binaryType?: string;
  // What it was sent, parsed.
  got: any[] = [];
  closedWith?: number;
  private fns: Record<string, ((ev: any) => void)[]> = { open: [], message: [], close: [], error: [] };
  constructor(readonly url: string, readonly headers: Record<string, string>, readonly play: Play) {
    setImmediate(() => {
      if (play.unreachable) return this.drop(1006, "");
      this.readyState = 1;
      this.emit("open", {});
    });
  }
  addEventListener(type: string, fn: (ev: any) => void) { this.fns[type].push(fn); }
  private emit(type: string, ev: unknown) { for (const fn of this.fns[type]) fn(ev); }
  // A frame from the service: JSON sent as binary, as Gemini sends it.
  say(o: unknown) { if (this.readyState === 1) this.emit("message", { data: new TextEncoder().encode(JSON.stringify(o)).buffer }); }
  // The service closes the line.
  drop(code: number, reason: string) { if (this.readyState === 3) return; this.readyState = 3; this.emit("close", { code, reason }); }
  close(code?: number) { if (this.readyState === 3) return; this.readyState = 3; this.closedWith = code ?? 1005; }
  get pieces(): Buffer[] { return this.got.filter((m) => m.realtimeInput?.audio).map((m) => Buffer.from(m.realtimeInput.audio.data, "base64")); }
  get sound(): Buffer { return Buffer.concat(this.pieces); }
  send(data: string) {
    const m = JSON.parse(data);
    this.got.push(m);
    const p = this.play;
    if (p.byHand) return;
    if (m.setup) {
      if (this.headers["x-goog-api-key"] !== KEY) return this.drop(1007, "API key not valid. Please pass a valid API key.");
      if (p.refuse) return this.drop(p.refuse.code, p.refuse.reason);
      if (!p.neverReady) setTimeout(() => this.say({ setupComplete: {} }), p.readyMs ?? 0);
    }
    if (m.realtimeInput?.activityStart) this.say({ serverContent: {}, voiceActivity: { type: "ACTIVITY_START", audioOffset: "0s" } });
    if (m.realtimeInput?.audio && !p.deaf) {
      const said = p.says.split(" ").slice(0, this.pieces.length).join(" ");
      this.say({ serverContent: { interimInputTranscription: { text: said, languageCode: "en-US" } } });
    }
    if (m.realtimeInput?.activityEnd) {
      if (p.silentAfterEnd) return;
      if (p.dropAfterEnd) return this.drop(1011, "Internal error encountered.");
      if (!p.deaf && !p.noFinal) this.say({ serverContent: { inputTranscription: { text: ` ${p.says} `, languageCode: "en-US" } } });
      if (!p.deaf) this.say({ serverContent: { generationComplete: true } });
      this.say({ serverContent: {}, voiceActivity: { type: "ACTIVITY_END", audioOffset: "1s" } });
    }
  }
}
interface Play {
  says: string;
  byHand?: boolean; unreachable?: boolean; neverReady?: boolean; readyMs?: number;
  refuse?: { code: number; reason: string };
  // It hears sound and no words in it (room noise).
  deaf?: boolean;
  noFinal?: boolean; silentAfterEnd?: boolean; dropAfterEnd?: boolean;
}
let play: Play = { says: "" };
const sockets: StandIn[] = [];
setLiveSocketForTests((url, headers) => { const s = new StandIn(url, headers, play); sockets.push(s); return s; });
const socket = () => sockets[sockets.length - 1];

const server = http.createServer(listener([...listenRoutes, ...listenLiveRoutes]));
server.keepAliveTimeout = 0;
await new Promise<void>((ok) => server.listen(held.server, ok));
const base = `http://127.0.0.1:${held.port}`;
after(() => { forgetListeningForTests(); setLiveSocketForTests(null); setLiveTimingsForTests(null); server.closeAllConnections(); server.close(); });

const heardAll: ListenReport[] = [];
beforeEach(() => {
  forgetListeningForTests();
  setLiveTimingsForTests(null);
  sockets.length = 0;
  heardAll.length = 0;
  onListening((r) => heardAll.push(r));
  play = { says: "The Quartermaster sent the Scout to the worktree." };
  rmSync(LISTEN_PATH, { force: true });
  useKeys({ gemini: KEY });
});

// ---------- The page's side ----------
const JSON_H = { "x-camp-token": TOKEN, "content-type": "application/json" };
const call = async (path: string, body: unknown = {}) => {
  const res = await fetch(`${base}${path}`, { method: "POST", headers: JSON_H, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as any };
};
const start = async () => (await call("/api/listen/live/start")).json as { id: string; provider: string; providerName: string; maxSeconds: number };
const send = async (id: string, seq: number | string, pcm: Buffer, headers: Record<string, string> = {}) => {
  const res = await fetch(`${base}/api/listen/live/sound?id=${id}&seq=${seq}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/octet-stream", ...headers }, body: new Uint8Array(pcm) });
  return { status: res.status, json: (await res.json()) as any };
};
const stop = (id: string, pieces?: number) => call("/api/listen/live/stop", { id, pieces });
const cancel = (id: string) => call("/api/listen/live/cancel", { id });

// The event stream, read as the page reads it: each event's name and data, and when it has ended.
function events(id: string, key: "address" | "header" = "address") {
  const got: { name: string; data: any }[] = [];
  const ctl = new AbortController();
  let status = 0;
  const waiting = new Set<() => void>();
  const ended = (async () => {
    const res = await fetch(`${base}/api/listen/live/events?id=${id}${key === "address" ? `&t=${TOKEN}` : ""}`, { signal: ctl.signal, headers: key === "header" ? { "x-camp-token": TOKEN } : {} });
    status = res.status;
    let buf = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += Buffer.from(chunk).toString("utf8");
      for (let at = buf.indexOf("\n\n"); at >= 0; at = buf.indexOf("\n\n")) {
        const block = buf.slice(0, at);
        buf = buf.slice(at + 2);
        const name = /^event: (.*)$/m.exec(block)?.[1], data = /^data: (.*)$/m.exec(block)?.[1];
        if (name) got.push({ name, data: data ? JSON.parse(data) : null });
        for (const w of waiting) w();
      }
    }
  })().catch(() => {}).finally(() => { for (const w of waiting) w(); });
  // Wait until an event of this name has come (or the stream has ended).
  const until = async (name: string) => {
    let over = false;
    void ended.then(() => { over = true; });
    while (!got.some((e) => e.name === name) && !over) await new Promise<void>((ok) => { const w = () => { waiting.delete(w); ok(); }; waiting.add(w); });
    return got.find((e) => e.name === name)?.data;
  };
  return { got, ended, until, leave: () => ctl.abort(), status: () => status, names: () => got.filter((e) => e.name !== "level").map((e) => e.name) };
}

// A piece of sound: a tenth of a second of a tone (something said) or of silence, each one different.
let made = 0;
function piece(loud = true, seconds = 0.1): Buffer {
  const n = Math.round(seconds * 16000), b = Buffer.alloc(n * 2), shift = made++;
  if (loud) for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((i + shift * 7) / 8)), i * 2);
  return b;
}
const until = async (what: () => unknown, ms = 2000) => { for (const t0 = Date.now(); !what();) { if (Date.now() - t0 > ms) throw new Error("waited too long"); await sleep(5); } };

// Every file under the camp's folder, with what it holds.
function files(dir = camp): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const at = join(dir, name);
    if (statSync(at).isDirectory()) for (const [k, v] of files(at)) out.set(k, v);
    else out.set(at, readFileSync(at, "latin1"));
  }
  return out;
}

// ---------- Whether there are live words to be had ----------
test("the state says whether live words are on offer: Gemini with its key, and nobody else", async () => {
  const state = async () => (await (await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } })).json()) as any;
  assert.equal((await state()).live, true);
  assert.equal(liveOffered(), true);
  // The rest of the state is the ear's own.
  const { live: _live, ...rest } = await state();
  assert.deepEqual(rest, listenState());

  useKeys({});
  assert.deepEqual([(await state()).ready, (await state()).live], [false, false]);

  useKeys({ gemini: KEY, elevenlabs: "sk_good_eleven_key_1234567890", openai: "sk-good-openai-key-1234567890" });
  for (const provider of ["elevenlabs", "openai"]) {
    const set = await call("/api/listen/set", { provider });
    assert.deepEqual([set.json.listen.provider, set.json.listen.ready, set.json.listen.live], [provider, true, false]);
    assert.equal((await state()).live, false);
  }
  const back = await call("/api/listen/set", { provider: "gemini" });
  assert.equal(back.json.listen.live, true);
});

test("the model on this machine has no live words: live is false with it chosen, whatever keys are held, and a start says so", async () => {
  const state = async () => (await (await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } })).json()) as any;
  // Gemini is kept as the provider and its key is held: it's the engine that says no.
  assert.equal((await state()).live, true);
  const set = await call("/api/listen/set", { engine: "machine" });
  assert.deepEqual([set.status, set.json.listen.engine, set.json.listen.provider, set.json.listen.live], [200, "machine", "machine", false]);
  assert.deepEqual([(await state()).engine, (await state()).live], ["machine", false]);
  // Ready or not (here its model isn't fetched), and whichever provider is kept beside it.
  for (const provider of ["gemini", "machine"] as const) for (const ready of [true, false]) assert.equal(liveOffered({ engine: "machine", provider, ready }), false);

  const got = await call("/api/listen/live/start");
  assert.deepEqual([got.status, got.json.error], [400, "The model on this machine has no live words in Outpost yet. Dictation with it sends a clip when you let go."]);
  assert.throws(() => startListening(), /model on this machine has no live words/);
  assert.equal(sockets.length, 0, "nothing was reached");

  // Back to the provider, and they're on offer again.
  const back = await call("/api/listen/set", { engine: "provider" });
  assert.deepEqual([back.json.listen.engine, back.json.listen.provider, back.json.listen.live], ["provider", "gemini", true]);
  assert.ok((await start()).id);
});

test("no live words to start: no key says the provider's own line, and one with no live service says so", async () => {
  useKeys({});
  let got = await call("/api/listen/live/start");
  assert.deepEqual([got.status, got.json.error], [400, "Connect a Gemini key in Settings → Models to dictate with Gemini."]);

  useKeys({ gemini: KEY, elevenlabs: "sk_good_eleven_key_1234567890", openai: "sk-good-openai-key-1234567890" });
  chooseListener("elevenlabs");
  got = await call("/api/listen/live/start");
  assert.deepEqual([got.status, got.json.error], [400, "ElevenLabs has no live words in Outpost yet. Dictation with it sends a clip when you let go."]);
  chooseListener("openai");
  got = await call("/api/listen/live/start");
  assert.deepEqual([got.status, got.json.error], [400, "OpenAI has no live words in Outpost yet. Dictation with it sends a clip when you let go."]);
  assert.equal(sockets.length, 0, "nothing was reached");
  assert.throws(() => startListening(), /no live words/);
});

test("a choice that can't be read: no live listen is started, for dictation or Velocity, and no line is opened to anyone", async (t) => {
  t.after(() => { try { chmodSync(LISTEN_PATH, 0o600); } catch { /* gone */ } });
  const state = async () => (await (await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } })).json()) as any;
  const spoiled: [string, () => void, RegExp][] = [
    ["cut short", () => writeFileSync(LISTEN_PATH, '{"provider":"gemini","engine":"mach'), /is damaged/],
    ["not a choice", () => writeFileSync(LISTEN_PATH, '"gemini"'), /doesn't hold a choice/],
    ["a provider this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "whisper" })), /names a provider this version of Outpost doesn't know/],
    ["an engine this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "gemini", engine: "here" })), /names a way of hearing/],
  ];
  if (process.getuid?.() !== 0) spoiled.push(["can't be opened", () => { chooseListener("gemini"); chmodSync(LISTEN_PATH, 0o000); }, /couldn't be read/]);
  for (const [what, spoil, why] of spoiled) {
    // Gemini's key is held and it was the one chosen: live words were on offer a moment ago.
    rmSync(LISTEN_PATH, { force: true });
    assert.equal((await state()).live, true, what);
    spoil();
    const s = await state();
    assert.deepEqual([s.ready, s.live, s.engine, s.provider, s.unread], [false, false, "none", "none", true], what);
    assert.equal(liveOffered(), false, what);
    for (const body of [{}, { velocity: true }]) {
      const got = await call("/api/listen/live/start", body);
      assert.equal(got.status, 400, what);
      assert.match(got.json.error, why, what);
      assert.ok(got.json.error.startsWith("Dictation is off: ") && got.json.error.includes(LISTEN_PATH), what);
    }
    assert.throws(() => startListening(), why, what);
    assert.throws(() => startListening({ velocity: true }), why, what);
    assert.equal(sockets.length, 0, `${what}: nothing was reached`);
    assert.equal(heardAll.length, 0, `${what}: no listen began`);
    try { chmodSync(LISTEN_PATH, 0o600); } catch { /* gone */ }
  }
  // Whatever a caller hands in as the state, "none" is nobody.
  assert.equal(liveOffered({ engine: "none", provider: "none", ready: true }), false);
  assert.equal(liveOffered({ engine: "provider", provider: "gemini", ready: true, unread: true }), false);
  // Chosen again, they're on offer again.
  writeFileSync(LISTEN_PATH, "{");
  assert.equal((await call("/api/listen/set", { provider: "gemini" })).json.listen.live, true);
  assert.ok((await start()).id);
});

// ---------- A listen is for whoever was chosen when it began ----------
// Each thing that can take the listener away while a listen is open.
const TAKEN: [string, () => unknown][] = [
  ["this machine is chosen", () => call("/api/listen/set", { engine: "machine" })],
  ["another provider is chosen", () => call("/api/listen/set", { provider: "openai" })],
  ["the choice is damaged where it's kept", () => writeFileSync(LISTEN_PATH, '{"provider":"gemini","engi')],
  ["the choice names a provider this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "whisper" }))],
  ["the choice is changed in the file, by another process", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "gemini", engine: "machine", model: "moonshine-base" }))],
];
for (const [what, take] of TAKEN) {
  test(`an open live listen gets no more sound to Gemini once ${what}: it fails with a line, and the page is told`, async () => {
    setLiveTimingsForTests({ hearerCheckMs: 0 });
    useKeys({ gemini: KEY, openai: "sk-good-openai-key-1234567890" });
    const l = await start();
    const ev = events(l.id);
    for (let seq = 0; seq < 3; seq++) assert.equal((await send(l.id, seq, piece())).status, 200);
    await until(() => socket().pieces.length === 3);
    await take();
    // Sound that comes after: none of it reaches the provider.
    for (let seq = 3; seq < 8; seq++) await send(l.id, seq, piece());
    await sleep(30);
    assert.equal(socket().pieces.length, 3, "no piece after the change reached Gemini");
    assert.deepEqual((await ev.until("failed")), { error: "Who hears you changed while you were speaking, so Gemini was sent no more of it." });
    await until(() => socket().closedWith !== undefined || socket().readyState === 3);
    // The listen is over: more sound is turned away, and a stop says why.
    assert.equal((await send(l.id, 8, piece())).status, 409);
    const stopped = await stop(l.id, 9);
    assert.equal(stopped.status, 400);
    assert.match(stopped.json.error, /Who hears you changed while you were speaking/);
    assert.equal(socket().pieces.length, 3);
  });
}

test("choosing the same listener again leaves an open live listen alone", async () => {
  setLiveTimingsForTests({ hearerCheckMs: 0 });
  const l = await start();
  await send(l.id, 0, piece());
  await call("/api/listen/set", { provider: "gemini" });
  for (let seq = 1; seq < 4; seq++) assert.equal((await send(l.id, seq, piece())).status, 200);
  await until(() => socket().pieces.length === 4);
  assert.equal((await stop(l.id, 4)).status, 200);
});

test("a live listen says who it's for: one for anyone but who'd hear now isn't started, and nothing is reached", async () => {
  useKeys({ gemini: KEY, openai: "sk-good-openai-key-1234567890" });
  for (const who of ["machine", "openai", "elevenlabs"]) {
    const got = await call("/api/listen/live/start", { for: who });
    assert.equal(got.status, 400, who);
    assert.match(got.json.error, /Gemini hears now, and that isn't who this was to be said to/, who);
    assert.throws(() => startListening({ spokenFor: who }), /isn't who this was to be said to/);
  }
  assert.equal(sockets.length, 0);
  assert.ok((await call("/api/listen/live/start", { for: "gemini" })).json.id);
  assert.ok((await call("/api/listen/live/start", {})).json.id, "a page from before this says nothing, and is heard as before");
});

// ---------- A listen ----------
test("sound in pieces gives the words so far, then the final text; the stream ends and the line is let go", async () => {
  const l = await start();
  assert.deepEqual(l, { id: l.id, provider: "gemini", providerName: "Gemini", maxSeconds: LIVE_MAX_SECONDS });
  assert.match(l.id, /^[0-9a-f]{24}$/);
  const ev = events(l.id);
  assert.deepEqual(await ev.until("start"), { provider: "gemini", providerName: "Gemini", maxSeconds: 300 });

  const sentSound: Buffer[] = [];
  for (let seq = 0; seq < 5; seq++) {
    sentSound.push(piece());
    assert.deepEqual(await send(l.id, seq, sentSound[seq]), { status: 200, json: { ok: true } });
  }
  await until(() => ev.got.filter((e) => e.name === "words").length >= 5);
  assert.deepEqual(ev.got.filter((e) => e.name === "words").map((e) => e.data.text), ["The", "The Quartermaster", "The Quartermaster sent", "The Quartermaster sent the", "The Quartermaster sent the Scout"]);
  // A level for each piece, on the page's scale: a tone at a quarter of full is loud.
  const levels = ev.got.filter((e) => e.name === "level").map((e) => e.data.level);
  assert.equal(levels.length, 5);
  assert.ok(levels.every((v) => v > 0.8 && v <= 1), String(levels));

  const done = await stop(l.id, 5);
  assert.deepEqual(done, { status: 200, json: { text: "The Quartermaster sent the Scout to the worktree." } });
  await ev.ended;
  const last = ev.got[ev.got.length - 1];
  assert.equal(last.name, "final");
  assert.equal(last.data.text, "The Quartermaster sent the Scout to the worktree.");
  assert.ok(Number.isFinite(last.data.ms) && last.data.ms >= 0);
  assert.deepEqual(ev.names().filter((n) => n !== "words"), ["start", "final"]);

  // What Gemini was sent: the key in a header and not in the address, the live model, the outpost's
  // words, voice detection off, then the sound as it came, wrapped in a start and an end.
  const s = socket();
  assert.equal(sockets.length, 1);
  assert.ok(s.url.startsWith("wss://generativelanguage.googleapis.com/ws/") && !s.url.includes("key") && !s.url.includes(KEY), s.url);
  assert.deepEqual(s.headers, { "x-goog-api-key": KEY });
  assert.equal(s.binaryType, "arraybuffer");
  assert.deepEqual(s.got[0], { setup: {
    model: "models/gemini-transcribe-live-1",
    generationConfig: { responseModalities: ["TEXT"] },
    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
    inputAudioTranscription: { languageCodes: ["en-US"], customVocabulary: OUR_WORDS },
  } });
  assert.deepEqual(s.got[1], { realtimeInput: { activityStart: {} } });
  assert.ok(s.got.slice(2, -1).every((m) => m.realtimeInput.audio.mimeType === "audio/pcm;rate=16000"));
  assert.ok(s.sound.equals(Buffer.concat(sentSound)));
  assert.deepEqual(s.got[s.got.length - 1], { realtimeInput: { activityEnd: {} } });
  assert.equal(s.closedWith, 1000);

  // Stop again gives the same answer; more sound is turned away; the stream, asked again, says how it ended.
  assert.deepEqual((await stop(l.id)).json, { text: "The Quartermaster sent the Scout to the worktree." });
  assert.deepEqual(await send(l.id, 5, piece()), { status: 409, json: { error: "That listen has ended." } });
  const late = events(l.id, "header");
  await late.ended;
  assert.deepEqual(late.names(), ["start", "words", "final"]);
  // Whoever else is listening in the server heard the same reports, each with the listen's id.
  assert.deepEqual([...new Set(heardAll.map((r) => r.type))], ["start", "level", "words", "final"]);
  assert.ok(heardAll.every((r) => r.id === l.id));
});

test("sound that comes before the provider is ready waits in memory and goes when it is", async () => {
  play.readyMs = 80;
  const l = await start();
  const a = piece(), b = piece();
  await send(l.id, 0, a);
  await send(l.id, 1, b);
  assert.equal(socket().pieces.length, 0, "nothing goes before setupComplete");
  const done = await stop(l.id, 2);
  assert.equal(done.json.text, "The Quartermaster sent the Scout to the worktree.");
  const kinds = socket().got.map((m) => Object.keys(m.realtimeInput ?? m)[0]);
  assert.deepEqual(kinds, ["setup", "activityStart", "audio", "audio", "activityEnd"]);
  assert.ok(socket().sound.equals(Buffer.concat([a, b])));
});

test("a big piece goes on in tenths of a second", async () => {
  const l = await start();
  const big = piece(true, 0.45);
  await send(l.id, 0, big);
  await until(() => socket().pieces.length === 5);
  assert.deepEqual(socket().pieces.map((p) => p.length), [3200, 3200, 3200, 3200, 1600]);
  assert.ok(socket().sound.equals(big));
  await cancel(l.id);
});

test("pieces out of order are put in order, one sent twice is dropped, and a stop waits for one on its way", async () => {
  const l = await start();
  const p = [piece(), piece(), piece(), piece()];
  await send(l.id, 0, p[0]);
  await send(l.id, 2, p[2]);
  assert.equal((await send(l.id, 2, p[2])).status, 200);
  assert.equal(socket().pieces.length, 1, "the third waits for the second");
  // Stop says four were sent: it waits for the two still on their way.
  const stopping = stop(l.id, 4);
  await sleep(30);
  assert.equal(socket().got.some((m) => m.realtimeInput?.activityEnd), false);
  await send(l.id, 1, p[1]);
  await send(l.id, 0, p[0]);
  await send(l.id, 3, p[3]);
  assert.equal((await stopping).json.text, "The Quartermaster sent the Scout to the worktree.");
  assert.ok(socket().sound.equals(Buffer.concat(p)));
});

test("a piece that never comes is waited for a moment, then the rest go on without it", async () => {
  setLiveTimingsForTests({ pieceWaitMs: 40 });
  const l = await start();
  const p = [piece(), piece(), piece()];
  await send(l.id, 0, p[0]);
  await send(l.id, 2, p[2]);
  await until(() => socket().pieces.length === 2);
  assert.ok(socket().sound.equals(Buffer.concat([p[0], p[2]])));
  // And a stop that counts a piece that never comes waits no longer than that.
  const done = await stop(l.id, 9);
  assert.equal(done.status, 200);
});

test("what the routes refuse: a listen there's none of, half a sample, a piece with no number, one too big", async () => {
  assert.equal((await send("nope", 0, piece())).status, 404);
  assert.equal((await stop("nope")).status, 404);
  assert.deepEqual(await cancel("nope"), { status: 200, json: { ok: true } });
  const none = await fetch(`${base}/api/listen/live/events?id=nope&t=${TOKEN}`);
  assert.equal(none.status, 404);
  assert.match(((await none.json()) as any).error, /no such listen/);

  const l = await start();
  let got = await send(l.id, 0, piece().subarray(0, 101));
  assert.deepEqual([got.status, got.json.error], [400, "Sound comes as 16-bit samples, and that piece ended with half of one."]);
  for (const seq of ["", "x", "-1", "1.5"]) {
    got = await send(l.id, seq, piece());
    assert.deepEqual([got.status, got.json.error], [400, "seq says which piece of sound this is, counting from 0."], seq);
  }
  got = await send(l.id, 0, Buffer.alloc(SOUND_MAX + 2));
  assert.equal(got.status, 413);
  assert.match(got.json.error, /too big \(1 MB at most\)/);
  assert.equal(socket().pieces.length, 0);
  await cancel(l.id);
});

test("every live route is behind the key, and only the stream takes it in the address", async () => {
  const l = await start();
  assert.equal((await fetch(`${base}/api/listen/live/start`, { method: "POST", body: "{}" })).status, 401);
  assert.equal((await fetch(`${base}/api/listen/live/events?id=${l.id}`)).status, 401);
  assert.equal((await fetch(`${base}/api/listen/live/sound?id=${l.id}&seq=0&t=${TOKEN}`, { method: "POST", body: new Uint8Array(piece()) })).status, 401);
  assert.equal((await fetch(`${base}/api/listen/live/stop?t=${TOKEN}`, { method: "POST", body: JSON.stringify({ id: l.id }) })).status, 401);
  assert.equal((await fetch(`${base}/api/listen/live/cancel`, { method: "POST", body: JSON.stringify({ id: l.id }) })).status, 401);
  assert.equal(socket().pieces.length, 0);
  assert.equal(heardAll.some((r) => r.type === "cancel"), false, "none of them touched the listen");
  await cancel(l.id);
});

// ---------- Cancel, and the page going away ----------
test("cancel lets go of the line at once: the stream says so, a stop is told, and nothing more is taken", async () => {
  const l = await start();
  const ev = events(l.id);
  await ev.until("start");
  await send(l.id, 0, piece());
  await send(l.id, 2, piece()); // one held out of order goes with it
  assert.deepEqual(await cancel(l.id), { status: 200, json: { ok: true } });
  await ev.ended;
  assert.deepEqual(ev.got[ev.got.length - 1], { name: "cancel", data: { why: "asked" } });
  assert.equal(socket().closedWith, 1000);
  assert.equal(socket().got.some((m) => m.realtimeInput?.activityEnd), false, "the provider isn't asked to finish");
  assert.deepEqual(await stop(l.id), { status: 409, json: { error: "That listen was cancelled." } });
  assert.equal((await send(l.id, 1, piece())).status, 409);
  assert.deepEqual(await cancel(l.id), { status: 200, json: { ok: true } });
});

test("a stop that's waiting is answered when the listen is cancelled under it", async () => {
  play.silentAfterEnd = true;
  const l = await start();
  await send(l.id, 0, piece());
  const stopping = stop(l.id, 1);
  await until(() => socket().got.some((m) => m.realtimeInput?.activityEnd));
  await cancel(l.id);
  assert.deepEqual(await stopping, { status: 409, json: { error: "That listen was cancelled." } });
});

test("the page goes away mid-sentence: its stream closing cancels the listen and lets go of the line", async () => {
  const l = await start();
  const ev = events(l.id);
  await ev.until("start");
  await send(l.id, 0, piece());
  await until(() => ev.got.some((e) => e.name === "words"));
  ev.leave();
  await until(() => heardAll.some((r) => r.type === "cancel"));
  assert.deepEqual(heardAll[heardAll.length - 1], { type: "cancel", id: l.id, why: "left" });
  assert.equal(socket().closedWith, 1000);
  assert.equal((await send(l.id, 1, piece())).status, 409);
});

test("of two streams, the listen goes on until the last one closes; after a stop, a closed stream cancels nothing", async () => {
  const l = await start();
  const one = events(l.id), two = events(l.id);
  await one.until("start");
  await two.until("start");
  one.leave();
  await sleep(40);
  assert.equal(heardAll.some((r) => r.type === "cancel"), false);
  await send(l.id, 0, piece());
  await two.until("words");

  play.silentAfterEnd = true;
  const l2 = await start();
  const ev = events(l2.id);
  await ev.until("start");
  await send(l2.id, 0, piece());
  const stopping = stop(l2.id, 1);
  await until(() => socket().got.some((m) => m.realtimeInput?.activityEnd));
  ev.leave();
  await sleep(40);
  assert.equal(heardAll.some((r) => r.type === "cancel" && r.id === l2.id), false, "the stop is still owed its answer");
  socket().say({ serverContent: { inputTranscription: { text: "Still here." } } });
  socket().say({ serverContent: { generationComplete: true } });
  assert.deepEqual((await stopping).json, { text: "Still here." });
  two.leave();
});

test("no sound for a while and the page has gone: the listen is cancelled, stream or no stream", async () => {
  setLiveTimingsForTests({ quietMs: 300 });
  const l = await start();
  await send(l.id, 0, piece());
  await sleep(150);
  await send(l.id, 1, piece()); // sound keeps it going
  await sleep(200);
  assert.equal(heardAll.some((r) => r.type === "cancel"), false);
  await until(() => heardAll.some((r) => r.type === "cancel"));
  assert.deepEqual(heardAll[heardAll.length - 1], { type: "cancel", id: l.id, why: "left" });
  assert.equal(socket().closedWith, 1000);
  assert.equal((await stop(l.id)).status, 409);
});

// ---------- The cap ----------
test("at the cap on its sound a listen stops by itself, with what it heard, and takes no more", async () => {
  setLiveTimingsForTests({ maxBytes: 3200 * 3 });
  const l = await start();
  const ev = events(l.id);
  await ev.until("start");
  const p = [piece(), piece(), piece(), piece()];
  for (let seq = 0; seq < 3; seq++) assert.equal((await send(l.id, seq, p[seq])).status, 200);
  assert.deepEqual(await ev.until("final"), { text: "The Quartermaster sent the Scout to the worktree.", ms: ev.got[ev.got.length - 1].data.ms });
  assert.equal((await send(l.id, 3, p[3])).status, 409);
  assert.ok(socket().sound.equals(Buffer.concat(p.slice(0, 3))), "no more than the cap went on");
  // The page's own stop, coming after, gets the same text.
  assert.deepEqual((await stop(l.id, 4)).json, { text: "The Quartermaster sent the Scout to the worktree." });
});

test("a piece that crosses the cap is cut at it", async () => {
  setLiveTimingsForTests({ maxBytes: 3200 + 1000 });
  const l = await start();
  await send(l.id, 0, piece(true, 0.2));
  await until(() => heardAll.some((r) => r.type === "final"));
  assert.equal(socket().sound.length, 4200);
});

test("a listen is ended a while after it started, whatever came", async () => {
  setLiveTimingsForTests({ maxMs: 80, quietMs: 10_000 });
  const l = await start();
  await send(l.id, 0, piece());
  await until(() => heardAll.some((r) => r.type === "final"));
  assert.equal((heardAll[heardAll.length - 1] as any).text, "The Quartermaster sent the Scout to the worktree.");
  assert.equal(socket().closedWith, 1000);
  assert.equal((await send(l.id, 1, piece())).status, 409);
});

test("only so many may listen at once, and one that's over makes room", async () => {
  const a = await start(), b = await start(), c = await start();
  const fourth = await call("/api/listen/live/start");
  assert.deepEqual([fourth.status, fourth.json.error], [429, "3 are listening at once already, which is the most. Stop one and try again."]);
  assert.equal(sockets.length, 3);
  await cancel(b.id);
  const d = await start();
  assert.ok(d.id);
  for (const l of [a, c, d]) await cancel(l.id);
});

// ---------- Nothing said ----------
test("nothing said: no sound, or sound never louder than a breath, is no text, and the provider isn't asked", async () => {
  const none = await start();
  assert.deepEqual(await stop(none.id, 0), { status: 200, json: { text: "" } });
  assert.equal(socket().got.some((m) => m.realtimeInput?.activityEnd), false);
  assert.equal(socket().closedWith, 1000);

  const quiet = await start();
  for (let seq = 0; seq < 3; seq++) await send(quiet.id, seq, piece(false));
  assert.deepEqual(await stop(quiet.id, 3), { status: 200, json: { text: "" } });
  assert.equal(socket().got.some((m) => m.realtimeInput?.activityEnd), false);
  assert.equal(levelOf(piece(false)), 0);
});

test("room noise with no words in it: the provider only says the sound ended, and that's no text", async () => {
  play.deaf = true;
  const l = await start();
  for (let seq = 0; seq < 3; seq++) await send(l.id, seq, piece());
  assert.deepEqual(await stop(l.id, 3), { status: 200, json: { text: "" } });
  assert.ok(socket().got.some((m) => m.realtimeInput?.activityEnd));
});

// ---------- When the provider is slow, or goes wrong ----------
test("the provider finishes without making its last words final: they get a moment, then they are the text", async () => {
  setLiveTimingsForTests({ lateFinalMs: 40 });
  play.noFinal = true;
  const l = await start();
  for (let seq = 0; seq < 3; seq++) await send(l.id, seq, piece());
  assert.deepEqual((await stop(l.id, 3)).json, { text: "The Quartermaster sent" });

  // And when the final words do come in that moment, they are.
  play = { says: "", byHand: true };
  const l2 = await start();
  await until(() => socket().got.length === 1);
  socket().say({ setupComplete: {} });
  await send(l2.id, 0, piece());
  socket().say({ serverContent: { interimInputTranscription: { text: "Send the scout" } } });
  const stopping = stop(l2.id, 1);
  await until(() => socket().got.some((m) => m.realtimeInput?.activityEnd));
  socket().say({ serverContent: { generationComplete: true } });
  await sleep(10);
  socket().say({ serverContent: { inputTranscription: { text: "Send the Scout." } } });
  assert.deepEqual((await stopping).json, { text: "Send the Scout." });
});

test("the provider says nothing after the stop: the words so far are the text, and with none it's a line", async () => {
  setLiveTimingsForTests({ finalWaitMs: 60 });
  play.silentAfterEnd = true;
  const l = await start();
  for (let seq = 0; seq < 2; seq++) await send(l.id, seq, piece());
  await until(() => heardAll.filter((r) => r.type === "words").length === 2);
  assert.deepEqual(await stop(l.id, 2), { status: 200, json: { text: "The Quartermaster" } });

  play = { says: "", silentAfterEnd: true, deaf: true };
  const l2 = await start();
  const ev = events(l2.id);
  await ev.until("start");
  await send(l2.id, 0, piece());
  const done = await stop(l2.id, 1);
  assert.deepEqual(done, { status: 502, json: { error: "Gemini didn't send the final text within 0 seconds. Try again." } });
  await ev.ended;
  assert.deepEqual(ev.got[ev.got.length - 1], { name: "failed", data: { error: done.json.error } });
  assert.equal(socket().closedWith, 1000);
});

test("what Gemini says went wrong comes back as one line: a key it refuses, a rate limit, a setup it won't take", async () => {
  useKeys({ gemini: "AIza-wrong-key-0000000000" });
  let l = await start();
  let ev = events(l.id);
  assert.deepEqual(await ev.until("failed"), { error: "Gemini didn't accept the outpost's key. Connect it again in Settings → Models." });
  await ev.ended;
  assert.deepEqual(ev.names(), ["start", "failed"]);
  // The person can put it right: a 400, as a clip's bad key is.
  assert.deepEqual(await stop(l.id), { status: 400, json: { error: "Gemini didn't accept the outpost's key. Connect it again in Settings → Models." } });
  assert.equal((await send(l.id, 0, piece())).status, 409);

  useKeys({ gemini: KEY });
  play.refuse = { code: 1011, reason: "Resource has been exhausted (e.g. check quota)." };
  l = await start();
  await until(() => heardAll.some((r) => r.type === "failed" && r.id === l.id));
  assert.deepEqual(await stop(l.id), { status: 502, json: { error: "Gemini says you've hit its rate limit for live words. Wait a minute and try again, or use a billed Google Cloud project." } });

  play.refuse = { code: 1007, reason: "word_timestamp is not supported in BidiGenerateContent" };
  l = await start();
  await until(() => heardAll.some((r) => r.type === "failed" && r.id === l.id));
  assert.deepEqual(await stop(l.id), { status: 400, json: { error: "Gemini turned the live listen down: word_timestamp is not supported in BidiGenerateContent." } });
  // None of the lines has the key in it.
  assert.ok(heardAll.every((r) => !JSON.stringify(r).includes(KEY)));
});

test("Gemini can't be reached, or drops the line mid-sentence or after the stop: a passing failure, said plainly", async () => {
  play.unreachable = true;
  let l = await start();
  let ev = events(l.id);
  assert.deepEqual(await ev.until("failed"), { error: "Couldn't reach Gemini. Check the connection and try again." });
  assert.equal((await stop(l.id)).status, 502);

  play = { says: "Hello there" };
  l = await start();
  ev = events(l.id);
  await send(l.id, 0, piece());
  await ev.until("words");
  socket().drop(1006, "");
  assert.deepEqual(await ev.until("failed"), { error: "Gemini closed the connection before it had finished. Try again." });
  assert.equal((await send(l.id, 1, piece())).status, 409);

  play = { says: "Hello there", dropAfterEnd: true };
  l = await start();
  await send(l.id, 0, piece());
  assert.deepEqual(await stop(l.id, 1), { status: 502, json: { error: "Gemini closed the connection before it had finished. Try again." } });
});

test("Gemini opens the line and never says it's ready: the sound that waited is let go and the listen fails", async () => {
  setLiveTimingsForTests({ readyWaitMs: 60 });
  play.neverReady = true;
  const l = await start();
  const ev = events(l.id);
  await send(l.id, 0, piece());
  assert.deepEqual(await ev.until("failed"), { error: "Couldn't reach Gemini. Check the connection and try again." });
  assert.equal(socket().pieces.length, 0);
  assert.equal(socket().closedWith, 1000);
  assert.equal((await stop(l.id)).status, 502);
});

// ---------- For the rest of the server ----------
test("a listen with no page: the server starts one, gives it sound and gets the text, and anyone may hear its reports", async () => {
  const heard: ListenReport[] = [];
  const off = onListening((r) => heard.push(r));
  const l = startListening();
  assert.deepEqual(heard, [{ type: "start", id: l.id, provider: "gemini", providerName: "Gemini", maxSeconds: 300 }]);
  l.sound(piece());
  l.sound(piece());
  await until(() => heard.filter((r) => r.type === "words").length === 2);
  assert.deepEqual(await l.stop(), { text: "The Quartermaster sent the Scout to the worktree." });
  assert.deepEqual(heard.map((r) => r.type), ["start", "level", "level", "words", "words", "words", "final"]);
  assert.deepEqual(heard.filter((r) => r.type === "words").map((r) => (r as any).text), ["The", "The Quartermaster", "The Quartermaster sent the Scout to the worktree."]);
  // One that stops hearing hears no more; a listener that throws doesn't break the listen.
  off();
  onListening(() => { throw new Error("mine"); });
  const l2 = startListening();
  l2.sound(piece());
  l2.cancel();
  await assert.rejects(l2.stop(), /cancelled/);
  assert.equal(heard.length, 7);
  assert.deepEqual(heardAll.filter((r) => r.id === l2.id).map((r) => r.type), ["start", "level", "cancel"]);
});

test("a listen that's over is remembered a while, for a stop or a stream that comes late, then forgotten", async () => {
  setLiveTimingsForTests({ forgetMs: 60 });
  const l = await start();
  await send(l.id, 0, piece());
  await stop(l.id, 1);
  assert.equal((await stop(l.id)).status, 200);
  await sleep(120);
  assert.equal((await stop(l.id)).status, 404);
  assert.equal((await fetch(`${base}/api/listen/live/events?id=${l.id}&t=${TOKEN}`)).status, 404);
});

test("nothing of the sound or the words is left on disk, heard, cancelled or failed", async () => {
  const before = files();
  const sounds: Buffer[] = [];
  const run = async (end: "stop" | "cancel" | "leave") => {
    const l = await start();
    const ev = events(l.id);
    await ev.until("start");
    for (let seq = 0; seq < 3; seq++) { sounds.push(piece()); await send(l.id, seq, sounds[sounds.length - 1]); }
    if (end === "stop") await stop(l.id, 3);
    else if (end === "cancel") await cancel(l.id);
    else ev.leave();
    await until(() => heardAll.some((r) => r.id === l.id && (r.type === "final" || r.type === "cancel" || r.type === "failed")));
  };
  await run("stop");
  await run("cancel");
  await run("leave");
  play.dropAfterEnd = true;
  await run("stop");
  const now = files();
  assert.deepEqual([...now.keys()].sort(), [...before.keys()].sort());
  for (const [at, held] of now) {
    for (const s of sounds) assert.ok(!held.includes(s.subarray(0, 600).toString("latin1")) && !held.includes(s.toString("base64").slice(0, 300)), `${at} holds part of the sound`);
    assert.ok(!held.includes("Quartermaster sent"), `${at} holds the words`);
  }
});

test("a live listen for Velocity ({ velocity: true }) is sent its wider list, the pack's names in it; a plain one what it was before", async () => {
  crew.setPack("winter");
  try {
    const vocabulary = async (body: unknown) => {
      const got = await call("/api/listen/live/start", body);
      assert.equal(got.status, 200);
      await until(() => socket()?.got.length > 0);
      const words = socket().got[0].setup.inputAudioTranscription.customVocabulary as string[];
      await cancel(got.json.id);
      return words;
    };
    const v = wordsFor({ velocity: true });
    assert.ok(v.includes("Elf") && v.includes("Velocity") && v.includes("standup"));
    assert.deepEqual(await vocabulary({ velocity: true }), v);
    assert.deepEqual(await vocabulary({}), OUR_WORDS);
    assert.deepEqual(await vocabulary({ velocity: "yes" }), OUR_WORDS); // only true asks for Velocity's
  } finally { crew.setPack("guild"); }
});
