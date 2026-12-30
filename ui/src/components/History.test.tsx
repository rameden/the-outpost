// History on screen: conversations under their projects, what's running or waiting on you,
// opening one, starting a new one in a project, and moving one between projects.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cardsFor, cardsFrom, latestLiveRun, suggestedDefault, parseView, type View } from "../feed/conversation.ts";
import { createFeedStore } from "../feed/store.ts";
import type { CampEvent, CampState, History as HistoryData } from "../types/camp.ts";
import { age, History, HistoryRail } from "./History.tsx";
import { ProjectDialog } from "./ProjectDialog.tsx";
import { ProjectPage } from "./ProjectPage.tsx";
import { setCrewColors } from "../utils/format.ts";

const conv = (id: string, title: string, project: string, more: object = {}) =>
  ({ id, title, project, created: "2026-11-10T09:00:00Z", updated: "2026-11-10T09:05:00Z", agent: "quartermaster", direct: false, expeditions: [id], status: "done", ...more });
const HISTORY: HistoryData = {
  projects: [{ id: "general", name: "General" }, { id: "p1", name: "mi-web-app", links: ["mi-web-app"], description: "The Meltwater web app. Use pnpm.", pins: ["links/mi-web-app/docs/arch.md"], settings: { web: "careful" } }],
  conversations: [conv("c1", "Rebuild the UI", "general"), conv("c2", "Fix the flaky test", "p1"), conv("c3", "What's new in memory research?", "general", { agent: "scout", direct: true })],
};
const S = {
  history: HISTORY, runtime: "claude-code", settings: { approval: "safe" }, sandbox: { available: true }, budgetUsd: null,
  characters: [{ id: "scout", name: "Scout", emoji: "🏹", model: "claude-sonnet-5-5" }],
  links: [{ name: "mi-web-app", path: "/Users/me/mi-web-app", access: "write", added: "" }, { name: "notes", path: "/Users/me/notes", access: "read", added: "" }],
} as unknown as CampState;
const PAGE = {
  notes: "- 2026-11-10 Tests live next to the code.", brief: "", usage: { runs: 3, cost: 1.5, week: 0.5, lastRun: "2026-11-10T09:00:00Z" },
  workspaces: [], changed: [{ path: "links/mi-web-app/src/a.ts", change: "modified", conversation: "c2", title: "Fix the flaky test" }],
  jobs: [{ name: "nightly-check", schedule: "daily 08:00", enabled: true }],
};

const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0;
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (String(path).startsWith("/api/project?")) return new Response(JSON.stringify(PAGE), { status: 200 });
    if (String(path).startsWith("/api/models")) return new Response(JSON.stringify({ models: [{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5", efforts: ["low"] }], live: true }), { status: 200 });
    if (String(path).startsWith("/api/history/search")) return new Response(JSON.stringify({ results: [{ id: "c2", snippet: "…the flaky parallel-edit guard…" }] }), { status: 200 });
    if (String(path) === "/api/mcp/remote") return new Response(JSON.stringify({ servers: [{ name: "chat", host: "chat.example.com", confidentialOk: false }, { name: "docs", host: "docs.example.com", confidentialOk: true }] }), { status: 200 });
    if (String(path) === "/api/project/survey") return new Response(JSON.stringify({ ok: true, id: "s1", thread: "s1", position: 0 }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, history: HISTORY }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

let seq = 0;
const ev = (body: object) => ({ ...body, seq: ++seq, time: new Date().toISOString() }) as CampEvent;
const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };

function setup(view: View = { kind: "new" }) {
  const store = createFeedStore();
  const setView = vi.fn();
  const patch = vi.fn();
  const onNewProject = vi.fn();
  const onEditProject = vi.fn();
  render(<History S={S} store={store} view={view} setView={setView} patch={patch} onNewProject={onNewProject} onEditProject={onEditProject} />);
  const send = (...events: CampEvent[]) => act(() => { for (const e of events) store.apply(e); vi.advanceTimersByTime(20); });
  return { store, setView, patch, send, onNewProject, onEditProject };
}
const project = (name: string) => screen.getByRole("button", { name: name }).closest("section")!;
// What a row says, without how long ago it was touched (that depends on the day the test runs).
const said = (li: Element) => { const copy = li.cloneNode(true) as Element; copy.querySelectorAll(".hist-age").forEach((x) => x.remove()); return copy.textContent; };

test("conversations sit under their projects, and opening one selects it", () => {
  const { setView } = setup({ kind: "conversation", id: "c2" });
  // The Quartermaster's conversation is listed; the chat with the Scout waits behind the Scout's name.
  expect(within(project("General")).getAllByRole("listitem").map(said)).toEqual(["Rebuild the UI", "Scout1"]);
  expect(within(project("mi-web-app")).getByRole("button", { name: /^Fix the flaky test/ }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", { name: /^Rebuild the UI/ }));
  expect(setView).toHaveBeenCalledWith({ kind: "conversation", id: "c1" });
});

test("new conversations: a clean page, or one filed under a project", () => {
  const { setView } = setup();
  fireEvent.click(screen.getByRole("button", { name: /New conversation$/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "new" });
  fireEvent.click(screen.getByRole("button", { name: "New conversation in mi-web-app" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "new", project: "p1" });
  // "All runs" is the feed of every run; "Activity" is the page of usage, jobs and the inbox. Neither is named after the other.
  expect(screen.queryByRole("button", { name: /All activity/ })).toBeNull();
  const runs = screen.getByRole("button", { name: /All runs/ });
  expect(runs.title).toBe("Every run in one feed as it happens, scheduled jobs included");
  fireEvent.click(runs);
  expect(setView).toHaveBeenLastCalledWith({ kind: "all" });
});

test("a conversation shows when something is running in it and how many decisions wait on you", () => {
  const { send } = setup();
  send(
    ev({ type: "expedition_start", id: "c2b", task: "And the other test", source: "user", thread: "c2", expeditionId: "c2b" }),
    ev({ type: "ask", id: "ask_1", kind: "plan", title: "Plan", body: "1. Fix it", expeditionId: "c2b" }),
  );
  const row = within(project("mi-web-app")).getByRole("listitem");
  expect(within(row).getByTitle("Something is running here")).toBeTruthy();
  expect(within(row).getByTitle("1 waiting for your decision").textContent).toBe("1");
  expect(screen.getByText("1 running")).toBeTruthy();
  expect(within(project("General")).queryByTitle("Something is running here")).toBeNull();
  send(ev({ type: "answered", id: "ask_1", answer: "", expeditionId: "c2b" }), ev({ type: "expedition_end", id: "c2b", status: "done", text: "ok", expeditionId: "c2b" }));
  expect(within(project("mi-web-app")).queryByTitle("Something is running here")).toBeNull();
  expect(screen.queryByText("1 running")).toBeNull();
});

test("moving a conversation to another project asks the camp, and the list comes back", async () => {
  vi.useRealTimers();
  const { patch } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "mi-web-app" }));
  await vi.waitFor(() => expect(patch).toHaveBeenCalled());
  expect(posts).toEqual([{ path: "/api/history", body: { action: "conversation.move", id: "c1", project: "p1" } }]);
  expect(screen.queryByRole("menu")).toBeNull();
});

test("deleting a conversation asks at once, reads what it left behind while the question shows, and stays up busy until it's gone", async () => {
  vi.useRealTimers();
  const inner = fetch as unknown as (path: string, init?: RequestInit) => Promise<Response>;
  let footprint!: (r: Response) => void, removed!: (r: Response) => void;
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
    if (String(path).startsWith("/api/conversation/footprint")) return new Promise<Response>((r) => { footprint = r; });
    if (init?.body && JSON.parse(String(init.body)).action === "conversation.remove") { void inner(path, init); return new Promise<Response>((r) => { removed = r; }); }
    return inner(path, init);
  }));
  const { patch, setView } = setup({ kind: "conversation", id: "c1" });
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));

  // Up before the footprint is back: it says it's looking, and Delete waits.
  const box = screen.getByRole("alertdialog", { name: 'Delete "Rebuild the UI"?' });
  expect(within(box).getByRole("status").textContent).toContain("Looking at what it left behind");
  const go = within(box).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
  expect(go.disabled).toBe(true);
  expect(go.getAttribute("aria-busy")).toBeNull();

  await act(async () => { footprint(new Response(JSON.stringify({ worktrees: [], files: [], uploads: [], records: 2 }), { status: 200 })); await Promise.resolve(); });
  await vi.waitFor(() => expect(box.textContent).toContain("2 records of its runs"));
  expect(go.disabled).toBe(false);

  // Said yes: the question stays, busy and not to be cancelled, until the camp has answered.
  fireEvent.click(go);
  await vi.waitFor(() => expect(go.getAttribute("aria-busy")).toBe("true"));
  expect((within(box).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  expect(posts.at(-1)).toEqual({ path: "/api/history", body: { action: "conversation.remove", id: "c1", clean: true } });
  expect(setView).not.toHaveBeenCalled();

  await act(async () => { removed(new Response(JSON.stringify({ ok: true, history: HISTORY }), { status: 200 })); await Promise.resolve(); });
  await vi.waitFor(() => expect(patch).toHaveBeenCalled());
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(setView).toHaveBeenCalledWith({ kind: "new" });
});

test("a delete cancelled while it was still looking deletes nothing, and a late answer doesn't bring the question back", async () => {
  vi.useRealTimers();
  const inner = fetch as unknown as (path: string, init?: RequestInit) => Promise<Response>;
  let footprint!: (r: Response) => void;
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) =>
    String(path).startsWith("/api/conversation/footprint") ? new Promise<Response>((r) => { footprint = r; }) : inner(path, init)));
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  await act(async () => { footprint(new Response(JSON.stringify({ worktrees: [], files: [], uploads: [], records: 2 }), { status: 200 })); await new Promise((r) => setTimeout(r, 20)); });
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(posts.some((p) => p.body?.action === "conversation.remove")).toBe(false);
});

