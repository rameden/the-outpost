// Narration's voice (voice.ts): who reads and who takes over when they can't, when a star lights,
// each way it's hushed, and that it never waits on a voice that isn't coming. Stand-ins play the
// camp's speech route, the browser's player and the browser's own voice: nothing here makes a sound.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chunkText, player, readAloud, reading } from "../services/readaloud.service.ts";
import { narration } from "./narrate.ts";
import type { Star } from "./layout.ts";
import { STOP_MS } from "./play.ts";
import { BREATH_MS, BROWSER_START_MS, STALL_MS, START_MS, browserVoice, keepNarration, narrationKept, narrator, outpostVoice, pickVoice, tellingLine, type Hearing, type Speaker, type Telling } from "./voice.ts";

const star = (name: string, stop = 0): Star => ({ id: `${stop}:${name}`, stop, mark: "new", name, file: "f.ts", line: 1, added: 1, removed: 0, count: 1, pieces: [name] });
const STARS = [star("badgesShown()"), star("fullState()"), star("sawBadges()", 1)];
const SCRIPTS = ["Here the server decides. Then badgesShown builds it and fullState adds it. The page reads that.", "Later sawBadges clears the flag. Nothing else moves."];
const lines = (i: number) => (SCRIPTS[i] === undefined ? null : narration(SCRIPTS[i], i, STARS));

