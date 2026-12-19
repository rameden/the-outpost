// Dictation's page half: the sound as a 16 kHz WAV file whatever the microphone runs at, and a
// listen from the press to the words, against a stand-in microphone and a stand-in ear.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MAX_SECONDS, RATE, agree, cancel, dictation, dismiss, fit, forgetDictation, level, levelOf, resample, start, stop, wav } from "./dictation.service.ts";
import { NO_KEY, fakeEar, fakeMic, type FakeMic } from "./dictation.fixtures.ts";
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
  expect(dictation()).toEqual({ state: "idle", tell: "Gemini" });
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
  expect(dictation()).toEqual({ state: "idle", tell: "ElevenLabs" });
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

test("an outpost with no speech key says the camp's reason, and no microphone stays open", async () => {
  ear.state = NO_KEY;
  await start("button", into);
  expect(dictation()).toEqual({ state: "idle", trouble: { what: "no-key", line: "This outpost has no Gemini key." } });
  await settle();
  expect(mic.live()).toBe(false);
  // The first time, the microphone isn't asked for at all.
  localStorage.clear();
  forgetDictation();
  await start("button", into);
  expect(dictation().trouble?.what).toBe("no-key");
  expect(mic.opened()).toBe(1);
});

test("a refused microphone, none found, and a page that isn't secure each say so in one line", async () => {
  mic.refuse("NotAllowedError");
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "refused", line: expect.stringMatching(/^The microphone was refused\./) });
  mic.refuse("NotFoundError");
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "no-mic", line: "No microphone found. Plug one in, then try again." });
  mic.insecure();
  ear.asked = 0;
  await start("button", into);
  expect(dictation().trouble).toEqual({ what: "insecure", line: expect.stringMatching(/secure page.*plain HTTP/) });
  expect(ear.asked).toBe(0); // nothing is asked of the camp either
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
  await vi.advanceTimersByTimeAsync(5000);
  expect(dictation()).toEqual({ state: "idle" });
});

test("a tap of the key is too short to hold a word: nothing is sent, and it says to hold it", async () => {
  void start("key", into);
  await heard();
  mic.speak(0.05);
  await stop();
  expect(ear.clips).toEqual([]);
  expect(dictation().trouble?.line).toBe("Hold Ctrl+Shift+Space while you speak, and let go when you're done.");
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
