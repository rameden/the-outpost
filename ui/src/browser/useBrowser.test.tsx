// The browser's stream as the panel keeps it: a stream that opens again (and is sent the tab's
// console from the start again) doesn't show any line twice, a cut stream says it's reconnecting
// and is opened again if the browser gives up on it, and a picture arriving draws the page again
// and nothing else.
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BrowserConsoleLine, BrowserState } from "../../../src/shared/browser.ts";
import { BrowserPanel } from "./BrowserPanel.tsx";
import { useBrowser } from "./useBrowser.ts";

// The bookmarks bar stands for the panel's chrome (the tab strip, the toolbar): it counts how often it's drawn.
const drawn = vi.hoisted(() => ({ bookmarks: 0 }));
vi.mock("./BookmarksBar.tsx", () => ({ BookmarksBar: () => { drawn.bookmarks++; return null; } }));

type Stream = { url: string; listeners: Record<string, (m: { data: string }) => void>; closed: boolean; readyState: number; onopen: (() => void) | null; onerror: (() => void) | null };
const streams: Stream[] = [];
let state: BrowserState;
const stream = () => streams.at(-1)!;
const send = (name: string, data: unknown) => act(() => stream().listeners[name]({ data: JSON.stringify(data) }));
const open = () => act(() => { stream().readyState = 1; stream().onopen?.(); });
const cut = (gaveUp = false) => act(() => { stream().readyState = gaveUp ? 2 : 0; stream().onerror?.(); });
const line = (text: string): BrowserConsoleLine => ({ tab: "a", level: "log", text, at: 1 });
const batch = () => act(() => new Promise((r) => setTimeout(r, 80)));

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // (the empty screen's sky: jsdom draws nothing)
  streams.length = 0;
  drawn.bookmarks = 0;
  state = { available: true, running: true, tabs: [{ id: "a", url: "http://localhost:5173/", title: "A", loading: false, canGoBack: false, canGoForward: false }], front: "a", driver: { kind: "you" }, bookmarks: [] };
  vi.stubGlobal("EventSource", class {
    me: Stream;
    constructor(url: string) { this.me = { url, listeners: {}, closed: false, readyState: 0, onopen: null, onerror: null }; streams.push(this.me); }
    get readyState() { return this.me.readyState; }
    set onopen(fn: () => void) { this.me.onopen = fn; }
    set onerror(fn: () => void) { this.me.onerror = fn; }
    addEventListener(name: string, fn: (m: { data: string }) => void) { this.me.listeners[name] = fn; }
    close() { this.me.closed = true; }
  });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(path === "/api/browser" ? state : { ok: true }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("a stream that opens again is sent the console from the start, and no line shows twice", async () => {
  const { result } = renderHook(() => useBrowser(true));
  await vi.waitFor(() => expect(streams.length).toBe(1));
  open();
  send("console", line("one"));
  send("console", line("two"));
  await batch();
  expect(result.current.console.map((l) => l.text)).toEqual(["one", "two"]);
  const keys = result.current.console.map((l) => l.seq);

  // A blip: the browser opens the same stream again, and the server sends what it has so far, and then more.
  cut();
  expect(result.current.dropped).toBe(true);
  open();
  send("console", line("one"));
  send("console", line("two"));
  send("console", line("three"));
  await batch();
  expect(result.current.dropped).toBe(false);
  expect(result.current.console.map((l) => l.text)).toEqual(["one", "two", "three"]);
  // Each line as it came has a number of its own, never one used before.
  const now = result.current.console.map((l) => l.seq);
  expect(new Set([...keys, ...now]).size).toBe(keys.length + now.length);

  // A line after that is added as usual.
  send("console", line("four"));
  await batch();
  expect(result.current.console.map((l) => l.text)).toEqual(["one", "two", "three", "four"]);
});

test("a stream the browser gave up on is opened again after a while", async () => {
  renderHook(() => useBrowser(true));
  await vi.waitFor(() => expect(streams.length).toBe(1));
  vi.useFakeTimers();
  cut(true);
  expect(streams.length).toBe(1);
  await act(async () => { vi.advanceTimersByTime(3000); });
  expect(streams.length).toBe(2);
  expect(streams[0].closed).toBe(true);
});

test("the page says it's reconnecting while the stream is down", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBe(1));
  open();
  expect(screen.queryByText("Reconnecting…")).toBeNull();
  cut();
  expect(screen.getByText("Reconnecting…")).toBeTruthy();
  open();
  expect(screen.queryByText("Reconnecting…")).toBeNull();
});

test("a picture arriving draws the page again, not the toolbar", async () => {
  render(<BrowserPanel onHide={() => {}} />);
  await vi.waitFor(() => expect(streams.length).toBe(1));
  open();
  send("frame", { tab: "a", data: "AAAA", width: 800, height: 600, scale: 1 });
  const img = () => screen.getByRole("application").querySelector("img")?.getAttribute("src");
  expect(img()).toBe("data:image/jpeg;base64,AAAA");
  const before = drawn.bookmarks;
  for (const data of ["BBBB", "CCCC", "DDDD"]) send("frame", { tab: "a", data, width: 800, height: 600, scale: 1 });
  expect(img()).toBe("data:image/jpeg;base64,DDDD");
  expect(drawn.bookmarks).toBe(before);
});
