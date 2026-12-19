// The ear (listen.service.ts), and its two routes: a clip gives its words, no key is not ready,
// what Gemini says went wrong is passed on plainly, a clip too big is refused, and nothing of a
// clip is left anywhere on disk. A stand-in plays Gemini; the routes are mounted in a server here.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";
import { holdPort } from "../../../tests/helpers/port.ts";

const camp = enterSandbox("listen");
// The outpost's own port, held until the server below takes it over: requests for any other are turned away.
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);

const GOOD = "AIza-good-key-1234567890";
// What the stand-in is to answer next: words, Google's error, or nothing at all (to time out).
let answer: { status: number; body: unknown } | "hang" = { status: 200, body: {} };
const seen: { path: string; key: string; body: any }[] = [];
const google = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    seen.push({ path: req.url ?? "", key: String(req.headers["x-goog-api-key"] ?? ""), body: raw ? JSON.parse(raw) : undefined });
    if (answer === "hang") return;
    if (seen.at(-1)!.key !== GOOD) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify([{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }]));
    }
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(JSON.stringify(answer.body));
  });
});
process.env.GEMINI_SPEECH_BASE_URL = await listenLocally(google);
delete process.env.GEMINI_API_KEY;

const { hear, listenState, setListenTimeoutForTests, CLIP_MAX, OUR_WORDS } = await import("./listen.service.ts");
const { PROVIDERS_PATH } = await import("../../providers/providers.provider.ts");
const { writeJsonAtomic } = await import("../../utils/atomic.ts");
const { listener } = await import("../../routes/router.ts");
const { listenRoutes } = await import("../../routes/listen.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");

const server = http.createServer(listener(listenRoutes));
server.keepAliveTimeout = 0;
await new Promise<void>((ok) => server.listen(held.server, ok));
const base = `http://127.0.0.1:${held.port}`;
after(() => { google.closeAllConnections(); google.close(); server.close(); });

const words = (...texts: string[]) => ({ status: 200, body: { candidates: [{ content: { role: "model", parts: texts.map((text) => ({ text, audioTranscription: { text } })) }, finishReason: "STOP", index: 0 }] } });
beforeEach(() => { seen.length = 0; answer = words("The Quartermaster sent the Scout."); setListenTimeoutForTests(null); });

