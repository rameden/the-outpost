// Reading aloud (voice.service.ts): connecting ElevenLabs with a key, what's kept and what's shown,
// choosing a voice, and speech that's asked for once and kept. A stand-in plays ElevenLabs.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("voice");

const GOOD = "sk_good-key-123456";
const SPEAK_ONLY = "sk_speak-only-123456"; // may speak, may not list voices
const seen: { path: string; key: string; body: any }[] = [];
let speakStatus: { status: number; detail: object } | null = null;
let timedStatus: { status: number; detail: object } | null = null;   // what asking for timings is answered, when it isn't the speech
let alignment: { characters: string[] } | null | undefined;           // null: no timings in the answer; characters: other than the text's own
let noSound = false;                                                 // asking for timings is answered with no sound in it
const eleven = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const key = String(req.headers["xi-api-key"] ?? "");
    seen.push({ path: req.url ?? "", key, body: raw ? JSON.parse(raw) : undefined });
    const json = (status: number, body: object) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (key !== GOOD && key !== SPEAK_ONLY) return json(401, { detail: { status: "invalid_api_key", message: "Invalid API key" } });
    if (req.url === "/v1/voices") {
      if (key === SPEAK_ONLY) return json(401, { detail: { status: "missing_permissions", message: "The API key you used is missing the permission voices_read" } });
      return json(200, { voices: [
        { voice_id: "zzzzClone0000000000001", name: "Ryley", category: "cloned", labels: { accent: "Australian" } },
        { voice_id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", category: "premade", labels: { accent: "American", description: "calm" } },
      ] });
    }
    if (req.url?.includes("/with-timestamps")) {
      if (timedStatus) return json(timedStatus.status, { detail: timedStatus.detail });
      if (speakStatus) return json(speakStatus.status, { detail: speakStatus.detail });
      const text: string = JSON.parse(raw).text, characters = alignment?.characters ?? [...text];
      return json(200, { audio_base64: noSound ? "" : Buffer.from(`mp3:${text}`).toString("base64"), alignment: alignment === null ? null : { characters, character_start_times_seconds: characters.map((_, i) => i * 0.05), character_end_times_seconds: characters.map((_, i) => (i + 1) * 0.05) }, normalized_alignment: null });
    }
    if (req.url?.startsWith("/v1/text-to-speech/")) {
      if (speakStatus) return json(speakStatus.status, { detail: speakStatus.detail });
      res.writeHead(200, { "content-type": "audio/mpeg" });
      return res.end(Buffer.from(`mp3:${JSON.parse(raw).text}`));
    }
    json(404, { detail: "Not found" });
  });
});
process.env.ELEVENLABS_BASE_URL = await listenLocally(eleven);
delete process.env.ELEVENLABS_API_KEY;
after(() => eleven.close());

const { connectVoice, disconnectVoice, listVoices, setVoice, speak, voiceState, LIBRARY_VOICES, VOICE_CACHE, SPEAK_MAX } = await import("./voice.service.ts");
const { PROVIDERS_PATH } = await import("../../providers/providers.provider.ts");

beforeEach(() => { seen.length = 0; speakStatus = null; timedStatus = null; alignment = undefined; noSound = false; });

