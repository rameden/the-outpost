// The ear (listen.service.ts), and its routes: a clip gives its words through whichever of
// Gemini, ElevenLabs and OpenAI is chosen, the choice is kept, one with no key is not ready (and
// the ear doesn't move to another), what each provider says went wrong is passed on plainly, a
// clip too big is refused, and nothing of a clip is left anywhere on disk. One stand-in plays all
// three providers; the routes are mounted in a server here.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";
import { holdPort } from "../../../tests/helpers/port.ts";

const camp = enterSandbox("listen");
// The outpost's own port, held until the server below takes it over: requests for any other are turned away.
const held = await holdPort();
process.env.CAMP_PORT = String(held.port);

const GOOD = { gemini: "AIza-good-key-1234567890", elevenlabs: "sk_good_eleven_key_1234567890", openai: "sk-good-openai-key-1234567890" };
type Who = keyof typeof GOOD;
// What the stand-in is to answer next: words, the provider's error, or nothing at all (to time out).
let answer: { status: number; body: unknown } | "hang" = { status: 200, body: {} };
// What each call brought: which provider, the key, and the body (JSON, or a form's fields).
const seen: { who: Who; path: string; key: string; body: any; form?: FormData }[] = [];
// Each provider's answer to a key it doesn't know, as each gives it.
const BAD_KEY: Record<Who, { status: number; body: unknown }> = {
  gemini: { status: 400, body: [{ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }] },
  elevenlabs: { status: 401, body: { detail: { type: "authentication_error", code: "invalid_api_key", message: "Invalid API key", status: "invalid_api_key" } } },
  openai: { status: 401, body: { error: { message: "Incorrect API key provided: sk-wro***.", type: "invalid_request_error", code: "invalid_api_key" } } },
};
const provider = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const raw = Buffer.concat(chunks);
    const path = req.url ?? "";
    const who: Who = path.startsWith("/v1beta/") ? "gemini" : path === "/v1/speech-to-text" ? "elevenlabs" : "openai";
    const key = String(who === "gemini" ? req.headers["x-goog-api-key"] : who === "elevenlabs" ? req.headers["xi-api-key"] : String(req.headers.authorization ?? "").replace(/^Bearer /, ""));
    const type = String(req.headers["content-type"] ?? "");
    const form = type.startsWith("multipart/") ? await new Request("http://x/", { method: "POST", headers: { "content-type": type }, body: raw }).formData() : undefined;
    seen.push({ who, path, key, body: form ? undefined : raw.length ? JSON.parse(raw.toString()) : undefined, form });
    if (answer === "hang") return;
    const a = key !== GOOD[who] ? BAD_KEY[who] : answer;
    res.writeHead(a.status, { "content-type": "application/json" });
    res.end(JSON.stringify(a.body));
  });
});
const standIn = await listenLocally(provider);
process.env.GEMINI_SPEECH_BASE_URL = standIn;
process.env.ELEVENLABS_BASE_URL = standIn;
process.env.PROVIDER_BASE_URL_OPENAI = `${standIn}/v1`;
for (const k of ["GEMINI_API_KEY", "OPENAI_API_KEY", "ELEVENLABS_API_KEY"]) delete process.env[k];

const { hear, listenState, chooseListener, setListenTimeoutForTests, wordsFor, CLIP_MAX, OUR_WORDS, VELOCITY_WORDS, LISTEN_PATH } = await import("./listen.service.ts");
const crew = await import("../crew/crew.service.ts");
const { PROVIDERS_PATH } = await import("../../providers/providers.provider.ts");
const { writeJsonAtomic, unreadFiles } = await import("../../utils/atomic.ts");
const { listener } = await import("../../routes/router.ts");
const { listenRoutes } = await import("../../routes/listen.routes.ts");
const { TOKEN } = await import("../outposts/key.service.ts");

const server = http.createServer(listener(listenRoutes));
server.keepAliveTimeout = 0;
await new Promise<void>((ok) => server.listen(held.server, ok));
const base = `http://127.0.0.1:${held.port}`;
after(() => { provider.closeAllConnections(); provider.close(); server.close(); });

