// Dictation's page half: the sound as a 16 kHz WAV file whatever the microphone runs at, and a
// listen from the press to the words, against a stand-in microphone and a stand-in ear.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_SECONDS, RATE, TROUBLE_MS, agree, cancel, chooseProvider, chosenOf, dictation, dismiss, fit, forgetDictation, keyPlace, level, levelOf, listenState, providersOf, refusedLine, resample, secretField, start, stop, switchTo, wav, whereOf } from "./dictation.service.ts";
import { NO_KEY, READY, WHERE, fakeEar, fakeMic, three, type FakeMic } from "./dictation.fixtures.ts";
import { setDictateKey } from "../config/shortcuts.ts";
import { player } from "./readaloud.service.ts";

const tone = (hz: number, rate: number, seconds: number, loud = 0.5) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / rate));
const rms = (s: Float32Array) => Math.sqrt(s.reduce((sum, v) => sum + v * v, 0) / s.length);
// The furthest a resampled tone strays from the same tone made at the new rate, away from the ends.
const off = (got: Float32Array, hz: number, rate: number, loud = 0.5) => {
  let worst = 0;
  for (let i = 200; i < got.length - 200; i++) worst = Math.max(worst, Math.abs(got[i] - loud * Math.sin((2 * Math.PI * hz * i) / rate)));
  return worst;
};

// ---------- The sound ----------

test("48 kHz comes down to 16 kHz as the same sound, a third as many samples", () => {
  const got = resample(tone(440, 48_000, 1), 48_000);
  expect(got.length).toBe(16_000);
  expect(off(got, 440, RATE)).toBeLessThan(0.005);
});

test("a rate that isn't a whole multiple (44.1 kHz) comes down just as true", () => {
  const got = resample(tone(1000, 44_100, 1), 44_100);
  expect(got.length).toBe(16_000);
  expect(off(got, 1000, RATE)).toBeLessThan(0.005);
});

test("what 16 kHz can't carry is filtered out, not folded back into the speech", () => {
  // 12 kHz would come out as a loud 4 kHz tone if samples were simply dropped.
  expect(rms(resample(tone(12_000, 48_000, 0.5), 48_000))).toBeLessThan(0.005);
  expect(rms(resample(tone(3000, 48_000, 0.5), 48_000))).toBeGreaterThan(0.3); // speech's own range is left alone
});

test("a slower microphone (8 kHz) is brought up, and one already at 16 kHz is left as it is", () => {
  const up = resample(tone(440, 8000, 1), 8000);
  expect(up.length).toBe(16_000);
  expect(off(up, 440, RATE)).toBeLessThan(0.01);
  const same = tone(440, RATE, 0.1);
  expect([...resample(same, RATE)]).toEqual([...same]);
  expect(resample(new Float32Array(0), 48_000).length).toBe(0);
});

