// Dictation's page half: the sound as a 16 kHz WAV file whatever the microphone runs at, and a
// listen from the press to the words, against a stand-in microphone and a stand-in ear.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_SECONDS, PIECE, RATE, TROUBLE_MS, agree, cancel, onDictation, chooseProvider, chosenOf, dictation, discard, dismiss, fit, keptClip, tryAgain, forgetDictation, heard as wordsSoFar, keyPlace, level, levelOf, listenState, pcm, pieces, providersOf, refusedLine, resample, secretField, start, stop, switchTo, switchToMachine, wav, whereOf } from "./dictation.service.ts";
import { LIVE, MACHINE_WHERE, MODELS, NO_KEY, READY, UNREAD, WHERE, fakeEar, fakeMic, machine, three, withMachine, type FakeMic } from "./dictation.fixtures.ts";
import { setDictateKey } from "../config/shortcuts.ts";
import { dictateLive } from "../stores/prefs.store.ts";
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

test("the sound a piece at a time is sample for sample the sound made whole, at any rate and any size of stretch", () => {
  for (const [rate, stretch] of [[48_000, 1024], [44_100, 1024], [44_100, 333], [8000, 128], [RATE, 1024]] as const) {
    const sound = tone(700, rate, 0.73);
    const cut = pieces(rate), got: Float32Array[] = [];
    for (let at = 0; at < sound.length; at += stretch) got.push(...cut.give(sound.subarray(at, at + stretch)));
    expect(got.every((p) => p.length === PIECE)).toBe(true); // a tenth of a second each
    const rest = cut.rest();
    if (rest) got.push(rest);
    const whole = resample(sound, rate);
    expect(got.reduce((n, p) => n + p.length, 0)).toBe(whole.length);
    expect(got.flatMap((p) => [...p])).toEqual([...whole]);
  }
  expect(pieces(48_000).rest()).toBeNull(); // nothing in, nothing out
});

test("a piece of live sound is its samples as 16-bit PCM, low byte first, with no header", () => {
  const bytes = pcm(Float32Array.from([0, 1, -1, 0.5, 2]));
  expect(bytes.byteLength).toBe(10);
  const v = new DataView(bytes);
  expect([0, 2, 4, 6, 8].map((at) => v.getInt16(at, true))).toEqual([0, 32767, -32768, 16384, 32767]);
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
  expect(keptClip()).toBeUndefined(); // too long once is too long again: nothing to try
  ear.status = 502; ear.error = "Gemini didn't answer.";
  void start("button", into);
  await heard();
  mic.speak(1);
  await stop();
  // Said in the camp's words, with the clip kept to try again (below).
  expect(keptClip()).toEqual({ line: "Gemini didn't answer.", seconds: 1 });
  expect(dictation()).toEqual({ state: "idle" });
  expect(into).not.toHaveBeenCalled();
  expect(mic.live()).toBe(false);
});

// ---------- A clip whose request failed ----------
// One listen of the given length, let go, with the ear answering as it's set to.
async function say(seconds: number, o: { velocity?: boolean } = {}) {
  void start("button", into, null, o);
  await heard();
  mic.speak(seconds);
  await stop();
}
const bytesOf = (b: ArrayBuffer) => Array.from(new Uint8Array(b.slice(0, 4000)));

test("a clip whose request fails is kept, with what went wrong, until it's tried again or discarded", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  ear.status = 502; ear.error = "Gemini didn't answer. Try again.";
  void start("button", into);
  await vi.waitFor(() => expect(dictation().state).toBe("listening"));
  mic.speak(20);
  const stopped = stop();
  await vi.advanceTimersByTimeAsync(200);
  await stopped;
  expect(keptClip()).toEqual({ line: "Gemini didn't answer. Try again.", seconds: 20 });
  expect(ear.clips).toHaveLength(1);
  expect(mic.live()).toBe(false);
  // It doesn't go by itself, as a line on what went wrong does.
  await vi.advanceTimersByTimeAsync(TROUBLE_MS * 6);
  expect(keptClip()?.seconds).toBe(20);
  // The mic starts nothing new meanwhile: a slip of the key can't lose it.
  const opened = mic.opened();
  await start("key", into);
  await start("button", into);
  expect([dictation().state, mic.opened(), ear.clips.length]).toEqual(["idle", opened, 1]);

  // Tried again while it still fails: the same clip, and it's still kept, with the new line.
  ear.error = "Gemini says you've hit its rate limit.";
  ear.status = 429;
  await tryAgain();
  expect(ear.clips).toHaveLength(2);
  expect(bytesOf(ear.clips[1].bytes)).toEqual(bytesOf(ear.clips[0].bytes));
  expect(ear.clips[1].bytes.byteLength).toBe(ear.clips[0].bytes.byteLength);
  expect(keptClip()).toEqual({ line: "Gemini says you've hit its rate limit.", seconds: 20 });
  expect(into).not.toHaveBeenCalled();

  // Tried again once the camp can hear: the words go where the listen would have put them, and it's let go.
  ear.status = 200; ear.text = "twenty seconds of speech";
  const trying = tryAgain();
  expect(keptClip()?.trying).toBe(true);
  await trying;
  expect(into).toHaveBeenCalledExactlyOnceWith("twenty seconds of speech");
  expect(ear.clips).toHaveLength(3);
  expect(ear.clips[2].bytes.byteLength).toBe(ear.clips[0].bytes.byteLength);
  expect(keptClip()).toBeUndefined();
  expect(dictation()).toEqual({ state: "idle" });
  // And the mic listens again.
  void start("button", into);
  await vi.waitFor(() => expect(dictation().state).toBe("listening"));
});

