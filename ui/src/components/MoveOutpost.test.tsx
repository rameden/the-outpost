// "Move to another outpost…" in a conversation's menu: the other outposts come from this outpost's
// server, the page sends back only the id it was given, and a conversation that can't go says why.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { View } from "../feed/conversation.ts";
import type { CampState, History as HistoryData } from "../types/camp.ts";
import { History } from "./History.tsx";

const conv = (id: string, title: string) =>
  ({ id, title, project: "general", created: "2026-11-10T09:00:00Z", updated: "2026-11-10T09:05:00Z", agent: "quartermaster", direct: false, expeditions: [id], status: "done" });
const HISTORY: HistoryData = { projects: [{ id: "general", name: "General" }], conversations: [conv("c1", "Plan the trip"), conv("c2", "Fix the build")] };
const AFTER: HistoryData = { ...HISTORY, conversations: [conv("c2", "Fix the build")] };
const S = { history: HISTORY, runtime: "claude-code", settings: { approval: "safe" }, characters: [], links: [] } as unknown as CampState;

let refusal: string | undefined;
const calls: { path: string; body: any }[] = [];
beforeEach(() => {
  calls.length = 0;
  refusal = undefined;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (String(path).startsWith("/api/conversation/outposts?")) return new Response(JSON.stringify({ outposts: [{ id: "_checkout", name: "Mae", running: false }, { id: "work", name: "Work", running: true }], ...(refusal ? { refusal } : {}) }), { status: 200 });
    if (path === "/api/conversation/move-outpost") return new Response(JSON.stringify({ ok: true, history: AFTER, to: "Work", running: true }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, history: HISTORY }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(view: View) {
  const setView = vi.fn(), patch = vi.fn();
  render(<History S={S} store={createFeedStore()} view={view} setView={setView} patch={patch} onNewProject={vi.fn()} onEditProject={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Options for Plan the trip" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to another outpost…" }));
  return { setView, patch };
}

test("pick an outpost, read what moving does, and confirm: the page sends only the conversation and the outpost's id", async () => {
  const { setView, patch } = setup({ kind: "conversation", id: "c1" });
  expect(screen.getByRole("alertdialog", { name: 'Move "Plan the trip" to another outpost?' })).toBeTruthy();
  fireEvent.click(await screen.findByRole("radio", { name: /Work/ }));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog.textContent).toContain("goes to Work, into its General project, and leaves this outpost");
  expect(dialog.textContent).toContain("Work is running, so it will be there within a minute.");
  expect(dialog.textContent).toContain("Its usage and cost stay recorded in this outpost, where they were spent.");
  fireEvent.click(screen.getByRole("radio", { name: /Mae/ }));
  expect(dialog.textContent).toContain("Mae isn't running, so it will be there when you next start it.");
  fireEvent.click(screen.getByRole("radio", { name: /Work/ }));

  fireEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(calls[0].path).toBe("/api/conversation/outposts?id=c1");
  expect(calls.find((c) => c.path === "/api/conversation/move-outpost")?.body).toEqual({ id: "c1", to: "work" });
  // The list is the server's, without the conversation; and it was open, so the page moves on.
  expect(patch.mock.calls[0][0](S).history).toEqual(AFTER);
  expect(setView).toHaveBeenCalledWith({ kind: "new" });
});

test("one that can't go says why, and offers no move", async () => {
  refusal = "It has an open pull request. Its checks and comments are followed here, so merge or close it first.";
  setup({ kind: "new" });
  expect((await screen.findByRole("alert")).textContent).toBe(refusal);
  expect(screen.queryByRole("radio")).toBeNull();
  expect((screen.getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(calls.some((c) => c.path === "/api/conversation/move-outpost")).toBe(false);
});