test("a WAV file is a 44-byte header for 16 kHz, one channel, 16 bits, then the samples", () => {
  const file = wav(Float32Array.from([0, 1, -1, 0.5, 2, -2]));
  const v = new DataView(file), word = (at: number) => String.fromCharCode(...new Uint8Array(file, at, 4));
  expect(file.byteLength).toBe(44 + 12);
  expect([word(0), word(8), word(12), word(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
  expect(v.getUint32(4, true)).toBe(36 + 12);  // the file's length, less the first eight bytes
  expect(v.getUint32(16, true)).toBe(16);      // the format block's length
  expect(v.getUint16(20, true)).toBe(1);       // PCM
  expect(v.getUint16(22, true)).toBe(1);       // one channel
  expect(v.getUint32(24, true)).toBe(16_000);
  expect(v.getUint32(28, true)).toBe(32_000);  // bytes a second
  expect(v.getUint16(32, true)).toBe(2);       // bytes a sample
  expect(v.getUint16(34, true)).toBe(16);
  expect(v.getUint32(40, true)).toBe(12);
  // Little-endian, and anything past full scale is held at it.
  expect([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 16384, 32767, -32768]);
});

test("the meter's level: nothing for silence, full for loud speech, more for louder", () => {
  expect(levelOf(new Float32Array(1024))).toBe(0);
  expect(levelOf(new Float32Array(0))).toBe(0);
  expect(levelOf(tone(440, 48_000, 0.02, 1))).toBe(1);
  const quiet = levelOf(tone(440, 48_000, 0.02, 0.01)), loud = levelOf(tone(440, 48_000, 0.02, 0.1));
  expect(quiet).toBeGreaterThan(0);
  expect(loud).toBeGreaterThan(quiet);
  expect(loud).toBeLessThan(1);
});

test("the words fit where they land: a space from the word before and after, none before a full stop", () => {
  expect(fit("", " hello there ", "")).toBe("hello there");
  expect(fit("Ship it", "today", "")).toBe(" today");
  expect(fit("Ship it ", "today", "please")).toBe("today ");
  expect(fit("Ship (", "today", ")")).toBe("today");
  expect(fit("Ship it", ", then rest", ".")).toBe(", then rest");
  expect(fit("line one\n", "line two", "\nline three")).toBe("line two");
  expect(fit("Ship it", "   ", "")).toBe("");
});

// ---------- A listen ----------

let mic: FakeMic;
let ear: ReturnType<typeof fakeEar>;
const into = vi.fn();
const settle = () => new Promise((r) => setTimeout(r, 0));
const heard = () => vi.waitFor(() => expect(dictation().state).toBe("listening"));
beforeEach(() => {
  localStorage.clear();
  forgetDictation();
  into.mockClear();
  mic = fakeMic();
  ear = fakeEar();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => ear.answer(url, init) ?? Promise.resolve(new Response("{}", { status: 404 }))));
  localStorage.setItem("camp-dictation-told", "Gemini"); // told before, unless a test says otherwise
});
afterEach(() => { forgetDictation(); mic.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

test("a press opens the microphone, and letting go sends one 16 kHz WAV clip and hands the words on", async () => {
  void start("key", into);
  expect(dictation()).toEqual({ state: "asking", by: "key" });
  await heard();
  expect(mic.getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ channelCount: 1 }) }); // sound only
  mic.speak(1);
  expect(level()).toBeGreaterThan(0);
  ear.wait();
  const done = stop();
  expect(dictation().state).toBe("sending");
  expect(mic.live()).toBe(false); // let go the moment listening ends, before the camp has answered
  await vi.waitFor(() => expect(ear.clips.length).toBe(1));
  expect(mic.closed()).toBe(true);
  const { type, bytes } = ear.clips[0];
  expect(type).toBe("audio/wav");
  expect(bytes.byteLength).toBe(44 + 16_000 * 2); // a second at 48 kHz, sent as a second at 16 kHz
  expect(new DataView(bytes).getUint32(24, true)).toBe(16_000);
  expect(into).not.toHaveBeenCalled();
  ear.land();
  await done;
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
  expect(dictation()).toEqual({ state: "idle" });
  expect(level()).toBe(0);
});

test("a press while a listen is on starts nothing: a held key that repeats can't restart it", async () => {
  void start("key", into);
  void start("key", into);
  await heard();
  void start("key", into);
  void start("button", into);
  expect(mic.opened()).toBe(1);
  expect(dictation()).toEqual({ state: "listening", by: "key" });
});

test("throwing it away sends nothing, lets the microphone go and hands on no words", async () => {
  void start("button", into);
  await heard();
  mic.speak(1);
  cancel();
  expect(dictation()).toEqual({ state: "idle" });
  expect(mic.live()).toBe(false);
  expect(mic.closed()).toBe(true);
  await settle();
  expect(ear.clips).toEqual([]);
  expect(into).not.toHaveBeenCalled();
});

test("thrown away while the clip is with the camp: the words that come back go nowhere", async () => {
  void start("button", into);
  await heard();
  mic.speak(1);
  ear.wait();
  const done = stop();
  await vi.waitFor(() => expect(ear.clips.length).toBe(1));
  cancel();
  ear.land();
  await done;
  expect(into).not.toHaveBeenCalled();
  expect(dictation()).toEqual({ state: "idle" });
});

test("let go while the browser is still asking: the microphone it then gives is let go at once, and nothing is taken", async () => {
  mic.hold();
  void start("key", into);
  await settle();
  expect(dictation().state).toBe("asking");
  await stop();
  expect(dictation()).toEqual({ state: "idle" });
  mic.allow();
  await settle();
  expect(mic.opened()).toBe(1);
  expect(mic.live()).toBe(false);
  expect(ear.clips).toEqual([]);
});

