// Settings → Voice, the Dictation half: who hears you (each provider with whether it's ready and why
// not, and the line on where your voice goes), hold or tap, and the key set by pressing it. The
// camp's ear is a stand-in (services/dictation.fixtures.ts).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DictationSettings } from "./DictationSettings.tsx";
import { VoicePage } from "./VoicePage.tsx";
import { LIVE, NO_KEY, READY, UNREAD, UNREAD_WHY, WHERE, fakeEar, three } from "../services/dictation.fixtures.ts";
import { DICTATE_DEFAULT, dictateKey, matches } from "../config/shortcuts.ts";
import { dictateLive, dictateMode } from "../stores/prefs.store.ts";
import * as bus from "../services/bus.service.ts";
import type { CampState } from "../types/camp.ts";

let ear: ReturnType<typeof fakeEar>;
beforeEach(() => {
  localStorage.clear();
  ear = fakeEar({ state: three() });
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => ear.answer(url, init) ?? Promise.resolve(new Response(JSON.stringify({ voices: [], limited: false })))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

const who = () => screen.findByRole("radiogroup", { name: "Who hears you" });
const card = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;
// The key control: the button that waits, and a key pressed on it.
const change = () => screen.getByRole("button", { name: /^Change the dictation key|^Press the new dictation key/ });
const press = (key: string, code: string, held: object = {}) => fireEvent.keyDown(change(), { key, code, ...held });

test("it lists the three providers, each ready or with its reason, and where your voice goes with the chosen one", async () => {
  ear.state = three("gemini", ["gemini", "elevenlabs"]);
  render(<DictationSettings />);
  const group = await who();
  expect(within(group).getAllByRole("radio")).toHaveLength(3);
  expect(card("Gemini").checked).toBe(true);
  expect(card("Gemini").closest("label")!.textContent).toBe("GeminiReady.");
  expect(card("ElevenLabs").closest("label")!.textContent).toBe("ElevenLabsReady.");
  // One the outpost has no key for says why, and can't be chosen until it has one.
  expect(card("OpenAI").closest("label")!.textContent).toBe("OpenAIConnect an OpenAI key in Settings → Models to dictate.");
  expect(card("OpenAI").disabled).toBe(true);
  expect(screen.getByText(WHERE.gemini)).toBeTruthy();
  expect(screen.queryByText(WHERE.elevenlabs)).toBeNull();
});

test("the outpost's record of who hears can't be read: it says so, naming the file, nobody is ticked, and choosing one puts it right", async () => {
  ear.state = UNREAD;
  render(<DictationSettings />);
  await who();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Nobody is chosen to hear you");
  expect(alert.textContent).toContain(UNREAD_WHY);
  for (const name of ["Gemini", "ElevenLabs", "OpenAI"]) expect([card(name).checked, card(name).disabled]).toEqual([false, false]);
  expect(screen.getByText("Nothing you say is sent anywhere until someone is chosen to hear it.")).toBeTruthy();
  expect(screen.queryByText("Words as you speak")).toBeNull();
  fireEvent.click(card("OpenAI"));
  await waitFor(() => expect(card("OpenAI").checked).toBe(true));
  expect(ear.chosen).toEqual(["openai"]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(WHERE.openai)).toBeTruthy();
});

test("choosing a provider tells the outpost, and the line on where your voice goes follows", async () => {
  render(<DictationSettings />);
  await who();
  fireEvent.click(card("ElevenLabs"));
  await waitFor(() => expect(card("ElevenLabs").checked).toBe(true));
  expect(ear.chosen).toEqual(["elevenlabs"]);
  expect(screen.getByText(WHERE.elevenlabs)).toBeTruthy();
  expect(screen.queryByText(WHERE.gemini)).toBeNull();
  // One the outpost turns down says why, and the choice stays where it was.
  ear.refuse = "OpenAI turned that key down.";
  fireEvent.click(card("OpenAI"));
  expect((await screen.findByRole("alert")).textContent).toContain("OpenAI turned that key down.");
  expect(card("ElevenLabs").checked).toBe(true);
});

test("a chosen provider with no key says why, with where keys are connected and that Gemini's needn't cost money", async () => {
  ear.state = three("gemini", ["openai"]);
  const say = vi.spyOn(bus, "say");
  render(<DictationSettings />);
  await who();
  expect(card("Gemini").checked).toBe(true);
  expect(card("Gemini").closest("label")!.textContent).toBe("GeminiConnect a Gemini key in Settings → Models to dictate.");
  expect(card("OpenAI").disabled).toBe(false);
  const note = screen.getByText(/A provider is ready once the outpost holds a key for it, connected on the outpost's own machine\./);
  expect(note.textContent).toContain("ElevenLabs' is the one reading aloud uses, above.");
  expect(note.textContent).toContain("Gemini has a free tier, so a key need not cost money.");
  fireEvent.click(screen.getByRole("button", { name: "Open Settings → Models" }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "models" });
  say.mockRestore();
});

test("an older server is taken as having the one provider it names", async () => {
  ear.state = READY;
  render(<DictationSettings />);
  const group = await who();
  expect(within(group).getAllByRole("radio")).toHaveLength(1);
  expect(card("Gemini").checked).toBe(true);
  expect(card("Gemini").closest("label")!.textContent).toBe("GeminiReady.");
  expect(screen.getByText("Your voice goes to Gemini to be turned into text.")).toBeTruthy();
  expect(screen.queryByText(/A provider is ready once/)).toBeNull();
  cleanup();
  ear.state = NO_KEY;
  render(<DictationSettings />);
  await who();
  expect(card("Gemini").closest("label")!.textContent).toBe("GeminiThis outpost has no Gemini key.");
});

test("a server from before dictation says so, and hold or tap and the key are still yours to set", async () => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Not found", { status: 404 }))));
  render(<DictationSettings />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/can't take dictation yet: its server is older than this page/);
  expect(screen.queryByRole("radiogroup")).toBeNull();
  expect(screen.getByRole("group", { name: "Hold or tap" })).toBeTruthy();
  expect(change()).toBeTruthy();
});

test("hold to talk is how it starts, and tap is kept once chosen", async () => {
  render(<DictationSettings />);
  await who();
  const hold = screen.getByRole("button", { name: "Hold to talk" }), tap = screen.getByRole("button", { name: "Tap to start and stop" });
  expect(hold.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText(/in the message box, or press its mic button, and talk/).textContent).toMatch(/^Hold Ctrl\+Shift\+Space in the message box/);
  fireEvent.click(tap);
  expect(tap.getAttribute("aria-pressed")).toBe("true");
  expect(dictateMode.get()).toBe("tap");
  expect(localStorage.getItem("camp-dictate-mode")).toBe("tap");
  expect(screen.getByText(/in the message box, or press its mic button, and talk/).textContent).toMatch(/^Press Ctrl\+Shift\+Space in the message box/);
});

test("words as you speak: a switch, on to begin with, with its cost in a line, kept in this browser", async () => {
  ear.state = LIVE;
  render(<DictationSettings />);
  await who();
  const row = screen.getByRole("group", { name: "Words as you speak" });
  expect(row.textContent).toContain("On a billed Gemini project this costs about twice what a clip does.");
  const on = within(row).getByRole("checkbox") as HTMLInputElement;
  expect(on.checked).toBe(true);
  expect(dictateLive.get()).toBe(true);
  fireEvent.click(on);
  expect(on.checked).toBe(false);
  expect(dictateLive.get()).toBe(false);
  expect(localStorage.getItem("camp-dictate-live")).toBe("0");
  expect(within(row).getByText("Off")).toBeTruthy();
});

test("words as you speak isn't offered where the chosen provider has none: another provider, an older server", async () => {
  ear.state = { ...three("elevenlabs"), live: false };
  render(<DictationSettings />);
  await who();
  expect(screen.queryByRole("group", { name: "Words as you speak" })).toBeNull();
  cleanup();
  ear.state = three(); // a server from before live words says nothing of them
  render(<DictationSettings />);
  await who();
  expect(screen.queryByRole("group", { name: "Words as you speak" })).toBeNull();
  // Choosing the provider that has them brings the switch in.
  cleanup();
  ear.state = { ...three("elevenlabs"), live: false };
  const set = ear.answer;
  ear.answer = (url, init) => { const r = set(url, init); if (url === "/api/listen/set") ear.state = { ...ear.state, live: ear.state.provider === "gemini" }; return r; };
  render(<DictationSettings />);
  await who();
  fireEvent.click(card("Gemini"));
  await waitFor(() => expect(card("Gemini").checked).toBe(true));
});

test("the key is changed by pressing the new one, and there's a way back to the default", async () => {
  render(<DictationSettings />);
  await who();
  const row = screen.getByRole("group", { name: "Dictation key" });
  expect(row.querySelector(".pc-kbd")!.textContent).toBe("Ctrl+Shift+Space");
  expect(screen.queryByRole("button", { name: "Back to the default" })).toBeNull(); // it is the default
  fireEvent.click(change());
  expect(change().getAttribute("aria-pressed")).toBe("true");
  expect(change().textContent).toBe("Press the new key…");
  // Ctrl and Alt going down are the start of a key: it waits for the rest.
  press("Control", "ControlLeft", { ctrlKey: true });
  press("Alt", "AltLeft", { ctrlKey: true, altKey: true });
  expect(change().getAttribute("aria-pressed")).toBe("true");
  expect(press("d", "KeyD", { ctrlKey: true, altKey: true })).toBe(false); // the key is taken, not typed or passed on
  expect(change().getAttribute("aria-pressed")).toBe("false");
  expect(row.querySelector(".pc-kbd")!.textContent).toMatch(/^Ctrl\+(Alt|Option)\+D$/);
  expect(dictateKey()).toEqual({ code: "KeyD", ctrl: true, alt: true });
  expect(localStorage.getItem("camp-dictate-key")).toBe("ctrl+alt+KeyD");
  fireEvent.click(screen.getByRole("button", { name: "Back to the default" }));
  expect(row.querySelector(".pc-kbd")!.textContent).toBe("Ctrl+Shift+Space");
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  expect(screen.queryByRole("button", { name: "Back to the default" })).toBeNull();
});

test("a bare character and a key the app uses are refused, with why, and it waits for another", async () => {
  render(<DictationSettings />);
  await who();
  fireEvent.click(change());
  press("d", "KeyD");
  expect(screen.getByRole("alert").textContent).toMatch(/^D by itself is a key you type with\. Hold Ctrl/);
  expect(change().getAttribute("aria-pressed")).toBe("true");
  press("A", "KeyA", { ctrlKey: true, shiftKey: true });
  expect(screen.getByRole("alert").textContent).toMatch(/^Ctrl\+Shift\+A is already a shortcut here: Go to the next decision waiting on you\.$/);
  press("Enter", "Enter", { ctrlKey: true });
  expect(screen.getByRole("alert").textContent).toMatch(/Enter sends your message/);
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  // A key that will do ends the wait, and the refusal goes with it.
  press("F8", "F8");
  expect(change().getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(dictateKey()).toEqual({ code: "F8" });
});

test("a key the system is known to take is set, with a caution that stays while it's the key", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  render(<DictationSettings />);
  await who();
  fireEvent.click(change());
  press("v", "KeyV", { ctrlKey: true });
  expect(dictateKey()).toEqual({ code: "KeyV", ctrl: true });
  expect(screen.getByRole("status").textContent).toBe("Ctrl+V is Linux's or the browser's key for paste. Set here, it may never reach Outpost, or it stops doing that in the message box.");
  cleanup();
  // On a Mac nothing is known to take Ctrl+V: no caution.
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  render(<DictationSettings />);
  await who();
  expect(screen.getByRole("group", { name: "Dictation key" }).querySelector(".pc-kbd")!.textContent).toBe("Ctrl+V");
  expect(screen.queryByRole("status")).toBeNull();
  vi.restoreAllMocks();
});

test("Esc, or leaving the control, keeps the key as it was; while it waits no key is a shortcut", async () => {
  render(<DictationSettings />);
  await who();
  const palette = { key: "k", code: "KeyK", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false, target: document.body };
  expect(matches("palette", palette, true)).toBe(true);
  fireEvent.click(change());
  expect(matches("palette", palette, true)).toBe(false);
  const closes = vi.fn((ev: KeyboardEvent) => ev.defaultPrevented);
  document.addEventListener("keydown", closes);
  press("Escape", "Escape");
  document.removeEventListener("keydown", closes);
  expect(closes.mock.results.every((r) => r.value === true)).toBe(true); // Esc was the control's: Settings stays open
  expect(change().getAttribute("aria-pressed")).toBe("false");
  expect(matches("palette", palette, true)).toBe(true);
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  // A refusal doesn't outlive the wait it was said in.
  fireEvent.click(change());
  press("d", "KeyD");
  expect(screen.getByRole("alert")).toBeTruthy();
  fireEvent.blur(change());
  expect(change().getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("alert")).toBeNull();
  // Taken away while it waits (Settings closed), the page's shortcuts come back.
  fireEvent.click(change());
  expect(matches("palette", palette, true)).toBe(false);
  act(() => cleanup());
  expect(matches("palette", palette, true)).toBe(true);
});

test("the Voice page keeps reading aloud as it is, with dictation under it", async () => {
  const S = { voice: { connected: false, from: null, voice: "", voiceName: "", model: "", models: [] } } as unknown as CampState;
  const { container } = render(<VoicePage S={S} refresh={() => {}} />);
  await who();
  const text = container.textContent!;
  expect(screen.getByLabelText("ElevenLabs API key")).toBeTruthy();
  expect(text.indexOf("Dictation")).toBeGreaterThan(text.indexOf("Not connected")); // under reading aloud's plate
  expect(screen.getByRole("heading", { name: "Dictation" })).toBeTruthy();
  // No control for the on-machine model: that isn't built.
  expect(text).not.toMatch(/on[- ]machine|download/i);
});