test("discarding a kept clip lets it go, and the mic listens again", async () => {
  ear.status = 502; ear.error = "Gemini didn't answer.";
  await say(2);
  expect(keptClip()).toBeTruthy();
  discard();
  expect(keptClip()).toBeUndefined();
  await tryAgain(); // nothing to try
  expect(ear.clips).toHaveLength(1);
  ear.status = 200;
  await say(1);
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
});

test("every way a clip's request fails keeps it: the provider's error, a camp that can't be reached, an answer that never comes", async () => {
  // The provider's own trouble, and a choice the camp can't read (a 400 with its line).
  for (const [status, error] of [[502, "Couldn't reach Gemini."], [500, "Something broke."], [400, "Dictation is off: camp/listen.json, which says who hears you, is damaged (it isn't whole JSON)."], [401, "Sign in again."]] as const) {
    ear.status = status; ear.error = error;
    await say(1);
    expect(keptClip(), String(status)).toEqual({ line: error, seconds: 1 });
    discard();
  }
  // The camp can't be reached at all.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (String(url).startsWith("/api/listen/clip") ? Promise.reject(new TypeError("Failed to fetch")) : real(url, init))));
  await say(1);
  expect(keptClip()?.line).toMatch(/^Dictation didn't work: /);
  discard();
  vi.stubGlobal("fetch", real);
  // The answer never comes: the wait runs out.
  ear.status = 200;
  ear.wait();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  void start("button", into);
  await vi.waitFor(() => expect(dictation().state).toBe("listening"));
  mic.speak(1);
  const stopped = stop();
  await vi.advanceTimersByTimeAsync(61_000);
  await stopped;
  expect(keptClip()).toEqual({ line: "The outpost didn't answer in time. Try again.", seconds: 1 });
  expect(into).not.toHaveBeenCalled();
});

test("Esc while a kept clip is being tried again stops the try, and the clip is still kept; Esc on a new clip throws that one away", async () => {
  ear.status = 502; ear.error = "Gemini didn't answer.";
  await say(3);
  ear.status = 200;
  ear.wait();
  const trying = tryAgain();
  await vi.waitFor(() => expect(ear.clips).toHaveLength(2));
  cancel();
  ear.land();
  await trying;
  await settle();
  expect(into).not.toHaveBeenCalled();
  expect(keptClip()).toEqual({ line: "Gemini didn't answer.", seconds: 3 });
  expect(dictation()).toEqual({ state: "idle" });
  // Discarded while it's being tried: given up on, and the words that come back go nowhere.
  ear.wait();
  const again = tryAgain();
  await vi.waitFor(() => expect(ear.clips).toHaveLength(3));
  discard();
  ear.land();
  await again;
  await settle();
  expect([keptClip(), dictation().state, into.mock.calls.length]).toEqual([undefined, "idle", 0]);
  // A clip that was never kept, thrown away while it's with the camp, is gone (as before).
  ear.wait();
  void start("button", into);
  await heard();
  mic.speak(1);
  const sent = stop();
  await vi.waitFor(() => expect(ear.clips).toHaveLength(4));
  cancel();
  await sent;
  expect(keptClip()).toBeUndefined();
});

test("Velocity's hold-a-key path keeps its clip too, apart from the box's: tried again as Velocity's, and a new hold lets it go", async () => {
  const heardBy = vi.fn();
  ear.status = 502; ear.error = "Gemini didn't answer.";
  void start("key", heardBy, null, { velocity: true });
  await heard();
  mic.speak(2);
  await stop();
  expect(keptClip(true)).toEqual({ line: "Gemini didn't answer.", seconds: 2 });
  expect(keptClip()).toBeUndefined(); // the message box draws none of it
  expect(dictation()).toEqual({ state: "idle", velocity: true });
  // The box's own mic isn't held up by Velocity's clip, and its failure is kept beside it.
  await say(1);
  expect([keptClip()?.seconds, keptClip(true)?.seconds]).toEqual([1, 2]);
  discard();
  expect(keptClip(true)?.seconds).toBe(2);
  // Tried again: sent as a clip of Velocity's, its words to Velocity.
  ear.status = 200; ear.text = "open the terminal";
  const trying = tryAgain(true);
  await trying;
  expect(ear.clips.at(-1)!.url).toBe("/api/listen/clip?velocity=1&for=gemini");
  expect(heardBy).toHaveBeenCalledExactlyOnceWith("open the terminal");
  expect(keptClip(true)).toBeUndefined();
  expect(into).not.toHaveBeenCalled();
  // A new hold is how a command is said again: the kept one gives way.
  ear.status = 502;
  void start("key", heardBy, null, { velocity: true });
  await heard();
  mic.speak(1);
  await stop();
  expect(keptClip(true)).toBeTruthy();
  ear.status = 200;
  void start("key", heardBy, null, { velocity: true });
  expect(keptClip(true)).toBeUndefined();
  await heard();
  cancel();
});

// ---------- A kept clip, and who would hear it now ----------
const ON_MACHINE = withMachine(three(), machine({ ready: true, reason: undefined, state: "idle", models: MODELS.map((m) => ({ ...m, fetched: true })) }), true);

test("a clip said for this machine isn't sent to a provider chosen since: Try again asks first, with where your voice would go", async () => {
  localStorage.setItem("camp-dictation-told", "this machine");
  ear.state = ON_MACHINE;
  ear.status = 502; ear.error = "The on-machine model stopped while it was listening. Try again: it starts afresh.";
  await say(3);
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?for=machine"]);
  expect(keptClip()).toEqual({ line: ear.error, seconds: 3 });
  // The choice becomes Gemini (Settings, another window, or the file removed so the default steps in), and it could hear.
  ear.state = three("gemini");
  ear.status = 200; ear.text = "heard by Google";
  await tryAgain();
  expect(ear.clips).toHaveLength(1); // nothing more was sent
  expect(into).not.toHaveBeenCalled();
  expect(keptClip()).toEqual({ line: ear.error, seconds: 3, ask: { id: "gemini", name: "Gemini", where: WHERE.gemini } });
  expect(dictation()).toEqual({ state: "idle" });
  // Pressing Try again any number of times is no yes.
  await tryAgain();
  await tryAgain();
  expect(ear.clips).toHaveLength(1);
  // A yes to someone who is no longer the one chosen is no yes either: asked again, for the new one.
  ear.state = three("openai");
  await tryAgain(false, { agree: true });
  expect(ear.clips).toHaveLength(1);
  expect(keptClip()?.ask).toEqual({ id: "openai", name: "OpenAI", where: WHERE.openai });
  // Yes to the one named: sent, as spoken for them, and they're who you've been told of.
  await tryAgain(false, { agree: true });
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?for=machine", "/api/listen/clip?for=openai"]);
  expect(into).toHaveBeenCalledExactlyOnceWith("heard by Google");
  expect(keptClip()).toBeUndefined();
  expect(localStorage.getItem("camp-dictation-told")).toBe("OpenAI");
});

test("a kept clip goes again without asking when the one it was said for still hears; back with them after a change, the same", async () => {
  ear.state = three("openai");
  localStorage.setItem("camp-dictation-told", "OpenAI");
  ear.status = 502; ear.error = "OpenAI couldn't hear that clip.";
  await say(1);
  ear.state = three("gemini");
  await tryAgain();
  expect(keptClip()?.ask?.id).toBe("gemini");
  ear.state = three("openai");
  ear.status = 200;
  await tryAgain();
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?for=openai", "/api/listen/clip?for=openai"]);
  expect(into).toHaveBeenCalledOnce();
});

test("a kept clip isn't sent while nobody can hear: the choice unreadable, or the chosen one not ready", async () => {
  ear.status = 502; ear.error = "Gemini didn't answer.";
  await say(1);
  ear.status = 200;
  for (const state of [UNREAD, NO_KEY]) {
    ear.state = state;
    await tryAgain();
    expect(ear.clips).toHaveLength(1);
    expect(keptClip()).toEqual({ line: state.reason, seconds: 1 });
  }
  // And when the camp can't be asked who hears, it isn't sent on a guess.
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => (url === "/api/listen/state" ? Promise.reject(new TypeError("Failed to fetch")) : real(url, init))));
  await tryAgain();
  expect(ear.clips).toHaveLength(1);
  expect(keptClip()?.seconds).toBe(1);
  vi.stubGlobal("fetch", real);
  ear.state = READY;
  await tryAgain();
  expect(into).toHaveBeenCalledOnce();
});

