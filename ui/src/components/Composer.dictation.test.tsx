// Dictation in the message box: hold the key and let go (or tap it, when that's how it's set), the
// mic button, Esc, the words going in at the cursor as one step to undo, the key as you've changed
// it, the setup when the outpost has no key (with the model on this machine offered), the line that
// says what to do when it can't listen, and live words: dimmed in the box as you speak, never part
// of the message, in for good when you let go.
// The microphone and the camp's ear are stand-ins (services/dictation.fixtures.ts).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { TROUBLE_MS, dictation, forgetDictation, keptClip, start as startListen } from "../services/dictation.service.ts";
import { placeGone } from "./Dictate.tsx";
import { LIVE, NO_KEY, UNREAD, UNREAD_WHY, WHERE, fakeEar, fakeMic, machine, three, withMachine, type FakeMic } from "../services/dictation.fixtures.ts";
import { SHORTCUTS, setDictateKey } from "../config/shortcuts.ts";
import { dictateLive, dictateMode } from "../stores/prefs.store.ts";
import * as bus from "../services/bus.service.ts";

let mic: FakeMic;
let ear: ReturnType<typeof fakeEar>;
const sends: unknown[] = [];
beforeEach(() => {
  sends.length = 0;
  localStorage.clear();
  localStorage.setItem("camp-dictation-told", "Gemini"); // told before, unless a test says otherwise
  forgetModelLists();
  forgetDictation();
  mic = fakeMic();
  ear = fakeEar();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const heard = ear.answer(url, init);
    if (heard) return heard;
    if (url === "/api/send") sends.push(JSON.parse(String(init?.body)));
    return Promise.resolve(new Response(JSON.stringify(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] })));
  }));
});
afterEach(() => { cleanup(); forgetDictation(); mic.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const S = { characters: [], links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;

function setup(text = "") {
  const ref = createRef<ComposerHandle>();
  const view = render(<Composer ref={ref} S={S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…" }} draftKey="new:" />);
  const box = view.container.querySelector<HTMLElement>(".mi")!;
  if (text) act(() => ref.current!.setText(text));
  act(() => ref.current!.focus());
  // The cursor, by character, in a message of one line.
  const cursor = (at: number) => act(() => {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let left = at;
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      if (left <= n.data.length) return getSelection()!.setBaseAndExtent(n, left, n, left);
      left -= n.data.length;
    }
  });
  if (text) cursor(text.length); // at the end of what's written, as after typing it
  const chord = { key: " ", code: "Space", ctrlKey: true, shiftKey: true };
  const hold = (more: object = {}) => fireEvent.keyDown(box, { ...chord, ...more });
  const letGo = (key: object = { key: " ", code: "Space", ctrlKey: true, shiftKey: true }) => fireEvent.keyUp(box, key);
  const talk = () => screen.getByRole("button", { name: "Dictate" });
  const listening = () => waitFor(() => expect(view.container.querySelector(".pc-composer__listening")?.textContent).toContain("Listening."));
  const written = (words: string) => waitFor(() => expect(box.textContent).toBe(words));
  return { box, cursor, hold, letGo, talk, listening, written, container: view.container };
}

test("the key is on the shortcut sheet, with the message box's others", () => {
  expect(SHORTCUTS.find((s) => s.id === "dictate")).toMatchObject({ group: "In the message box" });
  expect(SHORTCUTS.find((s) => s.id === "dictate")!.keys(true)).toEqual(["Ctrl+Shift+Space"]);  // the same on a Mac
  expect(SHORTCUTS.find((s) => s.id === "dictate")!.keys(false)).toEqual(["Ctrl+Shift+Space"]); // and on Linux
});

test("hold the key and talk, let go, and the words are in the box at the cursor, not sent", async () => {
  const { box, hold, letGo, talk, listening, written, container } = setup("Ship it");
  expect(hold()).toBe(false); // the key is dictation's: no space is typed
  await listening();
  expect(container.querySelector(".pc-composer__listening")!.textContent).toContain("Let go to put your words in the box. Esc throws them away.");
  // Those words are for a screen reader: to the eye it's the waveform across the foot, and the time.
  expect(container.querySelector(".pc-composer__foot .pc-composer__listening [role=status]")!.className).toBe("pc-sr");
  expect(container.querySelector(".pc-composer__listening")!.textContent).toContain("0:00");
  expect(talk().title).toBe("Let go to put your words in the box. Esc throws them away.");
  expect(screen.getByRole("meter", { name: "Microphone level" })).toBeTruthy();
  expect(talk().getAttribute("aria-pressed")).toBe("true");
  // Held, the key repeats: nothing starts again, and still no space.
  expect(hold({ repeat: true })).toBe(false);
  expect(hold({ repeat: true })).toBe(false);
  expect(mic.opened()).toBe(1);
  expect(box.textContent).toBe("Ship it");
  act(() => mic.speak(1));
  expect(Number(screen.getByRole("meter").getAttribute("aria-valuenow"))).toBeGreaterThan(0);
  await waitFor(() => expect(container.querySelectorAll(".pc-wave > i[data-on]").length).toBeGreaterThan(1)); // and what it heard stays on the waveform, running left
  letGo();
  await written("Ship it hello there");
  expect(ear.clips.length).toBe(1);
  expect(mic.live()).toBe(false);
  expect(container.querySelector(".pc-composer__listening")).toBeNull();
  expect(talk().getAttribute("aria-pressed")).toBe("false");
  expect(sends).toEqual([]); // it waits for your Enter
  expect(document.activeElement).toBe(box);
});

test("letting go of Ctrl or Shift first ends the hold just the same", async () => {
  const { hold, letGo, listening, written } = setup();
  hold();
  await listening();
  act(() => mic.speak(1));
  letGo({ key: "Control", code: "ControlLeft", shiftKey: true });
  await written("hello there");
  letGo({ key: "Shift", code: "ShiftLeft" }); // the rest of the chord coming up does nothing more
  letGo({ key: " ", code: "Space" });
  expect(ear.clips.length).toBe(1);
});

test("after a hold that ended on Ctrl, the still-held Space types nothing until it comes up", async () => {
  const { box, hold, letGo, listening, written } = setup();
  hold();
  await listening();
  act(() => mic.speak(1));
  letGo({ key: "Control", code: "ControlLeft", shiftKey: true });
  await written("hello there");
  // Space repeating, then repeating as a plain Space once Shift is up: none of it reaches the box.
  expect(fireEvent.keyDown(box, { key: " ", code: "Space", shiftKey: true, repeat: true })).toBe(false);
  letGo({ key: "Shift", code: "ShiftLeft" });
  expect(fireEvent.keyDown(box, { key: " ", code: "Space", repeat: true })).toBe(false);
  letGo({ key: " ", code: "Space" });
  expect(fireEvent.keyDown(box, { key: " ", code: "Space" })).toBe(true); // a new press types as usual
});

test("what was dictated is one step to undo", async () => {
  const { box, hold, letGo, listening, written } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  ear.text = "today, and tell the Scout";
  letGo();
  await written("Ship it today, and tell the Scout");
  fireEvent.keyDown(box, { key: "z", code: "KeyZ", ctrlKey: true });
  expect(box.textContent).toBe("Ship it");
  fireEvent.keyDown(box, { key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true });
  expect(box.textContent).toBe("Ship it today, and tell the Scout");
});

test("the words go where the cursor is, with a space either side where they'd run into a word", async () => {
  const { cursor, hold, letGo, listening, written } = setup("Ship today");
  cursor(4);
  hold();
  await listening();
  act(() => mic.speak(1));
  ear.text = "it";
  letGo();
  await written("Ship it today");
});

test("Esc while listening throws the recording away and leaves the box as it was", async () => {
  const { box, hold, letGo, listening, container } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  const elsewhere = vi.fn();
  document.addEventListener("keydown", elsewhere);
  fireEvent.keyDown(box, { key: "Escape" });
  expect(elsewhere).not.toHaveBeenCalled(); // Esc was dictation's alone: it closed nothing else
  document.removeEventListener("keydown", elsewhere);
  expect(container.querySelector(".pc-composer__listening")).toBeNull();
  expect(mic.live()).toBe(false);
  letGo();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(ear.clips).toEqual([]);
  expect(box.textContent).toBe("Ship it");
  expect(sends).toEqual([]);
});

test("the mic button: press to start, press again to stop", async () => {
  const { box, talk, listening, written, container } = setup();
  fireEvent.click(talk());
  await listening();
  expect(container.querySelector(".pc-composer__listening")!.textContent).toContain("Press the mic again to put your words in the box.");
  act(() => mic.speak(1));
  ear.wait();
  fireEvent.click(talk());
  await waitFor(() => expect(container.querySelector(".pc-composer__listening")?.textContent).toContain("Writing down what you said…"));
  expect(talk().getAttribute("aria-busy")).toBe("true");
  expect(mic.live()).toBe(false);
  await act(async () => ear.land());
  await written("hello there");
  expect(mic.opened()).toBe(1);
  expect(box.textContent).toBe("hello there");
});

test("the first time, the box says who will hear you before the browser asks for the microphone", async () => {
  localStorage.clear();
  const { hold, letGo, listening } = setup();
  hold();
  letGo();
  expect(await screen.findByText(/Your voice goes to Gemini to be turned into text\./)).toBeTruthy();
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use the microphone" }));
  await listening();
  expect(mic.opened()).toBe(1);
  expect(screen.queryByText(/Your voice goes to/)).toBeNull();
});

test("an outpost with no key for its provider shows the setup: where to connect one, and that Gemini's needn't cost money", async () => {
  ear.state = NO_KEY;
  const say = vi.spyOn(bus, "say");
  const { talk, container } = setup();
  fireEvent.click(talk());
  const box = await screen.findByRole("group", { name: "Set up dictation" });
  expect(box.textContent).toContain("This outpost has no Gemini key. A key is connected in Settings → Models, on the outpost's own machine. Gemini has a free tier, so a key need not cost money.");
  expect(container.querySelector(".composer-note")).toBeNull(); // in place of the one line
  expect(screen.queryByRole("button", { name: /^Use / })).toBeNull(); // no other provider to offer
  fireEvent.click(screen.getByRole("button", { name: "Open Settings → Models" }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "models" });
  await waitFor(() => expect(mic.live()).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
  say.mockRestore();
});

test("the key brings the setup up too, and a provider the outpost already holds a key for can be used from it", async () => {
  ear.state = three("gemini", ["elevenlabs", "openai"]);
  const { hold, letGo, listening, written } = setup();
  hold();
  letGo();
  const box = await screen.findByRole("group", { name: "Set up dictation" });
  expect(box.textContent).toContain("Connect a Gemini key in Settings → Models to dictate. Keys are connected on the outpost's own machine. Gemini has a free tier, so a key need not cost money.");
  expect(box.textContent).toContain("Or use a provider this outpost already holds a key for.");
  expect(screen.getByRole("button", { name: "Use OpenAI" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use ElevenLabs" }));
  // The outpost is told, and the box says where your voice goes with it before the microphone opens.
  expect(await screen.findByText(new RegExp(WHERE.elevenlabs.replace(/[.]/g, "\\.")))).toBeTruthy();
  expect(ear.chosen).toEqual(["elevenlabs"]);
  expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Use the microphone" }));
  await listening();
  act(() => mic.speak(1));
  fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
  await written("hello there");
});

test("a provider whose key is the one reading aloud uses points at Settings → Voice", async () => {
  ear.state = three("elevenlabs", ["gemini"]);
  const say = vi.spyOn(bus, "say");
  const { talk } = setup();
  fireEvent.click(talk());
  const box = await screen.findByRole("group", { name: "Set up dictation" });
  expect(box.textContent).toContain("The ElevenLabs key has no Speech to Text permission. A key is connected in Settings → Voice, on the outpost's own machine.");
  expect(box.textContent).not.toContain("free tier");
  fireEvent.click(screen.getByRole("button", { name: "Open Settings → Voice" }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" });
  expect(screen.getByRole("button", { name: "Use Gemini" })).toBeTruthy();
  say.mockRestore();
});

test("a refused microphone and no microphone each say what to do next, in a snackbar over the box", async () => {
  const { talk, container } = setup();
  mic.refuse("NotAllowedError");
  fireEvent.click(talk());
  expect(await screen.findByText("The microphone was refused.")).toBeTruthy();
  expect(container.querySelectorAll(".composer-snack .pc-toast[data-tone='bad']").length).toBe(1);
  expect(screen.getByRole("alert").textContent).toMatch(/Allow it for this page from the icon at the left of the address bar.*then press the mic again\./);
  expect(container.querySelector(".composer-note")).toBeNull();
  expect(talk().getAttribute("aria-pressed")).toBe("false");
  // The mic tried again: the last one goes with the press, before the answer.
  mic.refuse("NotFoundError");
  fireEvent.click(talk());
  expect(screen.queryByText(/The microphone was refused/)).toBeNull();
  expect(await screen.findByText("No microphone found.")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toMatch(/Plug one in or turn one on.*then press the mic again\./);
  expect(container.querySelectorAll(".pc-toast").length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(container.querySelector(".pc-toast")).toBeNull();
});

test("the snackbar goes by itself after ten seconds", async () => {
  const { talk, container } = setup();
  mic.refuse("NotAllowedError");
  fireEvent.click(talk());
  expect(await screen.findByText("The microphone was refused.")).toBeTruthy();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  mic.refuse("NotFoundError");
  fireEvent.click(talk());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(container.querySelector(".pc-toast")!.textContent).toContain("No microphone found.");
  await act(async () => { await vi.advanceTimersByTimeAsync(TROUBLE_MS - 1); });
  expect(container.querySelector(".pc-toast")).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(container.querySelector(".pc-toast")).toBeNull();
});

test("on a page that isn't secure (LAN mode) the button shows as off and the snackbar says why and where it does work", async () => {
  mic.insecure();
  const { talk, hold } = setup();
  expect(talk().getAttribute("aria-disabled")).toBe("true");
  expect(talk().hasAttribute("aria-pressed")).toBe(false);
  expect(talk().title).toMatch(/Dictation is off here.*secure pages only.*plain HTTP \(LAN mode\)/);
  fireEvent.click(talk());
  expect((await screen.findByRole("alert")).textContent).toMatch(/Dictation is off here.*Open this outpost on its own machine, or through the desktop app's remote mode\./);
  hold();
  expect(ear.asked).toBe(0);
});

// ---------- The key as you've changed it ----------

test("the mic button's hint names the key as it is now", () => {
  const { talk } = setup();
  expect(talk().title).toBe("Dictate (or hold Ctrl+Shift+Space and talk)");
  act(() => setDictateKey({ code: "KeyD", ctrl: true, alt: true }));
  expect(talk().title).toMatch(/^Dictate \(or hold Ctrl\+(Alt|Option)\+D and talk\)$/);
  act(() => dictateMode.set("tap"));
  expect(talk().title).toMatch(/^Dictate \(or press Ctrl\+(Alt|Option)\+D, talk, and press it again\)$/);
});

test("a key you've set starts and ends the listen, and the old one is a space again", async () => {
  act(() => setDictateKey({ code: "KeyD", ctrl: true, alt: true }));
  const { box, hold, listening, written } = setup("Ship it");
  expect(hold()).toBe(true); // Ctrl+Shift+Space is nobody's now: the box is left to do what it does with it
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(mic.opened()).toBe(0);
  expect(fireEvent.keyDown(box, { key: "d", code: "KeyD", ctrlKey: true, altKey: true })).toBe(false);
  await listening();
  act(() => mic.speak(1));
  fireEvent.keyUp(box, { key: " ", code: "Space" }); // not part of the key any more
  expect(mic.live()).toBe(true);
  fireEvent.keyUp(box, { key: "Alt", code: "AltLeft", ctrlKey: true });
  await written("Ship it hello there");
});

// ---------- Tap in place of hold ----------

test("tap mode: press the key once to start and again to stop, and the words still wait for your Enter", async () => {
  act(() => dictateMode.set("tap"));
  const { box, hold, letGo, listening, written, container } = setup("Ship it");
  expect(hold()).toBe(false);
  letGo(); // the key coming up ends nothing
  await listening();
  expect(container.querySelector(".pc-composer__listening")!.textContent).toContain("Press Ctrl+Shift+Space again to put your words in the box. Esc throws them away.");
  act(() => mic.speak(1));
  letGo({ key: "Shift", code: "ShiftLeft" });
  expect(mic.live()).toBe(true);
  expect(hold({ repeat: true })).toBe(false); // held a moment too long: its repeats neither type nor stop
  expect(mic.live()).toBe(true);
  expect(hold()).toBe(false);
  await written("Ship it hello there");
  expect(ear.clips.length).toBe(1);
  expect(mic.live()).toBe(false);
  expect(sends).toEqual([]);
  expect(document.activeElement).toBe(box);
});

test("tap mode: the second press ends it wherever the keyboard has gone, and the words go where the cursor was", async () => {
  act(() => dictateMode.set("tap"));
  const { hold, listening, written } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  const elsewhere = document.body.appendChild(document.createElement("button"));
  elsewhere.focus();
  fireEvent.keyDown(elsewhere, { key: " ", code: "Space", ctrlKey: true, shiftKey: true });
  await written("Ship it hello there");
  elsewhere.remove();
});

test("tap mode: the key also ends a listen the mic button started, and Esc still throws one away", async () => {
  act(() => dictateMode.set("tap"));
  const { box, hold, talk, listening, written, container } = setup();
  fireEvent.click(talk());
  await listening();
  act(() => mic.speak(1));
  hold();
  await written("hello there");
  hold();
  await listening();
  act(() => mic.speak(1));
  fireEvent.keyDown(box, { key: "Escape" });
  expect(container.querySelector(".pc-composer__listening")).toBeNull();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(ear.clips.length).toBe(1);
  expect(box.textContent).toBe("hello there");
});

test("hold mode: the key pressed during a listen the mic button started types nothing and ends nothing", async () => {
  const { hold, talk, listening } = setup();
  fireEvent.click(talk());
  await listening();
  expect(hold()).toBe(false);
  expect(mic.live()).toBe(true);
  expect(ear.clips).toEqual([]);
});

// ---------- Live words ----------

// What the box shows dimmed (the stylesheet draws it from the marker's attribute), or null.
const dimmed = (box: HTMLElement) => box.querySelector<HTMLElement>(".mi-heard")?.dataset.heard ?? null;
const says = (words: string) => act(async () => { ear.live.words(words); await new Promise((r) => setTimeout(r, 10)); });
const type = (box: HTMLElement, text: string) => act(() => { for (const ch of text) box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: ch, bubbles: true, cancelable: true })); });
const draft = () => localStorage.getItem("camp-draft:new:");

test("live: the words so far show dimmed where they'll land, and letting go puts the final text in as one step to undo", async () => {
  ear.state = LIVE;
  const { box, cursor, hold, letGo, listening, written } = setup("Ship today");
  cursor(4);
  hold();
  await listening();
  act(() => mic.speak(1));
  expect(dimmed(box)).toBeNull(); // nothing heard yet
  await says("it");
  expect(dimmed(box)).toBe(" it");
  await says("it out"); // all of it each time: it takes the place of what was shown
  expect(dimmed(box)).toBe(" it out");
  expect(box.querySelectorAll(".mi-heard").length).toBe(1);
  // Dimmed isn't written: the message, and the draft kept of it, are what you typed.
  expect(box.textContent).toBe("Ship today");
  expect(draft()).toBe("Ship today");
  ear.live.text = "it out";
  letGo();
  await written("Ship it out today");
  expect(dimmed(box)).toBeNull();
  expect(ear.clips).toEqual([]); // the camp heard it as it was spoken: no clip as well
  expect(ear.live.stops.length).toBe(1);
  expect(sends).toEqual([]);     // and it waits for your Enter
  await waitFor(() => expect(draft()).toBe("Ship it out today"));
  fireEvent.keyDown(box, { key: "z", code: "KeyZ", ctrlKey: true });
  expect(box.textContent).toBe("Ship today");
  fireEvent.keyDown(box, { key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true });
  expect(box.textContent).toBe("Ship it out today");
});

test("live: the dimmed words are never in what's sent, and typing beside them goes on as ever", async () => {
  ear.state = LIVE;
  const { box, talk, listening, written } = setup("Ship it");
  fireEvent.click(talk());
  await listening();
  act(() => mic.speak(1));
  await says("and tell the Scout");
  expect(dimmed(box)).toBe(" and tell the Scout");
  type(box, "!");
  expect(box.textContent).toBe("Ship it!");
  expect(dimmed(box)).toBe(" and tell the Scout"); // still there, after the box was drawn again
  expect(draft()).toBe("Ship it!");
  // Enter while it's still listening: the message goes as it was typed.
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(sends.length).toBe(1));
  expect(sends[0]).toMatchObject({ text: "Ship it!" });
  expect(JSON.stringify(sends[0])).not.toContain("Scout");
  await waitFor(() => expect(box.textContent).toBe(""));
  expect(draft()).toBeNull();
  // The listen is still on, and its words land in the box that's now empty.
  ear.live.text = "And tell the Scout.";
  fireEvent.click(talk());
  await written("And tell the Scout.");
  expect(sends.length).toBe(1);
});

test("live: Esc cancels the listen, clears the dimmed words and leaves the box as it was", async () => {
  ear.state = LIVE;
  const { box, hold, letGo, listening } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  await says("today");
  expect(dimmed(box)).toBe(" today");
  fireEvent.keyDown(box, { key: "Escape" });
  expect(dimmed(box)).toBeNull();
  expect(box.querySelector(".mi-heard")).toBeNull();
  expect(box.textContent).toBe("Ship it");
  await waitFor(() => expect(ear.live.cancels).toEqual(["L1"]));
  letGo();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(box.textContent).toBe("Ship it");
  expect(draft()).toBe("Ship it");
  expect(ear.live.stops).toEqual([]);
  expect(ear.clips).toEqual([]);
  fireEvent.keyDown(box, { key: "z", code: "KeyZ", ctrlKey: true });
  expect(box.textContent).toBe(""); // nothing of the listen is a step to undo: this takes back "Ship it"
});

test("live: tap mode: one press starts it, the words show as you speak, and the next press puts them in", async () => {
  ear.state = LIVE;
  act(() => dictateMode.set("tap"));
  const { box, hold, letGo, listening, written } = setup();
  hold();
  letGo(); // the key coming up ends nothing
  await listening();
  act(() => mic.speak(1));
  await says("tapped out");
  expect(dimmed(box)).toBe("tapped out");
  expect(box.textContent).toBe("");
  expect(draft()).toBeNull();
  ear.live.text = "Tapped out.";
  hold();
  await written("Tapped out.");
  expect(ear.live.stops.length).toBe(1);
  expect(ear.clips).toEqual([]);
});

test("live: a failure after words have shown says so in the snackbar, and the box is left as it was", async () => {
  ear.state = LIVE;
  const { box, hold, listening } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  await says("today");
  await act(async () => { ear.live.failed("Gemini closed the connection before it had finished. Try again."); await new Promise((r) => setTimeout(r, 10)); });
  const snack = await screen.findByRole("alert");
  expect(snack.textContent).toContain("Gemini closed the connection before it had finished.");
  // The sound is still here: it's offered again as a clip.
  expect(snack.textContent).toContain("What you said (1 s) is kept until you try again or discard it.");
  expect(dimmed(box)).toBeNull();
  expect(box.textContent).toBe("Ship it");
  ear.text = "today";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(box.textContent).toBe("Ship it today"));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("live: with words as you speak turned off, nothing shows dimmed and a clip goes as before", async () => {
  ear.state = LIVE;
  act(() => dictateLive.set(false));
  const { box, hold, letGo, listening, written } = setup("Ship it");
  hold();
  await listening();
  act(() => mic.speak(1));
  letGo();
  await written("Ship it hello there");
  expect(ear.clips.length).toBe(1);
  expect(ear.live.starts).toBe(0);
  expect(box.querySelector(".mi-heard")).toBeNull();
});

// ---------- The setup, with a model on this machine ----------

const setupNote = () => screen.findByRole("group", { name: "Set up dictation" });

test("the setup offers this machine beside a key and another provider: nothing leaves it, and the model with its size", async () => {
  ear.state = withMachine(three("gemini", ["openai"]), machine());
  const say = vi.spyOn(bus, "say");
  const { talk } = setup();
  fireEvent.click(talk());
  const note = await setupNote();
  expect(note.textContent).toContain("Connect a Gemini key in Settings → Models to dictate.");
  expect(note.textContent).toContain("Or use a provider this outpost already holds a key for.");
  expect(note.textContent).toContain("Or dictate on this machine, with no key: nothing you say leaves it. Moonshine base is a 287 MB download, fetched once. English only for now.");
  expect(screen.getByRole("button", { name: "Use OpenAI" })).toBeTruthy();
  // The download starts from the note: the outpost is told to use the machine and to fetch its
  // model, and Settings → Voice opens on how far it's got.
  fireEvent.click(screen.getByRole("button", { name: "Download Moonshine base (287 MB)" }));
  await waitFor(() => expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" }));
  expect(ear.chosen).toEqual(["machine"]);
  expect(ear.fetched).toEqual(["moonshine-base"]);
  expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
  expect(mic.live()).toBe(false);
  say.mockRestore();
});

test("the setup: a model that's already on this machine is used at once, and one on its way points at Settings", async () => {
  const here = machine({ ready: true, reason: undefined, state: "idle" });
  here.models[0].fetched = true;
  ear.state = withMachine(three("gemini", []), here);
  const first = setup();
  fireEvent.click(first.talk());
  expect((await setupNote()).textContent).toContain("Moonshine base is already here.");
  fireEvent.click(screen.getByRole("button", { name: "Use this machine" }));
  // As with any provider you haven't used here, the box says where your voice goes first.
  expect(await screen.findByText(/Your voice stays on this machine: the model runs here, and nothing is sent anywhere\./)).toBeTruthy();
  expect(ear.fetched).toEqual([]);
  cleanup();
  forgetDictation();

  const say = vi.spyOn(bus, "say");
  ear.state = withMachine(three("gemini", []), machine({ state: "missing", fetch: { model: "moonshine-base", got: 1e8, bytes: 286_929_760 } }));
  const second = setup();
  fireEvent.click(second.talk());
  expect((await setupNote()).textContent).toContain("Moonshine base is on its way.");
  fireEvent.click(screen.getByRole("button", { name: "Open Settings → Voice" }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" });
  expect(ear.fetched).toEqual([]); // nothing is fetched twice
  say.mockRestore();
});

test("the setup with this machine chosen and no model says only that: its download, and nothing about keys", async () => {
  ear.state = withMachine(three("gemini", ["gemini"]), machine(), true);
  const say = vi.spyOn(bus, "say");
  const { talk } = setup();
  fireEvent.click(talk());
  const note = await setupNote();
  expect(note.querySelector("p")!.textContent).toBe("Download Moonshine base in Settings → Voice to dictate on this machine. It's a 287 MB download, fetched once, and nothing you say leaves this machine.");
  expect(note.textContent).not.toMatch(/key is connected|Keys are connected|free tier|Or dictate on this machine/);
  expect(note.textContent).toContain("Or use a provider this outpost already holds a key for."); // Gemini's key is held
  expect(screen.getByRole("button", { name: "Use Gemini" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Open Settings → Models/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Download Moonshine base (287 MB)" }));
  await waitFor(() => expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" }));
  expect(ear.fetched).toEqual(["moonshine-base"]);
  say.mockRestore();
});

test("the setup with this machine chosen and its model coming in says where to watch it", async () => {
  ear.state = withMachine(three("gemini", []), machine({ state: "fetching", reason: "Moonshine base is still coming in. It can listen once it's here.", fetch: { model: "moonshine-base", got: 1e8, bytes: 286_929_760 } }), true);
  const { talk } = setup();
  fireEvent.click(talk());
  const note = await setupNote();
  expect(note.querySelector("p")!.textContent).toBe("Moonshine base is still coming in. It can listen once it's here. Settings → Voice shows how far it's got.");
  expect(screen.getByRole("button", { name: "Open Settings → Voice" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Download/ })).toBeNull();
});

test("the setup leaves this machine out where the outpost can't run a model, and where it says nothing of one", async () => {
  ear.state = withMachine(NO_KEY, machine({ state: "unavailable", reason: "The on-machine speech engine (sherpa-onnx) isn't installed here." }));
  const first = setup();
  fireEvent.click(first.talk());
  const note = await setupNote();
  expect(note.textContent).toContain("This outpost has no Gemini key.");
  expect(note.textContent).not.toMatch(/on this machine|Moonshine/);
  expect(screen.queryByRole("button", { name: /Download|Use this machine/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Open Settings → Models" })).toBeTruthy();
  cleanup();
  forgetDictation();
  // Chosen all the same (it was set before the engine went): its reason, and the way to Settings.
  ear.state = withMachine(three("gemini", []), machine({ state: "unavailable", reason: "The on-machine speech engine (sherpa-onnx) isn't installed here." }), true);
  const second = setup();
  fireEvent.click(second.talk());
  expect((await setupNote()).querySelector("p")!.textContent).toBe("The on-machine speech engine (sherpa-onnx) isn't installed here.");
  expect(screen.getByRole("button", { name: "Open Settings → Voice" })).toBeTruthy();
});

// ---------- Where the box is, and leaving it ----------
// The box at a place (a conversation by its draft key), which the test can move.
const CONVERSATIONS = { ...S, history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "P1" }], conversations: [{ id: "A" }, { id: "B" }] } } as unknown as CampState;
function place(at: { draftKey?: string; hidden?: boolean; S?: CampState } = {}) {
  const ref = createRef<ComposerHandle>();
  let now = { draftKey: "c:A" as string | undefined, hidden: false, S: CONVERSATIONS, ...at };
  const el = () => <Composer ref={ref} S={now.S} store={createFeedStore()} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…" }} draftKey={now.draftKey} hidden={now.hidden} />;
  const view = render(el());
  const box = view.container.querySelector<HTMLElement>(".mi")!;
  act(() => ref.current!.focus());
  const go = (to: Partial<typeof now>) => act(() => { now = { ...now, ...to }; view.rerender(el()); });
  const talk = () => view.container.querySelector<HTMLElement>(".pc-composer__foot button[aria-label='Dictate'], button[aria-label='Dictate']")!;
  const listening = () => waitFor(() => expect(dictation().state).toBe("listening"));
  const pause = (ms = 20) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
  return { ref, box, go, talk, listening, pause, view };
}
const draftOf = (key: string) => localStorage.getItem(`camp-draft:${key}`);

// Each way of leaving the conversation you're dictating in.
const LEAVING: [string, (p: ReturnType<typeof place>) => void][] = [
  ["another conversation", (p) => p.go({ draftKey: "c:B" })],
  ["a full-page view (Projects, Jira, the wiki: no message box)", (p) => p.go({ hidden: true, draftKey: "projects" })],
  ["the box put away where you are (the conversation turns out to be missing)", (p) => p.go({ hidden: true })],
  ["a new conversation's page", (p) => p.go({ draftKey: "new:" })],
  ["the box going away for good", (p) => act(() => p.view.unmount())],
];
for (const [how, leave] of LEAVING) {
  test(`leaving by ${how} turns the microphone off at once, and what was said is still written down for where it was said`, async () => {
    ear.text = "for A only";
    ear.wait();
    const p = place();
    fireEvent.click(p.talk());
    await p.listening();
    act(() => mic.speak(2));
    expect(mic.live()).toBe(true);
    leave(p);
    // Off before anything else: no waiting on the camp.
    expect(mic.live()).toBe(false);
    expect(dictation().state).not.toBe("listening");
    await waitFor(() => expect(ear.clips).toHaveLength(1));
    const focused = document.activeElement;
    await act(async () => { ear.land(); await new Promise((r) => setTimeout(r, 20)); });
    expect(dictation().state).toBe("idle");
    if (how.startsWith("the box put away where you are")) {
      // Still the place it was said in: the words are in its box, which didn't take the keyboard.
      expect(p.box.textContent).toBe("for A only");
    } else {
      // Somewhere else now: the words are in A's draft, not in the box in front of you, and the keyboard stays put.
      expect(draftOf("c:A")).toBe("for A only");
      if (!how.startsWith("the box going away")) expect(p.box.textContent).toBe("");
      for (const other of ["c:B", "projects", "new:"]) expect(draftOf(other)).toBeNull();
    }
    expect(document.activeElement).toBe(focused);
  });
}

test("leaving while the microphone is still opening: none is left open when the browser gives it", async () => {
  mic.hold();
  const p = place();
  fireEvent.click(p.talk());
  await waitFor(() => expect(mic.getUserMedia).toHaveBeenCalled());
  p.go({ draftKey: "c:B" });
  act(() => mic.allow());
  await p.pause();
  expect([dictation().state, mic.live(), ear.clips.length]).toEqual(["idle", false, 0]);
});

test("the key held when you leave: the listen ends there, and letting go later does nothing more", async () => {
  ear.text = "held in A";
  const p = place();
  fireEvent.keyDown(p.box, { key: " ", code: "Space", ctrlKey: true, shiftKey: true });
  await p.listening();
  act(() => mic.speak(1));
  p.go({ draftKey: "c:B" });
  expect(mic.live()).toBe(false);
  fireEvent.keyUp(p.box, { key: " ", code: "Space", ctrlKey: true, shiftKey: true });
  await waitFor(() => expect(draftOf("c:A")).toBe("held in A"));
  expect(ear.clips).toHaveLength(1);
  expect(p.box.textContent).toBe("");
});

test("words for a conversation you left are added to what its draft already holds, and a line says where they went", async () => {
  localStorage.setItem("camp-draft:c:A", "Ship it");
  ear.text = "today";
  ear.wait();
  const p = place();
  await waitFor(() => expect(p.box.textContent).toBe("Ship it"));
  fireEvent.click(p.talk());
  await p.listening();
  act(() => mic.speak(1));
  p.go({ draftKey: "c:B" });
  await waitFor(() => expect(p.box.textContent).toBe(""));
  await act(async () => { ear.land(); await new Promise((r) => setTimeout(r, 20)); });
  expect(draftOf("c:A")).toBe("Ship it today");
  expect(p.box.textContent).toBe("");
  const snack = p.view.container.querySelector(".composer-snack")!;
  expect(snack.querySelector("b")?.textContent).toBe("Your words are in the draft where you said them.");
  expect(snack.textContent).toContain("Go back there to find them in the message box.");
  // Back in A, they're in the box.
  p.go({ draftKey: "c:A" });
  await waitFor(() => expect(p.box.textContent).toBe("Ship it today"));
});

test("back in the conversation before the words arrive: they go into its box, at the cursor", async () => {
  ear.text = "for A only";
  ear.wait();
  const p = place();
  fireEvent.click(p.talk());
  await p.listening();
  act(() => mic.speak(1));
  p.go({ draftKey: "c:B" });
  p.go({ draftKey: "c:A" });
  await act(async () => { ear.land(); await new Promise((r) => setTimeout(r, 20)); });
  expect(p.box.textContent).toBe("for A only");
  expect(p.view.container.querySelector(".composer-snack")).toBeNull();
});

test("the conversation you spoke in is gone when the words arrive: they're dropped, and a line says so", async () => {
  ear.text = "for A only";
  ear.wait();
  const p = place();
  fireEvent.click(p.talk());
  await p.listening();
  act(() => mic.speak(1));
  // You moved to B, and A was deleted meanwhile.
  p.go({ draftKey: "c:B", S: { ...CONVERSATIONS, history: { ...CONVERSATIONS.history, conversations: [{ id: "B" }] } } as unknown as CampState });
  await act(async () => { ear.land(); await new Promise((r) => setTimeout(r, 20)); });
  expect(draftOf("c:A")).toBeNull();
  expect(p.box.textContent).toBe("");
  const snack = p.view.container.querySelector(".composer-snack")!;
  expect(snack.querySelector("b")?.textContent).toBe("Your words were dropped.");
  expect(snack.textContent).toContain("The conversation you said them in is gone.");
  expect(snack.querySelector("[role=status]")).toBeTruthy(); // said plainly: nothing failed
});

test("what counts as gone: only a conversation or project the camp surely no longer has", () => {
  expect(placeGone("c:A", CONVERSATIONS)).toBe(false);
  expect(placeGone("c:Z", CONVERSATIONS)).toBe(true);
  // Running or queued and not yet in the history: still there.
  expect(placeGone("c:Z", { ...CONVERSATIONS, running: [{ id: "Z" }] } as unknown as CampState)).toBe(false);
  expect(placeGone("c:Z", { ...CONVERSATIONS, queued: [{ id: "Z" }] } as unknown as CampState)).toBe(false);
  expect(placeGone("p:p1", CONVERSATIONS)).toBe(false);
  expect(placeGone("p:gone", CONVERSATIONS)).toBe(true);
  for (const key of ["new:", "new:p1", "home", "projects"]) expect(placeGone(key, CONVERSATIONS)).toBe(false);
  expect(placeGone("c:Z", null)).toBe(false); // nothing to go by: not gone
  expect(placeGone(undefined, CONVERSATIONS)).toBe(true); // nowhere a draft is kept
});

test("Velocity's listen isn't the box's to end: leaving the conversation leaves it on", async () => {
  const p = place();
  const heardBy = vi.fn();
  void startListen("key", heardBy, null, { velocity: true });
  await p.listening();
  p.go({ draftKey: "c:B" });
  p.go({ hidden: true, draftKey: "projects" });
  expect([dictation().state, mic.live()]).toEqual(["listening", true]);
});

// ---------- A clip whose request failed ----------
test("a clip the camp can't write down is kept: the snackbar offers Try again and Discard, and stays", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  ear.status = 502; ear.error = "Gemini didn't answer. Try again.";
  const p = place();
  fireEvent.click(p.talk());
  await vi.waitFor(() => expect(dictation().state).toBe("listening"));
  act(() => mic.speak(20));
  fireEvent.click(p.talk());
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  const snack = screen.getByRole("alert");
  expect(snack.textContent).toContain("Gemini didn't answer.");
  expect(snack.textContent).toContain("What you said (20 s) is kept until you try again or discard it.");
  expect(p.box.textContent).toBe("");
  // Not put away after ten seconds, as a plain line is.
  await act(async () => { await vi.advanceTimersByTimeAsync(TROUBLE_MS * 3); });
  expect(screen.getByRole("alert")).toBeTruthy();
  // The mic starts nothing new while it waits.
  const opened = mic.opened();
  fireEvent.click(p.talk());
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  expect([mic.opened(), dictation().state]).toEqual([opened, "idle"]);
  // Try again, once the camp can hear: the same clip, and the words are in the box.
  ear.status = 200; ear.text = "twenty seconds of speech";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  expect(ear.clips).toHaveLength(2);
  expect(ear.clips[1].bytes.byteLength).toBe(ear.clips[0].bytes.byteLength);
  expect(p.box.textContent).toBe("twenty seconds of speech");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(keptClip()).toBeUndefined();
});

test("Discard, or closing the snackbar, lets a kept clip go", async () => {
  ear.status = 502; ear.error = "Gemini didn't answer.";
  for (const name of ["Discard", "Close"]) {
    const p = place();
    fireEvent.click(p.talk());
    await p.listening();
    act(() => mic.speak(1));
    fireEvent.click(p.talk());
    fireEvent.click(await screen.findByRole("button", { name }));
    expect(keptClip()).toBeUndefined();
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
  }
});

test("a kept clip tried again from another conversation still goes to the one it was said in", async () => {
  ear.status = 502; ear.error = "Gemini didn't answer.";
  const p = place();
  fireEvent.click(p.talk());
  await p.listening();
  act(() => mic.speak(1));
  fireEvent.click(p.talk());
  await screen.findByRole("button", { name: "Try again" });
  p.go({ draftKey: "c:B" });
  // The offer is still there, in B.
  ear.status = 200; ear.text = "said in A";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(draftOf("c:A")).toBe("said in A"));
  expect(p.box.textContent).toBe("");
  expect(draftOf("c:B")).toBeNull();
});

// ---------- Nobody chosen ----------
test("the outpost's record of who hears can't be read: no microphone is opened and nothing is sent; the setup says why and offers to choose again", async () => {
  for (const by of ["button", "key"]) {
    ear.state = UNREAD;
    const say = vi.spyOn(bus, "say");
    const p = place();
    if (by === "button") fireEvent.click(p.talk()); else fireEvent.keyDown(p.box, { key: " ", code: "Space", ctrlKey: true, shiftKey: true });
    const box = await screen.findByRole("group", { name: "Set up dictation" });
    expect(box.textContent).toContain(UNREAD_WHY);
    expect(box.textContent).not.toContain("A key is connected");
    expect(box.textContent).not.toContain("free tier");
    await waitFor(() => expect(mic.live()).toBe(false));
    expect([ear.clips.length, ear.live.starts]).toEqual([0, 0]);
    fireEvent.click(screen.getByRole("button", { name: "Open Settings → Voice" }));
    expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" });
    // Choosing one the outpost holds a key for puts it right, and the press goes ahead with it.
    fireEvent.click(screen.getByRole("button", { name: "Use Gemini" }));
    await waitFor(() => expect(ear.chosen).toHaveLength(by === "button" ? 1 : 2));
    expect(ear.chosen.at(-1)).toBe("gemini");
    await p.listening();
    say.mockRestore();
    cleanup();
    forgetDictation();
  }
});

// ---------- Nothing listens once you've left ----------
// The camp's answer to a choice or a download, held until the test lets it go.
function holdChoice() {
  const real = globalThis.fetch;
  let go!: () => void;
  const held = new Promise<void>((ok) => { go = ok; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { if (url === "/api/listen/set" || url === "/api/listen/fetch") await held; return real(url, init); }));
  return go;
}
const AWAY: [string, (p: ReturnType<typeof place>) => void][] = [
  ["Projects", (p) => p.go({ hidden: true, draftKey: "projects" })],
  ["another conversation", (p) => p.go({ draftKey: "c:B" })],
  ["the box put away", (p) => p.go({ hidden: true })],
];
for (const [where, leave] of AWAY) {
  test(`"Use OpenAI" in the setup, then ${where} before the camp answers: the microphone never opens, and the setup is put away`, async () => {
    ear.state = three("gemini", ["elevenlabs", "openai"]);
    localStorage.setItem("camp-dictation-told", "OpenAI"); // already said yes to OpenAI, so nothing else stands in the way
    const p = place();
    fireEvent.click(p.talk());
    await screen.findByRole("group", { name: "Set up dictation" });
    await waitFor(() => expect(mic.live()).toBe(false));
    const opened = mic.opened();
    const answer = holdChoice();
    fireEvent.click(screen.getByRole("button", { name: "Use OpenAI" }));
    leave(p);
    expect(screen.queryByRole("group", { name: "Set up dictation" })).toBeNull();
    await act(async () => { answer(); await new Promise((r) => setTimeout(r, 40)); });
    expect([dictation().state, mic.opened(), mic.live()]).toEqual(["idle", opened, false]);
    expect(p.view.container.querySelector(".pc-composer__listening")?.textContent ?? "").not.toContain("Listening");
  });
}

test("the line on who hears you, left unanswered, is put away when you leave, and a yes can't follow you", async () => {
  localStorage.removeItem("camp-dictation-told");
  const p = place();
  fireEvent.click(p.talk());
  await screen.findByRole("button", { name: "Use the microphone" });
  p.go({ draftKey: "c:B" });
  expect(screen.queryByRole("button", { name: "Use the microphone" })).toBeNull();
  await p.pause();
  expect([dictation().state, mic.opened()]).toEqual(["idle", 0]);
});

test("this machine chosen in the setup with its model to fetch, then away: nothing listens when the download is answered", async () => {
  ear.state = withMachine(three("gemini", []), machine());
  const p = place();
  fireEvent.click(p.talk());
  await screen.findByRole("group", { name: "Set up dictation" });
  const answer = holdChoice();
  fireEvent.click(screen.getByRole("button", { name: /^Download Moonshine base/ }));
  p.go({ hidden: true, draftKey: "projects" });
  await act(async () => { answer(); await new Promise((r) => setTimeout(r, 40)); });
  expect([dictation().state, mic.live()]).toEqual(["idle", false]);
});

// ---------- A kept clip that someone else would hear now ----------
test("Try again on a clip said for another listener asks first, with where your voice would go; yes sends it, and it can be discarded instead", async () => {
  const ON_MACHINE = withMachine(three(), machine({ ready: true, reason: undefined, state: "idle" }), true);
  for (const answer of ["Send to Gemini", "Discard"]) {
    localStorage.setItem("camp-dictation-told", "this machine");
    ear.state = ON_MACHINE;
    ear.status = 502; ear.error = "The on-machine model stopped while it was listening.";
    const p = place();
    fireEvent.click(p.talk());
    await p.listening();
    act(() => mic.speak(2));
    fireEvent.click(p.talk());
    fireEvent.click(await screen.findByRole("button", { name: "Try again" })); // still this machine: sent again, and it fails again
    await waitFor(() => expect(ear.clips).toHaveLength(2));
    // Gemini is chosen since (or the file was removed, and the default stepped in).
    ear.state = three("gemini");
    ear.status = 200; ear.text = "heard by Google";
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    const snack = await screen.findByRole("alert");
    await waitFor(() => expect(snack.textContent).toContain("Gemini would hear this now."));
    expect(snack.textContent).toContain("You said it when someone else was chosen to hear you.");
    expect(snack.textContent).toContain(WHERE.gemini);
    expect(ear.clips).toHaveLength(2);
    expect(p.box.textContent).toBe("");
    fireEvent.click(screen.getByRole("button", { name: answer }));
    if (answer === "Discard") {
      expect(keptClip()).toBeUndefined();
      await p.pause();
      expect(ear.clips).toHaveLength(2);
    } else {
      await waitFor(() => expect(p.box.textContent).toBe("heard by Google"));
      expect(ear.clips.at(-1)!.url).toBe("/api/listen/clip?for=gemini");
    }
    cleanup();
    forgetDictation();
    ear.clips.length = 0;
    localStorage.removeItem("camp-draft:c:A");
  }
});

// ---------- Nothing that was said is cut ----------
test("words for a draft that's already long are added whole: the draft isn't trimmed to make room", async () => {
  const long = "x".repeat(19_990);
  localStorage.setItem("camp-draft:c:A", long);
  ear.text = "these words run past twenty thousand characters";
  ear.wait();
  const p = place();
  await waitFor(() => expect(p.box.textContent).toBe(long));
  fireEvent.click(p.talk());
  await p.listening();
  act(() => mic.speak(1));
  p.go({ draftKey: "c:B" });
  await act(async () => { ear.land(); await new Promise((r) => setTimeout(r, 20)); });
  expect(draftOf("c:A")).toBe(`${long} these words run past twenty thousand characters`);
  // Back there, the box holds all of it.
  p.go({ draftKey: "c:A" });
  await waitFor(() => expect(p.box.textContent).toBe(`${long} these words run past twenty thousand characters`));
});

test("a browser that won't keep the draft: the words are shown in the line instead, and it stays until closed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  ear.text = "kept in sight";
  ear.wait();
  const p = place();
  fireEvent.click(p.talk());
  await vi.waitFor(() => expect(dictation().state).toBe("listening"));
  act(() => mic.speak(1));
  p.go({ draftKey: "c:B" });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  const set = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) { if (k === "camp-draft:c:A") throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); });
  await act(async () => { ear.land(); await vi.advanceTimersByTimeAsync(50); });
  full.mockRestore();
  const snack = p.view.container.querySelector(".composer-snack")!;
  expect(snack.textContent).toContain("Your words couldn't be put in the draft where you said them.");
  expect(snack.textContent).toContain("Here they are: kept in sight");
  await act(async () => { await vi.advanceTimersByTimeAsync(TROUBLE_MS * 6); });
  expect(p.view.container.querySelector(".composer-snack")?.textContent).toContain("kept in sight");
});