test("the first time, it says who will hear you before the browser is asked for the microphone", async () => {
  localStorage.clear();
  await start("key", into);
  expect(dictation()).toEqual({ state: "idle", tell: "Gemini", where: "Your voice goes to Gemini to be turned into text." });
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  void agree(into);
  await heard();
  expect(dictation()).toEqual({ state: "listening", by: "button" }); // on until pressed again: the key has long been let go
  expect(localStorage.getItem("camp-dictation-told")).toBe("Gemini");
  cancel();
  // Told once: the next press goes straight to the microphone.
  void start("key", into);
  await heard();
  expect(mic.opened()).toBe(2);
});

test("another provider than the one you were told of is said again before it hears anything", async () => {
  ear.state = { ...ear.state, provider: "elevenlabs", providerName: "ElevenLabs" };
  await start("button", into);
  expect(dictation()).toEqual({ state: "idle", tell: "ElevenLabs", where: "Your voice goes to ElevenLabs to be turned into text." });
  await settle();
  expect(mic.live()).toBe(false);
});

test("not now puts the line away, and nothing was opened", async () => {
  localStorage.clear();
  await start("button", into);
  dismiss();
  expect(dictation()).toEqual({ state: "idle" });
  expect(mic.opened()).toBe(0);
});

test("an outpost with no key for its provider gets the setup, with the camp's reason, and no microphone stays open", async () => {
  ear.state = NO_KEY;
  await start("button", into);
  expect(dictation()).toEqual({ state: "idle", setup: { chosen: expect.objectContaining({ id: "gemini", name: "Gemini", ready: false, reason: "This outpost has no Gemini key." }), others: [] } });
  await settle();
  expect(mic.live()).toBe(false);
  // The first time, the microphone isn't asked for at all.
  localStorage.clear();
  forgetDictation();
  await start("button", into);
  expect(dictation().setup?.chosen.id).toBe("gemini");
  expect(mic.opened()).toBe(1);
  dismiss();
  expect(dictation()).toEqual({ state: "idle" });
});

test("the setup offers the providers the outpost already holds a key for, and using one goes on to listen with it", async () => {
  localStorage.clear();
  ear.state = three("gemini", ["elevenlabs", "openai"]);
  await start("key", into);
  expect(dictation().setup?.chosen.reason).toBe("Connect a Gemini key in Settings → Models to dictate.");
  expect(dictation().setup?.others.map((p) => p.id)).toEqual(["elevenlabs", "openai"]);
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  await switchTo("openai", into);
  expect(ear.chosen).toEqual(["openai"]);
  // A provider you haven't used here: the box says where your voice goes before the microphone opens.
  expect(dictation()).toEqual({ state: "idle", tell: "OpenAI", where: WHERE.openai });
  void agree(into);
  await heard();
  expect(dictation()).toEqual({ state: "listening", by: "button" });
});

test("a choice the camp turns down in the setup says why, and the setup stays", async () => {
  ear.state = three("gemini", ["openai"]);
  await start("button", into);
  ear.refuse = "OpenAI turned that key down.";
  await switchTo("openai", into);
  expect(dictation().setup).toMatchObject({ error: "OpenAI turned that key down.", chosen: { id: "gemini" } });
  expect(mic.live()).toBe(false);
});

// ---------- Who hears you ----------

test("the camp's three providers, each with whether it can hear, why not and where your voice goes", async () => {
  ear.state = three("elevenlabs", ["gemini", "elevenlabs"]);
  const state = await listenState();
  expect(providersOf(state).map((p) => [p.id, p.name, p.ready])).toEqual([["gemini", "Gemini", true], ["elevenlabs", "ElevenLabs", true], ["openai", "OpenAI", false]]);
  expect(providersOf(state)[2].reason).toBe("Connect an OpenAI key in Settings → Models to dictate.");
  expect(chosenOf(state)).toMatchObject({ id: "elevenlabs", name: "ElevenLabs", ready: true });
  expect(whereOf(chosenOf(state))).toBe(WHERE.elevenlabs);
});