test("the camp turns down a clip said for someone who no longer hears (the choice changed while you spoke): it's kept, and trying again asks", async () => {
  void start("button", into);
  await heard();
  mic.speak(2);
  // Changed between the microphone opening and the clip going: the camp answers 409 and sends it to nobody.
  ear.state = three("openai");
  ear.status = 409; ear.error = "That was said for Gemini to hear, and OpenAI hears now, so it wasn't sent.";
  await stop();
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?for=gemini"]);
  expect(keptClip()).toEqual({ line: ear.error, seconds: 2 });
  ear.status = 200;
  await tryAgain();
  expect(ear.clips).toHaveLength(1);
  expect(keptClip()?.ask?.id).toBe("openai");
});

test("a live listen says who it's for when it starts, and its sound kept after a failure is asked about like any kept clip", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  expect(ear.live.started).toEqual([{ for: "gemini" }]);
  ear.live.words("ship it");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it"));
  ear.live.failed("Who hears you changed while you were speaking, so Gemini was sent no more of it.", 409);
  await vi.waitFor(() => expect(keptClip()).toBeTruthy());
  ear.state = ON_MACHINE;
  await tryAgain();
  expect(ear.clips).toEqual([]);
  expect(keptClip()?.ask).toEqual({ id: "machine", name: "this machine", where: MACHINE_WHERE });
  await tryAgain(false, { agree: true });
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?for=machine"]);
});

