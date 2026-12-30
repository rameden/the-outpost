// Narration on the Walkthrough's page (Walkthrough.tsx with voice.ts): Play reads every stop and
// waits for the voice, a star lights on the map as it's named, a stop can be read by itself, and
// everything that takes you off the stop being read hushes it. A stand-in voice reads: it reports
// where it is when the test says, and nothing here makes a sound.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Walkthrough as Kept } from "../../../src/shared/walkthrough.ts";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { skyOf } from "./layout.ts";
import { LIVE_952, LIVE_999, live } from "./live.fixtures.ts";
import { SCRIPTS_952, SCRIPTS_999 } from "./live.scripts.fixtures.ts";
import { narration } from "./narrate.ts";
import { STOP_MS, type Saying } from "./play.ts";
import { BREATH_MS, narrationKept, type Hearing, type Voices } from "./voice.ts";
import { Walkthrough } from "./Walkthrough.tsx";
import { LARGE, status } from "./walkthrough.fixtures.ts";
import { forgetWalksForTests } from "./walks.ts";

const AT = { link: "web", path: "/r/web-tally" };
let now: ReturnType<typeof status>;
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(now))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); forgetWalksForTests(); });

// The stand-in voice: what it was asked to read, the hearing it reports through, whether it was hushed.
type Asked = { text: string; on: Hearing; hushed: boolean };
const asked: Asked[] = [];
const standIn = (via: "outpost" | "browser" = "outpost"): Voices[number] => ({ via, speak: (text, _cuts, on) => { const a = { text, on, hushed: false }; asked.push(a); return () => { a.hushed = true; }; } });
const failing = (via: "outpost" | "browser", why: string): Voices[number] => ({ via, speak: (_t, _c, on) => { on.fail(why); return () => {}; } });
// What moves Play with narration off: the test's own clock, so it can tell which was asked.
const clocked: number[] = [];
const saying: Saying = (stop, done) => { clocked.push(stop); const t = setTimeout(() => done(), STOP_MS); return () => clearTimeout(t); };
const onClose = vi.fn();
beforeEach(() => { asked.length = 0; clocked.length = 0; onClose.mockClear(); });

const liveWalk = (lean: typeof LIVE_952, scripts: readonly string[]): Kept => {
  const w = live(lean);
  return { ...LARGE, title: w.title, facts: w.facts, notInStop: [], stops: w.stops.map((s, i) => ({ ...s, script: scripts[i] })) };
};
const show = async (w: Kept = LARGE, voices: Voices = [standIn()], keyed = true) => {
  now = status(w);
  const view = render(<VoiceOn.Provider value={keyed}><Walkthrough at={AT} branch="by-step" saying={saying} voices={voices} onClose={onClose} /></VoiceOn.Provider>);
  await act(async () => {});
  return view;
};
const page = () => screen.getByRole("dialog");
const key = (k: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k });
const ticks = () => within(screen.getByRole("list", { name: "The stops, in order" })).getAllByRole("button");
const at = () => ticks().findIndex((b) => b.getAttribute("aria-current") === "step");
const play = () => screen.getByRole("button", { name: /^(Play|Pause)$/ });
const playing = () => play().getAttribute("aria-pressed") === "true";
const narrate = () => screen.getByRole("checkbox", { name: "Narration" }) as HTMLInputElement;
const named = () => [...page().querySelectorAll<SVGGElement>(".walk-node.is-named")].map((g) => g.dataset.id!).sort();
const line = () => page().querySelector(".walk-voice")?.textContent ?? null;
const turnOn = () => fireEvent.click(narrate());
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe.each([["#952", LIVE_952, SCRIPTS_952], ["#999", LIVE_999, SCRIPTS_999]] as const)("the live walkthrough of %s, with narration on", (_name, lean, scripts) => {
  test("Play reads every stop in order, lights the stars it names, waits for the voice and stops at the last", async () => {
    const w = liveWalk(lean, scripts), sky = skyOf(w.stops, w.facts);
    await show(w);
    turnOn();
    fireEvent.click(play());
    for (let i = 0; i < w.stops.length; i++) {
      expect(at()).toBe(i);
      expect(asked.length).toBe(i + 1); // one voice at a time: this stop's, and no other yet
      const n = narration(scripts[i], i, sky.stars, w.facts.pieces), a = asked[i];
      expect(a.text).toBe(n.text);
      expect(named()).toEqual([]);
      // The voice goes through the script: at each name, that star is lit with the sentence's earlier ones.
      for (const m of n.named) {
        act(() => a.on.at(m.from, true));
        for (const id of m.stars) expect(named(), `stop ${i + 1}, "${n.text.slice(m.from, m.to)}"`).toContain(id);
      }
      // Play waits for the voice, however long it takes.
      tick(STOP_MS * 3);
      expect(at()).toBe(i);
      expect(playing()).toBe(true);
      act(() => a.on.end());
      expect(named()).toEqual([]);
      tick(BREATH_MS);
    }
    expect(at()).toBe(w.stops.length - 1);
    expect(playing()).toBe(false);
    expect(asked.length).toBe(w.stops.length);
    expect(asked.every((a) => !a.hushed)).toBe(true);
    expect(clocked).toEqual([]); // the clock had no part in it
  });
});

