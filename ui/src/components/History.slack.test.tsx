// Slack among the Workspace's places: there when this outpost has a Slack entry, whatever state
// it's in, and not before that's known. The rail asks nothing itself: it goes by what the message
// box asked (stores/slackmcp.store.ts).
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { View } from "../feed/conversation.ts";
import { createFeedStore } from "../feed/store.ts";
import { loadSlackState, resetSlackState } from "../stores/slackmcp.store.ts";
import type { CampState } from "../types/camp.ts";
import { History } from "./History.tsx";

const S = {
  history: { projects: [{ id: "general", name: "General" }], conversations: [] },
  runtime: "claude-code", settings: { approval: "safe" }, sandbox: { available: true }, budgetUsd: null, characters: [], links: [],
} as unknown as CampState;

let status: object | "down" = { state: "connected", server: "slack" };
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0; status = { state: "connected", server: "slack" };
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    asked.push(String(path));
    if (String(path).startsWith("/api/slack/status")) return status === "down" ? new Response("no", { status: 502 }) : new Response(JSON.stringify(status));
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => { cleanup(); resetSlackState(); vi.unstubAllGlobals(); });

function show(view: View = { kind: "new" }) {
  const setView = vi.fn();
  render(<History S={S} store={createFeedStore()} view={view} setView={setView} patch={vi.fn()} onNewProject={() => {}} onEditProject={() => {}} />);
  return { setView };
}
// The message box asking, as it does when it first shows and when its + menu opens.
const boxAsks = (project?: string) => act(async () => { await loadSlackState(project); });
const places = () => within(screen.getByRole("navigation")).getAllByRole("button").map((b) => b.textContent);
const slack = () => screen.queryByRole("button", { name: "Slack" });

test("until it's known whether Slack is there, the places have no Slack, and the rail asks nothing", () => {
  show();
  expect(places()).toEqual(["New conversation", "Projects", "", "Tickets", "Activity", "Memory", "All runs"]);
  expect(asked.filter((p) => p.startsWith("/api/slack"))).toEqual([]);
});

test("an outpost with Slack connected has Slack after Tickets; it opens the Slack view and is marked there", async () => {
  const { setView } = show();
  await boxAsks("general");
  expect(places()).toEqual(["New conversation", "Projects", "", "Tickets", "Slack", "Activity", "Memory", "All runs"]);
  expect(slack()!.getAttribute("aria-current")).toBeNull();
  fireEvent.click(slack()!);
  expect(setView).toHaveBeenLastCalledWith({ kind: "slack" });
  expect(asked.filter((p) => p.startsWith("/api/slack"))).toEqual(["/api/slack/status?project=general"]); // the box's one ask, none of the rail's
  cleanup();
  show({ kind: "slack" });
  expect(slack()!.getAttribute("aria-current")).toBe("page");
});

test("Slack that wants signing in to, or isn't answering, still has its place: the view is what says how to put it right", async () => {
  show();
  status = { state: "signin", server: "slack", say: "Slack needs signing in to." };
  await boxAsks();
  expect(slack()).toBeTruthy();
  status = { state: "error", server: "slack" };
  await boxAsks();
  expect(slack()).toBeTruthy();
});

test("an outpost with no Slack entry has no Slack among its places", async () => {
  show();
  status = { state: "none", say: "Slack isn't connected." };
  await boxAsks("general");
  expect(slack()).toBeNull();
});

test("it's the same for every project, and an ask that failed leaves what was known", async () => {
  show();
  await boxAsks("general");
  expect(slack()).toBeTruthy();
  status = { state: "connected", server: "slack", held: "This project takes nothing of Slack's." };
  await boxAsks("secret"); // the box moved to a confidential project: Slack is still there to read
  expect(slack()).toBeTruthy();
  status = "down";
  await boxAsks("general");
  expect(slack()).toBeTruthy();
});

test("an ask that failed before anything was known shows nothing", async () => {
  show();
  status = "down";
  await boxAsks();
  expect(slack()).toBeNull();
});
