// Settings → Velocity: each setting tells the outpost what it should, a value the outpost turns
// down shows its line, the talk key and the dictation key can't be set to each other, a Mac is
// warned of Ctrl+Option+Space, and from another machine there's a line instead of controls.
// The outpost is a stand-in: its Velocity routes, dictation's ear and the model list.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VelocityPage } from "./VelocityPage.tsx";
import { camp } from "./settings.fixtures.tsx";
import { fakeEar, three } from "../services/dictation.fixtures.ts";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { noteVelocityKey, setDictateKey, velocityKey, VELOCITY_DEFAULT } from "../config/shortcuts.ts";
import * as bus from "../services/bus.service.ts";
import type { CampState } from "../types/camp.ts";
import type { VelocityState } from "../services/velocity.service.ts";

const base = (): VelocityState => ({
  on: false, model: null, talkKey: { ...VELOCITY_DEFAULT }, readBack: true, spokenYes: ["plan", "question"], spokenReplies: false,
  modelNow: "claude-haiku-5-5", defaultModel: "claude-haiku-5-5", defaultTalkKey: { ...VELOCITY_DEFAULT }, kinds: ["plan", "question"],
  crew: { id: "outrider", name: "Outrider", emoji: "🏇" },
}) as VelocityState;

let v: VelocityState;
let sets: Record<string, unknown>[];
let refuse = "";
let ear: ReturnType<typeof fakeEar>;
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  localStorage.clear();
  forgetModelLists();
  v = base(); sets = []; refuse = "";
  noteVelocityKey(null);
  ear = fakeEar({ state: three() });
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url === "/api/velocity/set") {
      const change = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sets.push(change);
      if (refuse) return json({ error: refuse }, 400);
      v = { ...v, ...change } as VelocityState;
      if (change.talkKey === null) v.talkKey = { ...VELOCITY_DEFAULT };
      if ("model" in change) v.modelNow = (change.model as string | null) ?? v.defaultModel;
      return json({ ok: true, velocity: v });
    }
    if (url === "/api/models") return json({ models: [{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }, { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] });
    return ear.answer(url, init) ?? json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); noteVelocityKey(null); });

const state = (over: Partial<CampState> = {}) => ({ ...camp(), here: true, anthropic: { connected: true, from: "saved" }, velocity: v, ...over }) as unknown as CampState;
const show = (over: Partial<CampState> = {}) => {
  const refresh = vi.fn();
  const r = render(<VelocityPage S={state(over)} refresh={refresh} />);
  return { refresh, again: (more: Partial<CampState> = {}) => r.rerender(<VelocityPage S={state({ ...over, ...more })} refresh={refresh} />) };
};
const sw = (name: RegExp) => screen.getByRole("group", { name }).querySelector("input") as HTMLInputElement;
const change = () => screen.getByRole("button", { name: /^Change the talk key|^Press the new talk key/ });
const press = (key: string, code: string, held: object = {}) => fireEvent.keyDown(change(), { key, code, ...held });