test("a camp from before the choice is taken as having the one provider it names", () => {
  expect(providersOf(READY)).toEqual([expect.objectContaining({ id: "gemini", name: "Gemini", ready: true })]);
  expect(providersOf(NO_KEY)).toEqual([expect.objectContaining({ id: "gemini", ready: false, reason: "This outpost has no Gemini key." })]);
  expect(whereOf(chosenOf(READY))).toBe("Your voice goes to Gemini to be turned into text.");
  expect(providersOf({ ready: true })).toEqual([expect.objectContaining({ id: "gemini", name: "Gemini", ready: true })]); // and one that names nobody
});

test("choosing a provider tells the camp, and the answer is its ear as it is now", async () => {
  ear.state = three();
  const state = await chooseProvider("openai");
  expect(ear.chosen).toEqual(["openai"]);
  expect(state.provider).toBe("openai");
  expect(state.where).toBe(WHERE.openai);
  const sent = vi.mocked(fetch).mock.calls.find(([url]) => url === "/api/listen/set")!;
  expect(sent[1]).toMatchObject({ method: "POST", body: JSON.stringify({ provider: "openai" }) });
  ear.refuse = "That provider has no key.";
  await expect(chooseProvider("gemini")).rejects.toThrow("That provider has no key.");
});

test("a camp from before the choice can't be told to change: it says its server is older", async () => {
  await expect(chooseProvider("openai")).rejects.toThrow(/can't change who hears you yet: its server is older/);
});

test("each provider's key has its place: ElevenLabs' with reading aloud, the others' with the models'", () => {
  expect(keyPlace("gemini")).toEqual({ section: "models", label: "Settings → Models" });
  expect(keyPlace("openai").section).toBe("models");
  expect(keyPlace("elevenlabs")).toEqual({ section: "voice", label: "Settings → Voice" });
});

// ---------- What it won't do, and what to do next ----------

test("a refused microphone, none found, and a page that isn't secure each say what to do next", async () => {
  mic.refuse("NotAllowedError");
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "refused", line: expect.stringMatching(/^The microphone was refused\. Allow it for this page from the icon at the left of the address bar.*then press the mic again\.$/) });
  mic.refuse("NotFoundError");
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "no-mic", line: expect.stringMatching(/^No microphone found\. Plug one in or turn one on.*then press the mic again\.$/) });
  mic.refuse("NotReadableError");
  await start("button", into);
  expect(dictation().trouble?.line).toMatch(/another app may be holding it\. Close what's using it/);
  mic.insecure();
  ear.asked = 0;
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "insecure", line: expect.stringMatching(/secure pages only.*plain HTTP \(LAN mode\)\. Open this outpost on its own machine/) });
  expect(ear.asked).toBe(0); // nothing is asked of the camp either
});

test("how to allow the microphone again is said for where the page is", () => {
  expect(refusedLine(true, true)).toMatch(/Turn Outpost on in System Settings → Privacy & Security → Microphone.*reopen the app/);
  expect(refusedLine(false, true)).toMatch(/your system's sound settings/);
  expect(refusedLine(true, false)).toMatch(/address bar, and check your browser is on in System Settings → Privacy & Security → Microphone/);
  expect(refusedLine(false, false)).not.toMatch(/System Settings/);
});

test("a key, token or password field is never dictated into", async () => {
  const field = (attrs: Record<string, string>, tag = "input") => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
  expect(secretField(field({ type: "password" }))).toBe(true);
  expect(secretField(field({ type: "text", "aria-label": "ElevenLabs API key" }))).toBe(true);
  expect(secretField(field({ type: "text", name: "apiKey" }))).toBe(true);
  expect(secretField(field({ type: "text", placeholder: "Paste your access token" }))).toBe(true);
  expect(secretField(field({ autocomplete: "one-time-code" }))).toBe(true);
  expect(secretField(field({ name: "secret" }, "textarea"))).toBe(true);
  expect(secretField(field({ type: "text", "aria-label": "Search by keyword" }))).toBe(false);
  expect(secretField(field({ "aria-label": "Message", contenteditable: "plaintext-only" }, "div"))).toBe(false);
  expect(secretField(null)).toBe(false);
  // Asked to write into one, it hears nothing: no microphone, and the camp isn't asked.
  ear.asked = 0;
  await start("button", into, field({ type: "password" }));
  expect(dictation()).toEqual({ state: "idle", trouble: { what: "secret", line: expect.stringMatching(/stays out of key and password fields/) } });
  expect(mic.opened()).toBe(0);
  expect(ear.asked).toBe(0);
});

test("what went wrong is put away after ten seconds, or by trying the mic again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  mic.refuse("NotAllowedError");
  await start("button", into);
  expect(dictation().trouble?.what).toBe("refused");
  await vi.advanceTimersByTimeAsync(TROUBLE_MS - 1);
  expect(dictation().trouble?.what).toBe("refused");
  await vi.advanceTimersByTimeAsync(1);
  expect(dictation()).toEqual({ state: "idle" });
  // Tried again: the old line goes as the listen starts, and its ten seconds don't end the new one's.
  mic.refuse("NotAllowedError");
  await start("button", into);
  await vi.advanceTimersByTimeAsync(TROUBLE_MS - 1);
  mic.refuse("NotFoundError");
  const again = start("button", into);
  expect(dictation()).toEqual({ state: "asking", by: "button" });
  await again;
  await vi.advanceTimersByTimeAsync(TROUBLE_MS - 1);
  expect(dictation().trouble?.what).toBe("no-mic");
  await vi.advanceTimersByTimeAsync(1);
  expect(dictation()).toEqual({ state: "idle" });
});

