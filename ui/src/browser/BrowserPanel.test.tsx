// The browser against a stand-in server (the /api/browser routes, src/shared/browser.ts):
// the address bar goes places and shows what the server says no to, tabs switch and close, the
// stream is for the front tab, a click lands at the right place on the page, and a computer
// with no Chrome is told how to point at one.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BrowserConsoleLine, BrowserRequest, BrowserRequestDetails, BrowserState, BrowserTab } from "../../../src/shared/browser.ts";
import { BrowserPanel, tabLabel } from "./BrowserPanel.tsx";
import { keyInput, toViewport } from "./input.ts";
import { addressLabel, rememberAddress, suggestionsFor } from "./suggestions.ts";
import type { BrowserBookmark } from "../../../src/shared/browser.ts";
import { emulationLabel } from "./ViewportMenu.tsx";

// What a Banner says, without its glyph (which a screen reader doesn't hear).
const words = (el: Element) => (el.querySelector(".pc-banner__body") ?? el).textContent;

const tab = (id: string, over: Partial<BrowserTab> = {}): BrowserTab => ({ id, url: `http://localhost:5173/${id}`, title: `Page ${id}`, loading: false, canGoBack: false, canGoForward: false, ...over });
let state: BrowserState;
let answers: Record<string, { status: number; body: unknown }>; // a path answered other than by the defaults below
const posts: { path: string; body: any }[] = [];
const streams: { url: string; listeners: Record<string, (m: { data: string }) => void>; closed: boolean }[] = [];
const send = (name: string, data: unknown, at = streams.at(-1)!) => act(() => at.listeners[name]({ data: JSON.stringify(data) }));

beforeEach(() => {
  state = { available: true, running: true, tabs: [], driver: { kind: "you" }, bookmarks: [] };
  answers = {}; posts.length = 0; streams.length = 0;
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // (the empty screen's sky: jsdom draws nothing)
  vi.stubGlobal("EventSource", class {
    me: (typeof streams)[number];
    constructor(url: string) { this.me = { url, listeners: {}, closed: false }; streams.push(this.me); }
    addEventListener(name: string, fn: (m: { data: string }) => void) { this.me.listeners[name] = fn; }
    close() { this.me.closed = true; }
  });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ path, body });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (answers[path]) return json(answers[path].body, answers[path].status);
    if (path === "/api/browser") return json(state);
    if (path === "/api/browser/open") {
      const t = tab(`t${state.tabs.length + 1}`, { url: body.url ? `http://${body.url}/` : "about:blank", title: "" });
      state = { ...state, tabs: [...state.tabs, t], front: t.id };
      return json({ tab: t.id });
    }
    if (path === "/api/browser/front") { state = { ...state, front: body.tab }; return json(state); }
    if (path === "/api/browser/close") {
      const tabs = state.tabs.filter((t) => t.id !== body.tab);
      state = { ...state, tabs, front: state.front === body.tab ? tabs.at(-1)?.id : state.front };
      return json(state);
    }
    if (path === "/api/browser/navigate" || path === "/api/browser/history") return json({ tab: body.tab });
    if (path === "/api/browser/servers") return json({ servers: [] });
    if (path.startsWith("/api/browser/bookmarks/")) {
      let list = [...state.bookmarks];
      const i = list.findIndex((b) => b.id === body.id);
      if (path.endsWith("/add")) list.push({ id: `b${list.length + 1}`, url: body.url, title: body.title ?? body.url, added: "2026-12-02T00:00:00.000Z" });
      if (path.endsWith("/rename")) list[i] = { ...list[i], title: body.title };
      if (path.endsWith("/remove")) list = list.filter((b) => b.id !== body.id);
      if (path.endsWith("/move")) { const [b] = list.splice(i, 1); list.splice(body.to, 0, b); }
      state = { ...state, bookmarks: list };
      return json({ bookmarks: list });
    }
    if (path === "/api/browser/emulate") {
      const t = state.tabs.find((x) => x.id === body.tab)!;
      const emulation = { size: "fit", scheme: "auto", ...t.emulation, ...(body.size ? { size: body.size } : {}), ...(body.scheme ? { scheme: body.scheme } : {}) };
      return json({ tab: { ...t, emulation } });
    }
    if (path === "/api/browser/driver") {
      const d = state.driver;
      const of = state.tabs.find((t) => t.id === body.tab)?.crew;
      state = body.take && d.kind === "crew" ? { ...state, driver: { kind: "you" }, held: { id: d.id, name: d.name, emoji: d.emoji, tab: d.tab } }
        : body.take && of ? { ...state, held: { ...of, tab: body.tab } }
        : { ...state, held: undefined };
      return json(state);
    }
    return json({ ok: true });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const tabs = () => screen.queryAllByRole("tab").map((t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? " *" : ""}`);
const address = () => screen.getByRole("combobox", { name: "Address" }) as HTMLInputElement;
const typeAndGo = (text: string) => {
  fireEvent.change(address(), { target: { value: text } });
  fireEvent.submit(address().closest("form")!);
};

test("its head is the strip of tabs, with New tab and the X that closes the browser; it has no rail of its own", async () => {
  const onHide = vi.fn();
  const { container } = render(<BrowserPanel onHide={onHide} />);
  await screen.findByText("No page open");
  const head = container.querySelector(".browser-head")!;
  expect(head.textContent).toBe("Browser"); // no tab yet: the strip says what this is
  expect(container.querySelector(".zone-rail, .side-drawer")).toBeNull();
  expect([...head.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["New tab", "Close the browser"]);
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  await vi.waitFor(() => expect(tabs().length).toBe(1));
  expect(head.querySelector('[role="tablist"]')).toBeTruthy();
  expect(onHide).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close the browser" }));
  expect(onHide).toHaveBeenCalledTimes(1);
});

test("a fresh panel has no tabs and the address bar ready; the first Enter opens a tab there", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  expect(tabs()).toEqual([]);
  // No tab to watch yet: the stream follows whichever comes to the front.
  await vi.waitFor(() => expect(streams.length).toBe(1));
  expect(streams[0].url.startsWith("/api/browser/stream?t=") || streams[0].url === "/api/browser/stream").toBe(true);
  typeAndGo("localhost:5173");
  await vi.waitFor(() => expect(tabs()).toEqual(["localhost:5173 *"]));
  expect(posts[0]).toEqual({ path: "/api/browser/open", body: { url: "localhost:5173" } });
  await vi.waitFor(() => expect(address().value).toBe("http://localhost:5173/")); // (the page's own address comes a moment after the tab)
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("/api/browser/stream?tab=t1"));
  expect(streams[0].closed).toBe(true);
});

test("with no page open, the dev servers, this project's last page and recent addresses are offered to go straight to", async () => {
  answers["/api/browser/servers"] = { status: 200, body: { servers: [{ port: 3000, url: "http://localhost:3000/", command: "npm run dev", from: "terminal" }] } };
  localStorage.setItem("camp-browser-recent", JSON.stringify(["https://example.com/", "http://localhost:3000/", "https://a.test/", "https://b.test/", "https://c.test/"]));
  localStorage.setItem("camp-browser-last:p1", "http://localhost:5173/settings");
  render(<BrowserPanel onHide={() => {}} project="p1" />);
  const places = await screen.findByRole("group", { name: "Go back to" });
  await vi.waitFor(() => expect(within(places).getAllByRole("button").map((b) => b.textContent))
    .toEqual(["localhost:3000", "localhost:5173/settings", "example.com", "a.test"]));
  fireEvent.click(within(places).getByRole("button", { name: "localhost:5173/settings" }));
  await vi.waitFor(() => expect(posts[0]).toEqual({ path: "/api/browser/open", body: { url: "http://localhost:5173/settings" } }));
});

test("with no page open and nowhere been, there's nothing to go back to", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  expect(screen.queryByRole("group", { name: "Go back to" })).toBeNull();
});

test("a panel with no tabs shows a tab opened somewhere else as it comes to the front", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  await vi.waitFor(() => expect(streams.length).toBe(1));
  send("state", { ...state, tabs: [tab("z")], front: "z" });
  await vi.waitFor(() => expect(tabs()).toEqual(["Page z *"]));
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("tab=z"));
  expect(streams[0].closed).toBe(true);
});

test("Enter in the address bar sends what was typed, as it was typed, and shows the server's no beside it", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(address().value).toBe("http://localhost:5173/a"));
  typeAndGo("  example.com/docs ");
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/navigate", body: { tab: "a", url: "example.com/docs" } }));
  expect(screen.queryByRole("alert")).toBeNull();

  answers["/api/browser/navigate"] = { status: 400, body: { error: "Not an address" } };
  typeAndGo("what is this");
  expect(words(await screen.findByRole("alert"))).toBe("Not an address");
  expect(address().value).toBe("what is this"); // what you typed stays, to fix
  expect(address().getAttribute("aria-invalid")).toBe("true");
  fireEvent.keyDown(address(), { key: "Escape" });
  expect(address().value).toBe("http://localhost:5173/a");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("tabs show their titles, switch the stream with the front tab, and close", async () => {
  state = { ...state, tabs: [tab("a"), tab("b", { title: "", url: "http://localhost:3000/x" }), tab("c", { title: "", url: "about:blank" })], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["Page a *", "localhost:3000", "New tab"]));
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("tab=a"));

  fireEvent.click(screen.getByRole("tab", { name: "localhost:3000" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["Page a", "localhost:3000 *", "New tab"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/front", body: { tab: "b" } });
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("tab=b"));
  expect(streams[0].closed).toBe(true); // the old tab's stream stops
  expect(address().value).toBe("http://localhost:3000/x");

  fireEvent.click(screen.getByRole("button", { name: "Close localhost:3000" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["Page a", "New tab *"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/close", body: { tab: "b" } });
  expect(address().value).toBe(""); // a blank tab's address bar is empty

  // The server's own word on the tabs (another window opened one) comes on the stream.
  send("state", { ...state, tabs: [...state.tabs, tab("d")], front: "c" });
  expect(tabs()).toEqual(["Page a", "New tab *", "Page d"]);
});

test("back, forward and reload follow what the tab can do; a loading tab says so; the page opens in your own browser", async () => {
  state = { ...state, tabs: [tab("a", { canGoBack: true, loading: true })], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  const back = await screen.findByRole("button", { name: "Back" });
  await vi.waitFor(() => expect(back).not.toHaveProperty("disabled", true));
  expect(screen.getByRole("button", { name: "Forward" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("progressbar", { name: "Loading" })).toBeTruthy();
  fireEvent.click(back);
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/history", body: { tab: "a", go: "back" } }));
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/history", body: { tab: "a", go: "reload" } }));
  const own = screen.getByRole("link", { name: "Open in your own browser" });
  expect(own.getAttribute("href")).toBe("http://localhost:5173/a");
  expect(own.getAttribute("target")).toBe("_blank");
});

test("with no Chrome, it says why and how to point the outpost at one", async () => {
  state = { ...state, available: false, running: false, reason: "No Chrome was found in the usual places." };
  render(<BrowserPanel onHide={() => {}} />);
  const off = await screen.findByText("The browser can't start here");
  expect(off.parentElement!.textContent).toContain("No Chrome was found in the usual places.");
  expect(off.parentElement!.textContent).toContain("OUTPOST_CHROME");
  expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New tab" })).toBeNull();
  expect(streams).toEqual([]);
});

test("opening a tab when Chrome can't start shows the server's reason", async () => {
  answers["/api/browser/open"] = { status: 503, body: { error: "Chrome isn't available here." } };
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  typeAndGo("localhost:5173");
  expect(words(await screen.findByRole("alert"))).toBe("Chrome isn't available here.");
});

test("the stream's address carries the tab and the key, and hiding the panel closes it", async () => {
  localStorage.setItem("camp-key", "k1");
  state = { ...state, tabs: [tab("x y")], front: "x y" };
  const { unmount } = render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBe(1));
  expect(streams[0].url.startsWith("/api/browser/stream?tab=x%20y&t=")).toBe(true);
  unmount();
  expect(streams[0].closed).toBe(true);
});

test("a click on the page is sent as a press and a release at that spot in the tab's own pixels", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBe(1));
  // A picture of an 800×600 CSS-pixel viewport at 2×, drawn into a 400×300 area: half size.
  send("frame", { tab: "a", data: "AAAA", width: 1600, height: 1200, scale: 2 });
  const view = screen.getByRole("application");
  expect(view.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
  view.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20, toJSON() {} });
  view.setPointerCapture = () => {};
  posts.length = 0;
  fireEvent.pointerDown(view, { clientX: 110, clientY: 70, button: 0, buttons: 1, pointerId: 1, shiftKey: true });
  fireEvent.pointerUp(view, { clientX: 110, clientY: 70, button: 0, pointerId: 1 });
  await vi.waitFor(() => expect(posts.filter((p) => p.path === "/api/browser/input").map((p) => p.body)).toEqual([
    { tab: "a", input: { kind: "mouse", type: "down", x: 200, y: 100, button: "left", clicks: 1, modifiers: 8 } },
    { tab: "a", input: { kind: "mouse", type: "up", x: 200, y: 100, button: "left", clicks: 1, modifiers: 0 } },
  ]));
  expect(view.contains(document.activeElement)).toBe(true);

  // Keys go to the page while it has focus; Escape gives the keyboard back, to the address bar.
  fireEvent.keyDown(view, { key: "a", code: "KeyA" });
  await vi.waitFor(() => expect(posts.at(-1)?.body).toEqual({ tab: "a", input: { kind: "key", type: "down", key: "a", code: "KeyA", text: "a", modifiers: 0 } }));
  fireEvent.keyDown(view, { key: "Escape", code: "Escape" });
  expect(document.activeElement).toBe(address());
  expect(screen.queryByRole("listbox", { name: "Suggestions" })).toBeNull();
});

test("a picture of another tab, still on its way, isn't shown", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBe(1));
  send("frame", { tab: "b", data: "BBBB", width: 100, height: 100, scale: 1 });
  expect(screen.getByRole("application").querySelector("img")).toBeNull();
});

test("the panel resizes the tab to its drawing area", async () => {
  const proto = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 640.4, height: 480, right: 640, bottom: 480, x: 0, y: 0, toJSON() {} } as DOMRect; };
  try {
    state = { ...state, tabs: [tab("a")], front: "a" };
    render(<BrowserPanel onHide={() => {}} />);
    await vi.waitFor(() => expect(posts.find((p) => p.path === "/api/browser/resize")?.body).toEqual({ tab: "a", width: 640, height: 480, scale: 1 }));
  } finally { HTMLElement.prototype.getBoundingClientRect = proto; }
});

test("the pieces: tab names, points on the picture, and what a key types", () => {
  expect(tabLabel({ title: "", url: "http://127.0.0.1:8080/a" })).toBe("127.0.0.1:8080");
  expect(tabLabel({ title: "about:blank", url: "about:blank" })).toBe("New tab");
  expect(toViewport({ width: 400, height: 400 }, { width: 800, height: 600, scale: 1 }, 100, 100)).toEqual({ x: 200, y: 200 });
  expect(toViewport({ width: 400, height: 400 }, { width: 800, height: 600, scale: 1 }, 100, 350)).toBeNull(); // below the picture
  expect(keyInput({ key: "Enter", code: "Enter", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }, "down")).toMatchObject({ text: "\r" });
  expect(keyInput({ key: "a", code: "KeyA", altKey: false, ctrlKey: false, metaKey: true, shiftKey: false }, "down")).toEqual({ kind: "key", type: "down", key: "a", code: "KeyA", modifiers: 4 });
});

test("while the page has focus, Outpost's own shortcuts stay quiet", async () => {
  const { matches } = await import("../config/shortcuts.ts");
  const view = document.createElement("div");
  view.className = "browser-view";
  const ctrlTick = { key: "`", code: "Backquote", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
  expect(matches("terminal", { ...ctrlTick, target: document.body })).toBe(true);
  expect(matches("terminal", { ...ctrlTick, target: view })).toBe(false);
});