test("turning it on tells the outpost, and the page says who joins in the pack's name", async () => {
  const { refresh } = show();
  expect(screen.getByText(/the Outrider works the app for you/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("🏇");
  fireEvent.click(sw(/^Velocity$/));
  await waitFor(() => expect(sets).toEqual([{ on: true }]));
  await waitFor(() => expect(sw(/^Velocity$/).checked).toBe(true));
  expect(refresh).toHaveBeenCalled();
});

test("each kind of card a spoken yes may answer is its own switch, and the clicks-only kinds are said", async () => {
  show();
  expect(screen.getByText(/Shell commands, connector writes, posts under your name and “always allow” always need a click/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Plan cards" }));
  await waitFor(() => expect(sets).toEqual([{ spokenYes: ["question"] }]));
  await waitFor(() => expect((screen.getByRole("checkbox", { name: "Plan cards" }) as HTMLInputElement).checked).toBe(false));
  fireEvent.click(screen.getByRole("checkbox", { name: "Plan cards" }));
  await waitFor(() => expect(sets.at(-1)).toEqual({ spokenYes: ["plan", "question"] }));
});

test("read-back off says sends and answers go at once, and Stop is what's left", async () => {
  show();
  expect(screen.queryByText(/Stop is what's left/)).toBeNull();
  fireEvent.click(sw(/^Read back first/));
  await waitFor(() => expect(sets).toEqual([{ readBack: false }]));
  expect(await screen.findByText("Off: sends and answers go the moment you let go, and Stop is what's left.")).toBeTruthy();
});

test("a refused value shows the outpost's line, and nothing changes", async () => {
  refuse = "There's no model called \"x\" here. Choose one from the list.";
  show();
  fireEvent.click(sw(/^Read back first/));
  expect((await screen.findByRole("alert")).textContent).toContain(refuse);
  expect(sw(/^Read back first/).checked).toBe(true);
});

test("the model: the default says what it comes to, a choice is sent, and the default goes back as null", async () => {
  show();
  const button = await screen.findByRole("button", { name: /^Velocity's model: Claude Haiku 5\.5 \(the default\)/ });
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: "Claude" }));
  fireEvent.click(screen.getByRole("radio", { name: /Sonnet 5\.5/ }));
  await waitFor(() => expect(sets).toEqual([{ model: "claude-sonnet-5-5" }]));
  fireEvent.click(await screen.findByRole("button", { name: /^Velocity's model: Claude Sonnet 5\.5/ }));
  fireEvent.click(screen.getByRole("radio", { name: /the default/ }));
  await waitFor(() => expect(sets.at(-1)).toEqual({ model: null }));
});

test("with no Anthropic key it says the Claude plan is slower, with the way to connect one", async () => {
  const say = vi.spyOn(bus, "say");
  show({ anthropic: { connected: false, from: null } } as Partial<CampState>);
  expect(screen.getByText(/runs on the Claude plan, which is slower: about two and a half seconds an ask, against about one with a key/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Connect a key in Settings → Models/ }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "models" });
  cleanup();
  show();
  expect(screen.queryByText(/Claude plan, which is slower/)).toBeNull();
});

test("who hears you is dictation's choice, said in one line, with the way to Settings → Voice", async () => {
  const say = vi.spyOn(bus, "say");
  show();
  expect(await screen.findByText(/Your voice goes to Google to be turned into text by Gemini\./)).toBeTruthy();
  expect(screen.queryByRole("radiogroup")).toBeNull(); // no choice of engine here
  fireEvent.click(screen.getByRole("button", { name: /Change it in Settings → Voice/ }));
  expect(say).toHaveBeenCalledWith({ do: "command", name: "settings", arg: "voice" });
});

test("the talk key is set by pressing it, can't be the dictation key, and goes back to the default", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  const { again } = show();
  // Dictation's key is refused, with why.
  fireEvent.click(change());
  press(" ", "Space", { ctrlKey: true, shiftKey: true });
  expect(screen.getByRole("alert").textContent).toBe("Ctrl+Shift+Space is the dictation key. Choose another, or change that one first.");
  expect(sets).toEqual([]);
  press("F9", "F9");
  await waitFor(() => expect(sets).toEqual([{ talkKey: { code: "F9" } }]));
  expect(velocityKey()).toEqual({ code: "F9" });
  again({ velocity: v });
  expect(screen.getByRole("group", { name: "Talk key" }).querySelector(".pc-kbd")!.textContent).toBe("F9");
  fireEvent.click(screen.getByRole("button", { name: "Back to the default" }));
  await waitFor(() => expect(sets.at(-1)).toEqual({ talkKey: null }));
});

test("and the dictation key can't be set to Velocity's: the two are kept apart both ways", () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  setDictateKey({ code: "KeyD", ctrl: true, alt: true });
  show();
  fireEvent.click(change());
  press("d", "KeyD", { ctrlKey: true, altKey: true });
  expect(screen.getByRole("alert").textContent).toBe("Ctrl+Alt+D is the dictation key. Choose another, or change that one first.");
});

test("on a Mac, Ctrl+Option+Space is warned of, and stays the key", () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  show();
  expect(screen.getByRole("status").textContent).toContain("Ctrl+Option+Space is macOS's or the browser's key for the next keyboard in the Input menu");
  expect(screen.getByRole("group", { name: "Talk key" }).querySelector(".pc-kbd")!.textContent).toBe("Ctrl+Option+Space");
  cleanup();
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  show();
  expect(screen.queryByRole("status")).toBeNull();
});

test("a change made elsewhere shows without a reload", () => {
  const { again } = show();
  expect(sw(/^Velocity$/).checked).toBe(false);
  again({ velocity: { ...v, on: true, readBack: false } });
  expect(sw(/^Velocity$/).checked).toBe(true);
  expect(screen.getByText(/Stop is what's left/)).toBeTruthy();
});

test("from another machine it says where Velocity is set, with no controls", () => {
  show({ here: false });
  expect(screen.getByText(/set on the .*'s own machine: open Settings → Velocity in a browser there/)).toBeTruthy();
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  expect(screen.queryByRole("button")).toBeNull();
});

test("spoken replies aren't offered yet", () => {
  show();
  expect(screen.queryByText(/spoken repl/i)).toBeNull();
});