test("silence comes back as no words: it says so for a moment and puts nothing in", async () => {
  ear.text = "";
  void start("button", into);
  await heard();
  mic.speak(1, 0);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const done = stop();
  await vi.advanceTimersByTimeAsync(0);
  await done;
  expect(into).not.toHaveBeenCalled();
  expect(dictation()).toEqual({ state: "idle", trouble: { what: "nothing", line: "Nothing was heard." } });
  await vi.advanceTimersByTimeAsync(TROUBLE_MS);
  expect(dictation()).toEqual({ state: "idle" });
});

test("a tap of the key is too short to hold a word: nothing is sent, and it says to hold it", async () => {
  void start("key", into);
  await heard();
  mic.speak(0.05);
  await stop();
  expect(ear.clips).toEqual([]);
  expect(dictation().trouble?.line).toBe("Hold Ctrl+Shift+Space while you speak, and let go when you're done.");
  // The line names the key as it is now.
  setDictateKey({ code: "KeyD", ctrl: true, alt: true });
  void start("key", into);
  await heard();
  mic.speak(0.05);
  await stop();
  expect(dictation().trouble?.line).toMatch(/^Hold Ctrl\+(Alt|Option)\+D while you speak/);
});

test("a tap is on until the next press, and too short a one just heard nothing", async () => {
  void start("tap", into);
  await heard();
  expect(dictation()).toEqual({ state: "listening", by: "tap" });
  mic.speak(0.05);
  await stop();
  expect(dictation().trouble?.line).toBe("Nothing was heard.");
  void start("tap", into);
  await heard();
  mic.speak(1);
  await stop();
  expect(into).toHaveBeenCalledWith("hello there");
});

test("a clip the camp won't take, or can't turn into words, says why in the camp's words", async () => {
  ear.status = 413;
  void start("button", into);
  await heard();
  mic.speak(1);
  await stop();
  expect(dictation().trouble).toEqual({ what: "failed", line: "That was too long to send in one go. Try a shorter stretch." });
  ear.status = 502; ear.error = "Gemini didn't answer.";
  void start("button", into);
  await heard();
  mic.speak(1);
  await stop();
  expect(dictation().trouble).toEqual({ what: "failed", line: "Gemini didn't answer." });
  expect(into).not.toHaveBeenCalled();
  expect(mic.live()).toBe(false);
});

test("a listen ends by itself at the longest clip the page sends", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  void start("button", into);
  await vi.advanceTimersByTimeAsync(0);
  expect(dictation().state).toBe("listening");
  mic.speak(1);
  await vi.advanceTimersByTimeAsync(MAX_SECONDS * 1000 + 200);
  expect(ear.clips.length).toBe(1);
  expect(into).toHaveBeenCalledWith("hello there");
  expect(mic.live()).toBe(false);
});

test("reading aloud stops when listening starts", async () => {
  const hush = vi.spyOn(player, "stop");
  void start("button", into);
  await heard();
  expect(hush).toHaveBeenCalled();
  hush.mockRestore();
});