const SHOT = { path: "camp/uploads/2026-12-02-abc123/localhost-5173 12-02-2026 14.05.33.png", name: "localhost-5173 12-02-2026 14.05.33.png", size: 1234, batch: "2026-12-02-abc123", image: true, width: 800, height: 600, full: false, cut: false };

test("the camera takes the visible area and hands the saved picture to the message box", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  answers["/api/browser/screenshot"] = { status: 200, body: SHOT };
  const onAttach = vi.fn();
  render(<BrowserPanel onHide={() => {}} onAttach={onAttach} />);
  fireEvent.click(await screen.findByRole("button", { name: "Screenshot" }));
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledWith(SHOT));
  expect(posts).toContainEqual({ path: "/api/browser/screenshot", body: { tab: "a", full: false } });
  expect(await screen.findByText("Attached the visible area to your message.")).toBeTruthy();
  expect(posts.some((p) => !p.path.startsWith("/api/browser/"))).toBe(false); // nothing is sent anywhere else
});

test("the whole page, from the camera's menu or with Shift; a page too long for one picture says so", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  answers["/api/browser/screenshot"] = { status: 200, body: { ...SHOT, full: true, cut: true } };
  const onAttach = vi.fn();
  render(<BrowserPanel onHide={() => {}} onAttach={onAttach} />);
  fireEvent.click(await screen.findByRole("button", { name: "Screenshot options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Whole page/ }));
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/screenshot", body: { tab: "a", full: true } });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(await screen.findByText(/^Attached the whole page to your message \(the page is too long/)).toBeTruthy();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Screenshot" }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Screenshot" }), { shiftKey: true });
  await vi.waitFor(() => expect(onAttach).toHaveBeenCalledTimes(2));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/screenshot", body: { tab: "a", full: true } });
});

test("a screenshot the server can't take shows its error and attaches nothing; with no message box there's no camera", async () => {
  state = { ...state, tabs: [tab("a")], front: "a" };
  answers["/api/browser/screenshot"] = { status: 404, body: { error: "That tab has closed." } };
  const onAttach = vi.fn();
  const { unmount } = render(<BrowserPanel onHide={() => {}} onAttach={onAttach} />);
  fireEvent.click(await screen.findByRole("button", { name: "Screenshot" }));
  expect(words(await screen.findByRole("alert"))).toBe("That tab has closed.");
  expect(onAttach).not.toHaveBeenCalled();
  expect(screen.queryByText(/^Attached/)).toBeNull();
  unmount();
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByRole("tab", { name: /Page a/ });
  expect(screen.queryByRole("button", { name: "Screenshot" })).toBeNull();
});

const pilot = { id: "wizard", name: "Test Pilot", emoji: "🧪" };

test("a crew member's tab wears their mark; while they use it you watch, and Take over makes it yours until you give it back", async () => {
  state = { ...state, tabs: [tab("mine"), tab("tp", { crew: pilot })], front: "tp", driver: { kind: "crew", tab: "tp", ...pilot } };
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("Test Pilot is using this page.");
  expect(tabs()).toEqual(["Page mine", "Page tp *"]);
  expect(screen.getByRole("tab", { name: /Test Pilot's tab/ })).toBeTruthy();
  expect(screen.getByRole("tab", { name: /Test Pilot's tab/ }).querySelector(".browser-tab-crew svg")).toBeTruthy(); // their line mark, not an emoji

  // Your clicks and keys aren't sent while they drive.
  await vi.waitFor(() => expect(streams.length).toBe(1));
  send("frame", { tab: "tp", data: "AAAA", width: 800, height: 600, scale: 1 });
  const view = screen.getByRole("application");
  expect(view.getAttribute("aria-disabled")).toBe("true");
  view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} });
  view.setPointerCapture = () => {};
  posts.length = 0;
  fireEvent.pointerDown(view, { clientX: 10, clientY: 10, button: 0, buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(view, { clientX: 10, clientY: 10, button: 0, pointerId: 1 });
  fireEvent.keyDown(view, { key: "a", code: "KeyA" });
  await new Promise((r) => setTimeout(r, 20));
  expect(posts.filter((p) => p.path === "/api/browser/input")).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Take over" }));
  expect(words((await screen.findByText("You have the page.")).closest('[role="status"]')!)).toBe("You have the page. Test Pilot can't use it until you give it back.");
  expect(posts.at(-1)).toEqual({ path: "/api/browser/driver", body: { take: true, tab: "tp" } });
  expect(view.getAttribute("aria-disabled")).toBe(null);
  fireEvent.pointerDown(view, { clientX: 10, clientY: 10, button: 0, buttons: 1, pointerId: 1 });
  await vi.waitFor(() => expect(posts.at(-1)?.path).toBe("/api/browser/input"));

  fireEvent.click(screen.getByRole("button", { name: "Give back" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Give back" })).toBeNull());
  expect(posts.at(-1)).toEqual({ path: "/api/browser/driver", body: { take: false, tab: "tp" } });
});

test("a page's dialog is shown above it in the page's own words, as text; OK or Cancel answers it, and a prompt takes what you type", async () => {
  state = { ...state, tabs: [tab("a", { dialog: { type: "confirm", message: "<b>Delete</b> everything?" } }), tab("b")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  const bar = await screen.findByRole("group", { name: "A page asks: <b>Delete</b> everything?" });
  expect(within(bar).getByText("<b>Delete</b> everything?")).toBeTruthy();
  expect(bar.querySelector(".browser-dialog-said b")).toBeNull();
  expect(tabs()).toEqual(["?Page a *", "Page b"]);
  // Nothing you click on the page is sent while it waits: the server would only turn it down.
  await vi.waitFor(() => expect(streams.length).toBe(1));
  send("frame", { tab: "a", data: "AAAA", width: 800, height: 600, scale: 1 });
  const view = screen.getByRole("application");
  expect(view.getAttribute("aria-disabled")).toBe("true");
  expect(view.getAttribute("aria-label")).toMatch(/showing a dialog/);
  view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON() {} });
  view.setPointerCapture = () => {};
  posts.length = 0;
  fireEvent.pointerDown(view, { clientX: 10, clientY: 10, button: 0, buttons: 1, pointerId: 1 });
  await new Promise((r) => setTimeout(r, 20));
  expect(posts.filter((p) => p.path === "/api/browser/input")).toEqual([]);

  fireEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/dialog", body: { tab: "a", accept: false } }));

  // A prompt: the field starts with what the page suggested, and Enter is OK with what's in it.
  send("state", { ...state, tabs: [tab("a", { dialog: { type: "prompt", message: "Your name?", value: "Ann" } }), tab("b")] });
  const field = await screen.findByRole("textbox", { name: "Your answer" }) as HTMLInputElement;
  expect(field.value).toBe("Ann");
  fireEvent.change(field, { target: { value: "Bo" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/dialog", body: { tab: "a", accept: true, text: "Bo" } }));

  // An alert has only OK.
  send("state", { ...state, tabs: [tab("a", { dialog: { type: "alert", message: "Saved" } }), tab("b")] });
  await screen.findByText("Saved");
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/dialog", body: { tab: "a", accept: true } }));

  // Answered: the state says so, and the bar goes; the page is yours again.
  send("state", { ...state, tabs: [tab("a"), tab("b")] });
  expect(document.querySelector(".browser-dialog")).toBeNull();
  expect(screen.getByRole("application").getAttribute("aria-disabled")).toBe(null);
});

test("a page's dialog never takes the keyboard from typing: it has it only from the page itself, says whose it is, and gives it back", async () => {
  // Somewhere else on the page to be typing: the composer, say.
  const elsewhere = document.createElement("textarea");
  document.body.append(elsewhere);
  try {
    state = { ...state, tabs: [tab("a"), tab("b")], front: "a" };
    render(<BrowserPanel onHide={() => {}} />);
    await vi.waitFor(() => expect(streams.length).toBe(1));
    send("frame", { tab: "a", data: "AAAA", width: 800, height: 600, scale: 1 });
    const asks = (dialog: BrowserTab["dialog"]) => send("state", { ...state, tabs: [tab("a", dialog ? { dialog } : {}), tab("b")] });
    const answers = () => posts.filter((p) => p.path === "/api/browser/dialog");
    // The panel's live region is there before any dialog, with nothing in it.
    const region = document.querySelector(".browser-announce")!;
    expect([region.getAttribute("aria-live"), region.textContent]).toEqual(["polite", ""]);

    // Typing elsewhere when a page asks: the bar is there, said politely, and the keyboard stays put.
    elsewhere.focus();
    asks({ type: "confirm", message: "Send it all?", from: "https://ads.example" });
    const bar = await screen.findByRole("group", { name: "https://ads.example asks: Send it all?" });
    expect(document.activeElement).toBe(elsewhere);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // (Said by the region that was already there: the bar isn't a live region of its own, to be read twice or not at all.)
    expect(region.textContent).toBe("https://ads.example asks: Send it all?");
    expect(bar.getAttribute("aria-live")).toBeNull();
    expect(bar.querySelector('[role="status"], [role="alert"], [aria-live]')).toBeNull();
    // (Whose it is comes first, in its own element: the page's words can't be read as part of it.)
    expect(bar.querySelector(".browser-dialog-from")?.textContent).toBe("https://ads.example");
    expect(bar.querySelector(".pc-banner__body")?.firstElementChild?.textContent).toBe("https://ads.example asks");
    // A prompt doesn't pull the typing into its field either.
    asks({ type: "prompt", message: "Your password?", from: "https://ads.example" });
    await screen.findByRole("textbox", { name: "Your answer" });
    expect(document.activeElement).toBe(elsewhere);
    expect(region.textContent).toBe("https://ads.example asks: Your password?");
    posts.length = 0;
    fireEvent.keyDown(elsewhere, { key: "Enter" });
    fireEvent.keyDown(elsewhere, { key: " " });
    await new Promise((r) => setTimeout(r, 20));
    expect(answers()).toEqual([]);
    // Gone to and answered: when the dialog has gone the keyboard is back where it was.
    asks({ type: "confirm", message: "Sure?", from: "https://ads.example" });
    const ok = within(await screen.findByRole("group", { name: /Sure\?/ })).getByRole("button", { name: "OK" });
    ok.focus();
    fireEvent.click(ok);
    await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/dialog", body: { tab: "a", accept: true } }));
    asks(undefined);
    expect(document.querySelector(".browser-dialog")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    expect(region.textContent).toBe("");

    // In the browser's own address bar: that is typing too, and the Enter meant for the address answers nothing.
    address().focus();
    posts.length = 0;
    asks({ type: "confirm", message: "Leave?", from: "http://localhost:5173" });
    await screen.findByRole("group", { name: "http://localhost:5173 asks: Leave?" });
    expect(document.activeElement).toBe(address());
    fireEvent.keyDown(address(), { key: "Enter" });
    fireEvent.keyUp(address(), { key: "Enter" });
    await new Promise((r) => setTimeout(r, 20));
    expect(answers()).toEqual([]);
    // Nor from the prompt of the dialog before it: what was being typed there isn't the next one's answer.
    asks({ type: "prompt", message: "Name?", from: "http://localhost:5173" });
    const field = await screen.findByRole("textbox", { name: "Your answer" });
    field.focus();
    asks({ type: "confirm", message: "Delete it all?", from: "http://localhost:5173" });
    const next = await screen.findByRole("group", { name: /Delete it all\?/ });
    expect(next.contains(document.activeElement)).toBe(false);
    asks(undefined);

    // On the page itself, where the keys were going to the page that asked: the answer has the keyboard.
    const keys = screen.getByRole("textbox", { name: "Type into the page" });
    keys.focus();
    asks({ type: "confirm", message: "Leave?", from: "http://localhost:5173" });
    const taken = await screen.findByRole("alertdialog", { name: "http://localhost:5173 asks: Leave?" });
    expect(document.activeElement).toBe(within(taken).getByRole("button", { name: "OK" }));
    expect(region.textContent).toBe(""); // (it has the keyboard, which is what a screen reader reads)
    asks(undefined);
    expect(document.activeElement).toBe(keys);
    // And one that goes after you've gone elsewhere leaves you there.
    asks({ type: "alert", message: "Done", from: "http://localhost:5173" });
    await screen.findByRole("alertdialog");
    elsewhere.focus();
    asks(undefined);
    expect(document.activeElement).toBe(elsewhere);
  } finally { elsewhere.remove(); }
});

test("a long address on a page's dialog is shortened from the front: the end, which says whose it is, is always shown", async () => {
  // 230 characters of host, whose first labels read as somebody else's and whose last are the owner's.
  const host = `your.bank.example.${["a", "b", "c"].map((l) => l.repeat(63)).join(".")}.xxxxxxx.evil.example`;
  expect(host.length).toBe(230);
  const from = `https://${host}:8443`;
  state = { ...state, tabs: [tab("a", { dialog: { type: "confirm", message: "Sign in again?", from } }), tab("b")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  const bar = await screen.findByRole("group", { name: `${from} asks: Sign in again?` }); // (all of it, for a screen reader)
  const shown = bar.querySelector(".browser-dialog-from")!;
  expect(shown.textContent).toMatch(/^https:\/\/….*\.evil\.example:8443$/);
  expect(shown.textContent!.length).toBeLessThanOrEqual(100);
  expect(shown.textContent).not.toContain("your.bank.example");
  expect(shown.getAttribute("title")).toBe(from); // (and all of it on hover)
});

test("a page that crashed says so, in the tab strip too, and Reload reloads it", async () => {
  state = { ...state, tabs: [tab("a", { crashed: true }), tab("b")], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  const said = await screen.findByText(/This page crashed/);
  expect(tabs()).toEqual(["!Page a *", "Page b"]);
  expect(screen.getByRole("application").getAttribute("aria-disabled")).toBe("true");
  expect(said.closest('[role="alert"]')).toBeTruthy();
  fireEvent.click(within(said.closest(".pc-banner") as HTMLElement).getByRole("button", { name: "Reload" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/history", body: { tab: "a", go: "reload" } }));
  send("state", { ...state, tabs: [tab("a"), tab("b")] });
  expect(screen.queryByText(/This page crashed/)).toBeNull();
  expect(tabs()).toEqual(["Page a *", "Page b"]);
});

test("a crew member busy in a tab that isn't showing can be shown, and nothing is said when you're the only one driving", async () => {
  state = { ...state, tabs: [tab("mine"), tab("tp", { crew: pilot })], front: "mine", driver: { kind: "crew", tab: "tp", ...pilot } };
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("Test Pilot is using their own tab.");
  expect(screen.getByRole("application").getAttribute("aria-disabled")).toBe(null);
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  await vi.waitFor(() => expect(tabs()).toEqual(["Page mine", "Page tp *"]));
  await screen.findByText("Test Pilot is using this page.");

  // They're between calls (or waiting on an approval): their tab can still be taken over.
  send("state", { ...state, front: "tp", driver: { kind: "you" } });
  await screen.findByText("Test Pilot's tab.");
  fireEvent.click(screen.getByRole("button", { name: "Take over" }));
  expect(words((await screen.findByText("You have the page.")).closest('[role="status"]')!)).toBe("You have the page. Test Pilot can't use it until you give it back.");
  expect(posts.at(-1)).toEqual({ path: "/api/browser/driver", body: { take: true, tab: "tp" } });

  // On your own tab, with nobody driving, there's nothing to say.
  send("state", { ...state, front: "mine", driver: { kind: "you" }, held: undefined });
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Take over" })).toBeNull());
  expect(screen.queryByRole("status", { name: /tab/ })).toBeNull();
});

// ---- the address bar's suggestions ----

const SERVERS = [
  { port: 5173, url: "http://localhost:5173/", command: "node vite", from: "terminal" as const, project: "web", terminal: "web" },
  { port: 3000, url: "http://localhost:3000/", command: "npm start", from: "crew" as const, project: "api" },
];

test("suggestions: dev servers first, then this project's last page, then recent ones, each once; typing narrows them", () => {
  const all = suggestionsFor({ servers: SERVERS, last: "http://localhost:5173/settings", recent: ["https://example.com/", "http://localhost:5173/", "file:///etc/passwd"] });
  expect(all.map((s) => [s.kind, s.label, s.detail])).toEqual([
    ["server", "localhost:5173", "web · node vite"],
    ["server", "localhost:3000", "api · started by the crew: npm start"],
    ["last", "localhost:5173/settings", "Last page in this project"],
    ["recent", "example.com", undefined],
  ]);
  expect(suggestionsFor({ servers: SERVERS, recent: [], typed: "api" }).map((s) => s.label)).toEqual(["localhost:3000"]);
  expect(suggestionsFor({ servers: [], recent: ["https://example.com/a"], typed: "EXAMPLE" }).map((s) => s.label)).toEqual(["example.com/a"]);
  expect(suggestionsFor({ servers: [], recent: [] })).toEqual([]);
  expect(addressLabel("https://example.com/")).toBe("example.com");
  expect(addressLabel("http://localhost:5173/a/")).toBe("localhost:5173/a/");
});

test("pages you were on are remembered, newest first, eight at most; a project keeps its last", () => {
  for (let i = 0; i < 10; i++) rememberAddress(`http://localhost:${4000 + i}/`, i % 2 ? "p1" : undefined);
  rememberAddress("about:blank", "p1");
  rememberAddress("http://localhost:4002/", undefined);
  const list = suggestionsFor({ servers: [], recent: JSON.parse(localStorage.getItem("camp-browser-recent")!), last: localStorage.getItem("camp-browser-last:p1")! });
  expect(list[0]).toMatchObject({ kind: "last", label: "localhost:4009" });
  expect(list.slice(1).map((s) => s.label)).toEqual(["localhost:4002", "localhost:4008", "localhost:4007", "localhost:4006", "localhost:4005", "localhost:4004", "localhost:4003"]);
});

test("clicking in the address bar asks for the dev servers and lists them; arrows and Enter go to one, Escape closes the list", async () => {
  answers["/api/browser/servers"] = { status: 200, body: { servers: SERVERS } };
  state = { ...state, tabs: [tab("a", { url: "about:blank", title: "" })], front: "a" };
  render(<BrowserPanel onHide={() => {}} project="p1" />);
  await vi.waitFor(() => expect(tabs()).toEqual(["New tab *"]));
  fireEvent.focus(address());
  const options = async () => (await screen.findAllByRole("option")).map((o) => o.textContent);
  expect(await options()).toEqual(["localhost:5173Dev server · web · node vite", "localhost:3000Dev server · api · started by the crew: npm start"]);
  expect(address().getAttribute("aria-expanded")).toBe("true");

  fireEvent.keyDown(address(), { key: "ArrowDown" });
  fireEvent.keyDown(address(), { key: "ArrowDown" });
  expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");
  expect(address().getAttribute("aria-activedescendant")).toBe("browser-suggestions-1");
  fireEvent.keyDown(address(), { key: "Enter" });
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/navigate", body: { tab: "a", url: "http://localhost:3000/" } }));
  expect(screen.queryByRole("listbox")).toBeNull();

  // Typing narrows the list; a click goes there too. Escape closes the list and keeps what you typed.
  fireEvent.change(address(), { target: { value: "5173" } });
  await vi.waitFor(() => expect(screen.getAllByRole("option").map((o) => o.textContent?.slice(0, 14))).toEqual(["localhost:5173"]));
  fireEvent.keyDown(address(), { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(address().value).toBe("5173");
  fireEvent.change(address(), { target: { value: "517" } });
  fireEvent.mouseDown(await screen.findByRole("option")); // (the catalog's list picks on press, before the field loses focus)
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/navigate", body: { tab: "a", url: "http://localhost:5173/" } }));
});

test("a page you were on is suggested next time, as this project's last; a crew member's isn't", async () => {
  state = { ...state, tabs: [tab("a", { url: "http://localhost:8080/docs" }), tab("c", { url: "http://localhost:9090/", crew: { id: "test-pilot", name: "Test Pilot" } })], front: "a" };
  const first = render(<BrowserPanel onHide={() => {}} project="p1" />);
  await vi.waitFor(() => expect(address().value).toBe("http://localhost:8080/docs"));
  send("state", { ...state, front: "c" });
  await vi.waitFor(() => expect(address().value).toBe("http://localhost:9090/"));
  first.unmount();
  state = { ...state, tabs: [tab("b", { url: "about:blank", title: "" })], front: "b" };
  render(<BrowserPanel onHide={() => {}} project="p1" />);
  await vi.waitFor(() => expect(tabs()).toEqual(["New tab *"]));
  fireEvent.focus(address());
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["localhost:8080/docsLast page in this project"]);
});

test("a server that can't be asked just means no dev servers", async () => {
  answers["/api/browser/servers"] = { status: 500, body: { error: "no" } };
  state = { ...state, tabs: [tab("a", { url: "about:blank", title: "" })], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["New tab *"]));
  fireEvent.focus(address());
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

// ---- size and colour scheme ----

test("the size and colour scheme menu shows the tab's own and sends a change for the front tab", async () => {
  state = { ...state, tabs: [tab("a", { emulation: { size: "phone", scheme: "dark" } })], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  const button = await screen.findByRole("button", { name: "Size and colour scheme" });
  await vi.waitFor(() => expect(button.getAttribute("title")).toBe("Size and colour scheme: Phone, dark"));
  fireEvent.click(button);
  const checked = () => screen.getAllByRole("menuitemradio").filter((i) => i.getAttribute("aria-checked") === "true").map((i) => i.textContent);
  expect(checked()).toEqual(["Phone375 × 812", "Dark"]);
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Tablet/ }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/emulate", body: { tab: "a", size: "tablet" } }));
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Default" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/emulate", body: { tab: "a", scheme: "auto" } }));
  expect(emulationLabel({ size: "fit", scheme: "auto" })).toBe("");
  expect(emulationLabel({ size: "tablet", scheme: "auto" })).toBe("Tablet");
});

test("the menu is off with no tab, and while a crew member drives the tab", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  expect((screen.getByRole("button", { name: "Size and colour scheme" }) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  state = { ...state, tabs: [tab("c", { crew: { id: "test-pilot", name: "Test Pilot" } })], front: "c", driver: { kind: "crew", id: "test-pilot", name: "Test Pilot", tab: "c" } };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect((screen.getByRole("button", { name: "Size and colour scheme" }) as HTMLButtonElement).disabled).toBe(true));
});

test("a phone-sized tab is drawn centred, never larger than itself, and a click maps through that", async () => {
  // A 375×812 tab at scale 2 in an 800×600 area: scaled to 600/812, centred across.
  const frame = { width: 750, height: 1624, scale: 2 };
  const fit = 600 / 812, left = (800 - 375 * fit) / 2;
  expect(toViewport({ width: 800, height: 600 }, frame, left + 10 * fit, 20 * fit, true)).toEqual({ x: 10, y: 20 });
  expect(toViewport({ width: 800, height: 600 }, frame, left - 2, 100, true)).toBeNull(); // in the margin beside it
  // In an area bigger than it, it stays its own size, in the middle.
  expect(toViewport({ width: 1000, height: 1000 }, frame, (1000 - 375) / 2 + 5, (1000 - 812) / 2 + 7, true)).toEqual({ x: 5, y: 7 });
  // Fitted to the panel as before: from the top left, scaled either way.
  expect(toViewport({ width: 1000, height: 1000 }, frame, 5, 7)).toEqual({ x: Math.round((5 / (1000 / 812)) * 100) / 100, y: Math.round((7 / (1000 / 812)) * 100) / 100 });

  state = { ...state, tabs: [tab("a", { emulation: { size: "phone", scheme: "auto" } })], front: "a" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("tab=a"));
  send("frame", { tab: "a", data: "AAAA", ...frame });
  const img = await vi.waitFor(() => document.querySelector(".browser-view.fixed .browser-frame") as HTMLImageElement);
  expect(img.style.width).toBe("375px");
  expect(img.style.height).toBe("812px");
});

// ---- bookmarks ----

const mark = (id: string, url: string, title: string): BrowserBookmark => ({ id, url, title, added: "2026-12-02T00:00:00.000Z" });
const star = () => screen.getByRole("button", { name: /Bookmark this page|Remove the bookmark/ });
const bar = () => screen.queryByRole("toolbar", { name: "Bookmarks" });
const marks = () => (bar() ? [...bar()!.querySelectorAll(".browser-mark-open")].map((b) => b.textContent) : []);

test("the star bookmarks the page you're on, filled while it is, and takes it off again; the bar shows up with the first one", async () => {
  state = { ...state, tabs: [tab("t1")], front: "t1" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect((star() as HTMLButtonElement).disabled).toBe(false));
  expect(star().getAttribute("aria-pressed")).toBe("false");
  expect(bar()).toBeNull();
  fireEvent.click(star());
  await vi.waitFor(() => expect(star().getAttribute("aria-label")).toBe("Remove the bookmark"));
  expect(star().getAttribute("aria-pressed")).toBe("true");
  expect(star().className).toContain("on");
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/add", body: { url: "http://localhost:5173/t1", title: "Page t1" } });
  expect(marks()).toEqual(["Page t1"]);
  fireEvent.click(star());
  await vi.waitFor(() => expect(star().getAttribute("aria-pressed")).toBe("false"));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/remove", body: { id: "b1" } });
  expect(bar()).toBeNull();
});

test("the star is off with no tab, and on a page that isn't a web page", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await screen.findByText("No page open");
  expect((star() as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  state = { ...state, tabs: [tab("t1", { url: "about:blank", title: "" })], front: "t1" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["New tab *"]));
  expect((star() as HTMLButtonElement).disabled).toBe(true);
});

test("a bookmark changed in another window shows here when the stream says so", async () => {
  state = { ...state, tabs: [tab("t1")], front: "t1" };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBeGreaterThan(0));
  send("state", { ...state, bookmarks: [mark("b1", "http://localhost:5173/t1", "Mine")] });
  expect(marks()).toEqual(["Mine"]);
  expect(star().getAttribute("aria-pressed")).toBe("true");
});

test("a click on a bookmark goes there in the front tab; ⌘ or Ctrl, or a middle click, opens a new tab", async () => {
  state = { ...state, tabs: [tab("t1")], front: "t1", bookmarks: [mark("b1", "https://example.com/", "Example")] };
  render(<BrowserPanel onHide={() => {}} />);
  const open = await screen.findByRole("button", { name: "Example" });
  fireEvent.click(open);
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/navigate", body: { tab: "t1", url: "https://example.com/" } }));
  fireEvent.click(open, { metaKey: true });
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/open", body: { url: "https://example.com/" } }));
  fireEvent.click(open, { ctrlKey: true });
  await vi.waitFor(() => expect(posts.filter((p) => p.path === "/api/browser/open").length).toBe(2));
  fireEvent(open, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  await vi.waitFor(() => expect(posts.filter((p) => p.path === "/api/browser/open").length).toBe(3));
});

test("with no tab open, a bookmark opens one", async () => {
  state = { ...state, bookmarks: [mark("b1", "https://example.com/", "Example")] };
  render(<BrowserPanel onHide={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Example" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/open", body: { url: "https://example.com/" } }));
});

test("a bookmark's menu renames it, moves it left and right, and removes it; the ends can't move further", async () => {
  state = { ...state, bookmarks: [mark("b1", "https://one.example/", "One"), mark("b2", "https://two.example/", "Two"), mark("b3", "https://three.example/", "Three")] };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(marks()).toEqual(["One", "Two", "Three"]));
  const menuOf = (title: string) => { fireEvent.click(screen.getByRole("button", { name: `More for ${title}` })); return screen.getByRole("menu", { name: title }); };
  const item = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

  menuOf("One");
  expect(item("Move left").disabled).toBe(true);
  fireEvent.click(item("Move right"));
  await vi.waitFor(() => expect(marks()).toEqual(["Two", "One", "Three"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/move", body: { id: "b1", to: 1 } });
  expect(screen.queryByRole("menu")).toBeNull();

  menuOf("Three");
  expect(item("Move right").disabled).toBe(true);
  fireEvent.click(item("Move left"));
  await vi.waitFor(() => expect(marks()).toEqual(["Two", "Three", "One"]));

  menuOf("Two");
  fireEvent.click(item("Rename…"));
  const field = screen.getByRole("textbox", { name: "Bookmark name" });
  fireEvent.change(field, { target: { value: "  Second  " } });
  fireEvent.keyDown(field, { key: "Enter" });
  await vi.waitFor(() => expect(marks()).toEqual(["Second", "Three", "One"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/rename", body: { id: "b2", title: "Second" } });

  // Escape leaves the name as it was, and sends nothing.
  const before = posts.length;
  menuOf("One");
  fireEvent.click(item("Rename…"));
  fireEvent.change(screen.getByRole("textbox", { name: "Bookmark name" }), { target: { value: "Nope" } });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Bookmark name" }), { key: "Escape" });
  expect(marks()).toEqual(["Second", "Three", "One"]);
  expect(posts.length).toBe(before);

  // A right-click opens the same menu.
  fireEvent.contextMenu(screen.getByRole("button", { name: "Three" }));
  fireEvent.click(item("Remove"));
  await vi.waitFor(() => expect(marks()).toEqual(["Second", "One"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/remove", body: { id: "b3" } });

  // So do Shift+F10 and the menu key, from the keyboard; Escape closes it and sends nothing.
  const sent = posts.length;
  fireEvent.keyDown(screen.getByRole("button", { name: "One" }), { key: "F10", shiftKey: true });
  fireEvent.keyDown(within(screen.getByRole("menu", { name: "One" })).getByRole("menuitem", { name: "Remove" }), { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: "Second" }), { key: "ContextMenu" });
  expect(within(screen.getByRole("menu", { name: "Second" })).getByRole("menuitem", { name: "Move left" }).hasAttribute("disabled")).toBe(true);
  expect(posts.length).toBe(sent);
});

test("dragging a bookmark onto another puts it in that one's place", async () => {
  state = { ...state, bookmarks: [mark("b1", "https://one.example/", "One"), mark("b2", "https://two.example/", "Two"), mark("b3", "https://three.example/", "Three")] };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(marks()).toEqual(["One", "Two", "Three"]));
  const chip = (title: string) => screen.getByRole("button", { name: title }).closest(".browser-mark")!;
  fireEvent.dragStart(chip("One"));
  fireEvent.dragOver(chip("Three"));
  expect(chip("Three").className).toContain("after");
  fireEvent.drop(chip("Three"));
  await vi.waitFor(() => expect(marks()).toEqual(["Two", "Three", "One"]));
  expect(posts.at(-1)).toEqual({ path: "/api/browser/bookmarks/move", body: { id: "b1", to: 2 } });
  fireEvent.dragStart(chip("One"));
  fireEvent.dragOver(chip("Two"));
  expect(chip("Two").className).toContain("before");
  fireEvent.drop(chip("Two"));
  await vi.waitFor(() => expect(marks()).toEqual(["One", "Two", "Three"]));
});

test("a bookmark the server can't change shows its error", async () => {
  state = { ...state, bookmarks: [mark("b1", "https://one.example/", "One")] };
  answers["/api/browser/bookmarks/remove"] = { status: 404, body: { error: "That bookmark has gone." } };
  render(<BrowserPanel onHide={() => {}} />);
  fireEvent.contextMenu(await screen.findByRole("button", { name: "One" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
  expect(words(await screen.findByRole("alert"))).toBe("That bookmark has gone.");
});

test("suggestions: bookmarks that match what's typed, by address or name, come after the dev servers; none before typing", () => {
  const bookmarks = [mark("b1", "https://docs.example.com/guide", "Style guide"), mark("b2", "http://localhost:3000/", "API")];
  const servers = [{ port: 3000, url: "http://localhost:3000/", command: "npm run dev", from: "terminal" as const }];
  expect(suggestionsFor({ servers: [], bookmarks, recent: [] })).toEqual([]);
  expect(suggestionsFor({ servers: [], bookmarks, recent: ["https://docs.example.com/other"], typed: "style" }))
    .toEqual([{ url: "https://docs.example.com/guide", label: "docs.example.com/guide", detail: "Bookmark · Style guide", kind: "bookmark" }]);
  expect(suggestionsFor({ servers, bookmarks, recent: ["https://docs.example.com/other"], typed: "docs" }).map((s) => s.kind)).toEqual(["bookmark", "recent"]);
  // A bookmarked dev server is shown once, as the dev server.
  expect(suggestionsFor({ servers, bookmarks, recent: [], typed: "localhost" }).map((s) => s.kind)).toEqual(["server"]);
});

test("typing in the address bar lists matching bookmarks", async () => {
  state = { ...state, tabs: [tab("t1")], front: "t1", bookmarks: [mark("b1", "https://docs.example.com/guide", "Style guide")] };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(tabs()).toEqual(["Page t1 *"]));
  fireEvent.focus(address());
  fireEvent.change(address(), { target: { value: "guide" } });
  const option = await screen.findByRole("option", { name: /docs\.example\.com\/guide/ });
  expect(option.textContent).toContain("Bookmark · Style guide");
  fireEvent.mouseDown(option);
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/navigate", body: { tab: "t1", url: "https://docs.example.com/guide" } }));
});

// ---- the developer tools under the page ----

const line = (text: string, over: Partial<BrowserConsoleLine> = {}): BrowserConsoleLine => ({ tab: "a", level: "log", text, at: 1_700_000_000_000, ...over });
const req = (id: string, over: Partial<BrowserRequest> = {}): BrowserRequest => ({ tab: "a", id, url: `http://localhost:5173/${id}`, method: "GET", type: "Fetch", at: 1_700_000_000_000 + Number(id.replace(/\D/g, "") || 0), done: true, status: 200, size: 1200, ms: 12, ...over });
const devtoolsButton = () => screen.getByRole("button", { name: /^Developer tools/ });
const drawer = () => screen.getByRole("region", { name: "Developer tools" });
const openOn = async (t = "a") => {
  state = { ...state, tabs: [tab("a"), tab("b")], front: t };
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain(`tab=${t}`));
};

test("where the bar is narrow, the … menu closes once something in it is chosen, and the keyboard goes back to its button", async () => {
  await openOn();
  const more = screen.getByRole("button", { name: "Bug reports and developer tools" });
  fireEvent.click(more);
  expect(more.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Developer tools" }));
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(more);
  expect(screen.getByRole("region", { name: "Developer tools" })).toBeTruthy();
});

test("the </> button shows the page's errors while closed, opens the drawer under the page, and is remembered", async () => {
  await openOn();
  expect(screen.queryByRole("region", { name: "Developer tools" })).toBeNull();
  send("console", line("boom", { level: "error", kind: "exception" }));
  send("console", line("again", { level: "error" }));
  send("console", line("fine"));
  send("console", line("from another tab", { tab: "b", level: "error" }));
  await vi.waitFor(() => expect(devtoolsButton().getAttribute("aria-label")).toBe("Developer tools, 2 errors"));
  expect(devtoolsButton().textContent).toBe("2");
  fireEvent.click(devtoolsButton());
  expect(drawer()).toBeTruthy();
  expect(devtoolsButton().getAttribute("aria-pressed")).toBe("true");
  expect(devtoolsButton().getAttribute("aria-label")).toBe("Developer tools");
  expect(localStorage.getItem("camp-browser-devtools")).toBe("1");
  // The console's tab carries the count too; the lines are there, newest last.
  expect(within(drawer()).getByRole("tab", { name: /Console/ }).textContent).toBe("Console2");
  expect(within(drawer()).getByRole("log", { name: "Console" }).textContent).toMatch(/boom.*again.*fine/);
  fireEvent.click(within(drawer()).getByRole("button", { name: "Close the developer tools" }));
  expect(screen.queryByRole("region", { name: "Developer tools" })).toBeNull();
  expect(localStorage.getItem("camp-browser-devtools")).toBe("0");
});

test("the drawer opens as you left it, on the half you left it on, and its edge resizes it", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  localStorage.setItem("camp-browser-devtools-height", "300");
  await openOn();
  expect(within(drawer()).getByRole("tab", { name: /Network/ }).getAttribute("aria-selected")).toBe("true");
  expect(drawer().style.height).toBe("300px");
  const edge = within(drawer()).getByRole("separator", { name: "Resize the developer tools" });
  fireEvent.keyDown(edge, { key: "ArrowUp" });
  expect(drawer().style.height).toBe("324px");
  expect(localStorage.getItem("camp-browser-devtools-height")).toBe("324");
  fireEvent.pointerDown(edge, { button: 0, clientY: 500, pointerId: 1 });
  fireEvent.pointerMove(edge, { clientY: 400, pointerId: 1 });
  fireEvent.pointerUp(edge, { pointerId: 1 });
  expect(drawer().style.height).toBe("424px");
  expect(localStorage.getItem("camp-browser-devtools-height")).toBe("424");
  fireEvent.doubleClick(edge);
  expect(drawer().style.height).toBe("240px");
  fireEvent.click(within(drawer()).getByRole("tab", { name: /Console/ }));
  expect(localStorage.getItem("camp-browser-devtools-tab")).toBe("console");
});

test("the console: repeats fold with a count, an error opens to its stack, levels and text filter, clear empties it", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  await openOn();
  send("console", line("tick", { source: "http://localhost:5173/app.js:4" }));
  send("console", line("tick", { source: "http://localhost:5173/app.js:4" }));
  send("console", line("tick", { source: "http://localhost:5173/app.js:4" }));
  send("console", line("careful", { level: "warn" }));
  send("console", line("Uncaught Error: boom", { level: "error", kind: "exception", stack: "    at go (http://localhost:5173/app.js:9:3)" }));
  const log = () => within(drawer()).getByRole("log", { name: "Console" });
  await vi.waitFor(() => expect(log().querySelectorAll(".devtools-line").length).toBe(3));
  const [tick, warn, err] = [...log().querySelectorAll(".devtools-line")] as HTMLElement[];
  expect(within(tick).getByLabelText("3 times").textContent).toBe("3");
  expect(within(tick).getByTitle("http://localhost:5173/app.js:4").textContent).toBe("app.js:4");
  expect(warn.className).toContain("warn");
  expect(err.className).toContain("error");
  // The stack is out of sight until the error is opened.
  expect(err.textContent).not.toContain("at go");
  fireEvent.click(within(err).getByRole("button", { name: /Uncaught Error: boom/ }));
  expect(err.textContent).toContain("at go (http://localhost:5173/app.js:9:3)");

  fireEvent.click(within(drawer()).getByRole("button", { name: /^Logs/ }));
  expect(log().textContent).not.toContain("tick");
  expect(log().textContent).toContain("3 hidden by the filter");
  fireEvent.click(within(drawer()).getByRole("button", { name: /^Logs/ }));
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the console" }), { target: { value: "CAREFUL" } });
  expect(log().querySelectorAll(".devtools-line").length).toBe(1);
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the console" }), { target: { value: "" } });

  fireEvent.click(within(drawer()).getByRole("button", { name: "Clear the console" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/clear", body: { tab: "a", what: "console" } }));
  send("clear", { tab: "a", what: "console" });
  expect(log().textContent).toContain("Nothing logged yet.");
});

test("the console's prompt runs JS in the page with Enter, goes back through what you ran, and is off while someone else drives", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  await openOn();
  const prompt = () => within(drawer()).getByRole("textbox", { name: "Run JavaScript in the page" }) as HTMLTextAreaElement;
  fireEvent.change(prompt(), { target: { value: "document.title" } });
  fireEvent.keyDown(prompt(), { key: "Enter", shiftKey: true }); // a new line, not a run
  expect(posts.some((p) => p.path === "/api/browser/evaluate")).toBe(false);
  fireEvent.keyDown(prompt(), { key: "Enter" });
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/evaluate", body: { tab: "a", expression: "document.title" } }));
  await vi.waitFor(() => expect(prompt().value).toBe(""));
  fireEvent.keyDown(prompt(), { key: "ArrowUp" });
  expect(prompt().value).toBe("document.title");
  // What it ran and gave come back on the stream, like any line.
  send("console", line("document.title", { kind: "input" }));
  send("console", line('"Page a"', { kind: "result" }));
  await vi.waitFor(() => expect(within(drawer()).getByRole("log", { name: "Console" }).textContent).toContain('"Page a"'));

  answers["/api/browser/evaluate"] = { status: 409, body: { error: "Test Pilot is using this page. Take over to use it yourself." } };
  fireEvent.keyDown(prompt(), { key: "Enter" });
  expect((await within(drawer()).findByRole("alert")).textContent).toMatch(/Take over/);
  send("state", { ...state, driver: { kind: "crew", tab: "a", id: "w", name: "Test Pilot" } });
  await vi.waitFor(() => expect(prompt().disabled).toBe(true));
});

test("the network: rows stream in and change in place, failures stand out, filters, preserve log, clear", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  await openOn();
  const rows = () => [...within(drawer()).getByRole("table", { name: "Requests" }).querySelectorAll("tbody tr")].map((r) => [...r.querySelectorAll("td")].map((td) => td.textContent).join(" | "));
  send("network", req("1", { url: "http://localhost:5173/", type: "Document", nav: true, size: 2000 }));
  send("network", req("2", { url: "http://localhost:5173/api/items?page=2", done: false, status: undefined, size: undefined, ms: undefined }));
  send("network", req("3", { url: "http://localhost:5173/missing.png", type: "Image", status: 404 }));
  send("network", req("4", { url: "http://localhost:9/down.js", type: "Script", status: undefined, error: "net::ERR_CONNECTION_REFUSED" }));
  await vi.waitFor(() => expect(rows().length).toBe(4));
  expect(rows()[1]).toBe("GET | items?page=2 | (pending) | fetch |  | ");
  send("network", req("2", { url: "http://localhost:5173/api/items?page=2", size: 52_000, ms: 1500 }));
  await vi.waitFor(() => expect(rows()[1]).toBe("GET | items?page=2 | 200 | fetch | 52 kB | 1.50 s"));
  const trs = within(drawer()).getByRole("table", { name: "Requests" }).querySelectorAll("tbody tr");
  expect([...trs].map((r) => r.classList.contains("bad"))).toEqual([false, false, true, true]);
  expect(rows()[3]).toContain("(failed)");
  expect(within(drawer()).getByRole("tab", { name: /Network/ }).textContent).toBe("Network4");

  fireEvent.click(within(drawer()).getByRole("button", { name: "Img" }));
  expect(rows()).toEqual(["GET | missing.png | 404 | image | 1.2 kB | 12 ms"]);
  fireEvent.click(within(drawer()).getByRole("button", { name: "All" }));
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the requests" }), { target: { value: "api/" } });
  expect(rows().length).toBe(1);
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the requests" }), { target: { value: "" } });

  // A new page starts the list again, unless the log is kept.
  send("network", req("5", { url: "http://localhost:5173/next", type: "Document", nav: true }));
  await vi.waitFor(() => expect(rows()).toEqual(["GET | next | 200 | document | 1.2 kB | 12 ms"]));
  fireEvent.click(within(drawer()).getByRole("checkbox", { name: "Preserve log" }));
  expect(rows().length).toBe(5);
  expect(localStorage.getItem("camp-browser-devtools-preserve")).toBe("1");

  fireEvent.click(within(drawer()).getByRole("button", { name: "Clear the requests" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/browser/clear", body: { tab: "a", what: "network" } }));
  send("clear", { tab: "a", what: "network" });
  expect(within(drawer()).getByText(/No requests yet/)).toBeTruthy();
});

test("a request's details: headers with cookies and credentials hidden until shown, the body pretty-printed, the timing", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  await openOn();
  const r = req("7", { url: "http://localhost:5173/api/me", mimeType: "application/json", statusText: "OK" });
  answers["/api/browser/request"] = { status: 200, body: {
    ...r, remote: "127.0.0.1:5173", protocol: "http/1.1",
    requestHeaders: { Accept: "application/json", Cookie: "session=s3cret", Authorization: "Bearer t0ken" },
    responseHeaders: { "content-type": "application/json", "set-cookie": "session=n3w" },
    timing: { dns: 1.5, connect: 3, send: 0.4, wait: 20, download: 2 },
  } satisfies BrowserRequestDetails };
  answers["/api/browser/request/body"] = { status: 200, body: { body: '{"name":"Ann","tags":["a"]}', base64: false, cut: false, size: 27, mimeType: "application/json" } };
  send("network", r);
  const row = await within(drawer()).findByText("me");
  fireEvent.click(row);
  const details = await screen.findByRole("region", { name: "Request http://localhost:5173/api/me" });
  await vi.waitFor(() => expect(details.textContent).toContain("127.0.0.1:5173"));
  expect(posts.find((p) => p.path === "/api/browser/request")?.body).toEqual({ tab: "a", id: "7" });
  for (const secret of ["s3cret", "t0ken", "n3w"]) expect(details.textContent).not.toContain(secret);
  expect(details.textContent).toContain("application/json");
  fireEvent.click(within(details).getByRole("button", { name: "Show the cookie header" }));
  expect(details.textContent).toContain("session=s3cret");
  expect(details.textContent).not.toContain("t0ken");
  fireEvent.click(within(details).getByRole("button", { name: "Hide the cookie header" }));
  expect(details.textContent).not.toContain("s3cret");

  fireEvent.click(within(details).getByRole("tab", { name: "Response" }));
  await vi.waitFor(() => expect(details.querySelector("pre")?.textContent).toBe('{\n  "name": "Ann",\n  "tags": [\n    "a"\n  ]\n}'));
  expect(posts.find((p) => p.path === "/api/browser/request/body")?.body).toEqual({ tab: "a", id: "7" });
  fireEvent.click(within(details).getByRole("tab", { name: "Timing" }));
  const phases = within(within(details).getByRole("list", { name: "Where the time went" })).getAllByRole("listitem").map((li) => li.textContent ?? "");
  expect(phases.find((p) => /Waiting \(first byte\)/.test(p))).toContain("20 ms");
  expect(phases.find((p) => /DNS lookup/.test(p))).toContain("1.5 ms");

  // A body Chrome no longer has says so.
  answers["/api/browser/request/body"] = { status: 404, body: { error: "Chrome no longer has this answer's body." } };
  fireEvent.click(within(details).getByRole("tab", { name: "Response" }));
  expect((await within(details).findByRole("status")).textContent).toBe("Chrome no longer has this answer's body.");
  fireEvent.click(within(details).getByRole("button", { name: "Close the details" }));
  expect(screen.queryByRole("region", { name: /^Request / })).toBeNull();
});

test("the drawer follows the front tab: switching starts its lists afresh from the new tab's stream", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  await openOn();
  send("console", line("on a"));
  await vi.waitFor(() => expect(drawer().textContent).toContain("on a"));
  fireEvent.click(screen.getByRole("tab", { name: "Page b" }));
  await vi.waitFor(() => expect(streams.at(-1)?.url).toContain("tab=b"));
  expect(drawer().textContent).not.toContain("on a");
  send("console", line("on b", { tab: "b" }));
  send("console", line("late from a"));
  await vi.waitFor(() => expect(drawer().textContent).toContain("on b"));
  expect(drawer().textContent).not.toContain("late from a");
});

// ---- copying out ----

const clipboard = (write: (text: string) => Promise<void> = async () => {}) => {
  const wrote: string[] = [];
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async (t: string) => { await write(t); wrote.push(t); }) } });
  return wrote;
};
const announced = () => document.querySelector(".browser-announce")!.textContent;

test("Copy page text and Copy selection, from the copy button: the front tab's text on the clipboard, said where you see it and read out", async () => {
  const wrote = clipboard();
  await openOn();
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "Hello, page", length: 11, cut: false } };
  fireEvent.click(screen.getByRole("button", { name: "Copy text from the page" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Copy page text/ }));
  await vi.waitFor(() => expect(wrote).toEqual(["Hello, page"]));
  expect(posts.find((p) => p.path === "/api/browser/text")?.body).toEqual({ tab: "a", what: "page" });
  expect((await screen.findByText("Copied the page's text (11 characters).", { selector: ".pc-banner__body > b" })).closest(".pc-banner")?.getAttribute("role")).toBe("status");
  expect(announced()).toBe("Copied the page's text (11 characters).");

  // A page longer than is copied: what was, and that the rest was cut.
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "x".repeat(200_000), length: 250_000, cut: true } };
  fireEvent.click(screen.getByRole("button", { name: "Copy text from the page" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Copy page text/ }));
  await screen.findByText("Copied the first 200,000 of 250,000 characters of the page's text: the rest was cut.", { selector: ".pc-banner__body > b" });

  // Nothing selected: nothing copied, and said why.
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "selection", text: "", length: 0, cut: false } };
  fireEvent.click(screen.getByRole("button", { name: "Copy text from the page" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Copy selection/ }));
  await screen.findByText(/Nothing is selected on the page/, { selector: ".pc-banner__body > b" });
  expect(posts.filter((p) => p.path === "/api/browser/text").at(-1)?.body).toEqual({ tab: "a", what: "selection" });
  expect(wrote.length).toBe(2);
});

test("Ctrl+C in the page copies its selection and Ctrl+Shift+C its text, neither sent to the page; Ctrl+Shift+C works from the toolbar too", async () => {
  const wrote = clipboard();
  await openOn();
  send("frame", { tab: "a", data: "AAAA", width: 800, height: 600, scale: 1 });
  const keys = screen.getByRole("textbox", { name: "Type into the page" });
  posts.length = 0;
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "selection", text: "picked words", length: 12, cut: false } };
  fireEvent.keyDown(keys, { key: "c", code: "KeyC", ctrlKey: true });
  fireEvent.keyUp(keys, { key: "c", code: "KeyC", ctrlKey: true });
  await vi.waitFor(() => expect(wrote).toEqual(["picked words"]));
  expect(posts.find((p) => p.path === "/api/browser/text")?.body).toEqual({ tab: "a", what: "selection" });
  await screen.findByText("Copied the selection (12 characters).", { selector: ".pc-banner__body > b" });

  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "all of it", length: 9, cut: false } };
  fireEvent.keyDown(keys, { key: "C", code: "KeyC", ctrlKey: true, shiftKey: true });
  await vi.waitFor(() => expect(wrote).toEqual(["picked words", "all of it"]));
  expect(posts.some((p) => p.path === "/api/browser/input" && p.body.input.kind === "key" && /c/i.test(p.body.input.key))).toBe(false);

  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "again", length: 5, cut: false } };
  fireEvent.keyDown(screen.getByRole("button", { name: "Reload" }), { key: "C", code: "KeyC", ctrlKey: true, shiftKey: true });
  await vi.waitFor(() => expect(wrote.at(-1)).toBe("again"));
  // (In the address bar it's the field's own.)
  fireEvent.keyDown(address(), { key: "C", code: "KeyC", ctrlKey: true, shiftKey: true });
  expect(posts.filter((p) => p.path === "/api/browser/text").length).toBe(3);
});

test("a clipboard that says no: nothing is said to be copied, and why it wasn't is", async () => {
  clipboard(async () => { throw new DOMException("Document is not focused.", "NotAllowedError"); });
  await openOn();
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "Hello", length: 5, cut: false } };
  fireEvent.click(screen.getByRole("button", { name: "Copy text from the page" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Copy page text/ }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/The clipboard was refused, so nothing was copied/);
  expect(screen.queryByText(/^Copied/)).toBeNull();
});

const detailsOf = (r: BrowserRequest, over: Partial<BrowserRequestDetails> = {}): BrowserRequestDetails => ({
  ...r, requestHeaders: { accept: "application/json", Cookie: "session=s3cret", Authorization: "Bearer t0ken", ":authority": "localhost:5173" },
  responseHeaders: { "content-type": "application/json", "set-cookie": "session=n3w" }, ...over,
});

test("Copy as cURL on a request: with its cookies and sign-in headers, said so; or without them", async () => {
  const wrote = clipboard();
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  await openOn();
  const r = req("7", { url: "http://localhost:5173/api/me", method: "POST" });
  answers["/api/browser/request"] = { status: 200, body: detailsOf(r, { postData: `{"name":"O'Brien"}` }) };
  send("network", r);
  fireEvent.click(await within(drawer()).findByText("me"));
  const details = await screen.findByRole("region", { name: "Request http://localhost:5173/api/me" });
  const copyWith = within(details).getByRole("button", { name: "Copy as cURL" });
  await vi.waitFor(() => expect((copyWith as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(copyWith);
  await vi.waitFor(() => expect(wrote.length).toBe(1));
  expect(wrote[0]).toBe([
    "curl 'http://localhost:5173/api/me'", "-H 'accept: application/json'", "-H 'Cookie: session=s3cret'", "-H 'Authorization: Bearer t0ken'",
    `--data-raw '{"name":"O'\\''Brien"}'`,
  ].join(" \\\n  "));
  expect(words(within(drawer()).getByRole("status"))).toBe("Copied, with what signs this request in (cookies, sign-in headers, keys or tokens).");

  fireEvent.click(within(details).getByRole("button", { name: "Copy as cURL (without cookies)" }));
  await vi.waitFor(() => expect(wrote.length).toBe(2));
  expect(wrote[1]).not.toMatch(/s3cret|t0ken|cookie|authorization/i);
  expect(words(within(drawer()).getByRole("status"))).toBe("Copied as cURL, without cookies, sign-in headers and values that look like keys or tokens. Its body may still hold personal data.");

  // A clipboard that says no, said there.
  clipboard(async () => { throw new Error("no"); });
  fireEvent.click(copyWith);
  await vi.waitFor(() => expect(within(drawer()).getByRole("status").textContent).toMatch(/The clipboard was refused/));
  expect(within(drawer()).getByRole("status").querySelector(".pc-banner")?.getAttribute("data-tone")).toBe("bad");
});

test("Save HAR: the requests listed (the filter applies), as a HAR file named for the page's host and the day, month first; or without cookies and sign-in headers", async () => {
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  const saved: { name: string; blob: Blob }[] = [];
  let blob: Blob | undefined;
  const createObjectURL = vi.fn((b: Blob) => { blob = b; return "blob:har"; });
  Object.assign(URL, { createObjectURL, revokeObjectURL: () => {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push({ name: this.download, blob: blob! }); });
  await openOn();
  const doc = req("1", { url: "http://localhost:5173/", type: "Document", nav: true });
  const api = req("2", { url: "http://localhost:5173/api/items" });
  const img = req("3", { url: "http://localhost:5173/logo.png", type: "Image" });
  for (const r of [doc, api, img]) send("network", r);
  await within(drawer()).findByText("logo.png");
  answers["/api/browser/requests"] = { status: 200, body: { requests: [detailsOf(doc), detailsOf(api)] } };
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the requests" }), { target: { value: "localhost:5173/" } });
  fireEvent.click(within(drawer()).getByRole("button", { name: "Img" }));
  fireEvent.click(within(drawer()).getByRole("button", { name: "All" }));
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the requests" }), { target: { value: "5173/" } });
  fireEvent.click(within(drawer()).getByRole("button", { name: "Save HAR" }));
  await vi.waitFor(() => expect(saved.length).toBe(1));
  expect(posts.find((p) => p.path === "/api/browser/requests")?.body).toEqual({ tab: "a", ids: ["1", "2", "3"] });
  const now = new Date(), two = (n: number) => String(n).padStart(2, "0");
  expect(saved[0].name).toBe(`localhost-5173-${two(now.getMonth() + 1)}-${two(now.getDate())}-${now.getFullYear()}.har`);
  const har = JSON.parse(await saved[0].blob.text());
  expect(har.log.version).toBe("1.2");
  expect(har.log.entries.map((e: { request: { url: string } }) => e.request.url)).toEqual(["http://localhost:5173/", "http://localhost:5173/api/items"]);
  expect(JSON.stringify(har)).toContain("s3cret");
  expect(words(within(drawer()).getByRole("status"))).toMatch(/^Saved 2 requests as localhost-5173-.*\.har, with what signs them in \(cookies, sign-in headers, keys or tokens\)\. \(1 no longer kept\.\)$/);

  // The filter narrows what's saved; without cookies and sign-in headers leaves them out.
  fireEvent.change(within(drawer()).getByRole("searchbox", { name: "Filter the requests" }), { target: { value: "api/" } });
  answers["/api/browser/requests"] = { status: 200, body: { requests: [detailsOf(api)] } };
  fireEvent.click(within(drawer()).getByRole("button", { name: "Save HAR without cookies, sign-in headers, keys or tokens" }));
  await vi.waitFor(() => expect(saved.length).toBe(2));
  expect(posts.filter((p) => p.path === "/api/browser/requests").at(-1)?.body).toEqual({ tab: "a", ids: ["2"] });
  expect(await saved[1].blob.text()).not.toMatch(/s3cret|t0ken|n3w/);
  click.mockRestore();
});

test("what wasn't copied is said: text inside frames; and a request with only an API key is still said to carry what signs it in", async () => {
  const wrote = clipboard();
  localStorage.setItem("camp-browser-devtools", "1");
  localStorage.setItem("camp-browser-devtools-tab", "network");
  await openOn();
  answers["/api/browser/text"] = { status: 200, body: { tab: "a", what: "page", text: "Outer", length: 5, cut: false, framesLeftOut: 2 } };
  fireEvent.click(screen.getByRole("button", { name: "Copy text from the page" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Copy page text/ }));
  await screen.findByText("Copied the page's text (5 characters). Text inside 2 frames on the page is left out: select it and copy the selection.", { selector: ".pc-banner__body > b" });

  const r = req("8", { url: "http://localhost:5173/api/keyed" });
  answers["/api/browser/request"] = { status: 200, body: { ...r, requestHeaders: { "X-Api-Key": "K1" } } satisfies BrowserRequestDetails };
  send("network", r);
  fireEvent.click(await within(drawer()).findByText("keyed"));
  const details = await screen.findByRole("region", { name: "Request http://localhost:5173/api/keyed" });
  const copyWith = within(details).getByRole("button", { name: "Copy as cURL" }) as HTMLButtonElement;
  await vi.waitFor(() => expect(copyWith.disabled).toBe(false));
  fireEvent.click(copyWith);
  await vi.waitFor(() => expect(wrote.at(-1)).toContain("X-Api-Key: K1"));
  expect(words(within(drawer()).getByRole("status"))).toBe("Copied, with what signs this request in (cookies, sign-in headers, keys or tokens).");
  fireEvent.click(within(details).getByRole("button", { name: "Copy as cURL (without cookies)" }));
  await vi.waitFor(() => expect(wrote.at(-1)).toContain("X-Api-Key: [masked]"));
});