test("Narration is off until it's switched on, kept for the next visit, and says who will read and what leaves the machine", async () => {
  const first = await show();
  expect(narrate().checked).toBe(false);
  expect(line()).toBeNull();
  // Off: Play goes by the clock and nothing is read.
  fireEvent.click(play());
  expect([clocked, asked.length]).toEqual([[0], 0]);
  fireEvent.click(play());
  turnOn();
  expect(narrationKept()).toBe(true);
  expect(line()).toBe("Outpost's voice reads each stop: its script goes to ElevenLabs to be spoken, once, and is kept.");
  first.unmount(); forgetWalksForTests();
  await show(LARGE, [standIn("browser")], false);
  expect(narrate().checked).toBe(true);
  expect(line()).toMatch(/^This browser's own voice reads each stop, on this machine\./);
  fireEvent.click(play());
  expect(line()).toBe("This browser's own voice is reading, on this machine.");
});

test("switching Narration while playing changes who says the stop you're at", async () => {
  await show();
  fireEvent.click(play());
  expect([clocked, asked.length]).toEqual([[0], 0]);
  turnOn();
  expect(asked.length).toBe(1);
  tick(STOP_MS); // the clock it was on was dropped
  expect(at()).toBe(0);
  turnOn(); // off again: the voice is hushed and the clock takes the stop
  expect(asked[0].hushed).toBe(true);
  expect(clocked).toEqual([0, 0]);
  tick(STOP_MS);
  expect(at()).toBe(1);
});

describe("what hushes it at once", () => {
  const reading = async () => {
    const view = await show();
    turnOn();
    fireEvent.click(play());
    act(() => asked[0].on.at(narration(LARGE.stops[0].script, 0, skyOf(LARGE.stops, LARGE.facts).stars).sentences[0].from, false));
    return view;
  };
  const hushed = () => { expect(asked[0].hushed).toBe(true); expect(named()).toEqual([]); expect(asked.length).toBe(1); };

  test("moving to another stop, by the keys or the trail", async () => {
    await reading();
    key("ArrowRight");
    hushed();
    expect([at(), playing()]).toEqual([1, false]); // and the stop arrived at isn't read unasked
    cleanup(); forgetWalksForTests(); asked.length = 0; localStorage.clear();
    await reading();
    fireEvent.click(ticks()[1]);
    hushed();
  });
  test("picking a star", async () => {
    await reading();
    fireEvent.click(page().querySelector(".walk-node.is-lit")!);
    hushed();
    expect(playing()).toBe(false);
  });
  test("Pause", async () => {
    await reading();
    key("p");
    hushed();
    expect([at(), playing()]).toEqual([0, false]);
    // Play again reads the stop from its start.
    key("p");
    expect(asked.length).toBe(2);
    expect(asked[1].text).toBe(asked[0].text);
  });
  test("Escape, which closes the page", async () => {
    await reading();
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    // (The page is its owner's to take away: until it has, nothing is being read and Play isn't going.)
    hushed();
    expect(playing()).toBe(false);
    tick(STOP_MS + BREATH_MS);
    expect([at(), asked.length]).toEqual([0, 1]);
  });
  test("the page closing, or the conversation it's in being left", async () => {
    const view = await reading();
    view.unmount();
    expect(asked[0].hushed).toBe(true);
    tick(STOP_MS + BREATH_MS);
    expect(asked.length).toBe(1);
  });
  test("the voice ending and the breath after it: hushed in the breath, Play doesn't move on", async () => {
    await reading();
    act(() => asked[0].on.end());
    key("p");
    tick(BREATH_MS * 2);
    expect([at(), playing(), asked.length]).toEqual([0, false, 1]);
  });
});

test("something else taking the voice (the microphone opening) pauses Play where it is", async () => {
  await show();
  turnOn();
  fireEvent.click(play());
  act(() => asked[0].on.cut());
  expect([at(), playing()]).toEqual([0, false]);
  tick(STOP_MS + BREATH_MS);
  expect([at(), asked.length]).toEqual([0, 1]);
});

describe("a stop read by itself", () => {
  const read = () => screen.getByRole("button", { name: /^(Read this stop aloud|Stop reading)$/ });

  test("R, or its button, reads the stop you're at and stays there, with Narration on or off", async () => {
    await show();
    expect(narrate().checked).toBe(false);
    fireEvent.click(read());
    expect(asked.length).toBe(1);
    expect(asked[0].text).toBe(LARGE.stops[0].script);
    expect(read().getAttribute("aria-label")).toBe("Stop reading");
    expect(line()).toBe("Outpost's voice is reading: the stop's script goes to ElevenLabs to be spoken.");
    act(() => asked[0].on.end());
    tick(BREATH_MS);
    expect([at(), playing(), read().getAttribute("aria-label")]).toEqual([0, false, "Read this stop aloud"]);
    expect(asked.length).toBe(1);
    key("r");
    expect(asked.length).toBe(2);
    key("r"); // pressed again, it stops
    expect(asked[1].hushed).toBe(true);
    expect(read().getAttribute("aria-label")).toBe("Read this stop aloud");
  });

  test("it's hushed by a move, a star, Escape and Play, and never talks over Play", async () => {
    await show();
    key("r");
    key("ArrowRight");
    expect([asked[0].hushed, at(), asked.length]).toEqual([true, 1, 1]);
    key("r");
    fireEvent.click(page().querySelector(".walk-node.is-lit")!);
    expect([asked[1].hushed, asked.length]).toEqual([true, 2]);
    key("r");
    key("Escape"); // steps back from the star, and hushes
    expect([asked[2].hushed, onClose.mock.calls.length]).toEqual([true, 0]);
    turnOn();
    key("r");
    key("p"); // Play takes over: the read is hushed before Play's own starts
    expect(asked[3].hushed).toBe(true);
    expect(asked.length).toBe(5);
    key("r"); // and reading by itself ends Play
    expect([asked[4].hushed, playing(), asked.length]).toEqual([true, false, 6]);
  });
});

describe("when a voice can't read", () => {
  test("Outpost's voice failing hands over to the browser's, and the page says so in one line", async () => {
    await show(LARGE, [failing("outpost", "Your ElevenLabs plan has no characters left this month."), standIn("browser")]);
    turnOn();
    fireEvent.click(play());
    expect(asked.length).toBe(1);
    expect(line()).toBe("Outpost's voice couldn't read this: Your ElevenLabs plan has no characters left this month. This browser's own voice is reading instead, on this machine.");
    expect(page().querySelectorAll(".walk-voice").length).toBe(1);
    act(() => asked[0].on.end());
    tick(BREATH_MS);
    expect([at(), asked.length]).toEqual([1, 2]);
  });

  test("no voice at all: Play falls back to the clock, reaches the last stop and says so", async () => {
    await show(LARGE, [failing("outpost", "the sound didn't start."), failing("browser", "This browser has no voice.")]);
    turnOn();
    fireEvent.click(play());
    expect(line()).toBe("Outpost's voice couldn't read this: the sound didn't start. This browser has no voice. Play is moving by the clock.");
    expect(at()).toBe(0);
    tick(STOP_MS);
    expect([at(), playing()]).toEqual([1, true]);
    tick(STOP_MS);
    expect([at(), playing()]).toEqual([1, false]);
  });

  test("switching Narration off and on tries the voice that failed again", async () => {
    let broken = true;
    const flaky: Voices[number] = { via: "outpost", speak: (t, c, on) => (broken ? failing("outpost", "busy").speak(t, c, on) : standIn().speak(t, c, on)) };
    await show(LARGE, [flaky, failing("browser", "This browser has no voice.")]);
    turnOn();
    key("r");
    expect(line()).toMatch(/Play is moving by the clock\.$/);
    broken = false;
    turnOn(); turnOn();
    expect(line()).toMatch(/^Outpost's voice reads each stop/);
    key("r");
    expect(asked.length).toBe(1);
    expect(line()).toBe("Outpost's voice is reading: the stop's script goes to ElevenLabs to be spoken.");
  });

  test("a voice that doesn't say when each word is spoken: the page says a sentence's stars light together", async () => {
    await show();
    key("r");
    act(() => asked[0].on.at(3, false));
    expect(line()).toBe("Outpost's voice is reading: the stop's script goes to ElevenLabs to be spoken."); // (not known until a sentence has gone by)
    act(() => asked[0].on.end());
    expect(line()).toMatch(/It doesn't say when each word is spoken, so a sentence's stars light together\.$/);
  });
});

test("with less motion asked for, stars still light as they're named and nothing flies", async () => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: /reduce/.test(q), addEventListener() {}, removeEventListener() {} }));
  const w = liveWalk(LIVE_952, SCRIPTS_952), sky = skyOf(w.stops, w.facts);
  await show(w);
  turnOn();
  fireEvent.click(play());
  const n = narration(SCRIPTS_952[0], 0, sky.stars, w.facts.pieces);
  act(() => asked[0].on.at(n.named[0].from, true));
  expect(named()).toEqual(n.named[0].stars);
  expect(page().querySelectorAll(".walk-light").length).toBe(0);
  // The readout under the map says which star that is.
  expect(page().querySelector(".walk-readout")!.textContent).toMatch(/^badgesShown\(\)/);
  // Drawn again by the page (a fold), the star that's being named is still lit.
  fireEvent.click(screen.getByRole("checkbox", { name: "Fold tests, types and imports" }));
  expect(named()).toEqual(n.named[0].stars);
});
