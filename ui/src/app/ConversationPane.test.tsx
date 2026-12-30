// The middle of the page while it shows a conversation: its heading and what it belongs to, the
// switch between how much of the work to show, the offer to file it under a project, and its thread
// (or its figures, on Status).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { hear, type Ask } from "../services/bus.service.ts";
import { camp, conv, project, said } from "./app.fixtures.ts";
import { ConversationPane, type ConversationPaneProps } from "./ConversationPane.tsx";

// The thread, its figures and the branch strip have their own tests; here they only show what they were handed.
vi.mock("../feed/Feed.tsx", () => ({ Feed: (p: { waiting?: string; plain?: boolean; project?: string; stopInBox?: string }) => (
  <div data-testid="feed" data-waiting={p.waiting} data-plain={String(!!p.plain)} data-project={p.project} data-stop={p.stopInBox} />) }));
vi.mock("../feed/ThreadStatus.tsx", () => ({ ThreadStatus: (p: { thread: string; version: string }) => <div data-testid="status">{p.thread} {p.version}</div> }));
vi.mock("../feed/NextStep.tsx", () => ({ WorkStrip: () => <div data-testid="strip" /> }));
vi.mock("../components/SlackLinks.tsx", () => ({ SlackLinks: (p: { conversation: { id: string; slack?: unknown[] }; onBring: (ref: object) => void }) => (
  <button data-testid="slack-links" onClick={() => p.onBring({ channel: "C01HARB0UR", ts: "1773504415.791319" })}>{p.conversation.id} {p.conversation.slack?.length ?? 0}</button>) }));

let calls: { path: string; body: any }[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
    calls.push({ path, body: JSON.parse(String(init?.body ?? "{}")) });
    return Promise.resolve(new Response(JSON.stringify({ history: { projects: [], conversations: [conv({ project: "site" })] } })));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function show(o: Partial<ConversationPaneProps> = {}) {
  const store = createFeedStore();
  const fns = { setView: vi.fn(), patch: vi.fn(), onStatus: vi.fn(), onOpenTicket: vi.fn(), onSlackBring: vi.fn() };
  const props: ConversationPaneProps = {
    S: camp(), store, view: { kind: "conversation", id: "c1" }, project: undefined, conversation: conv(), past: { items: [], state: "loaded", retry: () => {} }, liveRun: undefined,
    showStatus: false, worktrees: [], mergedPaths: new Set(), running: false, stepLooks: 0, stepChanged: vi.fn(), onShowRepos: vi.fn(),
    onReply: vi.fn(), onExample: vi.fn(), ...fns, ...o,
  };
  render(<ConversationPane {...props} />);
  return { ...fns, store };
}

test("the heading is All runs, New conversation, or the conversation's title", () => {
  show({ view: { kind: "all" }, conversation: undefined });
  expect(screen.getByRole("heading").textContent).toBe("All runs");
  cleanup();
  show({ view: { kind: "new" }, conversation: undefined });
  expect(screen.getByRole("heading").textContent).toBe("New conversation");
  cleanup();
  show();
  expect(screen.getByRole("heading").textContent).toBe("First chat");
});

test("a project's name is a pill that goes to the project; General has none", () => {
  const { setView } = show({ project: project() });
  fireEvent.click(screen.getByRole("button", { name: "The Site" }));
  expect(setView).toHaveBeenCalledWith({ kind: "project", id: "site" });
  cleanup();
  show({ project: project({ id: "general", name: "General" }) });
  expect(screen.queryByRole("button", { name: "General" })).toBeNull();
});

test("a Jira key is a button to open the ticket only when Jira is connected", () => {
  const { onOpenTicket } = show({ conversation: conv({ jira: "KEY-1" }), S: camp({ jira: { connected: true } }) });
  fireEvent.click(screen.getByRole("button", { name: "KEY-1" }));
  expect(onOpenTicket).toHaveBeenCalledWith({ key: "KEY-1", tracker: "jira" });
  cleanup();
  show({ conversation: conv({ jira: "KEY-1" }), S: camp({ jira: { connected: false } }) });
  expect(screen.queryByRole("button", { name: "KEY-1" })).toBeNull();
  expect(screen.getByText("KEY-1")).toBeTruthy();
});

test("a Linear issue opens from Linear, when Linear is connected", () => {
  const { onOpenTicket } = show({ conversation: conv({ linear: "ENG-12" }), S: camp({ jira: { connected: true }, linear: { connected: true } }) });
  fireEvent.click(screen.getByRole("button", { name: "ENG-12" }));
  expect(onOpenTicket).toHaveBeenCalledWith({ key: "ENG-12", tracker: "linear" });
  cleanup();
  show({ conversation: conv({ linear: "ENG-12" }), S: camp({ jira: { connected: true } }) });
  expect(screen.queryByRole("button", { name: "ENG-12" })).toBeNull();
});

test("the switch is the conversation's Log and its Status: it shows which is on, and changes it", () => {
  const { onStatus } = show();
  const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");
  expect([pressed("Log"), pressed("Status")]).toEqual(["true", "false"]);
  expect(screen.queryByRole("button", { name: /Condensed|Detailed/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Status" }));
  expect(onStatus).toHaveBeenCalledWith("c1");
});

test("on Status, only Status is pressed and its figures take the place of the thread; Log goes back", async () => {
  const { onStatus } = show({ showStatus: true });
  expect(["Log", "Status"].map((n) => screen.getByRole("button", { name: n }).getAttribute("aria-pressed"))).toEqual(["false", "true"]);
  expect((await screen.findByTestId("status")).textContent).toBe("c1 1:done"); // (fetched when Status is first opened)
  expect(screen.queryByTestId("feed")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Log" }));
  expect(onStatus).toHaveBeenCalledWith(null); // back to its log
});

test("there is no switch, strip or Status without a conversation", () => {
  show({ view: { kind: "all" }, conversation: undefined, showStatus: true });
  expect(screen.queryByRole("group")).toBeNull();
  expect(screen.queryByTestId("strip")).toBeNull();
  expect(screen.getByTestId("feed")).toBeTruthy();
});

test("offers to file a conversation under the project whose folder it used, and moves it there", async () => {
  const { patch, store } = show({ conversation: conv({ suggest: "site" }), S: camp({ history: { projects: [project()], conversations: [] } }) });
  fireEvent.click(screen.getByRole("button", { name: "Move it to The Site" }));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
  expect(calls).toEqual([{ path: "/api/history", body: { action: "conversation.move", id: "c1", project: "site" } }]);
  const next = patch.mock.calls[0][0](camp({ links: [{ name: "kept" }] }));
  expect(next.history.conversations[0].project).toBe("site");
  expect(next.links).toEqual([{ name: "kept" }]);
  expect(said(store)).toEqual([]);
});

test("no move is offered when the suggested project isn't there", () => {
  show({ conversation: conv({ suggest: "gone" }) });
  expect(screen.queryByText(/It used/)).toBeNull();
});

test("a move the server refuses is not applied, and says why", async () => {
  const heard: Ask[] = [];
  const unhear = hear((a) => heard.push(a));
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "nope" }), { status: 400 }))));
  const { patch } = show({ conversation: conv({ suggest: "site" }), S: camp({ history: { projects: [project()], conversations: [] } }) });
  fireEvent.click(screen.getByRole("button", { name: "Move it to The Site" }));
  await waitFor(() => expect(heard).toEqual([{ do: "tell", text: "nope", error: true }]));
  unhear();
  expect(patch).not.toHaveBeenCalled();
});