test("Velocity's kept clip, with someone else hearing now, is let go with a line: a command is said again, not sent on", async () => {
  const heardBy = vi.fn();
  ear.status = 502; ear.error = "Gemini didn't answer.";
  void start("key", heardBy, null, { velocity: true });
  await heard();
  mic.speak(1);
  await stop();
  ear.state = three("openai");
  ear.status = 200;
  await tryAgain(true);
  expect(ear.clips).toHaveLength(1);
  expect(keptClip(true)).toBeUndefined();
  expect(dictation()).toEqual({ state: "idle", velocity: true, trouble: { what: "failed", line: "Who hears you changed since you said that, so it wasn't sent. Say it again." } });
  expect(heardBy).not.toHaveBeenCalled();
});

// ---------- Nothing opens the microphone for a box that isn't on screen ----------
// The camp's answer to a choice, held until the test lets it go.
function holdChoice() {
  const real = globalThis.fetch;
  let go!: () => void;
  const held = new Promise<void>((ok) => { go = ok; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { if (url === "/api/listen/set" || url === "/api/listen/fetch") await held; return real(url, init); }));
  return go;
}

test("a provider switched to in the setup, answered after you've left: the choice stands, and no microphone opens", async () => {
  ear.state = three("gemini", ["elevenlabs", "openai"]);
  localStorage.setItem("camp-dictation-told", "OpenAI"); // (already said yes to OpenAI: nothing else would stand in the way)
  let onScreen = true;
  const here = () => onScreen;
  await start("button", into, null, { here });
  expect(dictation().setup).toBeTruthy();
  await vi.waitFor(() => expect(mic.live()).toBe(false)); // (the press's own microphone, let go when the setup came up)
  const opened = mic.opened();
  const answer = holdChoice();
  const switching = switchTo("openai", into, null, here);
  onScreen = false; // to Projects, say, before the camp answers
  answer();
  await switching;
  await settle();
  expect(ear.chosen).toEqual(["openai"]);
  expect([dictation().state, mic.opened(), mic.live()]).toEqual(["idle", opened, false]);
  // Still on screen, the same switch goes on to listen.
  onScreen = true;
  ear.state = three("gemini", ["elevenlabs", "openai"]);
  await start("button", into, null, { here });
  await switchTo("openai", into, null, here);
  await heard();
  expect(mic.live()).toBe(true);
});

test("this machine switched to in the setup, answered after you've left: no microphone opens", async () => {
  ear.state = withMachine(three("gemini", ["openai"]), machine({ ready: true, reason: undefined, state: "idle", models: MODELS.map((m) => ({ ...m, fetched: true })) }));
  localStorage.setItem("camp-dictation-told", "this machine");
  let onScreen = true;
  const here = () => onScreen;
  await start("button", into, null, { here });
  await vi.waitFor(() => expect(mic.live()).toBe(false));
  const opened = mic.opened();
  const answer = holdChoice();
  const switching = switchToMachine(into, null, here);
  onScreen = false;
  answer();
  expect(await switching).toBe("");
  await settle();
  expect([dictation().state, mic.opened(), mic.live()]).toEqual(["idle", opened, false]);
});

