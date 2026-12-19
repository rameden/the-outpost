// Dictation in the message box: hold the key and let go, the mic button, Esc, the words going in at
// the cursor as one step to undo, and the one line it shows when it can't listen. The microphone and
// the camp's ear are stand-ins (services/dictation.fixtures.ts).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "./Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { forgetDictation } from "../services/dictation.service.ts";
import { NO_KEY, fakeEar, fakeMic, type FakeMic } from "../services/dictation.fixtures.ts";
import { SHORTCUTS } from "../config/shortcuts.ts";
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
afterEach(() => { cleanup(); forgetDictation(); mic.remove(); vi.unstubAllGlobals(); });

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

test("an outpost with no speech key says why in one line, with the way to connect one", async () => {
  ear.state = NO_KEY;
  const say = vi.spyOn(bus, "say");
  const { talk, container } = setup();
  fireEvent.click(talk());
  expect(await screen.findByText(/This outpost has no Gemini key\./)).toBeTruthy();
  expect(container.querySelectorAll(".composer-note").length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Connect a key in Settings → Models" }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "models" });
  await waitFor(() => expect(mic.live()).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(container.querySelector(".composer-note")).toBeNull();
  say.mockRestore();
});

test("a refused microphone and no microphone each say so in one line", async () => {
  const { talk, container } = setup();
  mic.refuse("NotAllowedError");
  fireEvent.click(talk());
  expect(await screen.findByText(/The microphone was refused\./)).toBeTruthy();
  expect(talk().getAttribute("aria-pressed")).toBe("false");
  mic.refuse("NotFoundError");
  fireEvent.click(talk());
  expect(await screen.findByText(/No microphone found\./)).toBeTruthy();
  expect(container.querySelectorAll(".composer-note").length).toBe(1);
  expect(screen.queryByText(/The microphone was refused/)).toBeNull();
});

test("on a page that isn't secure (LAN mode) the button shows as off and says why", async () => {
  mic.insecure();
  const { talk, hold } = setup();
  expect(talk().getAttribute("aria-disabled")).toBe("true");
  expect(talk().hasAttribute("aria-pressed")).toBe(false);
  expect(talk().title).toMatch(/needs a secure page.*plain HTTP \(LAN mode\)/);
  fireEvent.click(talk());
  expect(await screen.findByText(/Dictation needs a secure page/)).toBeTruthy();
  hold();
  expect(ear.asked).toBe(0);
});
