// Narration's voice: a stop read aloud, a star lit as its name is said, and Play told when the
// stop has been said (play.ts). narrate.ts says what to read and where the names are; this speaks it.
//
// Who reads. Outpost's own reading-aloud voice when the outpost holds its ElevenLabs key: the same
// read as any other (services/readaloud.service.ts, one at a time, kept by the camp so a stop heard
// again costs nothing), asked for with its timings. Otherwise, or when that fails, the browser's
// own voice, and only one the machine itself has, so nothing is sent anywhere. And when neither
// can, the clock: Play moves on as it does with narration off. A voice that failed isn't tried
// again until narration is switched on again, and the page says in one line who is reading and why.
//
// When a star lights. ElevenLabs says when each character is spoken, and the browser's voice when
// each word starts, so a star lights at its name. A voice that says neither (speech kept from
// before timings were, a key that may not ask for them, a system voice that reports no words)
// lights a sentence's stars as the sentence starts: where that is in ElevenLabs' sound is worked
// out from how far through it is.
//
// It never talks over itself and never hangs. One thing is read at a time, here as everywhere; what
// stops a read (the microphone opening for dictation or Velocity, another read) stops this and
// pauses Play; and a voice that doesn't start, or stops part-way, is given up on and the next takes
// over from the sentence it had reached.

import { TOKEN, storeGet, storeSet } from "../services/api.service.ts";
import { chunkText, keptSpeed, readAloud, takeFloor } from "../services/readaloud.service.ts";
import { litAt, type Narration } from "./narrate.ts";
import { byTheClock, type Saying } from "./play.ts";

export type Via = "outpost" | "browser" | "clock";
/** Who is reading, for the page's line. why: what kept a better voice from it. bySentence: it doesn't say where each word is. */
export type Telling = { via: Via; why?: string; bySentence?: boolean };

/** What a voice reports as it reads. */
export type Hearing = {
  /** It has reached this character of the text. exact: it knows that; otherwise it's about there. */
  at(char: number, exact: boolean): void;
  /** It has read to the end. */
  end(): void;
  /** Something else stopped it: the microphone opening, another read. */
  cut(): void;
  /** It couldn't read, or stopped answering. */
  fail(why: string): void;
};
/** A voice. It reads `text`, whose sentences start at `cuts`, and reports as it goes. Answers what
 *  hushes it; once hushed, or once it has ended, been cut or failed, it reports nothing more. */
export type Speaker = (text: string, cuts: readonly number[], on: Hearing) => () => void;
export type Voices = { via: "outpost" | "browser"; speak: Speaker }[];

/** The pause between one stop's last word and the move to the next. */
export const BREATH_MS = 700;
/** A voice that hasn't started this long after it was asked isn't going to. */
export const START_MS = 15_000, BROWSER_START_MS = 4_000;
/** Nor is one whose sound hasn't moved on in this long. */
export const STALL_MS = 8_000;
const TICK_MS = 50, VOICES_MS = 1_500;

// ---------- Whether narration is on, kept in this browser ----------
const KEPT = "camp-walk-narration";
export const narrationKept = (): boolean => storeGet(KEPT) === "1";
export const keepNarration = (on: boolean): void => storeSet(KEPT, on ? "1" : "0");

// ---------- Outpost's voice ----------