// Words as Gemini gives them, and as ElevenLabs and OpenAI do.
const words = (...texts: string[]) => ({ status: 200, body: { candidates: [{ content: { role: "model", parts: texts.map((text) => ({ text, audioTranscription: { text } })) }, finishReason: "STOP", index: 0 }] } });
const scribed = (text: string) => ({ status: 200, body: { language_code: "en", language_probability: 0.99, text, words: [] } });
const transcribed = (text: string) => ({ status: 200, body: { text, languages: [{ code: "en" }], usage: { type: "duration", seconds: 2 } } });
beforeEach(() => { seen.length = 0; answer = words("The Quartermaster sent the Scout."); setListenTimeoutForTests(null); rmSync(LISTEN_PATH, { force: true }); });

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
// The keys the outpost holds, in camp/providers.json: Gemini's and OpenAI's for chat, ElevenLabs' for reading aloud.
const useKeys = (keys: Partial<Record<Who, string>>) =>
  writeJsonAtomic(PROVIDERS_PATH, Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, { key, connected: new Date().toISOString() }])), { mode: 0o600 });
const useKey = (key: string | null) => useKeys(key ? { gemini: key } : {});
const ALL = { gemini: GOOD.gemini, elevenlabs: GOOD.elevenlabs, openai: GOOD.openai };
const WHERE = {
  gemini: "Your voice goes to Google. On a billed Google Cloud project Google doesn't use it to improve its products; on the free tier it does, and people at Google may review it.",
  elevenlabs: "Your voice goes to ElevenLabs, which keeps the audio and its text by default and may use them to improve its models unless you turn that off under Data use in your ElevenLabs account.",
  openai: "Your voice goes to OpenAI, which says it doesn't train its models on what's sent through its API unless you opt in.",
};
const NO_KEY = {
  gemini: "Connect a Gemini key in Settings → Models to dictate with Gemini.",
  elevenlabs: "Connect an ElevenLabs key in Settings → Voice to dictate with ElevenLabs.",
  openai: "Connect an OpenAI key in Settings → Models to dictate with OpenAI.",
};
const set = (body: unknown) => fetch(`${base}/api/listen/set`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (body: Buffer, headers: Record<string, string> = {}, query = "") =>
  fetch(`${base}/api/listen/clip${query}`, { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "audio/wav", ...headers }, body: new Uint8Array(body) });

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

// The state without the on-machine engine's part (listenmachine.service.test.ts has that): here, in a
// test run with no stand-in, the machine is never there to be had.
const providersPart = (s: ReturnType<typeof listenState>) => {
  const { machine, ...rest } = s;
  assert.equal(machine.state, "unavailable");
  return rest;
};
const row = (id: Who, name: string, ready: boolean) => ({ id, name, ready, ...(ready ? {} : { reason: NO_KEY[id] }), where: WHERE[id] });

test("no Gemini key: not ready, with one line saying why, and a clip says the same", async () => {
  useKey(null);
  const state = listenState();
  assert.deepEqual(providersPart(state), {
    ready: false, engine: "provider", provider: "gemini", providerName: "Gemini", reason: NO_KEY.gemini, where: WHERE.gemini,
    providers: [row("gemini", "Gemini", false), row("elevenlabs", "ElevenLabs", false), row("openai", "OpenAI", false)],
  });
  await assert.rejects(hear(wav(1)), /Connect a Gemini key/);
  assert.equal(seen.length, 0);
  const res = await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } });
  // (live: whether words come as you speak, which the route adds: listenlive.service.test.ts.)
  assert.deepEqual(await res.json(), { ...state, live: false });
});

test("the state lists all three, in order, each ready only with its key", async () => {
  useKeys({ elevenlabs: GOOD.elevenlabs });
  assert.deepEqual(listenState().providers, [row("gemini", "Gemini", false), row("elevenlabs", "ElevenLabs", true), row("openai", "OpenAI", false)]);
  useKeys({ gemini: GOOD.gemini, openai: GOOD.openai });
  assert.deepEqual(listenState().providers, [row("gemini", "Gemini", true), row("elevenlabs", "ElevenLabs", false), row("openai", "OpenAI", true)]);
  // The ElevenLabs key set where the camp starts counts, as it does for reading aloud.
  process.env.ELEVENLABS_API_KEY = GOOD.elevenlabs;
  try { assert.equal(listenState().providers[1].ready, true); } finally { delete process.env.ELEVENLABS_API_KEY; }
  // No key is ever in it.
  useKeys(ALL);
  const said = JSON.stringify(listenState());
  for (const key of Object.values(GOOD)) assert.ok(!said.includes(key));
});