test("a done conversation sits under Archived at the bottom of its project, folded until opened, faded with a check, and its menu marks it done or not", async () => {
  vi.useRealTimers();
  const done = { ...HISTORY, conversations: [conv("d1", "Ship the release", "general", { updated: "2026-11-11T09:00:00Z", done: { at: "2026-11-11T10:00:00Z", by: "ticket" } }), ...HISTORY.conversations] };
  render(<History S={{ ...S, history: done } as CampState} store={createFeedStore()} view={{ kind: "new" }} setView={() => {}} patch={vi.fn()} onNewProject={() => {}} onEditProject={() => {}} />);
  const shown = () => within(project("General")).getAllByRole("listitem").filter((li) => li.classList.contains("hist-row"));
  // Folded to begin with: the header and its count, the done one not listed.
  expect(shown().map((li) => said(li)?.replace(/⋯$/, ""))).toEqual(["Rebuild the UI"]);
  const header = within(project("General")).getByRole("button", { name: /^Archived/ });
  expect(header.getAttribute("aria-expanded")).toBe("false");
  expect(header.textContent).toContain("1");
  fireEvent.click(header);
  expect(localStorage.getItem("camp-archived-open")).toContain("general::archived");
  const rows = shown();
  expect(rows.map((li) => said(li)?.replace(/⋯$/, ""))).toEqual(["Rebuild the UI", expect.stringMatching(/Ship the release$/)]);
  expect(rows[1].closest(".hist-archived")).toBeTruthy();
  expect(rows[1].classList.contains("done")).toBe(true);
  expect(within(rows[1]).getByTitle(/^Done: its ticket closed/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Options for Ship the release" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Not done" }));
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Mark as done" }));
  await vi.waitFor(() => expect(posts).toHaveLength(2));
  expect(posts.map((p) => p.body)).toEqual([{ action: "conversation.done", id: "d1", done: false }, { action: "conversation.done", id: "c1", done: true }]);
});

test("a folder's done conversations sit under its own Archived header, which opens by itself for the one you're in", () => {
  const filed: HistoryData = {
    projects: [{ id: "general", name: "General" }, { id: "p1", name: "mi-web-app", categories: [{ id: "k1", name: "Copy" }] }],
    conversations: [conv("c1", "Launch copy", "p1", { category: "k1" }), conv("c2", "Old copy", "p1", { category: "k1", done: { at: "2026-11-11T10:00:00Z", by: "you" } })],
  };
  const props = { S: { ...S, history: filed } as CampState, store: createFeedStore(), setView: vi.fn(), patch: vi.fn(), onNewProject: vi.fn(), onEditProject: vi.fn() };
  const { rerender } = render(<History {...props} view={{ kind: "new" }} />);
  const copy = within(project("mi-web-app")).getByRole("button", { name: /^Copy/ }).closest("li")!;
  expect(within(copy).getByRole("button", { name: /^Launch copy/ })).toBeTruthy();
  expect(within(copy).getByRole("button", { name: /^Archived/ }).getAttribute("aria-expanded")).toBe("false");
  expect(within(copy).queryByRole("button", { name: /Old copy/ })).toBeNull();
  rerender(<History {...props} view={{ kind: "conversation", id: "c2" }} />);
  expect(within(copy).getByRole("button", { name: "Options for Old copy" })).toBeTruthy();
});

test("dragging a conversation onto another project moves it there; its own project doesn't take it", async () => {
  vi.useRealTimers();
  const { patch } = setup();
  const dataTransfer = { types: ["application/x-outpost-conversation"], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  const row = screen.getByRole("button", { name: /^Rebuild the UI/ }).closest("li")!;
  expect(row.getAttribute("draggable")).toBe("true");
  fireEvent.dragStart(row, { dataTransfer });
  expect(row.className).toContain("dragging");
  // Not into the project it's already in, and a project being dragged isn't mistaken for it.
  fireEvent.dragOver(project("General"), { dataTransfer });
  expect(project("General").className).not.toContain("drop-into");
  expect(project("General").className).not.toContain("dragging");
  fireEvent.dragOver(project("mi-web-app"), { dataTransfer });
  expect(project("mi-web-app").className).toContain("drop-into");
  expect(project("mi-web-app").className).not.toMatch(/drop-(before|after)/);
  fireEvent.drop(project("mi-web-app"), { dataTransfer });
  expect(project("mi-web-app").className).not.toContain("drop-into");
  expect(row.className).not.toContain("dragging");
  await vi.waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0]).toEqual({ path: "/api/history", body: { action: "conversation.move", id: "c1", project: "p1" } });
  // It shows in its new place at once, before the camp answers.
  const first = patch.mock.calls[0][0] as (s: CampState) => CampState;
  expect(first(S).history.conversations.find((c) => c.id === "c1")?.project).toBe("p1");
});