test("a yes to who hears you, and a press, each open nothing once the box is off screen; one that leaves while the microphone opens lets it go", async () => {
  let onScreen = false;
  const here = () => onScreen;
  // A press that arrives for a box that's gone.
  await start("button", into, null, { here });
  expect([dictation().state, mic.opened(), ear.asked]).toEqual(["idle", 0, 0]);
  // A yes given as you leave.
  localStorage.removeItem("camp-dictation-told");
  onScreen = true;
  await start("button", into, null, { here });
  expect(dictation().tell).toBe("Gemini");
  onScreen = false;
  await agree(into, null, here);
  expect([dictation().state, mic.opened()]).toEqual(["idle", 0]);
  // Left while the browser's prompt is up: the microphone it then gives is let go, and nothing listens.
  onScreen = true;
  localStorage.setItem("camp-dictation-told", "Gemini");
  forgetDictation();
  localStorage.setItem("camp-dictation-told", "Gemini");
  mic.hold();
  const starting = start("button", into, null, { here });
  await vi.waitFor(() => expect(mic.getUserMedia).toHaveBeenCalled());
  onScreen = false;
  mic.allow();
  await starting;
  await settle();
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
  expect(ear.clips).toEqual([]);
});

// ---------- The page hidden or closed ----------
const hide = (how: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => how });
  document.dispatchEvent(new Event("visibilitychange"));
};
afterEach(() => { delete (document as { visibilityState?: unknown }).visibilityState; });

test("the page hidden: the box's listen ends as letting go ends it, with the microphone off at once and the words still written down", async () => {
  void start("button", into);
  await heard();
  mic.speak(1);
  hide("hidden");
  expect(mic.live()).toBe(false);
  expect(dictation().state).toBe("sending");
  await vi.waitFor(() => expect(into).toHaveBeenCalledExactlyOnceWith("hello there"));
  expect(ear.clips).toHaveLength(1);
  // Coming back starts nothing by itself.
  hide("visible");
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
});

test("the page hidden while the microphone is still opening: none is left open when it arrives", async () => {
  mic.hold();
  void start("button", into);
  await vi.waitFor(() => expect(mic.getUserMedia).toHaveBeenCalled());
  await settle();
  hide("hidden");
  mic.allow();
  await settle();
  await settle();
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
  expect(ear.clips).toEqual([]);
});

test("the page hidden during a listen of Velocity's: thrown away, since half a command is no command", async () => {
  const heardBy = vi.fn();
  void start("button", heardBy, null, { velocity: true });
  await heard();
  mic.speak(1);
  hide("hidden");
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
  await settle();
  expect(ear.clips).toEqual([]);
  expect(heardBy).not.toHaveBeenCalled();
});

