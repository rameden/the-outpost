// The answer to a send, on the whole page: it takes you to the conversation only from where you sent it.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { say } from "../services/bus.service.ts";

vi.mock("@xterm/xterm", () => ({ Terminal: class { options = {}; loadAddon() {} open() {} focus() {} dispose() {} write() {} reset() {} onData() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
const { App } = await import("./App.tsx");

const talk = (id: string, run: string) => ({ id, title: id, project: "general", created: "2026-12-01T00:00:00.000Z", updated: "2026-12-02T00:00:00.000Z", agent: "quartermaster", direct: false, expeditions: [run], status: "done" });
const camp = { here: true, characters: [], quests: [], queued: [], parallel: 3, limits: [], pausedUntil: null, pauseMessage: null, spend: { today: 0, week: 0, total: 0 }, budgetUsd: null, runtime: "api", login: null,
  history: { projects: [], conversations: [talk("c1", "e1"), talk("c2", "e2")] }, prs: [], packs: [], links: [], memory: [], memoryProposals: [], wiki: [], settings: { memoryCare: { tidy: false, suggest: false } } };
const J = (o: unknown) => new Response(JSON.stringify(o));
let land: ((r: Response) => void) | null = null;
beforeEach(() => {
  land = null; localStorage.clear(); history.replaceState(null, "", "/c/c1");
  localStorage.setItem("camp-view", JSON.stringify({ kind: "conversation", id: "c1" }));
  localStorage.setItem("camp-draft:c:c1", "do the thing");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("EventSource", class { readyState = 1; onmessage = null; onerror = null; close() {} addEventListener(n: string, h: (m: unknown) => void) { if (n === "hello") setTimeout(() => h({ data: JSON.stringify({ bootId: "b1" }) })); } });
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (url === "/api/send") return new Promise<Response>((r) => { land = r; });
    if (url.startsWith("/api/state")) return Promise.resolve(J(camp));
    if (url.startsWith("/api/conversation")) return Promise.resolve(J({ events: [] }));
    return new Promise<Response>(() => {});
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const tick = (ms = 60) => act(() => new Promise((r) => setTimeout(r, ms)));
async function sendFromC1() {
  render(<App store={createFeedStore()} />); await tick(1200);
  fireEvent.submit(document.querySelector("form.composer-form")!); await tick();
  expect(land).toBeTruthy();
}

test("sent in one conversation and answered in another: you stay where you went", async () => {
  await sendFromC1();
  history.pushState(null, "", "/c/c2"); fireEvent(window, new PopStateEvent("popstate")); await tick();
  land!(J({ id: "e9", thread: "c1", position: 0 })); await tick(200);
  expect(location.pathname).toBe("/c/c2");
});

test("a view opened over the page since is still open when the send lands", async () => {
  await sendFromC1();
  act(() => say({ do: "command", name: "orbit" })); await tick(600);
  const orbit = () => document.querySelector('[role=dialog][aria-label^="Orbit"]');
  expect(orbit()).toBeTruthy();
  land!(J({ id: "e9", thread: "c1", position: 0 })); await tick(200);
  expect(orbit()).toBeTruthy();
});