test("a clip gives its words, sent to Gemini Transcribe in English with the outpost's key", async () => {
  useKey(GOOD.gemini);
  const { providers: _, ...state } = providersPart(listenState());
  assert.deepEqual(state, { ready: true, engine: "provider", provider: "gemini", providerName: "Gemini", where: WHERE.gemini });
  const clip = wav(1.5);
  const res = await post(clip);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "The Quartermaster sent the Scout." });
  const asked = seen.at(-1)!;
  assert.equal(asked.path, "/v1beta/models/gemini-transcribe-1:generateContent");
  assert.equal(asked.key, GOOD.gemini);
  assert.deepEqual(asked.body.contents, [{ parts: [{ inline_data: { mime_type: "audio/wav", data: clip.toString("base64") } }] }]);
  assert.deepEqual(asked.body.generationConfig, { audioTranscriptionConfig: { languageCodes: ["en-US"], customVocabulary: OUR_WORDS } });
  assert.ok(OUR_WORDS.includes("Quartermaster") && OUR_WORDS.includes("worktree"));

  // Words over several parts are one line.
  answer = words("Read the ", " worktree.  ");
  assert.deepEqual(await hear(wav(1)), { text: "Read the worktree." });
});

// The clip a form carried, as bytes.
const fileIn = async (form: FormData, name = "file") => Buffer.from(await (form.get(name) as File).arrayBuffer());

test("chosen, ElevenLabs hears a clip with Scribe v3, in English, with Outpost's words as key terms", async () => {
  useKeys(ALL);
  chooseListener("elevenlabs");
  const { providers: _, ...state } = providersPart(listenState());
  assert.deepEqual(state, { ready: true, engine: "provider", provider: "elevenlabs", providerName: "ElevenLabs", where: WHERE.elevenlabs });
  answer = scribed("  Ask the Warden to check the worktree. ");
  const clip = wav(1.2);
  const res = await post(clip);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "Ask the Warden to check the worktree." });
  const asked = seen.at(-1)!;
  assert.equal(asked.who, "elevenlabs");
  assert.equal(asked.key, GOOD.elevenlabs);
  const form = asked.form!;
  assert.equal(form.get("model_id"), "scribe_v3");
  assert.equal(form.get("language_code"), "en");
  assert.equal(form.get("tag_audio_events"), "false");
  assert.deepEqual(form.getAll("keyterms"), OUR_WORDS);
  assert.ok((await fileIn(form)).equals(clip));
  assert.equal(seen.filter((x) => x.who !== "elevenlabs").length, 0);
});

test("chosen, OpenAI hears a clip with gpt-transcribe, in English, with Outpost's words as keywords", async () => {
  useKeys(ALL);
  chooseListener("openai");
  assert.equal(listenState().provider, "openai");
  answer = transcribed("Have the Scribe write the release notes.");
  const clip = wav(1.2);
  const res = await post(clip);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "Have the Scribe write the release notes." });
  const asked = seen.at(-1)!;
  assert.equal(asked.who, "openai");
  assert.equal(asked.path, "/v1/audio/transcriptions");
  assert.equal(asked.key, GOOD.openai);
  const form = asked.form!;
  assert.equal(form.get("model"), "gpt-transcribe");
  assert.deepEqual(form.getAll("languages[]"), ["en"]);
  assert.deepEqual(form.getAll("keywords[]"), OUR_WORDS);
  assert.equal(form.get("response_format"), "json");
  assert.ok((await fileIn(form)).equals(clip));
});

// ---------- Velocity's words ----------
// No word twice, whatever its capitals.
const once = (list: string[]) => assert.equal(new Set(list.map((w) => w.toLowerCase())).size, list.length, `a word twice in ${list.join(", ")}`);
// What each provider was sent as its word list.
const sentWords = (x: (typeof seen)[number]) => (x.who === "gemini" ? x.body.generationConfig.audioTranscriptionConfig.customVocabulary : x.form!.getAll(x.who === "elevenlabs" ? "keyterms" : "keywords[]"));

test("dictation's own listens send its words alone; Velocity's add its own and the crew as the Guild names them", () => {
  assert.equal(wordsFor(), OUR_WORDS);
  assert.equal(wordsFor({ velocity: false }), OUR_WORDS);
  const v = wordsFor({ velocity: true });
  // The Guild's seven are dictation's words already: only the Outrider is new.
  assert.deepEqual(v, [...OUR_WORDS, ...VELOCITY_WORDS, "Outrider"]);
  assert.deepEqual(VELOCITY_WORDS, ["Velocity", "Constellation", "Whiteout", "standup", "Today"]);
  once(v);
});