test("the page closed: the microphone is off, a live listen is cancelled at the camp, and a clip on its way is given up on", async () => {
  ear.state = LIVE;
  void start("button", into);
  await heard();
  mic.speak(0.5);
  await vi.waitFor(() => expect(ear.live.id).toBeTruthy());
  window.dispatchEvent(new Event("pagehide"));
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
  await vi.waitFor(() => expect(ear.live.cancels).toEqual([ear.live.id]));
  // A clip already with the camp.
  ear.state = READY;
  ear.wait();
  void start("button", into);
  await heard();
  mic.speak(1);
  const sent = stop();
  await vi.waitFor(() => expect(ear.clips).toHaveLength(1));
  window.dispatchEvent(new Event("pagehide"));
  ear.land();
  await sent;
  await settle();
  expect(into).not.toHaveBeenCalled();
  expect([dictation().state, mic.live(), keptClip()]).toEqual(["idle", false, undefined]);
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

// ---------- Live words ----------

// The clip's samples (after its 44-byte header), as the live pieces carry them.
const clipSamples = (bytes: ArrayBuffer) => new Int16Array(bytes.slice(44));
const sounded = (n = 1) => vi.waitFor(() => expect(ear.live.sound.length).toBeGreaterThanOrEqual(n));

test("live: the sound goes as it's spoken, the words so far come back, and letting go hands on the final text", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  await vi.waitFor(() => expect(ear.live.streams.length).toBe(1));
  expect(ear.live.starts).toBe(1);
  // The stream is read with the key in a header: the address carries the listen's name and nothing else.
  expect(ear.live.streams[0]).toMatchObject({ url: "/api/listen/live/events?id=L1", open: true });
  expect(ear.live.streams[0].token).not.toBeNull();
  mic.speak(1);
  await sounded(9);
  expect(ear.live.sound.map((p) => p.seq)).toEqual(ear.live.sound.map((_, i) => i)); // numbered from 0
  expect(ear.live.sound.every((p) => p.bytes.byteLength === PIECE * 2)).toBe(true);  // a tenth of a second: 3,200 bytes
  expect(wordsSoFar()).toBe("");
  ear.live.words("ship it");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it"));
  ear.live.words("ship it today"); // the whole of it each time: it replaces what was shown
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it today"));
  expect(into).not.toHaveBeenCalled(); // the words so far are never handed on
  ear.live.text = "Ship it today.";
  await stop();
  expect(into).toHaveBeenCalledExactlyOnceWith("Ship it today.");
  expect(wordsSoFar()).toBe("");
  expect(dictation()).toEqual({ state: "idle" });
  // Every piece was counted for the camp to wait on, and all of the sound went: a second of it.
  expect(ear.live.stops).toEqual([{ id: "L1", pieces: ear.live.sound.length }]);
  expect(ear.live.samples().length).toBe(RATE);
  expect(ear.clips).toEqual([]);   // no clip as well
  expect(ear.live.cancels).toEqual([]);
  expect(ear.live.streams[0].open).toBe(false); // closed on the final text
  expect(mic.live()).toBe(false);
  expect(mic.closed()).toBe(true);
});

test("a listen for Velocity says so to the camp, clip and live; dictation's own doesn't", async () => {
  // A clip: ?velocity=1 on Velocity's, nothing on dictation's.
  void start("key", into, null, { velocity: true });
  await heard();
  mic.speak(1);
  await stop();
  void start("key", into);
  await heard();
  mic.speak(1);
  await stop();
  // (Each also says who it was spoken for: the provider the camp named when the microphone opened.)
  expect(ear.clips.map((c) => c.url)).toEqual(["/api/listen/clip?velocity=1&for=gemini", "/api/listen/clip?for=gemini"]);
  // Live: { velocity: true } in the start's body on Velocity's, an empty body on dictation's.
  ear.state = LIVE;
  void start("key", into, null, { velocity: true });
  await heard();
  await vi.waitFor(() => expect(ear.live.starts).toBe(1));
  await stop();
  void start("key", into);
  await heard();
  await vi.waitFor(() => expect(ear.live.starts).toBe(2));
  await stop();
  expect(ear.live.started).toEqual([{ velocity: true, for: "gemini" }, { for: "gemini" }]);
});

test("a listen of Velocity's is marked as Velocity's in every state, so the message box draws none of it", async () => {
  const seen: unknown[] = [];
  const off = onDictation(() => seen.push({ ...dictation() }));
  void start("key", into, null, { velocity: true });
  expect(dictation()).toEqual({ state: "asking", by: "key", velocity: true });
  await heard();
  mic.speak(1);
  await stop();
  off();
  expect(seen.length).toBeGreaterThanOrEqual(4); // asking, listening, sending, idle
  expect(seen.every((d) => (d as { velocity?: boolean }).velocity === true)).toBe(true);
  // What goes wrong is Velocity's too, for its bar to say.
  void start("key", into, null, { velocity: true });
  await heard();
  await stop(); // nothing said
  expect(dictation()).toMatchObject({ state: "idle", velocity: true, trouble: { what: "nothing" } });
  expect(dictation().trouble?.line).toContain("Ctrl");
  // Dictation's own listen carries no mark.
  void start("key", into);
  expect(dictation()).toEqual({ state: "asking", by: "key" });
});

test("live: the pieces are the same sound a clip would have carried", async () => {
  ear.state = LIVE;
  void start("button", into);
  await heard();
  mic.speak(0.75);
  await stop();
  const live = ear.live.samples();
  forgetDictation();
  dictateLive.set(false);
  void start("button", into);
  await heard();
  mic.speak(0.75);
  await stop();
  expect([...live]).toEqual([...clipSamples(ear.clips[0].bytes)]);
});

test("live: throwing it away cancels the listen at the camp, clears the words and hands on nothing", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.words("ship it");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it"));
  cancel();
  expect(wordsSoFar()).toBe("");
  expect(dictation()).toEqual({ state: "idle" });
  expect(mic.live()).toBe(false);
  await vi.waitFor(() => expect(ear.live.cancels).toEqual(["L1"]));
  expect(ear.live.streams[0].open).toBe(false);
  await settle();
  expect(into).not.toHaveBeenCalled();
  expect(ear.live.stops).toEqual([]);
  expect(ear.clips).toEqual([]);
});

