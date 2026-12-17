// The whole page, put together: it comes up before the camp has answered, and a zone that throws
// while drawing itself says so in its own space, leaving the message box (and the rest) working.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MENU_BROWSER, say } from "../services/bus.service.ts";
import { createFeedStore } from "../feed/store.ts";

// xterm.js needs a real browser to draw; the terminal isn't what's being looked at here.
vi.mock("@xterm/xterm", () => ({ Terminal: class { options = {}; loadAddon() {} open() {} focus() {} dispose() {} write() {} reset() {} onData() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
// The crew bar stands in for "a panel that can't be drawn".
vi.mock("../components/Crew.tsx", () => ({ Crew: () => { throw new Error("the crew bar blew up"); } }));

const { App } = await import("./App.tsx");

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/"); // the page reads where it is from the address
  vi.spyOn(console, "error").mockImplementation(() => {}); // React reports what a boundary caught
  vi.stubGlobal("EventSource", class { readyState = 0; onmessage = null; onerror = null; addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))); // the camp hasn't answered yet
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test("a zone that throws is the only thing lost: the top bar, the conversation and the message box are all there", () => {
  render(<App store={createFeedStore()} />);
  const broken = screen.getByRole("alert");
  expect(broken.textContent).toContain("The crew bar couldn't be shown");
  expect(broken.textContent).toContain("the crew bar blew up");
  expect(screen.getByRole("textbox", { name: "Request for the camp" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy(); // the camp opens on today's page
  expect(screen.getByText("Connecting…")).toBeTruthy();
  // What the page says back to you has its place by the message box from the start.
  expect(document.querySelector(".status-line [role=status]")?.getAttribute("aria-live")).toBe("polite");
});

test("what the page says back shows by the message box, where a conversation's view can see it", () => {
  const store = createFeedStore();
  render(<App store={store} />);
  const line = document.querySelector<HTMLElement>(".status-line [role=status]")!;
  expect(line.childElementCount).toBe(0);
  act(() => say({ do: "command", name: "good" })); // what typing /good does, on a page with nothing to rate
  expect(within(line).getByText("There's no finished answer here to rate yet.")).toBeTruthy();
  expect(store.getState().items.at(-1)).toMatchObject({ kind: "sys", text: "There's no finished answer here to rate yet." }); // and in the feed, for All runs
});

test("Orbit takes the whole page from the Views menu in the top bar or /orbit, and going anywhere on the page leaves it", async () => {
  render(<App store={createFeedStore()} />);
  expect(screen.queryByRole("dialog", { name: "Orbit: the crew at work" })).toBe(null);
  fireEvent.click(screen.getByRole("button", { name: "Views" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Orbit" }));
  // Orbit is its own script, fetched the first time it's opened; after that it opens at once.
  const view = await screen.findByRole("dialog", { name: "Orbit: the crew at work" });
  expect(screen.getByRole("button", { name: "Views" }).classList.contains("on")).toBe(true); // the top bar's button, lit while it's open
  fireEvent.keyDown(view, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Orbit: the crew at work" })).toBe(null);
  act(() => say({ do: "command", name: "orbit" })); // what typing /orbit does
  expect(screen.getByRole("dialog", { name: "Orbit: the crew at work" })).toBeTruthy();
  act(() => say({ do: "open-conversation", id: "c1" })); // the page went somewhere: you're taken there
  expect(screen.queryByRole("dialog", { name: "Orbit: the crew at work" })).toBe(null);
  // /orbit demo opens it on its demo: a pretend camp, which says that's what it is.
  act(() => say({ do: "command", name: "orbit", arg: "demo" }));
  expect(within(screen.getByRole("dialog", { name: "Orbit: the crew at work" })).getByRole("status").textContent).toMatch(/^Demo: a pretend camp/);
});

test("the trail map and the constellation are in the Views menu too: it or /trail opens the map over the page, it or /constellation opens Memory's Map over the page", async () => {
  // The Memory page is drawn from what the camp holds, so here the camp answers (with next to nothing in it).
  const camp = { characters: [], quests: [], queued: [], parallel: 3, limits: [], pausedUntil: null, pauseMessage: null, spend: { today: 0, week: 0, total: 0 }, budgetUsd: null, runtime: "api", login: null,
    history: { conversations: [], projects: [] }, prs: [], packs: [], links: [], memory: [], memoryProposals: [], wiki: [], settings: { memoryCare: { tidy: false, suggest: false } } };
  vi.stubGlobal("fetch", vi.fn((path: string) => (String(path).startsWith("/api/state") ? Promise.resolve(new Response(JSON.stringify(camp))) : new Promise<Response>(() => {}))));
  // The page asks for it once the stream says hello.
  vi.stubGlobal("EventSource", class { readyState = 1; onmessage = null; onerror = null; close() {}
    addEventListener(name: string, heard: (m: unknown) => void) { if (name === "hello") setTimeout(() => heard({ data: JSON.stringify({ bootId: "b1" }) })); } });
  render(<App store={createFeedStore()} />);
  await waitFor(() => expect(screen.queryByText("Connecting…")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Views" }));
  expect(within(screen.getByRole("menu", { name: "Views" })).getAllByRole("menuitemcheckbox").map((i) => i.getAttribute("aria-label"))).toEqual(["Orbit", "Trail map", "Constellation", "Standup"]);
  // From the menu: each takes the whole page, one at a time, and its row leaves it again.
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Trail map" }));
  expect(await screen.findByRole("dialog", { name: /^Trail map/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Views", hidden: true }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Constellation", hidden: true }));
  expect(screen.queryByRole("dialog", { name: /^Trail map/ })).toBeNull();
  expect(await screen.findByRole("dialog", { name: /^Memory constellation/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Map", hidden: true }).getAttribute("aria-selected")).toBe("true"); // Memory → Map is under it
  fireEvent.click(screen.getByRole("button", { name: "Views", hidden: true }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Leave the constellation", hidden: true }));
  expect(screen.queryByRole("dialog", { name: /^Memory constellation/ })).toBeNull();
  expect(screen.getByRole("region", { name: /^Memory constellation/ })).toBeTruthy(); // the same map, in the page

  act(() => say({ do: "command", name: "trail" })); // what typing /trail does, and a plan card's "Full screen"
  const trail = await screen.findByRole("dialog", { name: /^Trail map/ });
  expect(within(trail).getByText("Nothing asked yet today")).toBeTruthy();
  fireEvent.keyDown(trail, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: /^Trail map/ })).toBeNull();

  act(() => say({ do: "command", name: "trail" }));
  expect(screen.getByRole("dialog", { name: /^Trail map/ })).toBeTruthy();
  act(() => say({ do: "command", name: "constellation" })); // what typing /constellation does
  expect(screen.queryByRole("dialog", { name: /^Trail map/ })).toBeNull(); // one whole-page view at a time
  const map = await screen.findByRole("dialog", { name: /^Memory constellation/ });
  expect(within(map).getByRole("button", { name: "Leave full screen" })).toBeTruthy();
  // Under it is the Memory page, on Map: leaving full screen (Esc) leaves the same map there, in the page.
  expect(screen.getByRole("tab", { name: "Map" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.keyDown(map, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: /^Memory constellation/ })).toBeNull();
  const here = screen.getByRole("region", { name: /^Memory constellation/ });
  fireEvent.click(within(here).getByRole("button", { name: "Full screen" }));
  expect(screen.getByRole("dialog", { name: /^Memory constellation/ })).toBeTruthy();
  // Going anywhere on the page leaves full screen; so does opening the trail map or Orbit.
  act(() => say({ do: "command", name: "trail" }));
  expect(screen.queryByRole("dialog", { name: /^Memory constellation/ })).toBeNull();
  expect(screen.getByRole("dialog", { name: /^Trail map/ })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog", { name: /^Trail map/ }), { key: "Escape" });
  act(() => say({ do: "command", name: "constellation" }));
  expect(screen.getByRole("dialog", { name: /^Memory constellation/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "By member", hidden: true }));
  expect(screen.queryByRole("dialog", { name: /^Memory constellation/ })).toBeNull();
  expect(screen.queryByRole("region", { name: /^Memory constellation/ })).toBeNull();

  // /standup opens Standup over the page and closes other full-screen views.
  act(() => say({ do: "command", name: "trail" }));
  expect(screen.getByRole("dialog", { name: /^Trail map/ })).toBeTruthy();
  act(() => say({ do: "command", name: "standup" }));
  expect(screen.queryByRole("dialog", { name: /^Trail map/ })).toBeNull();
  const su = await screen.findByRole("dialog", { name: /^Standup:/ });
  fireEvent.keyDown(su, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: /^Standup:/ })).toBeNull();
});

test("Ctrl+K (⌘K on a Mac) opens the command palette and closes it again, but not from the terminal; /help opens it on the commands", () => {
  render(<App store={createFeedStore()} />);
  const palette = () => screen.queryByRole("combobox", { name: "Go to anything" }) as HTMLInputElement | null;
  expect(palette()).toBe(null);
  fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
  expect(palette()).toBeTruthy();
  expect(palette()!.value).toBe("");
  fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
  expect(palette()).toBe(null);
  // In the terminal pane, Ctrl+K is the shell's.
  const shell = document.createElement("div");
  shell.className = "xterm";
  const typing = document.createElement("textarea");
  shell.append(typing);
  document.body.append(shell);
  fireEvent.keyDown(typing, { key: "k", code: "KeyK", ctrlKey: true });
  expect(palette()).toBe(null);
  shell.remove();
  act(() => say({ do: "command", name: "help" }));
  expect(palette()!.value).toBe("/");
});

// A conversation's own address: it opens that conversation, and one the camp doesn't have says
// so plainly, with a way home, instead of a blank page.
function answering(conversations: object[]) {
  const camp = { characters: [], quests: [], queued: [], parallel: 3, limits: [], pausedUntil: null, pauseMessage: null, spend: { today: 0, week: 0, total: 0 }, budgetUsd: null, runtime: "api", login: null,
    history: { conversations, projects: [{ id: "general", name: "General" }] }, prs: [], packs: [], links: [], memory: [], memoryProposals: [], wiki: [], settings: { memoryCare: { tidy: false, suggest: false } } };
  vi.stubGlobal("fetch", vi.fn((path: string) => (String(path).startsWith("/api/state") ? Promise.resolve(new Response(JSON.stringify(camp)))
    : String(path).startsWith("/api/history/") ? Promise.resolve(new Response(JSON.stringify({ events: [] }))) : new Promise<Response>(() => {}))));
  vi.stubGlobal("EventSource", class { readyState = 1; onmessage = null; onerror = null; close() {}
    addEventListener(name: string, heard: (m: unknown) => void) { if (name === "hello") setTimeout(() => heard({ data: JSON.stringify({ bootId: "b1" }) })); } });
}

test("an address for a conversation that isn't there says so, and Go to Today goes home", async () => {
  answering([]);
  localStorage.setItem("camp-view", JSON.stringify({ kind: "tickets" })); // the address wins over the page kept last
  history.replaceState(null, "", "/c/nowhere");
  render(<App store={createFeedStore()} />);
  expect(await screen.findByRole("heading", { name: "No such conversation" })).toBeTruthy();
  expect(location.pathname).toBe("/c/nowhere");
  fireEvent.click(screen.getByRole("button", { name: "Go to Today" }));
  expect(location.pathname).toBe("/home");
  expect(screen.queryByRole("heading", { name: "No such conversation" })).toBeNull();
});

test("the message box is in the dock at the foot of the pane, under what waits over it; where there's no message box it's put away, still on the page", async () => {
  answering([]);
  history.replaceState(null, "", "/c/nowhere");
  render(<App store={createFeedStore()} />);
  await screen.findByRole("heading", { name: "No such conversation" });
  const box = document.querySelector<HTMLElement>(".mission > .pc-dock > .pc-dock__box")!;
  const input = document.querySelector<HTMLElement>('[aria-label="Request for the camp"]')!;
  expect(box.contains(input)).toBe(true); // kept, so what was being written is still there on the way back
  expect(box.hidden).toBe(true);
  expect(screen.queryByRole("textbox", { name: "Request for the camp" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Go to Today" }));
  expect(box.hidden).toBe(false);
  expect(screen.getByRole("textbox", { name: "Request for the camp" })).toBe(input);
  // What waits (here, what the page says back) is over the box, and the page's scroller is the one the dock keeps clear of itself.
  const dock = box.parentElement!;
  expect(dock.lastElementChild).toBe(box);
  expect(dock.querySelector(".status-line")!.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(dock.parentElement!.querySelector(".pc-dock-feed")).toBeTruthy();
});

test("a conversation's address opens that conversation", async () => {
  answering([{ id: "c7", title: "Tidy the docs", project: "general", created: "2026-11-10T09:00:00Z", updated: "2026-11-10T09:05:00Z", agent: "quartermaster", direct: false, expeditions: ["c7"], status: "done" }]);
  history.replaceState(null, "", "/c/c7");
  render(<App store={createFeedStore()} />);
  expect(await screen.findByRole("heading", { name: "Tidy the docs" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "No such conversation" })).toBeNull();
});

test("the bare / opens the page kept last, and the address follows it", async () => {
  answering([]);
  localStorage.setItem("camp-view", JSON.stringify({ kind: "tickets" }));
  render(<App store={createFeedStore()} />);
  await waitFor(() => expect(location.pathname).toBe("/tickets"));
});

test("View → Browser in the desktop app's menu shows the browser as /browser does, and hides it again", async () => {
  render(<App store={createFeedStore()} />);
  expect(localStorage.getItem("camp-browser-open")).not.toBe("1");
  act(() => { window.dispatchEvent(new Event(MENU_BROWSER)); }); // what the desktop app's preload fires
  await waitFor(() => expect(localStorage.getItem("camp-browser-open")).toBe("1"));
  act(() => { window.dispatchEvent(new Event(MENU_BROWSER)); });
  await waitFor(() => expect(localStorage.getItem("camp-browser-open")).toBe("0"));
});

test("the browser takes the stage beside the layout: the Workspace folds to its tab, Files and Notes step aside and come back as they were", async () => {
  localStorage.setItem("camp-history-open", "1"); localStorage.setItem("camp-notes-open", "1");
  render(<App store={createFeedStore()} />);
  const part = (p: string) => document.querySelector<HTMLElement>(`.zones [data-part="${p}"]`);
  const more = () => fireEvent.click(screen.getByRole("button", { name: "More" })); // the browser is a row of the ··· menu
  more();
  const row = screen.getByRole("menuitemcheckbox", { name: "Browser" });
  expect(row.getAttribute("aria-checked")).toBe("false");
  expect(document.querySelector(".browser-stage")).toBeNull();
  expect(part("browser")).toBeNull(); // it has no zone in the layout
  expect(part("history")!.classList.contains("collapsed")).toBe(false);
  expect(part("notes")!.classList.contains("collapsed")).toBe(false);

  fireEvent.click(row);
  const stage = document.querySelector<HTMLElement>(".browser-stage")!;
  expect(stage.parentElement).toBe(document.querySelector(".zones")!.parentElement); // beside the layout, not in it
  expect(stage.style.width).toBe("60%");
  more();
  expect(screen.getByRole("menuitemcheckbox", { name: "Close the browser" }).getAttribute("aria-checked")).toBe("true");
  more();
  expect(part("history")!.classList.contains("collapsed")).toBe(true);
  expect(part("notes")).toBeNull();
  expect(part("chat")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Request for the camp" })).toBeTruthy();
  expect(await screen.findByRole("region", { name: "Browser" })).toBeTruthy(); // the browser itself, its own script
  // Their own switches weren't touched.
  expect([localStorage.getItem("camp-history-open"), localStorage.getItem("camp-notes-open")]).toEqual(["1", "1"]);

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(document.querySelector(".browser-stage")).toBeNull();
  expect(localStorage.getItem("camp-browser-open")).toBe("0");
  expect(part("history")!.classList.contains("collapsed")).toBe(false);
  expect(part("notes")!.classList.contains("collapsed")).toBe(false);

  // /browser opens it again, and its own X closes it.
  act(() => say({ do: "command", name: "browser" }));
  fireEvent.click(await screen.findByRole("button", { name: "Close the browser" }));
  expect(document.querySelector(".browser-stage")).toBeNull();
  // The Workspace's tab, pressed while the browser is open, closes the browser to show the Workspace.
  more(); fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Browser" }));
  fireEvent.click(screen.getByRole("button", { name: "Show the workspace" }));
  expect(document.querySelector(".browser-stage")).toBeNull();
  expect(part("history")!.classList.contains("collapsed")).toBe(false);
});

test("a layout kept with a browser zone comes up as it was arranged, without the zone", () => {
  const zone = (id: string, part: string, size: string) => `{"kind":"zone","id":"${id}","part":"${part}","size":${size}}`;
  localStorage.setItem("camp-layout", `{"kind":"split","id":"s1","dir":"col","size":{"grow":1},"items":[${zone("z1", "roster", '{"auto":true}')},{"kind":"split","id":"s2","dir":"row","size":{"grow":1},"items":[${zone("z3", "chat", '{"grow":1}')},${zone("z7", "browser", '{"px":700}')},${zone("z2", "history", '{"px":333}')}]}]}`);
  localStorage.setItem("camp-layout-notes", "1"); localStorage.setItem("camp-layout-browser", "1"); localStorage.setItem("camp-history-open", "1");
  render(<App store={createFeedStore()} />);
  expect([...document.querySelectorAll<HTMLElement>(".zones .zone")].map((z) => z.dataset.part)).toEqual(["roster", "chat", "history"]); // yours, not the default
  expect(document.querySelector<HTMLElement>('.zones [data-part="history"]')!.style.flex).toBe("0 1 333px");
  expect(localStorage.getItem("camp-layout")).not.toContain("browser");
});