// A voice the test drives: what it was asked to read, and the hearing to report through.
type Asked = { text: string; cuts: readonly number[]; on: Hearing; hushed: boolean };
const voice = (asked: Asked[], first?: (a: Asked) => void): Speaker => (text, cuts, on) => {
  const a: Asked = { text, cuts, on, hushed: false };
  asked.push(a);
  first?.(a);
  return () => { a.hushed = true; };
};

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { player.stop(); player.dismiss(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("saying a stop", () => {
  const set = (voices: Parameters<typeof narrator>[0]["voices"]) => {
    const lit: string[][] = [], told: Telling[] = [];
    const say = narrator({ lines, light: (s) => lit.push(s), voices, tell: (t) => told.push(t) });
    return { say, lit, told };
  };

  it("reads the stop's script, lights each star at its name to the end of its sentence, and is done a breath after the voice ends", () => {
    const asked: Asked[] = [], done = vi.fn();
    const { say, lit, told } = set([{ via: "outpost", speak: voice(asked) }]);
    say(0, done);
    const n = lines(0)!, a = asked[0];
    expect(a.text).toBe("Here the server decides. Then badges shown builds it and full state adds it. The page reads that.");
    expect(a.cuts).toEqual(n.sentences.map((s) => s.from));
    expect(told).toEqual([{ via: "outpost" }]);

    a.on.at(0, true);
    expect(lit).toEqual([]); // the first sentence names nothing
    a.on.at(n.text.indexOf("badges shown"), true);
    expect(lit.at(-1)).toEqual(["0:badgesShown()"]);
    a.on.at(n.text.indexOf("builds"), true);
    expect(lit.length).toBe(1); // nothing changed, so nothing is lit again
    a.on.at(n.text.indexOf("full state"), true);
    expect(lit.at(-1)).toEqual(["0:badgesShown()", "0:fullState()"]);
    a.on.at(n.text.indexOf("The page"), true);
    expect(lit.at(-1)).toEqual([]);

    a.on.end();
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(BREATH_MS);
    expect(done).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(told).toEqual([{ via: "outpost" }]);
  });

  it("a voice that doesn't say where each word is lights a sentence's stars as it starts, and the page is told", () => {
    const asked: Asked[] = [];
    const { say, lit, told } = set([{ via: "outpost", speak: voice(asked) }]);
    say(0, vi.fn());
    const n = lines(0)!;
    asked[0].on.at(3, false);
    expect(lit).toEqual([]);
    asked[0].on.at(n.sentences[1].from, false);
    expect(lit.at(-1)).toEqual(["0:badgesShown()", "0:fullState()"]);
    expect(told.at(-1)).toEqual({ via: "outpost", bySentence: true });
    asked[0].on.at(n.sentences[2].from + 2, false);
    expect(lit.at(-1)).toEqual([]);
  });

  it("hushed, it stops the voice, puts the stars out and never says it's done", () => {
    const asked: Asked[] = [], done = vi.fn();
    const { say, lit } = set([{ via: "browser", speak: voice(asked) }]);
    const hush = say(0, done);
    asked[0].on.at(lines(0)!.text.indexOf("badges shown"), true);
    hush();
    expect(asked[0].hushed).toBe(true);
    expect(lit.at(-1)).toEqual([]);
    asked[0].on.at(60, true); asked[0].on.end(); // a voice that reports late is not heard
    vi.advanceTimersByTime(BREATH_MS + STOP_MS);
    expect(done).not.toHaveBeenCalled();
    expect(lit.at(-1)).toEqual([]);
    // Hushed in the breath after the voice ended: still not done.
    const again = say(1, done);
    asked[1].on.end();
    again();
    vi.advanceTimersByTime(BREATH_MS);
    expect(done).not.toHaveBeenCalled();
  });

  it("cut short by something else that took the voice, it says so: Play pauses there", () => {
    const asked: Asked[] = [], done = vi.fn();
    const { say, lit } = set([{ via: "outpost", speak: voice(asked) }]);
    say(0, done);
    asked[0].on.at(lines(0)!.text.indexOf("badges shown"), true);
    asked[0].on.cut();
    expect(done).toHaveBeenCalledExactlyOnceWith("cut");
    expect(lit.at(-1)).toEqual([]);
  });

  it("goes by what the voice last said of where it is: a part with no timings lights by sentence, the next by word again", () => {
    const asked: Asked[] = [];
    const { say, lit, told } = set([{ via: "outpost", speak: voice(asked) }]);
    say(0, vi.fn());
    const n = lines(0)!;
    asked[0].on.at(4, true);
    asked[0].on.at(n.sentences[1].from, false);
    expect(lit.at(-1)).toEqual(["0:badgesShown()", "0:fullState()"]);
    expect(told.at(-1)).toEqual({ via: "outpost", bySentence: true });
    asked[0].on.at(n.text.indexOf("badges shown"), true);
    expect(lit.at(-1)).toEqual(["0:badgesShown()"]);
    expect(told.at(-1)).toEqual({ via: "outpost" });
  });

  it("the microphone opening in the breath after the voice pauses Play there", () => {
    const asked: Asked[] = [], done = vi.fn();
    const { say } = set([{ via: "outpost", speak: voice(asked) }]);
    say(0, done);
    asked[0].on.end();
    player.stop(); // (what dictation and Velocity do as the microphone opens)
    expect(done).toHaveBeenCalledExactlyOnceWith("cut");
    vi.advanceTimersByTime(BREATH_MS);
    expect(done).toHaveBeenCalledTimes(1);
    // Once the breath is over, or the stop was hushed in it, there's nothing of it left to stop.
    const next = vi.fn();
    say(1, next);
    asked[1].on.end();
    vi.advanceTimersByTime(BREATH_MS);
    player.stop();
    expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    const third = vi.fn(), hush = say(1, third);
    asked[2].on.end();
    hush();
    player.stop();
    vi.advanceTimersByTime(BREATH_MS);
    expect(third).not.toHaveBeenCalled();
  });

  it("when Outpost's voice fails, the browser's takes over from the sentence it had reached, and stays for the stops after", () => {
    const outpost: Asked[] = [], browser: Asked[] = [], done = vi.fn();
    const { say, told } = set([{ via: "outpost", speak: voice(outpost) }, { via: "browser", speak: voice(browser) }]);
    say(0, done);
    const n = lines(0)!;
    outpost[0].on.at(n.text.indexOf("builds"), true);
    outpost[0].on.fail("Your ElevenLabs plan has no characters left this month.");
    expect(browser[0].text).toBe("Then badges shown builds it and full state adds it. The page reads that.");
    expect(browser[0].cuts).toEqual([0, n.sentences[2].from - n.sentences[1].from]);
    expect(told.at(-1)).toEqual({ via: "browser", why: "Outpost's voice couldn't read this: Your ElevenLabs plan has no characters left this month." });
    outpost[0].on.end(); // (the one that failed is no longer heard)
    expect(done).not.toHaveBeenCalled();
    browser[0].on.end();
    vi.advanceTimersByTime(BREATH_MS);
    expect(done).toHaveBeenCalledTimes(1);
    // The next stop goes straight to the browser's voice.
    say(1, done);
    expect(outpost.length).toBe(1);
    expect(browser[1].text).toBe("Later saw badges clears the flag. Nothing else moves.");
  });

  it("a star the next voice names lights where that voice is, not where the first was", () => {
    const outpost: Asked[] = [], browser: Asked[] = [];
    const { say, lit } = set([{ via: "outpost", speak: voice(outpost) }, { via: "browser", speak: voice(browser) }]);
    say(0, vi.fn());
    outpost[0].on.at(30, true);
    outpost[0].on.fail("busy");
    browser[0].on.at(browser[0].text.indexOf("full state"), true);
    expect(lit.at(-1)).toEqual(["0:badgesShown()", "0:fullState()"]);
  });

  it("when no voice can read, the clock moves Play on and the page says why", () => {
    const done = vi.fn();
    const { say, told } = set([{ via: "outpost", speak: (_t, _c, on) => { on.fail("the sound didn't start."); return () => {}; } }, { via: "browser", speak: (_t, _c, on) => { on.fail("This browser has no voice."); return () => {}; } }]);
    const hush = say(0, done);
    expect(told.at(-1)).toEqual({ via: "clock", why: "Outpost's voice couldn't read this: the sound didn't start. This browser has no voice." });
    vi.advanceTimersByTime(STOP_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledExactlyOnceWith(undefined);
    hush();
    // And the clock is hushed like a voice.
    const other = vi.fn(), stop = say(1, other);
    stop();
    vi.advanceTimersByTime(STOP_MS);
    expect(other).not.toHaveBeenCalled();
  });

  it("a stop with no script, and no voices at all, go by the clock too", () => {
    const done = vi.fn();
    const none = set([]);
    none.say(0, done);
    expect(none.told).toEqual([{ via: "clock" }]);
    vi.advanceTimersByTime(STOP_MS);
    expect(done).toHaveBeenCalledTimes(1);
    const asked: Asked[] = [], empty = set([{ via: "browser", speak: voice(asked) }]);
    empty.say(7, done);
    expect(asked).toEqual([]);
    expect(empty.told).toEqual([{ via: "clock", why: "This stop has no script to read." }]);
  });
});

// ---------- Outpost's voice: the camp's speech, played by the browser ----------

class FakeAudio {
  static all: FakeAudio[] = [];
  src = ""; playbackRate = 1; paused = true; currentTime = 0; duration = NaN;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { FakeAudio.all.push(this); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ""; }
}
const hearing = () => {
  const heard: [number, boolean][] = [], on = { at: vi.fn((c: number, x: boolean) => { heard.push([c, x]); }), end: vi.fn(), cut: vi.fn(), fail: vi.fn() };
  return { heard, on };
};
const b64 = (s: string) => btoa(s);

describe("Outpost's voice", () => {
  const asked: any[] = [];
  let answer: (body: any) => Response | Promise<Response>;
  beforeEach(() => {
    asked.length = 0; FakeAudio.all.length = 0;
    vi.stubGlobal("Audio", FakeAudio);
    URL.createObjectURL = vi.fn(() => "blob:speech");
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { const body = JSON.parse(String(init?.body)); asked.push({ path, ...body }); return answer(body); }));
  });
  const TEXT = "One two. Three four.";
  const timed = (starts: number[] | null) => (body: any) => new Response(JSON.stringify({ audio: b64(`mp3:${body.text}`), starts, cached: false }));

  it("asks the camp for the speech with its timings, and says which character the voice is at as the sound plays", async () => {
    answer = timed(Array.from(TEXT, (_c, i) => i * 0.1));
    const { heard, on } = hearing();
    outpostVoice(TEXT, [0, 9], on);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toEqual([{ path: "/api/voice/speak", text: TEXT, timed: true }]);
    const audio = FakeAudio.all[0];
    expect([audio.src, audio.paused]).toEqual(["blob:speech", false]);
    expect(heard).toEqual([[0, true]]);
    audio.currentTime = 0.45; await vi.advanceTimersByTimeAsync(50);
    expect(heard.at(-1)).toEqual([4, true]);
    audio.currentTime = 1.21; await vi.advanceTimersByTimeAsync(50);
    expect(heard.at(-1)).toEqual([12, true]);
    await vi.advanceTimersByTimeAsync(200);
    expect(heard.length).toBe(3); // nothing new to say while it's on the same character
    audio.onended!();
    expect(on.end).toHaveBeenCalledTimes(1);
    expect(reading().state).toBe("idle");
    await vi.advanceTimersByTimeAsync(START_MS + STALL_MS);
    expect([on.fail.mock.calls.length, on.cut.mock.calls.length]).toEqual([0, 0]);
  });

  it("with no timings to go by, says about where it is from how far through the sound it is", async () => {
    answer = timed(null);
    const { heard, on } = hearing();
    outpostVoice(TEXT, [0, 9], on);
    await vi.advanceTimersByTimeAsync(0);
    const audio = FakeAudio.all[0];
    expect(heard).toEqual([[0, false]]);
    audio.duration = 2; audio.currentTime = 1.5; await vi.advanceTimersByTimeAsync(50);
    expect(heard.at(-1)).toEqual([15, false]);
  });

  it("a long script is read in parts: each part's characters are counted from where the part starts, and a part on its way isn't a stall", async () => {
    const long = Array.from({ length: 30 }, (_x, i) => `Sentence number ${i} is said here.`).join(" ");
    const parts = chunkText(long);
    expect(parts.length).toBeGreaterThan(1);
    const second = long.indexOf(parts[1]);
    let land!: (r: Response) => void;
    // The first part comes with its timings; the second comes late, and without them.
    answer = (body) => (body.text === parts[0] ? timed(Array.from(parts[0], (_c, i) => i * 0.01))(body) : new Promise<Response>((r) => { land = () => r(timed(null)(body) as Response); }));
    const { heard, on } = hearing();
    outpostVoice(long, [0], on);
    await vi.advanceTimersByTimeAsync(0);
    const audio = FakeAudio.all[0];
    audio.currentTime = 0.2; await vi.advanceTimersByTimeAsync(50);
    expect(heard.at(-1)).toEqual([20, true]);
    audio.onended!();
    const before = heard.length;
    await vi.advanceTimersByTimeAsync(STALL_MS + 1000);
    expect(reading().state).toBe("loading");
    expect([heard.length, on.fail.mock.calls.length]).toEqual([before, 0]); // nothing said of the part that has ended
    audio.currentTime = 0; audio.duration = 10;
    land(new Response());
    await vi.advanceTimersByTimeAsync(0);
    expect(heard.at(-1)).toEqual([second, false]);
    audio.currentTime = 5; await vi.advanceTimersByTimeAsync(50);
    expect(heard.at(-1)).toEqual([second + Math.floor(parts[1].length / 2), false]);
    audio.onended!();
    expect(on.end).toHaveBeenCalledTimes(1);
  });

  it("a later part that never comes is given up on", async () => {
    const long = Array.from({ length: 30 }, (_x, i) => `Sentence number ${i} is said here.`).join(" ");
    const first = chunkText(long)[0];
    answer = (body) => (body.text === first ? timed(null)(body) : new Promise<Response>(() => {}));
    const { on } = hearing();
    outpostVoice(long, [0], on);
    await vi.advanceTimersByTimeAsync(0);
    FakeAudio.all[0].onended!();
    await vi.advanceTimersByTimeAsync(START_MS + 100);
    expect(on.fail).toHaveBeenCalledExactlyOnceWith("the sound didn't start.");
  });

  it("paused from the top bar's player it waits; paused by anything else, or after the machine slept, it isn't taken for a stall", async () => {
    answer = timed(null);
    const held = hearing();
    outpostVoice(TEXT, [0, 9], held.on);
    await vi.advanceTimersByTimeAsync(0);
    const audio = FakeAudio.all[0];
    audio.duration = 2; audio.currentTime = 0.5;
    await vi.advanceTimersByTimeAsync(50);
    player.pause();
    await vi.advanceTimersByTimeAsync(STALL_MS * 3);
    expect([held.on.fail.mock.calls.length, held.on.cut.mock.calls.length]).toEqual([0, 0]);
    player.resume();
    await vi.advanceTimersByTimeAsync(STALL_MS - 1000);
    expect(held.on.fail).not.toHaveBeenCalled();
    // The machine sleeps with the sound where it was: on waking, the count starts again.
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(100);
    expect(held.on.fail).not.toHaveBeenCalled();
    // A media key pauses the sound itself: that's a wish for quiet, so Play pauses.
    audio.paused = true;
    await vi.advanceTimersByTimeAsync(50);
    expect([held.on.cut.mock.calls.length, held.on.fail.mock.calls.length, reading().state]).toEqual([1, 0, "idle"]);
  });

  it("says what the camp said went wrong, and leaves nothing in the top bar's player", async () => {
    answer = () => new Response(JSON.stringify({ error: "Your ElevenLabs plan has no characters left this month." }), { status: 400 });
    const { on } = hearing();
    outpostVoice(TEXT, [0, 9], on);
    await vi.advanceTimersByTimeAsync(0);
    expect(on.fail).toHaveBeenCalledExactlyOnceWith("Your ElevenLabs plan has no characters left this month.");
    expect(reading()).toMatchObject({ state: "idle" });
    expect(reading().error).toBeUndefined();
  });

  it("gives up on speech that never comes, and on sound that stops part-way", async () => {
    answer = () => new Promise<Response>(() => {});
    const never = hearing();
    outpostVoice(TEXT, [0, 9], never.on);
    await vi.advanceTimersByTimeAsync(START_MS);
    expect(never.on.fail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(never.on.fail).toHaveBeenCalledExactlyOnceWith("the sound didn't start.");
    expect(reading().state).toBe("idle");

    answer = timed(null);
    const stuck = hearing();
    outpostVoice(TEXT, [0, 9], stuck.on);
    await vi.advanceTimersByTimeAsync(0);
    const audio = FakeAudio.all.at(-1)!;
    audio.currentTime = 0.4;
    await vi.advanceTimersByTimeAsync(STALL_MS + 200);
    expect(stuck.on.fail).toHaveBeenCalledExactlyOnceWith("the sound stopped part-way.");
    expect(audio.paused).toBe(true);
  });

  it("hushed, the sound stops and nothing more is said of it", async () => {
    answer = timed(null);
    const { heard, on } = hearing();
    const hush = outpostVoice(TEXT, [0, 9], on);
    await vi.advanceTimersByTimeAsync(0);
    const audio = FakeAudio.all[0], before = heard.length;
    hush();
    expect(audio.paused).toBe(true);
    audio.duration = 2; audio.currentTime = 1;
    await vi.advanceTimersByTimeAsync(START_MS + STALL_MS);
    expect([heard.length, on.end.mock.calls.length, on.cut.mock.calls.length, on.fail.mock.calls.length]).toEqual([before, 0, 0, 0]);
    expect(reading().state).toBe("idle");
  });

  it("is cut by what stops any read: the microphone opening, another read starting", async () => {
    answer = timed(null);
    const mic = hearing();
    outpostVoice(TEXT, [0, 9], mic.on);
    await vi.advanceTimersByTimeAsync(0);
    player.stop(); // (what dictation and Velocity do as the microphone opens)
    expect(mic.on.cut).toHaveBeenCalledTimes(1);
    expect(mic.on.fail).not.toHaveBeenCalled();

    const other = hearing();
    outpostVoice(TEXT, [0, 9], other.on);
    await vi.advanceTimersByTimeAsync(0);
    readAloud("Something else is read.", { what: "A reply" });
    expect(other.on.cut).toHaveBeenCalledTimes(1);
  });
});

// ---------- The browser's own voice ----------

class FakeUtterance {
  voice: unknown = null; lang = ""; rate = 1;
  onstart: (() => void) | null = null; onend: (() => void) | null = null;
  onboundary: ((ev: { name?: string; charIndex: number }) => void) | null = null;
  onerror: ((ev: { error?: string }) => void) | null = null;
  constructor(public text: string) {}
}
const HERE = { name: "Samantha", lang: "en-US", localService: true, default: false } as SpeechSynthesisVoice;
const AWAY = { name: "Google US English", lang: "en-US", localService: false, default: true } as SpeechSynthesisVoice;
function fakeSynth(voices: SpeechSynthesisVoice[]) {
  const spoken: FakeUtterance[] = [], listeners = new Set<() => void>();
  const synth = {
    spoken, voices, cancelled: 0, speaking: false, pending: false,
    speak(u: FakeUtterance) { spoken.push(u); },
    cancel() { synth.cancelled++; },
    getVoices: () => synth.voices,
    addEventListener: (_n: string, f: () => void) => { listeners.add(f); },
    removeEventListener: (_n: string, f: () => void) => { listeners.delete(f); },
    list(v: SpeechSynthesisVoice[]) { synth.voices = v; for (const f of [...listeners]) f(); },
    listening: () => listeners.size,
  };
  return synth;
}
const speaker = (synth: ReturnType<typeof fakeSynth>) => browserVoice(synth as never, FakeUtterance as never);

describe("the browser's own voice", () => {
  const TEXT = "One two. Three four.", CUTS = [0, 9];

  it("picks a voice the machine itself has, never one that sends the words away", () => {
    expect(pickVoice([AWAY, HERE])).toBe(HERE);
    expect(pickVoice([AWAY])).toBeNull();
    const fr = { ...HERE, name: "Thomas", lang: "fr-FR" }, mine = { ...HERE, name: "Zoe", default: true };
    expect(pickVoice([fr, HERE])).toBe(HERE);       // English before another language
    expect(pickVoice([HERE, mine])).toBe(mine);     // the system's own choice first
    expect(pickVoice([fr])).toBe(fr);               // any voice of the machine's before none
  });

  it("reads a sentence at a time, says where each word starts, and ends after the last", () => {
    const synth = fakeSynth([AWAY, HERE]), { heard, on } = hearing();
    speaker(synth)(TEXT, CUTS, on);
    expect(synth.spoken.map((u) => u.text)).toEqual(["One two. "]);
    const first = synth.spoken[0];
    expect(first.voice).toBe(HERE);
    first.onstart!();
    expect(heard).toEqual([[0, false]]);
    first.onboundary!({ name: "word", charIndex: 4 });
    first.onboundary!({ name: "sentence", charIndex: 0 }); // (not a word: not somewhere to light)
    expect(heard.at(-1)).toEqual([4, true]);
    first.onend!();
    const second = synth.spoken[1];
    expect(second.text).toBe("Three four.");
    second.onstart!(); second.onboundary!({ charIndex: 6 });
    expect(heard.at(-1)).toEqual([15, true]);
    expect(on.end).not.toHaveBeenCalled();
    second.onend!();
    expect(on.end).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(BROWSER_START_MS + STALL_MS * 4);
    expect(on.fail).not.toHaveBeenCalled();
  });

  it("fails at once in a browser with no voice, and soon in one with none of its own", () => {
    const none = hearing();
    browserVoice(undefined, undefined)(TEXT, CUTS, none.on);
    expect(none.on.fail).toHaveBeenCalledExactlyOnceWith("This browser has no voice.");

    const synth = fakeSynth([AWAY]), away = hearing();
    speaker(synth)(TEXT, CUTS, away.on);
    expect(synth.spoken).toEqual([]);
    vi.advanceTimersByTime(1500);
    expect(away.on.fail).toHaveBeenCalledExactlyOnceWith("This browser has no voice of its own on this machine.");
    expect(synth.listening()).toBe(0);
  });

  it("waits for a browser that lists its voices late", () => {
    const synth = fakeSynth([]), { on } = hearing();
    speaker(synth)(TEXT, CUTS, on);
    expect(synth.spoken).toEqual([]);
    vi.advanceTimersByTime(600);
    synth.list([HERE]);
    expect(synth.spoken.map((u) => u.text)).toEqual(["One two. "]);
    expect(synth.listening()).toBe(0);
    synth.spoken[0].onstart!();
    vi.advanceTimersByTime(1500);
    expect(on.fail).not.toHaveBeenCalled();
  });

  it("gives up on a voice that never starts, one that never ends, and one that says it can't", () => {
    const a = fakeSynth([HERE]), never = hearing();
    speaker(a)(TEXT, CUTS, never.on);
    vi.advanceTimersByTime(BROWSER_START_MS);
    expect(never.on.fail).toHaveBeenCalledExactlyOnceWith("This browser's voice didn't start.");
    expect(a.cancelled).toBe(1);

    const b = fakeSynth([HERE]), stuck = hearing();
    speaker(b)(TEXT, CUTS, stuck.on);
    b.spoken[0].onstart!();
    vi.advanceTimersByTime(STALL_MS);
    expect(stuck.on.fail).toHaveBeenCalledExactlyOnceWith("This browser's voice stopped part-way.");
    b.spoken[0].onend!(); // (late: not heard)
    expect(b.spoken.length).toBe(1);

    const c = fakeSynth([HERE]), cant = hearing();
    speaker(c)(TEXT, CUTS, cant.on);
    c.spoken[0].onerror!({ error: "not-allowed" });
    expect(cant.on.fail).toHaveBeenCalledExactlyOnceWith("This browser's voice wouldn't speak (not-allowed).");
  });

  it("hushed, it cancels and reports nothing more", () => {
    const synth = fakeSynth([HERE]), { heard, on } = hearing();
    const hush = speaker(synth)(TEXT, CUTS, on);
    synth.spoken[0].onstart!();
    hush();
    expect(synth.cancelled).toBe(1);
    synth.spoken[0].onboundary!({ charIndex: 4 }); synth.spoken[0].onerror!({ error: "interrupted" }); synth.spoken[0].onend!();
    vi.advanceTimersByTime(BROWSER_START_MS + STALL_MS * 4);
    expect([heard.length, synth.spoken.length, on.end.mock.calls.length, on.fail.mock.calls.length, on.cut.mock.calls.length]).toEqual([1, 1, 0, 0, 0]);
  });

  it("is cut by what stops any read, and a read that's playing stops for it", async () => {
    const synth = fakeSynth([HERE]), mic = hearing();
    speaker(synth)(TEXT, CUTS, mic.on);
    player.stop(); // the microphone opening
    expect([mic.on.cut.mock.calls.length, synth.cancelled]).toEqual([1, 1]);
    player.stop(); // (and once it's over, Stop has nothing of it to stop)
    expect(mic.on.cut).toHaveBeenCalledTimes(1);

    const other = hearing();
    speaker(synth)(TEXT, CUTS, other.on);
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const stop = readAloud("Something else is read.", { what: "A reply" });
    expect(other.on.cut).toHaveBeenCalledTimes(1);
    // The other way round: the browser's voice starting stops a read that's going.
    expect(reading().state).toBe("loading");
    speaker(synth)(TEXT, CUTS, hearing().on);
    expect(reading().state).toBe("idle");
    stop();
  });
});

describe("what the page says and keeps", () => {
  it("says who is reading, why, and what leaves the machine", () => {
    expect(tellingLine(null, true)).toMatch(/^Outpost's voice reads each stop: its script goes to ElevenLabs/);
    expect(tellingLine(null, false)).toMatch(/^This browser's own voice reads each stop, on this machine\. For Outpost's voice, connect ElevenLabs/);
    expect(tellingLine({ via: "outpost" }, true)).toBe("Outpost's voice is reading: the stop's script goes to ElevenLabs to be spoken.");
    expect(tellingLine({ via: "outpost", bySentence: true }, true)).toMatch(/It doesn't say when each word is spoken, so a sentence's stars light together\.$/);
    expect(tellingLine({ via: "browser" }, false)).toBe("This browser's own voice is reading, on this machine.");
    expect(tellingLine({ via: "browser", why: "Outpost's voice couldn't read this: busy." }, true)).toBe("Outpost's voice couldn't read this: busy. This browser's own voice is reading instead, on this machine.");
    expect(tellingLine({ via: "clock", why: "This browser has no voice." }, false)).toBe("This browser has no voice. Play is moving by the clock.");
  });
  it("keeps whether narration is on in this browser, off until it's switched on", () => {
    expect(narrationKept()).toBe(false);
    keepNarration(true);
    expect(narrationKept()).toBe(true);
    keepNarration(false);
    expect(narrationKept()).toBe(false);
  });
});