test("live: sound the camp answers 409 means the listen is over: recording stops, and how it ended is read", async () => {
  ear.state = LIVE;
  void start("button", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.words("ship it");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it"));
  // The camp ended it at its cap with what it had heard; the page's stream has dropped, so it
  // learns of it from the next piece of sound.
  ear.live.streams[0].open = false;
  ear.live.over = { text: "Ship it." };
  mic.speak(0.2);
  await vi.waitFor(() => expect(into).toHaveBeenCalledExactlyOnceWith("Ship it."));
  expect(ear.live.stops.length).toBe(1);
  expect(mic.live()).toBe(false);
  expect(dictation()).toEqual({ state: "idle" });
  expect(wordsSoFar()).toBe("");
});

test("live: the camp's own final text (its cap) ends the listen and goes in, without the key being let go", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.final("Five minutes of it.");
  await vi.waitFor(() => expect(into).toHaveBeenCalledExactlyOnceWith("Five minutes of it."));
  expect(mic.live()).toBe(false);
  expect(dictation()).toEqual({ state: "idle" });
  expect(ear.live.stops).toEqual([]); // the event said it all
});

test("live: a start the camp turns down falls back to a clip of the same recording, and nothing is lost", async () => {
  ear.state = LIVE;
  ear.live.refuse = { status: 429, error: "Too many are listening at once." };
  void start("key", into);
  await heard();
  mic.speak(1);
  await vi.waitFor(() => expect(ear.live.starts).toBe(1));
  await stop();
  expect(dictation()).toEqual({ state: "idle" }); // nothing said of it: the words are there
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
  expect(ear.clips.length).toBe(1);
  expect(ear.clips[0].bytes.byteLength).toBe(44 + RATE * 2); // all of the second that was spoken
  expect(ear.live.sound).toEqual([]);
  expect(ear.live.stops).toEqual([]);
});

test("live: a start that's still out when you let go, and then fails, sends the clip then", async () => {
  ear.state = LIVE;
  let fail!: () => void;
  const answer = ear.live.answer;
  ear.live.answer = (url, init) => (url === "/api/listen/live/start" ? new Promise<Response>((_, no) => { fail = () => no(new TypeError("Failed to fetch")); }) : answer(url, init));
  void start("key", into);
  await heard();
  mic.speak(1);
  const done = stop();
  await settle();
  expect(dictation().state).toBe("sending");
  expect(ear.clips).toEqual([]);
  fail();
  await done;
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
  expect(ear.clips[0].bytes.byteLength).toBe(44 + RATE * 2);
});

test("live: a failure before any words have shown falls back to a clip too, while listening or once let go", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.failed("Gemini didn't accept the outpost's key. Connect it again in Settings → Models.", 400);
  await vi.waitFor(() => expect(ear.live.streams[0].open).toBe(false));
  expect(dictation()).toEqual({ state: "listening", by: "key" }); // still listening: it's a clip's listen now
  mic.speak(0.5);
  await stop();
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
  expect(ear.clips[0].bytes.byteLength).toBe(44 + RATE * 2); // both halves, from the first sample
  expect(ear.live.stops).toEqual([]);

  // And when the failure is only found on letting go (stop's answer):
  into.mockClear();
  ear.clips.length = 0;
  void start("key", into);
  await heard();
  mic.speak(1);
  await sounded();
  ear.live.over = { error: "Couldn't reach Gemini. Check the connection and try again.", status: 502 };
  await stop();
  expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
  expect(ear.clips[0].bytes.byteLength).toBe(44 + RATE * 2);
});