// One part's speech with its timings: the camp's answer is the MP3 and when each character is said.
async function timedSpeech(text: string, starts: Map<string, number[] | null>): Promise<string> {
  const r = await fetch("/api/voice/speak", { method: "POST", headers: { "x-camp-token": TOKEN, "content-type": "application/json" }, body: JSON.stringify({ text, timed: true }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || typeof j.audio !== "string") throw new Error(j.error || r.statusText || "The voice couldn't be fetched.");
  starts.set(text, Array.isArray(j.starts) && j.starts.length === text.length ? j.starts : null);
  return URL.createObjectURL(new Blob([Uint8Array.from(atob(j.audio), (c) => c.charCodeAt(0))], { type: "audio/mpeg" }));
}

export const outpostVoice: Speaker = (text, _cuts, on) => {
  // The read splits a long text into parts: where each starts in the text, to say where the voice is.
  const parts = chunkText(text), offsets: number[] = [];
  let seek = 0;
  for (const p of parts) { const i = text.indexOf(p, seek); offsets.push(i < 0 ? seek : i); seek = (i < 0 ? seek : i) + p.length; }
  const starts = new Map<string, number[] | null>();
  let done = false, playing: { part: number; audio: HTMLAudioElement } | null = null;
  let moved = Date.now(), was = -1, cursor = 0, last = -1;
  const finish = () => { done = true; clearInterval(timer); };
  const fail = (why: string) => { if (done) return; finish(); stop(); on.fail(why); };
  const say = (char: number, exact: boolean) => { if (char !== last) { last = char; on.at(char, exact); } };
  const tick = () => {
    if (done) return;
    const now = Date.now();
    if (!playing) { if (now - moved > START_MS) fail("the sound didn't start."); return; }
    const t = playing.audio.currentTime || 0;
    if (t !== was) { was = t; moved = now; } else if (now - moved > STALL_MS) return fail("the sound stopped part-way.");
    const part = parts[playing.part], from = offsets[playing.part], s = starts.get(part);
    if (s) {
      while (cursor + 1 < s.length && s[cursor + 1] <= t) cursor++;
      if (s[cursor] <= t) say(from + cursor, true);
    } else {
      const length = playing.audio.duration;
      say(from + (length > 0 && Number.isFinite(length) ? Math.min(part.length - 1, Math.floor((t / length) * part.length)) : 0), false);
    }
  };
  const timer = setInterval(tick, TICK_MS);
  const stop = readAloud(text, {
    what: "Walkthrough",
    fetch: (part) => timedSpeech(part, starts),
    heard: (part, audio) => { if (done) return; playing = { part, audio }; moved = Date.now(); was = -1; cursor = 0; tick(); },
    over: (why) => { if (done) return; finish(); if (why === undefined) on.end(); else if (why) on.fail(why); else on.cut(); },
  });
  return () => { if (done) return; finish(); stop(); };
};

// ---------- The browser's voice ----------

type Synth = Pick<SpeechSynthesis, "speak" | "cancel" | "getVoices"> & Partial<Pick<SpeechSynthesis, "addEventListener" | "removeEventListener" | "speaking" | "pending">>;
const LIKED = /Samantha|Ava|Allison|Daniel|Karen|Moira/;

/** The voice the browser reads with: one the machine itself has (a voice that sends its text to a
 *  service to be spoken is never picked), in English, the system's own choice first. */
export function pickVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const here = voices.filter((v) => v.localService), en = here.filter((v) => /^en(?:[-_]|$)/i.test(v.lang));
  return en.find((v) => v.default) ?? en.find((v) => LIKED.test(v.name)) ?? en[0] ?? here.find((v) => v.default) ?? here[0] ?? null;
}

/** The browser's own voice, a sentence at a time. synth, Utterance: the browser's, or stand-ins. */
export function browserVoice(
  synth: Synth | undefined = (globalThis as { speechSynthesis?: Synth }).speechSynthesis,
  Utterance: typeof SpeechSynthesisUtterance | undefined = (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance,
): Speaker {
  return (text, cuts, on) => {
    let done = false, timer: ReturnType<typeof setTimeout> | undefined, release = () => {}, unlisten = () => {};
    let saying: SpeechSynthesisUtterance | null = null; // (kept, or a browser may drop it before it has ended)
    const finish = () => { done = true; saying = null; clearTimeout(timer); unlisten(); release(); };
    const quiet = () => { try { synth?.cancel(); } catch { /* nothing was being said */ } };
    const fail = (why: string) => { if (done) return; finish(); quiet(); on.fail(why); };
    const watch = (ms: number, why: string) => { clearTimeout(timer); timer = setTimeout(() => fail(why), ms); };
    if (!synth || typeof Utterance !== "function") { fail("This browser has no voice."); return () => {}; }

    const read = (voice: SpeechSynthesisVoice) => {
      const rate = keptSpeed();
      let k = 0;
      const next = () => {
        if (done) return;
        if (k >= cuts.length) { finish(); return on.end(); }
        const from = cuts[k], piece = text.slice(from, cuts[k + 1] ?? text.length);
        k++;
        if (!piece.trim()) return next();
        const u = saying = new Utterance(piece);
        u.voice = voice; u.lang = voice.lang; u.rate = rate;
        const mine = () => !done && saying === u;
        u.onstart = () => { if (!mine()) return; on.at(from, false); watch(Math.max(STALL_MS, (piece.length * 250) / rate), "This browser's voice stopped part-way."); };
        u.onboundary = (ev) => { if (mine() && (!ev.name || ev.name === "word")) on.at(from + ev.charIndex, true); };
        u.onend = () => { if (mine()) next(); };
        u.onerror = (ev) => { if (mine()) fail(`This browser's voice wouldn't speak${ev.error ? ` (${ev.error})` : ""}.`); };
        watch(BROWSER_START_MS, "This browser's voice didn't start.");
        synth.speak(u);
      };
      if (synth.speaking || synth.pending) quiet();
      next();
    };

    // What stops a read stops this too, and a read that's playing stops for it.
    release = takeFloor(() => { if (done) return; finish(); quiet(); on.cut(); });
    const now = pickVoice(synth.getVoices());
    if (now) read(now);
    else {
      // A browser may not have listed its voices yet: it says when it has.
      const listed = () => { const v = pickVoice(synth.getVoices()); if (v && !done) { clearTimeout(timer); unlisten(); read(v); } };
      synth.addEventListener?.("voiceschanged", listed);
      unlisten = () => synth.removeEventListener?.("voiceschanged", listed);
      watch(VOICES_MS, "This browser has no voice of its own on this machine.");
    }
    return () => { if (done) return; finish(); quiet(); };
  };
}

/** The voices to try, best first: Outpost's when the outpost holds its key, then the browser's. */
export const voicesFor = (keyed: boolean): Voices => [...(keyed ? [{ via: "outpost" as const, speak: outpostVoice }] : []), { via: "browser" as const, speak: browserVoice() }];

// ---------- Saying a stop ----------

/** What says a stop while narration is on (play.ts's Saying), and reads one on its own.
 *  lines: what's said at a stop (narrate.ts), or nothing. light: the stars to light, by id, in place
 *  of the last ones. voices: who to try, best first. tell: who is reading, whenever that changes. */
export function narrator(o: { lines: (stop: number) => Narration | null; light: (stars: string[]) => void; voices: Voices; tell: (t: Telling) => void }): Saying {
  const broken = new Map<string, string>(); // a voice that failed, and why: it isn't tried again
  const exact = new Set<string>();          // a voice that has said where a word is
  let told = "";
  const tell = (t: Telling) => { const key = JSON.stringify(t); if (key !== told) { told = key; o.tell(t); } };
  const why = () => [...broken.values()].join(" ") || undefined;

  return (stop, done) => {
    const n = o.lines(stop);
    let over = false, hush: (() => void) | null = null, breath: ReturnType<typeof setTimeout> | undefined, lit = "";
    const light = (stars: string[]) => { const key = stars.join("\n"); if (key !== lit) { lit = key; o.light(stars); } };
    const close = (cut?: "cut") => { if (over) return; over = true; hush = null; light([]); done(cut); };

    // Nobody can read it: the clock moves Play on, as it does with narration off.
    const clock = (reason?: string) => { tell({ via: "clock", why: reason }); hush = byTheClock(stop, () => close()); };
    const use = (from: number) => {
      if (over) return;
      const v = o.voices.find((x) => !broken.has(x.via));
      if (!n?.text) return clock("This stop has no script to read.");
      if (!v) return clock(why());
      const first = n.sentences.find((s) => s.from >= from)?.to ?? n.text.length;
      let mine = true, reached = from;
      const telling = () => tell({ via: v.via, why: why(), ...(reached >= first && !exact.has(v.via) ? { bySentence: true } : {}) });
      telling();
      const stopIt = v.speak(n.text.slice(from), n.sentences.filter((s) => s.from >= from).map((s) => s.from - from), {
        at(char, x) {
          if (over || !mine) return;
          reached = from + char;
          if (x) exact.add(v.via);
          telling();
          light(litAt(n, reached, exact.has(v.via)));
        },
        end() {
          if (over || !mine) return;
          mine = false; hush = null; reached = n.text.length;
          telling(); light([]);
          breath = setTimeout(() => close(), BREATH_MS);
        },
        cut() { if (over || !mine) return; mine = false; close("cut"); },
        fail(reason) {
          if (over || !mine) return;
          mine = false; hush = null;
          const said = /[.!?]$/.test(reason) ? reason : `${reason}.`;
          broken.set(v.via, v.via === "outpost" ? `Outpost's voice couldn't read this: ${said}` : said);
          light([]);
          // The next voice takes over from the sentence this one had reached.
          let at = from;
          for (const s of n.sentences) if (s.from <= reached && s.from >= from) at = s.from;
          use(at);
        },
      });
      if (mine && !over) hush = stopIt;
    };
    use(0);
    return () => { if (over) return; over = true; clearTimeout(breath); hush?.(); hush = null; light([]); };
  };
}

/** The page's line about who is reading. */
export function tellingLine(t: Telling | null, keyed: boolean): string {
  if (!t) return keyed ? "Outpost's voice reads each stop: its script goes to ElevenLabs to be spoken, once, and is kept." : "This browser's own voice reads each stop, on this machine. For Outpost's voice, connect ElevenLabs in Settings under Voice.";
  const how = t.bySentence ? " It doesn't say when each word is spoken, so a sentence's stars light together." : "";
  if (t.via === "outpost") return `Outpost's voice is reading: the stop's script goes to ElevenLabs to be spoken.${how}`;
  if (t.via === "browser") return `${t.why ? `${t.why} This browser's own voice is reading instead` : "This browser's own voice is reading"}, on this machine.${how}`;
  return `${t.why ?? "Nothing here can read aloud."} Play is moving by the clock.`;
}