test("Velocity's words follow the pack in use, its name for the Outrider too, and take in a crew member you added", () => {
  crew.setPack("spring");
  const m = crew.addMember({ name: "Librarian", role: "Finds and summarizes documents.", abilities: { web: true } });
  try {
    const v = wordsFor({ velocity: true });
    for (const name of ["Head Gardener", "Bumblebee", "Songbird", "Potter", "Weeder", "Kite Flyer", "Pruner", "Hare", "Librarian"]) assert.ok(v.includes(name), `${name} is in`);
    for (const w of [...OUR_WORDS, ...VELOCITY_WORDS]) assert.ok(v.includes(w), `${w} is in`);
    once(v);
    assert.deepEqual(wordsFor(), OUR_WORDS, "dictation's own are as they were");
    // Read as it is at that moment: another pack, another set of names.
    crew.setPack("pirate");
    const p = wordsFor({ velocity: true });
    assert.ok(p.includes("Helmsman") && !p.includes("Hare") && !p.includes("Head Gardener"));
    once(p);
  } finally {
    crew.removeMember(m.id);
    crew.setPack("guild");
  }
});

test("a clip for Velocity (?velocity=1) sends its wider list to each provider; a plain clip sends what it did before", async () => {
  useKeys(ALL);
  crew.setPack("spring");
  try {
    const v = wordsFor({ velocity: true });
    assert.ok(v.includes("Hare"));
    for (const [id, heard] of [["gemini", words("Ask the Hare.")], ["elevenlabs", scribed("Ask the Hare.")], ["openai", transcribed("Ask the Hare.")]] as const) {
      chooseListener(id);
      answer = heard;
      assert.deepEqual(await (await post(wav(1), {}, "?velocity=1")).json(), { text: "Ask the Hare." });
      assert.equal(seen.at(-1)!.who, id);
      assert.deepEqual(sentWords(seen.at(-1)!), v, `${id}, Velocity's`);
      assert.deepEqual(await (await post(wav(1))).json(), { text: "Ask the Hare." });
      assert.deepEqual(sentWords(seen.at(-1)!), OUR_WORDS, `${id}, dictation's`);
      // Only "1" asks for Velocity's.
      await post(wav(1), {}, "?velocity=yes");
      assert.deepEqual(sentWords(seen.at(-1)!), OUR_WORDS, `${id}, not quite asked`);
    }
  } finally { crew.setPack("guild"); }
});

test("the choice is kept in camp/listen.json, across a restart", async () => {
  useKeys(ALL);
  const res = await set({ provider: "openai" });
  assert.equal(res.status, 200);
  const sent = await res.json();
  assert.equal(sent.ok, true);
  assert.deepEqual(sent.listen, { ...listenState(), live: false });
  assert.equal(sent.listen.provider, "openai");
  assert.deepEqual(JSON.parse(readFileSync(LISTEN_PATH, "utf8")), { provider: "openai", engine: "provider", model: "moonshine-base" });
  // A fresh copy of the ear, as the outpost starting again would have, hears through the one kept.
  const again = await import(`./listen.service.ts?restart=${Date.now()}`);
  assert.equal(again.listenState().provider, "openai");
  answer = transcribed("Kept.");
  assert.deepEqual(await again.hear(wav(1)), { text: "Kept." });
  assert.equal(seen.at(-1)!.who, "openai");
  // Nothing chosen (no file): Gemini. A file from before there was a machine names only the provider.
  rmSync(LISTEN_PATH);
  assert.equal(listenState().provider, "gemini");
  writeJsonAtomic(LISTEN_PATH, { provider: "elevenlabs" });
  assert.deepEqual([listenState().provider, listenState().engine], ["elevenlabs", "provider"]);
});