test("live: a failure after words have shown says what went wrong, and that the words so far are gone", async () => {
  ear.state = LIVE;
  void start("key", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.words("ship it");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship it"));
  ear.live.failed("Gemini closed the connection before it had finished. Try again.");
  await vi.waitFor(() => expect(keptClip()).toBeTruthy());
  // The words that showed are gone, but the page has all of the sound: it's kept as a clip.
  expect(keptClip()).toEqual({ line: "Gemini closed the connection before it had finished. Try again.", seconds: 1 });
  expect(dictation()).toEqual({ state: "idle" });
  expect(wordsSoFar()).toBe("");
  expect(mic.live()).toBe(false);
  await stop();
  await settle();
  expect(into).not.toHaveBeenCalled();
  expect(ear.clips).toEqual([]); // no clip by itself: the brief is that words once shown aren't swapped for a second hearing
  // Asked for, it's heard again as a clip.
  ear.text = "ship it today";
  await tryAgain();
  expect(ear.clips).toHaveLength(1);
  expect(new Uint8Array(ear.clips[0].bytes).byteLength).toBe(44 + 0.5 * RATE * 2);
  expect(into).toHaveBeenCalledExactlyOnceWith("ship it today");
  expect(keptClip()).toBeUndefined();
});

test("live: the camp letting the listen go after words have shown (no sound reached it) is said the same way", async () => {
  ear.state = LIVE;
  void start("button", into);
  await heard();
  mic.speak(0.5);
  await sounded();
  ear.live.words("ship");
  await vi.waitFor(() => expect(wordsSoFar()).toBe("ship"));
  ear.live.left();
  await vi.waitFor(() => expect(keptClip()?.line).toBe("The outpost stopped listening: no sound reached it for a few seconds."));
  expect(into).not.toHaveBeenCalled();
});

test("live: a provider without live words, an older camp, and the switch turned off all send a clip as before", async () => {
  for (const [state, on] of [[{ ...three("elevenlabs"), live: false }, true], [READY, true], [three(), true], [LIVE, false]] as const) {
    forgetDictation();
    localStorage.setItem("camp-dictation-told", state.providerName!);
    into.mockClear();
    ear = fakeEar({ state });
    dictateLive.set(on);
    void start("key", into);
    await heard();
    mic.speak(1);
    await stop();
    expect(into).toHaveBeenCalledExactlyOnceWith("hello there");
    expect(ear.clips.length).toBe(1);
    expect(ear.live.starts).toBe(0);
    expect(ear.live.sound).toEqual([]);
  }
  expect(localStorage.getItem("camp-dictate-live")).toBe("0"); // the switch is kept in this browser
});

test("live: a tap is on until the next press, and too short a one cancels the listen and sends nothing", async () => {
  ear.state = LIVE;
  void start("tap", into);
  await heard();
  expect(dictation()).toEqual({ state: "listening", by: "tap" });
  mic.speak(1);
  await sounded();
  ear.live.text = "tapped";
  await stop();
  expect(into).toHaveBeenCalledExactlyOnceWith("tapped");

  into.mockClear();
  void start("tap", into);
  await heard();
  mic.speak(0.05);
  await stop();
  expect(dictation().trouble).toEqual({ what: "nothing", line: "Nothing was heard." });
  await vi.waitFor(() => expect(ear.live.cancels).toEqual(["L2"]));
  expect(ear.live.stops.length).toBe(1); // the first listen's only
  expect(into).not.toHaveBeenCalled();
});

test("live: nothing said comes back as no words, and says so", async () => {
  ear.state = LIVE;
  ear.live.text = "";
  void start("button", into);
  await heard();
  mic.speak(1, 0);
  await stop();
  expect(dictation().trouble).toEqual({ what: "nothing", line: "Nothing was heard." });
  expect(into).not.toHaveBeenCalled();
  expect(ear.clips).toEqual([]);
});

test("live: reading aloud stops when listening starts, and the meter still moves", async () => {
  ear.state = LIVE;
  const quiet = vi.spyOn(player, "stop");
  void start("key", into);
  await heard();
  expect(quiet).toHaveBeenCalled();
  mic.speak(0.3);
  expect(level()).toBeGreaterThan(0);
  cancel();
  quiet.mockRestore();
});

// ---------- The setup, with a model on this machine ----------

test("the setup carries the machine as the camp tells of it, and choosing it there starts its model's download", async () => {
  ear.state = withMachine(three("gemini", ["openai"]), machine());
  await start("button", into);
  expect(dictation().setup?.machine).toMatchObject({ state: "missing", model: "moonshine-base" });
  expect(await switchToMachine(into)).toBe("settings"); // not ready yet: Settings → Voice shows the download
  expect(ear.chosen).toEqual(["machine"]);
  expect(ear.fetched).toEqual(["moonshine-base"]);
  expect(dictation()).toEqual({ state: "idle" });
  expect(mic.live()).toBe(false);
});

test("a machine whose model is already here is used from the setup like any provider", async () => {
  const here = machine({ ready: true, reason: undefined, state: "idle" });
  here.models[0].fetched = true;
  ear.state = withMachine(three("gemini", []), here);
  await start("button", into);
  expect(await switchToMachine(into)).toBe("heard");
  expect(ear.fetched).toEqual([]);
  // As with any provider you haven't used here: where your voice goes is said first.
  await vi.waitFor(() => expect(dictation()).toEqual({ state: "idle", tell: "this machine", where: "Your voice stays on this machine: the model runs here, and nothing is sent anywhere." }));
});

test("a download the camp turns down says why in the setup, which stays", async () => {
  ear.state = withMachine(three("gemini", []), machine());
  await start("button", into);
  ear.refuse = "This machine has no room for it.";
  expect(await switchToMachine(into)).toBe("");
  expect(dictation().setup).toMatchObject({ error: "This machine has no room for it." });
});