// A WAV clip, 16 kHz mono 16-bit, of the given length: a tone (something said) or silence.
function wav(seconds: number, loud = true): Buffer {
  const n = Math.round(seconds * 16000) * 2;
  const b = Buffer.alloc(44 + n);
  b.write("RIFF", 0, "latin1"); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8, "latin1");
  b.write("fmt ", 12, "latin1"); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1"); b.writeUInt32LE(n, 40);
  if (loud) for (let i = 0; i < n / 2; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 8)), 44 + i * 2);
  return b;
}
const useKey = (key: string | null) => writeJsonAtomic(PROVIDERS_PATH, key ? { gemini: { key, connected: new Date().toISOString() } } : {}, { mode: 0o600 });
const post = (body: Buffer, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/listen/clip`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "audio/wav", ...headers }, body: new Uint8Array(body) });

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

test("no Gemini key: not ready, with one line saying why, and a clip says the same", async () => {
  useKey(null);
  const state = listenState();
  assert.deepEqual(state, { ready: false, engine: "provider", provider: "gemini", providerName: "Gemini", reason: "Connect a Gemini key in Settings → Models to dictate." });
  await assert.rejects(hear(wav(1)), /Connect a Gemini key/);
  assert.equal(seen.length, 0);
  const res = await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } });
  assert.deepEqual(await res.json(), state);
});

test("a clip gives its words, sent to Gemini Transcribe in English with the outpost's key", async () => {
  useKey(GOOD);
  assert.deepEqual(listenState(), { ready: true, engine: "provider", provider: "gemini", providerName: "Gemini" });
  const clip = wav(1.5);
  const res = await post(clip);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "The Quartermaster sent the Scout." });
  const asked = seen.at(-1)!;
  assert.equal(asked.path, "/v1beta/models/gemini-transcribe-1:generateContent");
  assert.equal(asked.key, GOOD);
  assert.deepEqual(asked.body.contents, [{ parts: [{ inline_data: { mime_type: "audio/wav", data: clip.toString("base64") } }] }]);
  assert.deepEqual(asked.body.generationConfig, { audioTranscriptionConfig: { languageCodes: ["en-US"], customVocabulary: OUR_WORDS } });
  assert.ok(OUR_WORDS.includes("Quartermaster") && OUR_WORDS.includes("worktree"));

  // Words over several parts are one line.
  answer = words("Read the ", " worktree.  ");
  assert.deepEqual(await hear(wav(1)), { text: "Read the worktree." });
});

test("a key set where the camp starts is used too", async () => {
  useKey(null);
  process.env.GEMINI_API_KEY = GOOD;
  try {
    assert.equal(listenState().ready, true);
    assert.equal((await hear(wav(1))).text, "The Quartermaster sent the Scout.");
  } finally { delete process.env.GEMINI_API_KEY; }
});

test("an empty or silent clip is no words, not an error, and isn't sent", async () => {
  useKey(GOOD);
  for (const clip of [Buffer.alloc(0), wav(0), wav(0.05), wav(2, false)]) {
    const res = await post(clip);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { text: "" });
  }
  assert.equal(seen.length, 0);
  // Gemini's answer to a clip it hears nothing in has a candidate with no parts: no words either.
  answer = { status: 200, body: { candidates: [{ finishReason: "STOP", index: 0 }] } };
  assert.deepEqual(await hear(wav(1)), { text: "" });
});

test("a clip too big is refused before it's read or sent", async () => {
  useKey(GOOD);
  const res = await post(Buffer.concat([wav(1), Buffer.alloc(CLIP_MAX)]));
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /too long to send/);
  await assert.rejects(hear(Buffer.alloc(CLIP_MAX + 1)), /too long to send/);
  assert.equal(seen.length, 0);
});

test("what isn't a WAV clip is turned down plainly", async () => {
  useKey(GOOD);
  const res = await post(Buffer.from("this is not sound at all"));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "That isn't a WAV clip." });
  assert.equal(seen.length, 0);
});

test("what Gemini says went wrong is passed on in words a person can read", async () => {
  useKey("AIza-wrong-key-1234567890");
  let res = await post(wav(1));
  assert.equal(res.status, 400); // never Google's own status: a 401 would read as the outpost's key refused
  assert.match((await res.json()).error, /didn't accept the outpost's key\. Connect it again in Settings → Models/);

  useKey(GOOD);
  answer = { status: 429, body: { error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED" } } };
  res = await post(wav(1));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /rate limit: Resource has been exhausted/);

  answer = { status: 400, body: { error: { code: 400, message: "Unsupported audio format.", status: "INVALID_ARGUMENT" } } };
  res = await post(wav(1));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "Gemini couldn't hear that clip: Unsupported audio format.");

  answer = { status: 503, body: "overloaded" };
  res = await post(wav(1));
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "Gemini couldn't hear that clip (it answered 503).");
});

test("a Gemini that doesn't answer is given up on, and says so", async () => {
  useKey(GOOD);
  setListenTimeoutForTests(200);
  answer = "hang";
  const res = await post(wav(1));
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /didn't answer within/);
});

test("the routes are behind the outpost's key", async () => {
  assert.equal((await fetch(`${base}/api/listen/state`)).status, 401);
  assert.equal((await fetch(`${base}/api/listen/clip`, { method: "POST", body: new Uint8Array(wav(1)) })).status, 401);
});

test("nothing of a clip is left on disk, kept or failed", async () => {
  useKey(GOOD);
  const before = files();
  const clip = wav(1);
  await post(clip);
  answer = { status: 500, body: { error: { message: "Internal error." } } };
  await post(clip);
  answer = "hang";
  setListenTimeoutForTests(100);
  await post(clip);
  const after = files();
  assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort());
  const sound = clip.subarray(44, 1044).toString("latin1");
  const b64 = clip.toString("base64").slice(100, 400);
  for (const [at, held] of after) assert.ok(!held.includes(sound) && !held.includes(b64), `${at} holds part of a clip`);
});