// ---------- A choice that can't be read ----------
// Each way camp/listen.json can be there and not say who hears. (Not there at all is the test above.)
const spoiled: [string, () => void, RegExp][] = [
  ["cut short", () => writeFileSync(LISTEN_PATH, '{"provider":"gemini","engine":"mach'), /is damaged \(it isn't whole JSON\)/],
  ["empty", () => writeFileSync(LISTEN_PATH, ""), /is damaged/],
  ["not a choice", () => writeFileSync(LISTEN_PATH, "[]"), /doesn't hold a choice/],
  ["null", () => writeFileSync(LISTEN_PATH, "null"), /doesn't hold a choice/],
  ["a provider this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "whisper", engine: "provider" })), /names a provider this version of Outpost doesn't know \("whisper"\)/],
  ["an engine this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "openai", engine: "cloud" })), /names a way of hearing this version of Outpost doesn't know \("cloud"\)/],
  ["a model this version doesn't know", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: "openai", engine: "machine", model: "whisper-large" })), /names an on-machine model this version of Outpost doesn't know \("whisper-large"\)/],
  ["a provider that isn't a name", () => writeFileSync(LISTEN_PATH, JSON.stringify({ provider: 7 })), /names a provider this version of Outpost doesn't know/],
];
const asRoot = process.getuid?.() === 0; // root opens any file: the mode can't stand in for one that won't open
if (!asRoot) spoiled.push(["can't be opened", () => chmodSync(LISTEN_PATH, 0o000), /couldn't be read \(EACCES/]);

for (const chosen of ["gemini", "elevenlabs", "openai"] as const) {
  test(`a choice that can't be read sends a clip nowhere, with ${chosen} chosen and every key held`, async (t) => {
    useKeys(ALL);
    answer = chosen === "gemini" ? words("Heard.") : chosen === "elevenlabs" ? scribed("Heard.") : transcribed("Heard.");
    for (const [what, spoil, why] of spoiled) {
      rmSync(LISTEN_PATH, { force: true });
      chooseListener(chosen);
      assert.deepEqual(await hear(wav(1)), { text: "Heard." });
      seen.length = 0;
      spoil();
      t.after(() => { try { chmodSync(LISTEN_PATH, 0o600); } catch { /* gone */ } });
      // The service, for a clip of dictation's and one of Velocity's.
      for (const o of [{}, { velocity: true }]) {
        await assert.rejects(hear(wav(1), o), (e: any) => e.fixable === true && /^Dictation is off: /.test(e.message) && e.message.includes(LISTEN_PATH) && why.test(e.message) && /Nothing you say is sent anywhere/.test(e.message), what);
      }
      // The routes: the clip is turned down with that line, and the state says nobody hears.
      for (const query of ["", "?velocity=1"]) {
        const res = await post(wav(1), {}, query);
        assert.equal(res.status, 400, what);
        assert.match((await res.json()).error, why, what);
      }
      const state = await (await fetch(`${base}/api/listen/state`, { headers: { "x-camp-token": TOKEN } })).json();
      assert.deepEqual([state.ready, state.engine, state.provider, state.providerName, state.unread, state.live], [false, "none", "none", "nobody", true, false], what);
      assert.match(state.reason, why, what);
      assert.ok(state.reason.includes(LISTEN_PATH), what);
      // The providers are all still listed, ready, to choose from.
      assert.deepEqual(state.providers.map((p: any) => [p.id, p.ready]), [["gemini", true], ["elevenlabs", true], ["openai", true]]);
      assert.equal(seen.length, 0, `${what}: no provider was asked`);
      try { chmodSync(LISTEN_PATH, 0o600); } catch { /* gone */ }
    }
  });
}

test("a choice that can't be read is put right by choosing again, and a choice has to say who hears", async () => {
  useKeys(ALL);
  writeFileSync(LISTEN_PATH, '{"provider":"openai","engi');
  // "Back to the provider" would be whichever was kept, and that's what's lost.
  assert.throws(() => chooseListener(undefined, { engine: "provider" }), /Dictation is off: .*Say which provider, or this machine\./);
  const refused = await set({ engine: "provider" });
  assert.equal(refused.status, 400);
  assert.equal(listenState().unread, true);
  assert.equal(seen.length, 0);
  // A model alone is this machine: a choice that sends nothing anywhere.
  assert.deepEqual([chooseListener(undefined, { model: "moonshine-tiny" }).engine, JSON.parse(readFileSync(LISTEN_PATH, "utf8"))], ["machine", { provider: "gemini", engine: "machine", model: "moonshine-tiny" }]);
  // A provider by name: heard by it from then on, and the state is whole again.
  writeFileSync(LISTEN_PATH, "{{");
  const res = await set({ provider: "elevenlabs" });
  assert.equal(res.status, 200);
  const { listen } = await res.json();
  assert.deepEqual([listen.ready, listen.provider, listen.unread], [true, "elevenlabs", undefined]);
  answer = scribed("Chosen again.");
  assert.deepEqual(await hear(wav(1)), { text: "Chosen again." });
  assert.equal(seen.at(-1)!.who, "elevenlabs");
});

test("a file with neither a provider nor an engine isn't the default: nobody hears, or with a model in it, this machine", async () => {
  useKeys(ALL);
  for (const [text, why] of [["{}", /doesn't hold a choice/], ['{"provider":null,"engine":null}', /doesn't hold a choice/], ['{"engine":"provider"}', /doesn't say which provider hears you/], ['{"engine":"provider","model":"moonshine-base"}', /doesn't say which provider/]] as const) {
    writeFileSync(LISTEN_PATH, text);
    const s = listenState();
    assert.deepEqual([s.ready, s.engine, s.provider, s.unread], [false, "none", "none", true], text);
    assert.match(s.reason!, why, text);
    await assert.rejects(hear(wav(1)), why, text);
  }
  // A model alone leans to this machine, never to a provider. (No model can run in this test, so it isn't ready: and nothing is sent.)
  for (const text of ['{"model":"moonshine-base"}', '{"engine":null,"model":"moonshine-base"}', '{"provider":null,"model":"moonshine-tiny"}']) {
    writeFileSync(LISTEN_PATH, text);
    const s = listenState();
    assert.deepEqual([s.engine, s.provider, s.ready, s.unread], ["machine", "machine", false, undefined], text);
    await assert.rejects(hear(wav(1)), Error, text);
  }
  assert.equal(seen.length, 0, "no provider was asked");
  // What Outpost itself has written still reads as it did: a provider alone, an engine alone, all three.
  writeFileSync(LISTEN_PATH, '{"provider":"openai"}');
  assert.deepEqual([listenState().provider, listenState().ready], ["openai", true]);
  writeFileSync(LISTEN_PATH, '{"engine":"machine"}');
  assert.equal(listenState().engine, "machine");
  writeFileSync(LISTEN_PATH, '{"provider":"elevenlabs","engine":"provider","model":"parakeet"}');
  assert.deepEqual([listenState().provider, listenState().ready], ["elevenlabs", true]);
});

test("a clip says who it was spoken for, and goes to nobody else", async () => {
  useKeys(ALL);
  const heardBy = { gemini: words("Heard."), elevenlabs: scribed("Heard."), openai: transcribed("Heard.") };
  for (const chosen of ["gemini", "elevenlabs", "openai"] as const) {
    chooseListener(chosen);
    answer = heardBy[chosen];
    for (const spokenFor of ["gemini", "elevenlabs", "openai", "machine", "none", "whisper"]) {
      seen.length = 0;
      for (const query of ["", "&velocity=1"]) {
        const res = await post(wav(1), {}, `?for=${spokenFor}${query}`);
        if (spokenFor === chosen) {
          assert.deepEqual([res.status, await res.json()], [200, { text: "Heard." }]);
        } else {
          assert.equal(res.status, 409, `${spokenFor} → ${chosen}`);
          assert.match((await res.json()).error, /^That was said for .+ to hear, and .+ hears now, so it wasn't sent\.$/);
        }
      }
      assert.equal(seen.length, spokenFor === chosen ? 2 : 0, `${spokenFor} → ${chosen}`);
      if (spokenFor !== chosen) await assert.rejects(hear(wav(1), { spokenFor }), /hears now, so it wasn't sent/);
    }
  }
  // Said for a provider, with this machine chosen since: not sent, and no model is asked for.
  chooseListener("machine");
  seen.length = 0;
  await assert.rejects(hear(wav(1), { spokenFor: "gemini" }), /That was said for Gemini to hear, and this machine hears now/);
  // Said for this machine, and the file was removed since: the default would be Gemini, and it isn't sent there.
  rmSync(LISTEN_PATH);
  await assert.rejects(hear(wav(1), { spokenFor: "machine" }), /That was said for this machine to hear, and Gemini hears now/);
  assert.equal((await post(wav(1), {}, "?for=machine")).status, 409);
  assert.equal(seen.length, 0);
  // A page from before this says nothing of who, and is heard as it was.
  answer = words("As before.");
  assert.deepEqual(await hear(wav(1)), { text: "As before." });
  // Silence is still nothing sent and no error, whoever it was for.
  assert.deepEqual(await hear(wav(1, false), { spokenFor: "machine" }), { text: "" });
});

test("a choice that can't be opened isn't saved over, and is the choice again once it opens", { skip: asRoot }, async (t) => {
  useKeys(ALL);
  chooseListener("openai");
  chmodSync(LISTEN_PATH, 0o000);
  t.after(() => { try { chmodSync(LISTEN_PATH, 0o600); } catch { /* gone */ } });
  assert.equal(listenState().unread, true);
  // Choosing can't put it right while it won't open: the file is left as it is, and the answer names it.
  assert.throws(() => chooseListener("gemini"), (e: any) => e.message.includes(LISTEN_PATH) && /wasn't saved over/.test(e.message));
  const res = await set({ provider: "gemini" });
  assert.ok(res.status >= 400);
  assert.ok((await res.json()).error.includes(LISTEN_PATH));
  await assert.rejects(hear(wav(1)), /couldn't be read/);
  assert.equal(seen.length, 0);
  // It's among the files the page is told can't be read.
  assert.ok(unreadFiles().some((f) => f.path === LISTEN_PATH));
  chmodSync(LISTEN_PATH, 0o600);
  assert.deepEqual([listenState().provider, listenState().ready, listenState().unread], ["openai", true, undefined]);
  answer = transcribed("Still OpenAI.");
  assert.deepEqual(await hear(wav(1)), { text: "Still OpenAI." });
  assert.equal(seen.at(-1)!.who, "openai");
});

test("an unknown provider is refused, and the choice stays as it was", async () => {
  chooseListener("elevenlabs");
  for (const body of [{ provider: "whisper" }, { provider: "" }, { provider: 3 }]) {
    const res = await set(body);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /no speech provider called .*Choose Gemini, ElevenLabs, OpenAI or this machine/);
  }
  const none = await set({});
  assert.equal(none.status, 400);
  assert.match((await none.json()).error, /Say who should hear you/);
  assert.equal(listenState().provider, "elevenlabs");
  assert.throws(() => chooseListener("groq"), /no speech provider called "groq"/);
});

test("a chosen provider with no key isn't ready, and the ear doesn't move to another", async () => {
  useKeys({ gemini: GOOD.gemini, elevenlabs: GOOD.elevenlabs });
  const state = chooseListener("openai");
  assert.equal(state.provider, "openai");
  assert.equal(state.ready, false);
  assert.equal(state.reason, NO_KEY.openai);
  assert.equal(state.where, WHERE.openai);
  const res = await post(wav(1));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, NO_KEY.openai);
  assert.equal(seen.length, 0);

  useKeys({ gemini: GOOD.gemini });
  chooseListener("elevenlabs");
  await assert.rejects(hear(wav(1)), (e: Error) => e.message === NO_KEY.elevenlabs);
  assert.equal(seen.length, 0);
});

test("a key set where the camp starts is used too", async () => {
  useKey(null);
  process.env.GEMINI_API_KEY = GOOD.gemini;
  process.env.OPENAI_API_KEY = GOOD.openai;
  try {
    assert.equal(listenState().ready, true);
    assert.equal((await hear(wav(1))).text, "The Quartermaster sent the Scout.");
    chooseListener("openai");
    answer = transcribed("From the shell.");
    assert.equal((await hear(wav(1))).text, "From the shell.");
  } finally { delete process.env.GEMINI_API_KEY; delete process.env.OPENAI_API_KEY; }
});

test("an empty or silent clip is no words, not an error, and isn't sent", async () => {
  useKey(GOOD.gemini);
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
  useKey(GOOD.gemini);
  const res = await post(Buffer.concat([wav(1), Buffer.alloc(CLIP_MAX)]));
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /too long to send/);
  await assert.rejects(hear(Buffer.alloc(CLIP_MAX + 1)), /too long to send/);
  assert.equal(seen.length, 0);
});

test("what isn't a WAV clip is turned down plainly", async () => {
  useKey(GOOD.gemini);
  const res = await post(Buffer.from("this is not sound at all"));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "That isn't a WAV clip." });
  assert.equal(seen.length, 0);
});

// A clip through the chosen provider, and the one line it was answered with.
async function failed(): Promise<{ status: number; error: string }> {
  const res = await post(wav(1));
  return { status: res.status, error: (await res.json()).error };
}

test("what Gemini says went wrong is passed on in words a person can read", async () => {
  useKey("AIza-wrong-key-1234567890");
  let got = await failed();
  assert.equal(got.status, 400); // never the provider's own status: a 401 would read as the outpost's key refused
  assert.match(got.error, /didn't accept the outpost's key\. Connect it again in Settings → Models/);

  useKey(GOOD.gemini);
  answer = { status: 429, body: { error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED" } } };
  got = await failed();
  assert.equal(got.status, 502);
  assert.match(got.error, /^Gemini says you've hit its rate limit\. Its free tier allows 300 clips a day and 30 a minute, which may be why/);

  answer = { status: 400, body: { error: { code: 400, message: "Unsupported audio format.", status: "INVALID_ARGUMENT" } } };
  got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "Gemini couldn't hear that clip: Unsupported audio format.");

  answer = { status: 503, body: "overloaded" };
  got = await failed();
  assert.equal(got.status, 502);
  assert.equal(got.error, "Gemini couldn't hear that clip (it answered 503).");
});

test("what ElevenLabs says went wrong is passed on in words a person can read", async () => {
  useKeys({ elevenlabs: "sk_wrong_eleven_key_0000000000" });
  chooseListener("elevenlabs");
  let got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "ElevenLabs didn't accept the outpost's key. Connect it again in Settings → Voice.");

  // The key that reads aloud, made without the Speech to Text permission: the spike's own case, as ElevenLabs answered it on 12/19/2026.
  useKeys({ elevenlabs: GOOD.elevenlabs });
  answer = { status: 401, body: { detail: { type: "authentication_error", code: "unauthorized", message: "The API key you used is missing the permission speech_to_text to execute this operation.", status: "missing_permissions" } } };
  got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "This ElevenLabs key can read aloud but not listen: give it the Speech to Text permission at elevenlabs.io → Developers → API Keys.");

  answer = { status: 401, body: { detail: { status: "quota_exceeded", message: "This request exceeds your quota of 10000. You have 3 credits remaining." } } };
  got = await failed();
  assert.equal(got.status, 400);
  assert.match(got.error, /^Your ElevenLabs account is out of credits\./);

  for (const status of ["too_many_concurrent_requests", "system_busy"]) {
    answer = { status: 429, body: { detail: { status, message: "Too many requests." } } };
    got = await failed();
    assert.equal(got.status, 502);
    assert.equal(got.error, "ElevenLabs says you've hit its rate limit, or sent too many clips at once. Wait a moment and try again.");
  }

  answer = { status: 422, body: { detail: [{ loc: ["body", "file"], msg: "Audio file is too short", type: "value_error" }] } };
  got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "ElevenLabs couldn't hear that clip: Audio file is too short.");
});

test("what OpenAI says went wrong is passed on in words a person can read", async () => {
  useKeys({ openai: "sk-wrong-openai-key-0000000000" });
  chooseListener("openai");
  let got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "OpenAI didn't accept the outpost's key. Connect it again in Settings → Models.");

  useKeys({ openai: GOOD.openai });
  const limit = (code: string, type = "insufficient_quota") => ({ status: 429, body: { error: { message: "You exceeded something.", type, code } } });
  // The project at its spend limit: the spike's own case, as OpenAI answered it on 12/19/2026. A wait won't clear it, so it isn't passing.
  answer = limit("project_spend_limit_exceeded");
  got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "Your OpenAI project is at its spend limit. Raise it at platform.openai.com → Settings → Project → Limits, or choose another provider for dictation.");

  answer = limit("organization_spend_limit_exceeded");
  assert.match((await failed()).error, /^Your OpenAI account is at a spend limit\./);
  answer = limit("credit_balance_exhausted");
  assert.match((await failed()).error, /^Your OpenAI account is out of credit\./);
  answer = limit("insufficient_quota");
  assert.match((await failed()).error, /^Your OpenAI account is out of credit\./);

  answer = limit("rate_limit_exceeded", "requests");
  got = await failed();
  assert.equal(got.status, 502);
  assert.equal(got.error, "OpenAI says you've hit its rate limit. Wait a moment and try again.");

  answer = { status: 400, body: { error: { message: "Audio file might be corrupted or unsupported", type: "invalid_request_error", param: "file", code: "invalid_value" } } };
  got = await failed();
  assert.equal(got.status, 400);
  assert.equal(got.error, "OpenAI couldn't hear that clip: Audio file might be corrupted or unsupported.");
});

test("a provider that doesn't answer is given up on, and says so", async () => {
  useKeys(ALL);
  setListenTimeoutForTests(200);
  answer = "hang";
  for (const [id, name] of [["gemini", "Gemini"], ["elevenlabs", "ElevenLabs"], ["openai", "OpenAI"]]) {
    chooseListener(id);
    const got = await failed();
    assert.equal(got.status, 502);
    assert.match(got.error, new RegExp(`^${name} didn't answer within`));
  }
});

test("the routes are behind the outpost's key", async () => {
  assert.equal((await fetch(`${base}/api/listen/state`)).status, 401);
  assert.equal((await fetch(`${base}/api/listen/clip`, { method: "POST", body: new Uint8Array(wav(1)) })).status, 401);
  assert.equal((await fetch(`${base}/api/listen/set`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "openai" }) })).status, 401);
});

test("nothing of a clip is left on disk, kept or failed, whoever hears it", async () => {
  useKeys(ALL);
  const clip = wav(1);
  const sound = clip.subarray(44, 1044).toString("latin1");
  const b64 = clip.toString("base64").slice(100, 400);
  for (const [id, heard] of [["gemini", words("Fine.")], ["elevenlabs", scribed("Fine.")], ["openai", transcribed("Fine.")]] as const) {
    chooseListener(id);
    const before = files();
    answer = heard;
    await post(clip);
    answer = { status: 500, body: { error: { message: "Internal error." } } };
    await post(clip);
    answer = "hang";
    setListenTimeoutForTests(100);
    await post(clip);
    setListenTimeoutForTests(null);
    const after = files();
    assert.deepEqual([...after.keys()].sort(), [...before.keys()].sort());
    for (const [at, held] of after) assert.ok(!held.includes(sound) && !held.includes(b64), `${at} holds part of a clip (${id})`);
  }
});