test("renaming happens in the row: Enter keeps the new name once, Escape leaves it", async () => {
  vi.useRealTimers();
  const { patch } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
  const field = screen.getByRole("textbox", { name: "Rename this conversation" });
  expect((field as HTMLInputElement).value).toBe("Rebuild the UI");
  fireEvent.change(field, { target: { value: "Rebuild the page" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.blur(field);
  await vi.waitFor(() => expect(patch).toHaveBeenCalled());
  expect(posts).toEqual([{ path: "/api/history", body: { action: "conversation.rename", id: "c1", title: "Rebuild the page" } }]);
  posts.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Rename this conversation" }), { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Rename this conversation" })).toBeNull();
  expect(posts).toEqual([]);
});

test("Copy link copies the conversation's own address on this outpost, with nothing else in it", async () => {
  vi.useRealTimers();
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Options for Rebuild the UI" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(`${location.origin}/c/c1`));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(posts).toEqual([]);
});

test("search looks inside conversations and shows where the words were found", async () => {
  vi.useRealTimers();
  const { setView } = setup();
  fireEvent.change(screen.getByRole("textbox", { name: "Search conversations" }), { target: { value: "guard" } });
  await vi.waitFor(() => expect(screen.getByText(/the flaky parallel-edit guard/)).toBeTruthy());
  expect(posts.map((p) => p.path)).toEqual(["/api/history/search?q=guard"]);
  expect(within(screen.getByRole("list", { name: "Found" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Fix the flaky testmi-web-app · …the flaky parallel-edit guard…"]);
  expect(screen.queryByRole("button", { name: "General" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Fix the flaky test/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "conversation", id: "c2" });
});

test("while the camp's search index is being built, a search says some may be missing and asks again until it's whole", async () => {
  setup();
  vi.useFakeTimers();
  const answers = [{ results: [], building: true }, { results: [{ id: "c2", snippet: "…the flaky guard…" }], building: true }, { results: [{ id: "c2", snippet: "…the flaky guard…" }] }];
  const asked = vi.fn(async (_path: string) => new Response(JSON.stringify(answers[asked.mock.calls.length - 1])));
  vi.stubGlobal("fetch", asked);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "Search conversations" }), { target: { value: "guard" } });
    await pass(200);
    expect(screen.getByText('Nothing yet mentions "guard".')).toBeTruthy();
    expect(screen.getByText(/still being built/)).toBeTruthy();
    await pass(2000);
    expect(screen.getByText(/the flaky guard/)).toBeTruthy();
    expect(screen.getByText(/still being built/)).toBeTruthy();
    await pass(2000);
    expect(screen.queryByText(/still being built/)).toBeNull();
    await pass(10_000);
    expect(asked).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

test("while the index couldn't be built, a search says why and that some may be missing, and asks again until it can", async () => {
  setup();
  vi.useFakeTimers();
  const trouble = "The search index couldn't be built (the disk is full).";
  const answers = [{ results: [], trouble }, { results: [{ id: "c2", snippet: "…the flaky guard…" }] }];
  const asked = vi.fn(async (_path: string) => new Response(JSON.stringify(answers[asked.mock.calls.length - 1])));
  vi.stubGlobal("fetch", asked);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "Search conversations" }), { target: { value: "guard" } });
    await pass(200);
    expect(screen.getByText('Nothing yet mentions "guard".')).toBeTruthy();
    expect(screen.getByText(/exactly these words.*the disk is full/)).toBeTruthy();
    await pass(10_000);
    expect(screen.getByText(/the flaky guard/)).toBeTruthy();
    expect(screen.queryByText(/the disk is full/)).toBeNull();
    await pass(60_000);
    expect(asked).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

test("looking again that fails keeps what was found, says so, and tries again", async () => {
  setup();
  vi.useFakeTimers();
  const hit = { id: "c2", snippet: "…the flaky guard…" };
  const answers: [object, number][] = [[{ results: [hit], building: true }, 200], [{ error: "The camp isn't answering." }, 500], [{ results: [hit] }, 200]];
  const asked = vi.fn(async (_path: string) => { const [body, status] = answers[asked.mock.calls.length - 1]!; return new Response(JSON.stringify(body), { status }); });
  vi.stubGlobal("fetch", asked);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    fireEvent.change(screen.getByRole("textbox", { name: "Search conversations" }), { target: { value: "guard" } });
    await pass(200);
    await pass(2000);
    expect(screen.getByText(/the flaky guard/)).toBeTruthy();
    expect(screen.getByText(/Looking again failed: The camp isn't answering\./)).toBeTruthy();
    await pass(10_000);
    expect(screen.getByText(/the flaky guard/)).toBeTruthy();
    expect(screen.queryByText(/Looking again failed/)).toBeNull();
    expect(asked).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});

test("the sidebar is composed as the catalog's NavList card: a bordered New conversation over the places, a section head for each project, a square count and how long ago on a row", () => {
  const { send } = setup({ kind: "conversation", id: "c2" });
  const nav = screen.getByRole("navigation");
  const fresh = within(nav).getByRole("button", { name: "New conversation" });
  expect(fresh.className).toBe("pc-btn hist-new"); // the bordered button, not a row of the list
  expect(fresh.closest("ul")).toBeNull();
  const head = project("mi-web-app").querySelector(".hist-project-head")!;
  expect(head.classList.contains("pc-nav__sec")).toBe(true); // the catalog's NavSection: a capital label over a hairline
  expect(head.querySelector(".pc-label")!.textContent).toBe("mi-web-app");
  const row = screen.getByRole("button", { name: /^Fix the flaky test/ });
  expect(row.querySelector(".hist-age")!.textContent).toMatch(/^(now|\d+[mhdwy])$/); // how long ago, as the card's "2d"
  send(
    ev({ type: "expedition_start", id: "c2b", task: "And the other test", source: "user", thread: "c2", expeditionId: "c2b" }),
    ev({ type: "ask", id: "ask_1", kind: "plan", title: "Plan", body: "1. Fix it", expeditionId: "c2b" }),
  );
  expect(row.querySelector(".hist-age")).toBeNull(); // while it runs the row says so instead
  expect(row.querySelector(".pc-nav__aside--run")!.textContent).toBe("running");
  const count = within(row).getByTitle("1 waiting for your decision");
  expect(count.className).toBe("pc-count pc-count--needs"); // NavItem's own count, a direct child of the row's button
  expect(count.parentElement).toBe(row);
});

test("a row's age is short: now, minutes, hours, days, weeks, years", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const ago = (ms: number) => age(new Date(now - ms).toISOString(), now);
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  expect([ago(20_000), ago(12 * MIN), ago(5 * HOUR), ago(2 * DAY), ago(20 * DAY), ago(400 * DAY)]).toEqual(["now", "12m", "5h", "2d", "2w", "1y"]);
  expect(age("not a date", now)).toBe("");
});

test("search is always a box, above New conversation, and Esc clears it", () => {
  setup();
  const nav = screen.getByRole("navigation");
  const box = within(nav).getByRole("textbox", { name: "Search conversations" }) as HTMLInputElement;
  const first = within(nav).getByRole("button", { name: "New conversation" });
  expect(box.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(box, { target: { value: "guard" } });
  fireEvent.keyDown(box, { key: "Escape" });
  expect(box.value).toBe("");
  expect(within(nav).getByRole("textbox", { name: "Search conversations" })).toBe(box);
});

test("a long project shows its newest conversations and a way to see them all; projects can be pinned", async () => {
  vi.useRealTimers();
  const many: HistoryData = { ...HISTORY, conversations: Array.from({ length: 8 }, (_, i) => conv(`m${i}`, `Chat ${i}`, "p1")) };
  const store = createFeedStore();
  const setView = vi.fn();
  const patch = vi.fn();
  render(<History S={{ ...S, history: many } as CampState} store={store} view={{ kind: "conversation", id: "m7" }} setView={setView} patch={patch} onNewProject={() => {}} onEditProject={() => {}} />);
  // The first five, plus the one you're in.
  expect(within(project("mi-web-app")).getAllByRole("listitem").map(said)).toEqual(["Chat 0", "Chat 1", "Chat 2", "Chat 3", "Chat 4", "Chat 7"]);
  fireEvent.click(screen.getByRole("button", { name: "View all 8" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "project", id: "p1" });
  fireEvent.click(screen.getByRole("button", { name: "Options for mi-web-app" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Pin to the top" }));
  await vi.waitFor(() => expect(patch).toHaveBeenCalled());
  expect(posts.at(-1)).toEqual({ path: "/api/history", body: { action: "project.pin", id: "p1", pinned: true } });
});

test("projects can be dragged into a new order, or moved a step from their menu, within their part of the list", async () => {
  vi.useRealTimers();
  const three: HistoryData = { ...HISTORY, projects: [...HISTORY.projects, { id: "p2", name: "Ameden Clan" }] };
  const patch = vi.fn();
  render(<History S={{ ...S, history: three } as CampState} store={createFeedStore()} view={{ kind: "new" }} setView={() => {}} patch={patch} onNewProject={() => {}} onEditProject={() => {}} />);
  const types = ["text/plain"];
  const dataTransfer = { types, setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  const head = (name: string) => project(name).querySelector(".hist-project-head")!;

  // General sits on top: nothing can be dropped beside it from below.
  fireEvent.dragStart(head("mi-web-app"), { dataTransfer });
  expect(project("mi-web-app").className).toContain("dragging");
  fireEvent.dragOver(project("General"), { dataTransfer, clientY: 0 });
  expect(project("General").className).not.toMatch(/drop-/);
  fireEvent.dragEnd(head("mi-web-app"), { dataTransfer });

  // Above the middle of a project's name row drops before it, and the camp is told the new order.
  fireEvent.dragStart(head("Ameden Clan"), { dataTransfer });
  fireEvent.dragOver(project("mi-web-app"), { dataTransfer, clientY: 0 });
  expect(project("mi-web-app").className).toContain("drop-before");
  fireEvent.drop(project("mi-web-app"), { dataTransfer, clientY: 0 });
  await vi.waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0]).toEqual({ path: "/api/history", body: { action: "project.order", ids: ["general", "p2", "p1"] } });
  expect(patch).toHaveBeenCalled();
  expect(project("mi-web-app").className).not.toMatch(/drop-|dragging/);

  // From the menu: a step at a time, and only where there's somewhere to go.
  fireEvent.click(screen.getByRole("button", { name: "Options for mi-web-app" }));
  expect(screen.queryByRole("menuitem", { name: "Move up" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
  await vi.waitFor(() => expect(posts.length).toBe(2));
  expect(posts[1].body).toEqual({ action: "project.order", ids: ["general", "p2", "p1"] });
  fireEvent.click(screen.getByRole("button", { name: "Options for General" }));
  expect(screen.queryByRole("menuitem", { name: /Move/ })).toBeNull();
});

test("Projects sits under New conversation and opens the projects page; its + opens the dialog; a project's name opens its page", () => {
  const { setView, onNewProject, onEditProject } = setup();
  const nav = screen.getByRole("navigation");
  expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["New conversation", "Activity", "Projects", "", "Tickets", "Memory", "All runs"]);
  fireEvent.click(within(nav).getByRole("button", { name: /Projects$/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "projects" });
  expect(onNewProject).not.toHaveBeenCalled();
  fireEvent.click(within(nav).getByRole("button", { name: "Create project" }));
  expect(onNewProject).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "mi-web-app" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "project", id: "p1" });
  // The arrow beside the name folds its conversations away, without leaving the page you're on.
  fireEvent.click(screen.getByRole("button", { name: "Hide mi-web-app's conversations" }));
  expect(within(project("mi-web-app")).queryByRole("listitem")).toBeNull();
  expect(setView).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Options for mi-web-app" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" }));
  expect(onEditProject).toHaveBeenCalledWith(HISTORY.projects[1]);
});

test("the project dialog: name, description, folders, pinned references, and defaults, saved in one go", async () => {
  vi.useRealTimers();
  const onSaved = vi.fn();
  render(<ProjectDialog S={S} project={null} onClose={() => {}} onSaved={onSaved} />);
  const dialog = screen.getByRole("dialog", { name: "New project" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
  // What's missing is said in the foot, beside the buttons, and the box is marked and has the focus.
  expect(within(dialog).getByRole("alert").textContent).toBe("Give the project a name.");
  expect(within(dialog).getByRole("alert").closest(".pc-dialog__foot")).toBeTruthy();
  expect(within(dialog).getByLabelText(/^Name/).getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(within(dialog).getByLabelText(/^Name/));
  fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Home network" } });
  expect(within(dialog).queryByRole("alert")).toBeNull();
  fireEvent.change(within(dialog).getByLabelText(/^Description/), { target: { value: "UniFi gear. Never reboot the gateway." } });
  // Folders: one that's already linked, and one to link when the project is saved.
  fireEvent.change(within(dialog).getByLabelText("Add a folder that's already linked"), { target: { value: "notes" } });
  // Each folder is a row: its name, what the crew may do in it, and where it is.
  const folders = () => within(dialog).getByRole("list", { name: "This project's folders" });
  expect(within(folders()).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["notesread-only/Users/me/notes"]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Link another folder" }));
  const add = within(dialog).getByRole("group", { name: "Link a folder" });
  fireEvent.click(within(within(add).getByRole("group", { name: "What the crew can do in it" })).getByRole("button", { name: "Read-only" }));
  fireEvent.change(within(add).getByLabelText("Folder path"), { target: { value: "/Users/me/network" } });
  fireEvent.click(within(add).getByRole("button", { name: "Add" }));
  expect(within(folders()).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["notesread-only/Users/me/notes", "networkread-onlylinked when you save/Users/me/network"]);
  // Pinned references: one pinned with Enter, and one typed and left in the box, which is saved too.
  const pin = within(dialog).getByLabelText("Pin a file or web address");
  fireEvent.change(pin, { target: { value: "links/notes/topology.md" } });
  fireEvent.keyDown(pin, { key: "Enter" });
  expect(within(within(dialog).getByRole("list", { name: "Pinned references" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["links/notes/topology.mdshown"]);
  expect(onSaved).not.toHaveBeenCalled(); // Enter in the box pins; it doesn't send the form
  fireEvent.change(pin, { target: { value: "https://ui.com/docs" } });
  fireEvent.click(within(dialog).getByRole("button", { name: /^Defaults for this project\s*Same as the camp$/ })); // folded away until asked for
  fireEvent.change(within(dialog).getByRole("combobox", { name: "Web access" }), { target: { value: "off" } });
  fireEvent.change(within(dialog).getByLabelText("Budget in dollars"), { target: { value: "1.5" } });
  const modelButton = () => within(dialog).getByRole("button", { name: /^Scout's model in this project:/ }) as HTMLButtonElement;
  await vi.waitFor(() => expect(modelButton().disabled).toBe(false));
  expect(modelButton().getAttribute("aria-label")).toBe("Scout's model in this project: Same as the camp (Claude Sonnet 5.5)");
  fireEvent.click(modelButton());
  fireEvent.click(within(dialog).getByRole("button", { name: "Claude" })); // unfold Claude's models
  fireEvent.click(within(dialog).getByRole("radio", { name: /^Claude Haiku 5\.5/ }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Create project" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts.find((p) => p.path === "/api/history")!.body).toEqual({
    action: "project.add", name: "Home network", description: "UniFi gear. Never reboot the gateway.",
    links: ["notes"], folders: [{ path: "/Users/me/network", access: "read" }],
    pins: ["links/notes/topology.md", "https://ui.com/docs"],
    settings: { web: "off", budgetUsd: 1.5, agents: { scout: { model: "claude-haiku-5-5", effort: "" } } },
  });
});

test("a confidential project's settings: a switch for each remote connector, saved with the project; none with the web on or off", async () => {
  vi.useRealTimers();
  const onSaved = vi.fn();
  const first = render(<ProjectDialog S={S} project={HISTORY.projects[1]} onClose={() => {}} onSaved={onSaved} />);
  const dialog = () => screen.getByRole("dialog", { name: "Edit mi-web-app" });
  const use = (name: string) => within(dialog()).getByRole("checkbox", { name: `Use ${name} in this project` }) as HTMLInputElement;
  // Nothing is asked of the camp until the row is on show.
  expect(posts.some((p) => p.path === "/api/mcp/remote")).toBe(false);
  fireEvent.click(within(dialog()).getByRole("button", { name: /^Defaults for this project/ }));
  await vi.waitFor(() => expect(use("chat").checked).toBe(false));
  const list = within(dialog()).getByRole("group", { name: "Connectors used in this project" });
  expect(list.textContent).toContain("chat.example.com");
  // One its own entry lets into every confidential project is on, and isn't this project's to switch.
  expect([use("docs").checked, use("docs").disabled]).toEqual([true, true]);
  expect(list.textContent).toContain("on in every confidential project");
  fireEvent.click(use("chat"));
  expect(use("chat").checked).toBe(true);
  fireEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts.find((p) => p.path === "/api/history")!.body.settings).toEqual({ web: "careful", connectors: { chat: "chat.example.com" } });
  first.unmount();

  // One that's on shows on, and the project's page names it. With the web on or off there's no row, and no list is sent.
  posts.length = 0;
  const withChat = { ...HISTORY.projects[1], settings: { web: "careful" as const, connectors: { chat: "chat.example.com" } } };
  const second = render(<ProjectDialog S={S} project={withChat} onClose={() => {}} onSaved={onSaved} />);
  fireEvent.click(within(dialog()).getByRole("button", { name: /^Defaults for this project/ }));
  await vi.waitFor(() => expect(use("chat").checked).toBe(true));
  fireEvent.change(within(dialog()).getByRole("combobox", { name: "Web access" }), { target: { value: "off" } });
  expect(within(dialog()).queryByRole("group", { name: "Connectors used in this project" })).toBeNull();
  fireEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(posts.some((p) => p.path === "/api/history")).toBe(true));
  expect(posts.find((p) => p.path === "/api/history")!.body.settings).toEqual({ web: "off" });
  second.unmount();

  // One that's reached somewhere else since shows off, and switching it on says where it's reached now.
  posts.length = 0;
  const moved = render(<ProjectDialog S={S} project={{ ...withChat, settings: { web: "careful", connectors: { chat: "old.example.com" } } }} onClose={() => {}} onSaved={onSaved} />);
  fireEvent.click(within(dialog()).getByRole("button", { name: /^Defaults for this project/ }));
  await vi.waitFor(() => expect(use("chat").checked).toBe(false));
  fireEvent.click(use("chat"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(posts.some((p) => p.path === "/api/history")).toBe(true));
  expect(posts.find((p) => p.path === "/api/history")!.body.settings).toEqual({ web: "careful", connectors: { chat: "chat.example.com" } });
  moved.unmount();

  // From another machine: one that's on can be switched off, and one that's off stays off.
  const third = render(<ProjectDialog S={{ ...S, here: false } as CampState} project={{ ...withChat, settings: { web: "careful", connectors: { chat: "chat.example.com" } } }} onClose={() => {}} onSaved={onSaved} />);
  fireEvent.click(within(dialog()).getByRole("button", { name: /^Defaults for this project/ }));
  await vi.waitFor(() => expect(use("chat").disabled).toBe(false));
  expect(dialog().textContent).toContain("switched on only on the camp's own machine");
  third.unmount();
  render(<ProjectDialog S={{ ...S, here: false } as CampState} project={HISTORY.projects[1]} onClose={() => {}} onSaved={onSaved} />);
  fireEvent.click(within(dialog()).getByRole("button", { name: /^Defaults for this project/ }));
  await vi.waitFor(() => expect(use("chat").disabled).toBe(true));
  cleanup();

  render(<ProjectPage S={S} store={createFeedStore()} project={withChat} setView={() => {}} refresh={() => {}} patch={() => {}} onEdit={() => {}} onDelete={() => {}} />);
  expect(screen.getByText("Connectors: chat")).toBeTruthy();
});

test("a project's page: what the crew is told, what they've learned, usage, files, jobs; survey and edit notes", async () => {
  vi.useRealTimers();
  const onSaved = vi.fn();
  const { unmount } = render(<ProjectDialog S={S} project={HISTORY.projects[1]} onClose={() => {}} onSaved={onSaved} />);
  const dialog = screen.getByRole("dialog", { name: "Edit mi-web-app" });
  expect((within(dialog).getByLabelText(/^Description/) as HTMLTextAreaElement).value).toBe("The Meltwater web app. Use pnpm.");
  // Its defaults are folded away, with how many are set said on the fold.
  expect(within(dialog).queryByRole("combobox", { name: "Web access" })).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: /^Defaults for this project\s*1 set$/ }));
  expect((within(dialog).getByRole("combobox", { name: "Web access" }) as HTMLSelectElement).value).toBe("careful");
  unmount();

  const setView = vi.fn();
  const patch = vi.fn();
  render(<ProjectPage S={S} store={createFeedStore()} project={HISTORY.projects[1]} setView={setView} refresh={() => {}} patch={patch} onEdit={() => {}} onDelete={() => {}} />);
  expect(screen.getByRole("heading", { name: "mi-web-app" })).toBeTruthy();
  expect(screen.getByText("The Meltwater web app. Use pnpm.")).toBeTruthy();
  expect(screen.getByText(/\/Users\/me\/mi-web-app · the crew can edit/)).toBeTruthy();
  expect(screen.getByText("Confidential web searches")).toBeTruthy();
  expect(screen.getByText("links/mi-web-app/docs/arch.md")).toBeTruthy();
  await vi.waitFor(() => expect(screen.getByText(/Tests live next to the code/)).toBeTruthy());
  expect(screen.getByText("$1.50")).toBeTruthy();
  expect(screen.getByText("links/mi-web-app/src/a.ts")).toBeTruthy();
  expect(screen.getByText("nightly-check")).toBeTruthy();
  expect(screen.getByText(/Not surveyed yet/)).toBeTruthy();

  // Edit the crew's notes by hand.
  const notes = screen.getByText("What the crew has learned here").closest("section")!;
  fireEvent.click(within(notes).getByRole("button", { name: "Edit" }));
  fireEvent.change(within(notes).getByLabelText("What the crew has learned here"), { target: { value: "- Use pnpm, never npm." } });
  fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(patch).toHaveBeenCalled());
  expect(posts.find((p) => p.body?.action === "project.notes")!.body).toEqual({ action: "project.notes", id: "p1", notes: "- Use pnpm, never npm." });

  // Survey: starts a conversation with the Scout, and takes you to it.
  fireEvent.click(screen.getAllByRole("button", { name: "Survey this project" })[0]);
  // It asks first, in the page's own dialog, saying what it does and what it costs.
  const ask = screen.getByRole("alertdialog", { name: "Survey mi-web-app?" });
  expect(ask.textContent).toContain("links/mi-web-app/");
  expect(ask.textContent).toContain("uses some of your plan");
  expect(posts.find((p) => p.path === "/api/project/survey")).toBeUndefined();
  fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(posts.find((p) => p.path === "/api/project/survey")).toBeUndefined();
  fireEvent.click(screen.getAllByRole("button", { name: "Survey this project" })[0]);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Survey" }));
  await vi.waitFor(() => expect(setView).toHaveBeenLastCalledWith({ kind: "conversation", id: "s1" }));
  expect(posts.find((p) => p.path === "/api/project/survey")!.body).toEqual({ id: "p1" });
});

test("a project's page stops offering a pull request for a worktree whose pull request is merged", async () => {
  const ws = { link: "mi-web-app", path: "/code/web-camp/MP-544", branch: "MP-544-open-button", base: "abc123", created: true, changed: 0, commits: 3 };
  const page = PAGE as { workspaces: object[] };
  page.workspaces = [ws];
  try {
    const show = (prs: object[]) => render(<ProjectPage S={{ ...S, prs } as unknown as CampState} store={createFeedStore()} project={HISTORY.projects[1]}
      setView={() => {}} refresh={() => {}} patch={() => {}} onEdit={() => {}} onDelete={() => {}} />);
    const open = show([]);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Pull request…" })).toBeTruthy());
    open.unmount();
    show([{ path: ws.path, state: "MERGED", number: 12 }]);
    await vi.waitFor(() => expect(screen.getByText(/pull request merged/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Pull request/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove worktree" })).toBeTruthy(); // no strip here to offer it, so the box keeps it
  } finally { page.workspaces = []; }
});

test("a conversation's view: its earlier runs from history, then its live ones, never twice", () => {
  const store = createFeedStore();
  const live = (id: string, thread: string | undefined, task: string) => store.apply(ev({ type: "expedition_start", id, task, source: thread ? "user" : "job", thread, expeditionId: id }));
  live("c1b", "c1", "Second ask");
  live("job1", undefined, "Nightly job");
  live("c2", "c2", "Other conversation");
  const past = cardsFrom([
    { type: "expedition_start", id: "c1", task: "First ask", source: "user", thread: "c1", expeditionId: "c1", seq: 0, time: "2026-11-01T10:00:00Z" },
    { type: "text", ...qm, text: "Done.", expeditionId: "c1", seq: 0, time: "2026-11-01T10:01:00Z" },
    { type: "expedition_end", id: "c1", status: "done", text: "Done.", expeditionId: "c1", seq: 0, time: "2026-11-01T10:01:00Z" },
    { type: "expedition_start", id: "c1b", task: "Second ask", source: "user", thread: "c1", expeditionId: "c1b", seq: 0, time: "2026-11-10T09:00:00Z" },
  ] as CampEvent[]);
  const items = store.getState().items;
  const tasks = (view: View) => cardsFor(view, items, past).map((n) => (n.kind === "exp" ? n.task : n.kind));
  expect(tasks({ kind: "conversation", id: "c1" })).toEqual(["First ask", "Second ask"]);
  expect(cardsFor({ kind: "conversation", id: "c1" }, items, past)[1]).toBe(items[0]); // the live copy, which keeps updating
  expect(tasks({ kind: "all" })).toEqual(["Second ask", "Nightly job", "Other conversation"]);
  expect(tasks({ kind: "new" })).toEqual([]);
  expect(latestLiveRun(items, "c1")).toBe("c1b");
  expect(latestLiveRun(items, "c9")).toBeUndefined();
  expect(past[0].kind === "exp" && past[0].end?.status).toBe("done");
});

test("the page remembers which conversation you were in", () => {
  expect(parseView(JSON.stringify({ kind: "conversation", id: "c1" }))).toEqual({ kind: "conversation", id: "c1" });
  expect(parseView(JSON.stringify({ kind: "all" }))).toEqual({ kind: "all" });
  expect(parseView(JSON.stringify({ kind: "project", id: "p1" }))).toEqual({ kind: "project", id: "p1" });
  expect(parseView(JSON.stringify({ kind: "projects" }))).toEqual({ kind: "projects" });
  expect(parseView(JSON.stringify({ kind: "new" }))).toEqual({ kind: "new" });
  expect(parseView(JSON.stringify({ kind: "home" }))).toEqual({ kind: "home" });
  // A project is suggested as the default once most conversations (five or more) are in it, and only while there's none.
  const many = (p: string, n: number) => Array.from({ length: n }, () => ({ project: p }));
  expect(suggestedDefault({ conversations: [...many("p1", 5), ...many("general", 3), ...many("p2", 2)] })).toBe("p1");
  expect(suggestedDefault({ conversations: many("p1", 4) })).toBeUndefined(); // not a lot yet
  expect(suggestedDefault({ conversations: [...many("p1", 5), ...many("general", 6)] })).toBeUndefined(); // not most of them
  expect(suggestedDefault({ conversations: many("general", 9) })).toBeUndefined(); // General is never suggested
  expect(suggestedDefault({ conversations: many("p1", 8), defaultProject: "p2" })).toBeUndefined(); // there's a default already
  expect(suggestedDefault(undefined)).toBeUndefined();
  expect(parseView(null)).toEqual({ kind: "home" }); // the camp opens on today's page
  expect(parseView("not json")).toEqual({ kind: "home" });
});

test("open, history keeps its rail, and clicking the rail closes it, as the rail opened it", () => {
  const onHide = vi.fn(), onShow = vi.fn();
  const { container } = render(<History S={S} store={createFeedStore()} view={{ kind: "new" }} setView={() => {}} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}} onHide={onHide} />);
  expect(screen.getByRole("button", { name: "Hide the workspace" }).textContent).toBe("Workspace"); // its name, always shown
  expect(screen.getByRole("button", { name: "New conversation" }).textContent).toBe("New conversation"); // no « beside it any more
  fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
  expect(onHide).not.toHaveBeenCalled();
  fireEvent.click(container.querySelector(".zone-rail.open")!); // the rail's empty space
  expect(onHide).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Hide the workspace" }));
  expect(onHide).toHaveBeenCalledTimes(2);
  cleanup();
  render(<HistoryRail onShow={onShow} />);
  fireEvent.click(screen.getByRole("button", { name: "Show the workspace" }));
  expect(onShow).toHaveBeenCalled();
});

test("chats with a crew member are kept together under the project, behind their name", () => {
  const history: HistoryData = {
    projects: HISTORY.projects,
    conversations: [conv("q1", "Fix the flaky test", "p1"), conv("s1", "Survey of mi-web-app", "p1", { agent: "scout", direct: true }), conv("s2", "What changed in v5?", "p1", { agent: "scout", direct: true }),
      conv("w1", "Tidy the README", "p1", { agent: "scribe", direct: true })],
  };
  const store = createFeedStore(), setView = vi.fn();
  const draw = (view: View) => render(<History S={{ ...S, history } as CampState} store={store} view={view} setView={setView} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}} />);
  const { unmount } = draw({ kind: "new" });
  const items = () => within(project("mi-web-app")).getAllByRole("listitem").map(said);
  expect(items()).toEqual(["Fix the flaky test", "Scout2", "Scribe1"]); // the Quartermaster's stays out in the open
  const scout = screen.getByRole("button", { name: /^Scout/ });
  expect(scout.getAttribute("aria-expanded")).toBe("false");
  expect(scout.closest("li")!.className).toContain("c-scout"); // in the Scout's colour
  fireEvent.click(scout);
  expect(scout.getAttribute("aria-expanded")).toBe("true");
  expect(within(scout.closest("li")!).getAllByRole("listitem").map(said)).toEqual(["Survey of mi-web-app", "What changed in v5?"]); // no "Scout ·" in front: it's under the name
  fireEvent.click(screen.getByRole("button", { name: /^What changed in v5\?/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "conversation", id: "s2" });
  fireEvent.click(scout);
  expect(screen.queryByText("What changed in v5?")).toBeNull();
  expect(JSON.parse(localStorage.getItem("camp-agents-open")!)).toEqual([]);
  unmount();

  // The group holding the chat you're in is open whether or not you opened it.
  draw({ kind: "conversation", id: "w1" });
  expect(screen.getByRole("button", { name: /^Scribe/ }).getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: /^Tidy the README/ }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("button", { name: /^Scout/ }).getAttribute("aria-expanded")).toBe("false");
});

test("under a theme pack, crew chats are labelled with the names the pack gives, not their ids", () => {
  const history: HistoryData = {
    projects: HISTORY.projects,
    conversations: [conv("s1", "Survey of mi-web-app", "p1", { agent: "scout", direct: true }), conv("s2", "What changed in v5?", "general", { agent: "wizard", direct: true })],
  };
  const characters = [{ id: "scout", name: "Navigator", emoji: "🧭", model: "claude-sonnet-5-5" }, { id: "wizard", name: "Test Pilot", emoji: "🛩", model: "claude-sonnet-5-5" }];
  render(<History S={{ ...S, history, characters } as unknown as CampState} store={createFeedStore()} view={{ kind: "new" }} setView={() => {}} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}} />);
  const nav = screen.getByRole("button", { name: /^Navigator/ });
  expect(nav.getAttribute("title")).toMatch(/^1 chat with Navigator in mi-web-app/);
  expect(nav.textContent).not.toContain("@");
  expect(screen.getByRole("button", { name: /^Test Pilot/ })).toBeTruthy();
  expect(screen.queryByText(/@scout|@wizard/)).toBeNull();
  cleanup();

  // The project page's list of conversations names them the same way.
  setCrewColors(characters.map((c) => ({ ...c, role: "" })));
  try {
    render(<ProjectPage S={{ ...S, history, characters } as unknown as CampState} store={createFeedStore()} project={HISTORY.projects[1]} setView={() => {}} refresh={() => {}} patch={() => {}} onEdit={() => {}} onDelete={() => {}} />);
    expect(screen.getByText("Navigator · Survey of mi-web-app")).toBeTruthy();
    expect(screen.queryByText(/@scout/)).toBeNull();
  } finally { setCrewColors([]); }
});

test("the sidebar offers Start a ticket, then Activity, then Tickets and Memory under Projects, with Jira linked or not", () => {
  const setView = vi.fn(), onStartTicket = vi.fn();
  const linked = { ...S, jira: { connected: true } } as CampState;
  const { rerender } = render(<History S={linked} store={createFeedStore()} view={{ kind: "memory" }} setView={setView} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}}
    onStartTicket={onStartTicket} />);
  const nav = screen.getByRole("navigation");
  expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["New conversation", "Start a ticket", "Activity", "Projects", "", "Tickets", "Memory", "All runs"]);
  expect(within(nav).getByRole("button", { name: "Memory" }).getAttribute("aria-current")).toBe("page"); // you're on it
  fireEvent.click(within(nav).getByRole("button", { name: "Activity" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "activity" });
  fireEvent.click(within(nav).getByRole("button", { name: "Memory" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "memory" });
  // What waits on you is one number, on Activity, and with it Activity opens on the Inbox. Memory carries none of its own.
  const waiting = { ...linked, memoryProposals: [{ id: "m1" }, { id: "m2" }], skills: [{ name: "s" }] } as unknown as CampState;
  rerender(<History S={waiting} store={createFeedStore()} view={{ kind: "new" }} setView={setView} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}}
    onStartTicket={onStartTicket} inbox={{ waiting: 3, fresh: 1, total: 4 }} />);
  const activity = within(nav).getByRole("button", { name: /^Activity/ });
  const count = within(activity).getByTitle("4 in the inbox"); // the square count at the row's end, as the catalog's NavItem draws it
  expect(count.textContent).toBe("4");
  expect(count.className).toBe("pc-count pc-count--needs"); // filled: some of it waits on you
  expect(activity.title).toBe("3 waiting on you · 1 new: open the Inbox");
  expect(within(nav).getByRole("button", { name: "Memory" }).textContent).toBe("Memory");
  fireEvent.click(activity);
  expect(setView).toHaveBeenLastCalledWith({ kind: "activity", tab: "inbox" });
  fireEvent.click(within(nav).getByRole("button", { name: "Start a ticket" }));
  expect(onStartTicket).toHaveBeenCalledTimes(1);
  // Without Jira there are still Mae's own tickets to start.
  rerender(<History S={S} store={createFeedStore()} view={{ kind: "new" }} setView={setView} patch={() => {}} onNewProject={() => {}} onEditProject={() => {}} onStartTicket={onStartTicket} />);
  expect(within(screen.getByRole("navigation")).getAllByRole("button").map((b) => b.textContent)).toEqual(["New conversation", "Start a ticket", "Activity", "Projects", "", "Tickets", "Memory", "All runs"]);
});

test("words arriving in a reply don't redraw History: only a run starting, ending or asking does", () => {
  const store = createFeedStore();
  let draws = 0;
  let reads = 0; // History reads the camp's history each time it's drawn
  const watched = new Proxy(S, { get(camp, key) { if (key === "history") reads++; return camp[key as keyof CampState]; } });
  const props = { S: watched, store, view: { kind: "new" } as View, setView: () => {}, patch: () => {}, onNewProject: () => {}, onEditProject: () => {} };
  const page = () => <Profiler id="history" onRender={() => { draws++; }}><History {...props} /></Profiler>;
  const { rerender } = render(page());
  const send = (...events: CampEvent[]) => act(() => { for (const e of events) store.apply(e); vi.advanceTimersByTime(20); });
  send(ev({ type: "expedition_start", id: "c2b", task: "And the other test", source: "user", thread: "c2", expeditionId: "c2b" }));
  expect(screen.getByText("1 running")).toBeTruthy();
  const before = draws;
  for (const word of ["Looking ", "into ", "it ", "now"]) send(ev({ type: "text_delta", ...qm, delta: word, expeditionId: "c2b" }));
  expect(draws).toBe(before);
  // Nor does the page around it being drawn again, while what History is given stays the same.
  const read = reads;
  rerender(page());
  expect(reads).toBe(read);
  send(ev({ type: "ask", id: "ask_9", kind: "plan", title: "Plan", body: "1. Fix it", expeditionId: "c2b" }));
  expect(draws).toBeGreaterThan(before);
  expect(screen.getByTitle("1 waiting for your decision")).toBeTruthy();
});

test("a project's folders hold the conversations filed in them; new ones are named in the list, and a conversation is filed from its menu or by dragging", async () => {
  vi.useRealTimers();
  const filed: HistoryData = {
    projects: [{ id: "general", name: "General" }, { id: "p1", name: "mi-web-app", categories: [{ id: "k1", name: "Copy" }, { id: "k2", name: "Dev" }] }],
    conversations: [conv("c1", "Launch copy", "p1", { category: "k1" }), conv("c2", "Fix the build", "p1"), conv("c3", "Loose one", "general")],
  };
  const patch = vi.fn();
  render(<History S={{ ...S, history: filed } as CampState} store={createFeedStore()} view={{ kind: "new" }} setView={vi.fn()} patch={patch} onNewProject={vi.fn()} onEditProject={vi.fn()} />);
  const web = project("mi-web-app");
  // The loose conversation first; the folders under it, each with what's in it.
  const top = [...web.querySelector(".pc-nav")!.children].map((li) => li.querySelector(".pc-nav__name")?.textContent?.trim());
  expect(top).toEqual(["Fix the build", "Copy", "Dev"]);
  const copy = within(web).getByRole("button", { name: /^Copy/ }).closest("li")!;
  expect(within(copy).getByRole("button", { name: /^Launch copy/ })).toBeTruthy();
  expect(within(web).getByText(/Drag a conversation here/)).toBeTruthy(); // Dev is empty
  // Folding one keeps it folded.
  fireEvent.click(within(web).getByRole("button", { name: /^Copy/ }));
  expect(within(copy).queryByRole("button", { name: /^Launch copy/ })).toBeNull();
  expect(localStorage.getItem("camp-folders-closed")).toContain("p1:k1");

  // Filed from its menu.
  fireEvent.click(screen.getByRole("button", { name: "Options for Fix the build" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Dev" }));
  await vi.waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0].body).toEqual({ action: "conversation.category", id: "c2", category: "k2" });
  expect((patch.mock.calls[0][0] as (s: CampState) => CampState)({ ...S, history: filed } as CampState).history.conversations.find((c) => c.id === "c2")?.category).toBe("k2");

  // Dragged onto a folder of another project: it moves there, then goes in.
  posts.length = 0;
  const dataTransfer = { types: ["application/x-outpost-conversation"], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(screen.getByRole("button", { name: /^Loose one/ }).closest("li")!, { dataTransfer });
  const dev = within(web).getByRole("button", { name: /^Dev/ }).closest("li")!;
  fireEvent.dragOver(dev, { dataTransfer });
  expect(dev.className).toContain("drop-into");
  fireEvent.drop(dev, { dataTransfer });
  await vi.waitFor(() => expect(posts.length).toBe(2));
  expect(posts.map((p) => p.body)).toEqual([{ action: "conversation.move", id: "c3", project: "p1" }, { action: "conversation.category", id: "c3", category: "k2" }]);

  // A new folder is named in the list, from the project's menu.
  posts.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "Options for mi-web-app" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "New folder…" }));
  const field = screen.getByRole("textbox", { name: "Name the new folder in mi-web-app" });
  fireEvent.change(field, { target: { value: "R&D" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.blur(field);
  await vi.waitFor(() => expect(posts.length).toBe(1));
  expect(posts[0].body).toEqual({ action: "category.add", id: "p1", name: "R&D" });
});

test("a project page that couldn't be read says so in place of its notes, with no Edit, and reads again by itself", async () => {
  let fail = true;
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    asked.push(String(path));
    if (String(path).startsWith("/api/project?") && !fail) return new Response(JSON.stringify(PAGE), { status: 200 });
    return new Response(JSON.stringify({ error: "The camp isn't answering." }), { status: 500 });
  }));
  render(<ProjectPage S={S} store={createFeedStore()} project={HISTORY.projects[1]} setView={() => {}} refresh={() => {}} patch={() => {}} onEdit={() => {}} onDelete={() => {}} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  // Not "nothing yet": an Edit from there would save over notes that are really there.
  expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(Array(2).fill("This couldn't be read: The camp isn't answering. Try again"));
  expect(screen.queryByText(/Not surveyed yet/)).toBeNull();
  const edits = () => screen.getAllByRole("button", { name: "Edit" }).length; // the project's own Edit is always there
  expect(edits()).toBe(1);
  const reads = () => asked.filter((p) => p.startsWith("/api/project?")).length;
  expect(reads()).toBe(1);

  fail = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(reads()).toBe(2);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(/Tests live next to the code/)).toBeTruthy();
  expect(screen.getByText(/Not surveyed yet/)).toBeTruthy();
  expect(edits()).toBe(3);
});

test("a search that didn't come back says so, and isn't said to have found nothing", async () => {
  setup();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "The camp isn't answering." }), { status: 500 })));
  fireEvent.change(screen.getByRole("textbox", { name: "Search conversations" }), { target: { value: "guard" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); }); // (it asks a moment after you stop typing)
  expect(screen.getByText(`The search for "guard" didn't come back.`)).toBeTruthy();
  expect(screen.getByText(/The camp isn't answering\. This looks again by itself\./)).toBeTruthy();
  expect(screen.queryByText(/Nothing mentions/)).toBeNull();
});