test("a key is kept only once ElevenLabs accepts it, and the page never gets it", async () => {
  assert.equal(voiceState().connected, false);
  await assert.rejects(connectVoice("short"), /doesn't look like an API key/);
  await assert.rejects(connectVoice("sk_wrong-key-123456"), /didn't accept that key/);
  assert.equal(existsSync(PROVIDERS_PATH), false);

  const state = await connectVoice(`  ${GOOD}  `);
  assert.equal(state.connected, true);
  assert.equal(state.from, "camp");
  assert.equal(JSON.stringify(state).includes(GOOD), false);
  assert.equal(JSON.parse(readFileSync(PROVIDERS_PATH, "utf8")).elevenlabs.key, GOOD);
  assert.equal(statSync(PROVIDERS_PATH).mode & 0o777, 0o600);
});

test("your account's voices are listed by name, clones marked", async () => {
  const { voices, limited } = await listVoices();
  assert.equal(limited, false);
  assert.deepEqual(voices.map((v) => v.name), ["Rachel", "Ryley"]);
  assert.match(voices[1].about, /your clone/);
});

test("the voice and model that read can be changed, and a made-up model can't", () => {
  const s = setVoice({ voice: "zzzzClone0000000000001", voiceName: "Ryley", model: "eleven_flash_v2_5" });
  assert.deepEqual([s.voice, s.voiceName, s.model], ["zzzzClone0000000000001", "Ryley", "eleven_flash_v2_5"]);
  assert.throws(() => setVoice({ model: "eleven_made_up" }), /Unknown voice model/);
  assert.throws(() => setVoice({ voice: "../../etc" }), /voice ID/);
  assert.equal(voiceState().voice, "zzzzClone0000000000001");
});

test("speech is asked for once and kept: the same text again doesn't reach ElevenLabs", async () => {
  const first = await speak("Went well:   the tests passed.");
  assert.equal(first.cached, false);
  assert.equal(first.audio.toString(), "mp3:Went well: the tests passed.");
  const asked = seen.at(-1)!;
  assert.equal(asked.path, "/v1/text-to-speech/zzzzClone0000000000001?output_format=mp3_44100_128");
  assert.deepEqual(asked.body, { text: "Went well: the tests passed.", model_id: "eleven_flash_v2_5" });
  assert.equal(asked.key, GOOD);

  seen.length = 0;
  const again = await speak("Went well: the tests passed.");
  assert.equal(again.cached, true);
  assert.equal(again.audio.toString(), first.audio.toString());
  assert.equal(seen.length, 0);
  assert.equal(readdirSync(VOICE_CACHE).length, 1);

  // Another voice is another piece of speech.
  setVoice({ voice: LIBRARY_VOICES[0].id });
  assert.equal((await speak("Went well: the tests passed.")).cached, false);
});

test("nothing, and too much, are refused before ElevenLabs is asked", async () => {
  await assert.rejects(speak("   "), /nothing to read/);
  await assert.rejects(speak("a".repeat(SPEAK_MAX + 1)), /too long/);
  await assert.rejects(speak(undefined), /nothing to read/);
  assert.equal(seen.length, 0);
});

test("what ElevenLabs says went wrong is passed on plainly, and nothing is kept", async () => {
  const before = readdirSync(VOICE_CACHE).length;
  speakStatus = { status: 401, detail: { status: "quota_exceeded", message: "You have 0 credits remaining" } };
  await assert.rejects(speak("Out of characters."), /no characters left/);
  speakStatus = { status: 400, detail: { status: "voice_not_found", message: "A voice with that ID was not found." } };
  await assert.rejects(speak("No such voice."), /was not found/);
  assert.equal(readdirSync(VOICE_CACHE).length, before);
});

test("speech asked for with its timings is kept with them, and heard again without asking", async () => {
  const text = "The function shelf lays out the badges.";
  const first = await speak(text, { timed: true });
  assert.equal(seen.at(-1)!.path, `/v1/text-to-speech/${LIBRARY_VOICES[0].id}/with-timestamps?output_format=mp3_44100_128`);
  assert.deepEqual(seen.at(-1)!.body, { text, model_id: "eleven_flash_v2_5" });
  assert.equal(first.audio.toString(), `mp3:${text}`);
  assert.equal(first.starts?.length, text.length); // one for each character of the text
  assert.deepEqual(first.starts!.slice(0, 3), [0, 0.05, 0.1]);

  seen.length = 0;
  const again = await speak(text, { timed: true });
  assert.deepEqual([again.cached, again.starts, seen.length], [true, first.starts, 0]);
  // The same speech without its timings is the same file: it isn't asked for twice.
  const plain = await speak(text);
  assert.deepEqual([plain.cached, plain.starts, seen.length], [true, null, 0]);
});

test("speech kept without timings is answered without them: the same words aren't paid for twice", async () => {
  await speak("Read the plain way first.");
  seen.length = 0;
  const timed = await speak("Read the plain way first.", { timed: true });
  assert.deepEqual([timed.cached, timed.starts, seen.length], [true, null, 0]);
});

test("where timings can't be had, the speech is fetched the plain way and says it has none", async () => {
  // A key that may speak but not this way.
  timedStatus = { status: 401, detail: { status: "missing_permissions", message: "The API key you used is missing the permission" } };
  const a = await speak("No permission for timings.", { timed: true });
  assert.deepEqual([a.audio.toString(), a.starts, a.cached], ["mp3:No permission for timings.", null, false]);
  assert.deepEqual(seen.map((x) => x.path.includes("with-timestamps")), [true, false]);
  // An answer whose timings are missing, or are for other text than was sent.
  timedStatus = null; alignment = null;
  assert.equal((await speak("No alignment in the answer.", { timed: true })).starts, null);
  alignment = { characters: [..."Something else."] };
  assert.equal((await speak("Not the text that was sent.", { timed: true })).starts, null);
  // And the kept speech has no timings beside it to mislead a later read.
  assert.equal(readdirSync(VOICE_CACHE).filter((f) => f.endsWith(".json")).length, 1);
});

test("asked for with timings, what went wrong is still said plainly and nothing is kept", async () => {
  const before = readdirSync(VOICE_CACHE).length;
  timedStatus = { status: 401, detail: { status: "quota_exceeded", message: "You have 0 credits remaining" } };
  await assert.rejects(speak("Out of characters, timed.", { timed: true }), /no characters left/);
  timedStatus = { status: 401, detail: { status: "invalid_api_key", message: "Invalid API key" } };
  await assert.rejects(speak("A rejected key, timed.", { timed: true }), /rejected the key/);
  timedStatus = { status: 503, detail: { status: "busy", message: "The system is busy." } };
  await assert.rejects(speak("A busy ElevenLabs, timed.", { timed: true }), (e: any) => e.passing === true && /busy/.test(e.message));
  assert.equal(seen.every((x) => x.path.includes("with-timestamps")), true); // the plain way isn't tried after those
  // Something else it won't do this way is tried the plain way, which says what's wrong.
  timedStatus = speakStatus = { status: 400, detail: { status: "voice_not_found", message: "A voice with that ID was not found." } };
  await assert.rejects(speak("No such voice, timed.", { timed: true }), /was not found/);
  assert.equal(readdirSync(VOICE_CACHE).length, before);
});

test("an answer with no sound in it is said, and the plain way isn't asked after it", async () => {
  noSound = true;
  await assert.rejects(speak("Timed, and silent.", { timed: true }), (e: any) => e.passing === true && /no sound/.test(e.message));
  assert.deepEqual(seen.map((x) => x.path.includes("with-timestamps")), [true]);
});

test("the same words asked for twice at once reach ElevenLabs once", async () => {
  const text = "Play, paused and pressed again.";
  const [a, b, plain] = await Promise.all([speak(text, { timed: true }), speak(text, { timed: true }), speak(text)]);
  assert.equal(seen.length, 1);
  assert.deepEqual([a.audio.toString(), b.audio.toString(), plain.audio.toString()], Array(3).fill(`mp3:${text}`));
  assert.deepEqual([b.starts, plain.starts], [a.starts, null]);
  // And one that failed isn't held on to: asked again, it's asked again.
  timedStatus = { status: 503, detail: { status: "busy", message: "The system is busy." } };
  await assert.rejects(speak("Busy, then not.", { timed: true }), /busy/);
  timedStatus = null;
  assert.equal((await speak("Busy, then not.", { timed: true })).cached, false);
});

test("old speech cleared from the folder takes its timings with it", async () => {
  const old = new Date(Date.now() - 86_400_000);
  for (let i = 0; i < 400; i++) { const f = join(VOICE_CACHE, `old-${i}.mp3`); writeFileSync(f, "mp3"); utimesSync(f, old, old); }
  writeFileSync(join(VOICE_CACHE, "old-0.json"), JSON.stringify({ starts: [0, 0.1, 0.2] }));
  await speak("One more than the folder keeps.", { timed: true });
  const left = readdirSync(VOICE_CACHE);
  assert.equal(left.filter((f) => f.endsWith(".mp3")).length, 400);
  assert.equal(left.some((f) => f.startsWith("old-0.")), false);
  assert.equal(left.some((f) => f.endsWith(".json") && !f.startsWith("old-")), true); // newer speech keeps its own
});

test("a key that may speak but not list voices is accepted, and offers the library voices", async () => {
  disconnectVoice();
  assert.equal(voiceState().connected, false);
  await assert.rejects(speak("Hello."), /Connect ElevenLabs first/);

  assert.equal((await connectVoice(SPEAK_ONLY)).connected, true);
  const { voices, limited } = await listVoices();
  assert.equal(limited, true);
  assert.deepEqual(voices, LIBRARY_VOICES);
  assert.equal((await speak("Hello there.")).audio.toString(), "mp3:Hello there.");
});

test("a key set where the camp starts is used, and says so", () => {
  disconnectVoice();
  process.env.ELEVENLABS_API_KEY = GOOD;
  try { assert.deepEqual([voiceState().connected, voiceState().from], [true, "env"]); }
  finally { delete process.env.ELEVENLABS_API_KEY; }
});