test("a conversation still waiting its turn tells the thread so", () => {
  show({ conversation: undefined });
  expect(screen.getByTestId("feed").dataset.waiting).toBe("This one is waiting its turn. It shows up here when it starts.");
});

test("a new page in a project says where it will be filed; outside one it says it's a plain chat", () => {
  show({ view: { kind: "new", project: "site" }, project: project(), conversation: undefined });
  expect(screen.getByTestId("feed").dataset).toMatchObject({ waiting: expect.stringContaining("It will be filed under The Site."), plain: "false", project: "site" });
  cleanup();
  show({ view: { kind: "new" }, project: undefined, conversation: undefined });
  expect(screen.getByTestId("feed").dataset).toMatchObject({ waiting: expect.stringContaining("Outside a project this is a plain chat"), plain: "true" });
});

test("the live run is handed to the thread only inside a conversation", () => {
  show({ liveRun: "e9" });
  expect(screen.getByTestId("feed").dataset.stop).toBe("e9");
  cleanup();
  show({ view: { kind: "all" }, conversation: undefined, liveRun: "e9" });
  expect(screen.getByTestId("feed").dataset.stop).toBeUndefined();
});

test("a conversation with linked Slack threads, or one that began in Slack, has their chips in its heading; any other fetches nothing for them", async () => {
  const link = { channel: "C01HARB0UR", ts: "1773504415.791319", linked: "2026-03-14T12:00:00.000Z" };
  const { onSlackBring } = show({ conversation: conv({ slack: [link] }) });
  const chips = await screen.findByTestId("slack-links");
  expect(chips.textContent).toBe("c1 1");
  fireEvent.click(chips);
  expect(onSlackBring).toHaveBeenCalledWith({ channel: "C01HARB0UR", ts: "1773504415.791319" });
  cleanup();
  show({ conversation: conv({ via: "slack" }) });
  expect((await screen.findByTestId("slack-links")).textContent).toBe("c1 0");
  cleanup();
  show();
  await waitFor(() => expect(screen.getByRole("heading").textContent).toBe("First chat"));
  expect(screen.queryByTestId("slack-links")).toBeNull();
});
