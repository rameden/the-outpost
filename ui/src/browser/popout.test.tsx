// The browser moving to a window of its own and back: what the outpost's page and the window tell
// each other (popout.ts), and what the page draws meanwhile (usePanels, the header's button).
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { BrowserScreenshot } from "../../../src/shared/browser.ts";
import { usePanels } from "../app/hooks/usePanels.ts";
import { OPEN_BROWSER } from "../services/bus.service.ts";
import { ARRIVE_MS, ASK_MS, ATTACH_MS, CHANNEL, LEAVE_MS, MISSED, OUT_KEY, useBrowserShots, useBrowserWindow, type Told } from "./popout.ts";

// Every page on one origin, in one test: what one posts, the others on that name hear at once.
class Channel {
  static open = new Set<Channel>();
  onmessage: ((ev: MessageEvent) => void) | null = null;
  constructor(readonly name: string) { Channel.open.add(this); }
  postMessage(data: unknown) { for (const c of [...Channel.open]) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent); }
  close() { Channel.open.delete(this); }
}
// A page of the test's own on the channel: it hears what's said and can say anything.
function listener() {
  const heard: Told[] = [];
  const c = new Channel(CHANNEL);
  c.onmessage = (ev) => { heard.push(ev.data as Told); };
  return { heard, tell: (told: Told) => act(() => c.postMessage(told)), close: () => c.close() };
}
// The window's own page, as BrowserWindow.tsx runs it. crash: it dies where it stands, off the
// channel with no goodbye (unmounting would say one).
function theWindow() {
  const before = new Set(Channel.open);
  const page = renderHook(() => useBrowserWindow());
  const own = [...Channel.open].filter((c) => !before.has(c));
  return { ...page, crash: () => own.forEach((c) => Channel.open.delete(c)) };
}
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const SHOT: BrowserScreenshot = { path: "camp/uploads/b1/page.png", name: "page.png", size: 10, batch: "b1", image: true, width: 800, height: 600, full: false, cut: false };

let opened: { closed: boolean; focus: ReturnType<typeof vi.fn> } | null;
beforeEach(() => {
  localStorage.clear();
  Channel.open.clear();
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel", Channel);
  opened = null;
  vi.spyOn(window, "open").mockImplementation(() => (opened = { closed: false, focus: vi.fn() }) as unknown as Window);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// The outpost's page with the browser on its stage.
function staged() {
  localStorage.setItem("camp-browser-open", "1");
  const page = renderHook(() => usePanels(false));
  expect(page.result.current.browserOpen).toBe(true);
  return page;
}

test("moving it out opens /browser in a window and closes the stage; the switch is left as it was", () => {
  const { result } = staged();
  act(() => result.current.popOutBrowser());
  expect(window.open).toHaveBeenCalledWith(`${location.origin}/browser`, "camp-browser", expect.stringContaining("popup"));
  expect(result.current.browserOut).toBe(true);
  expect(result.current.browserOpen).toBe(false);
  expect(result.current.drawnAs("files")).toBe(result.current.stateOf("files")); // the layout is its own again
  expect(localStorage.getItem("camp-browser-open")).toBe("1");
  expect(localStorage.getItem(OUT_KEY)).toBe("1");
});

test("a browser that won't open a window keeps the stage", () => {
  vi.mocked(window.open).mockReturnValue(null);
  const { result } = staged();
  act(() => result.current.popOutBrowser());
  expect(result.current.browserOut).toBe(false);
  expect(result.current.browserOpen).toBe(true);
});

test("while it's out, every way to the browser brings the window forward and none opens the stage", () => {
  const { result } = staged();
  const win = listener();
  act(() => result.current.popOutBrowser());
  win.tell({ type: "here" });
  win.heard.length = 0;

  act(() => result.current.toggleBrowser()); // /browser, View → Browser, the header's button
  expect(opened!.focus).toHaveBeenCalledTimes(1);
  expect(win.heard).toEqual([{ type: "front" }]);
  act(() => { window.dispatchEvent(new Event(OPEN_BROWSER)); }); // "Open the browser" and "Take over" in the conversation
  expect(opened!.focus).toHaveBeenCalledTimes(2);
  act(() => result.current.showBrowser(false)); // nothing to close here
  expect(result.current.browserOut).toBe(true);
  expect(result.current.browserOpen).toBe(false);
  expect(localStorage.getItem("camp-browser-open")).toBe("1");
});

test("closing the window gives the stage back", () => {
  const { result } = staged();
  const win = listener();
  act(() => result.current.popOutBrowser());
  win.tell({ type: "here" });
  win.tell({ type: "gone" });
  expect(result.current.browserOpen).toBe(false); // it may only be loading again
  wait(LEAVE_MS);
  expect(result.current.browserOut).toBe(false);
  expect(result.current.browserOpen).toBe(true);
  expect(localStorage.getItem(OUT_KEY)).toBeNull();
});

test("the window loading again keeps it out: the stage doesn't flash open", () => {
  const { result } = staged();
  const win = listener();
  act(() => result.current.popOutBrowser());
  win.tell({ type: "here" });
  win.tell({ type: "gone" });
  wait(LEAVE_MS / 2);
  win.tell({ type: "here" });
  wait(LEAVE_MS);
  expect(result.current.browserOut).toBe(true);
  expect(result.current.browserOpen).toBe(false);
});

test("the outpost's page loading again finds the window that's still open, without drawing the stage", () => {
  theWindow();
  localStorage.setItem(OUT_KEY, "1"); // kept from before the reload
  localStorage.setItem("camp-browser-open", "1");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.browserOpen).toBe(false);
  wait(ARRIVE_MS + ASK_MS * (MISSED + 2));
  expect(result.current.browserOut).toBe(true);
  expect(result.current.browserOpen).toBe(false);
});

test("a page that didn't know of the window learns of it as it loads", () => {
  theWindow(); // opened by hand, at its address
  localStorage.setItem("camp-browser-open", "1");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.browserOut).toBe(true);
  expect(result.current.browserOpen).toBe(false);
});

test("a note of a window that's no longer there doesn't leave the page stuck", () => {
  localStorage.setItem(OUT_KEY, "1"); // the window went while this page was away
  localStorage.setItem("camp-browser-open", "1");
  const { result } = renderHook(() => usePanels(false));
  expect(result.current.browserOut).toBe(true);
  wait(ARRIVE_MS);
  expect(result.current.browserOut).toBe(false);
  expect(result.current.browserOpen).toBe(true);
  expect(localStorage.getItem(OUT_KEY)).toBeNull();
});

test("a window that goes without a goodbye is taken as gone once it stops answering", () => {
  const { result } = staged();
  const win = theWindow();
  act(() => result.current.popOutBrowser());
  wait(ASK_MS * 3); // it answers each time it's asked
  expect(result.current.browserOut).toBe(true);
  win.crash();
  wait(ASK_MS * (MISSED + 1));
  expect(result.current.browserOut).toBe(false);
  expect(result.current.browserOpen).toBe(true);
});

test("a window closed without a goodbye is noticed at the next press of the button", () => {
  const { result } = staged();
  act(() => result.current.popOutBrowser());
  opened!.closed = true;
  act(() => result.current.toggleBrowser());
  expect(result.current.browserOut).toBe(false);
  expect(result.current.browserOpen).toBe(true); // the stage is back, not closed by the press
});

test("the window says it's gone as it closes, and answers nothing after", () => {
  theWindow();
  const page = listener();
  page.tell({ type: "who" });
  expect(page.heard).toEqual([{ type: "here" }]);
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  page.tell({ type: "who" });
  expect(page.heard).toEqual([{ type: "here" }, { type: "gone" }]);
});

test("asked to come forward, the window takes the focus", () => {
  const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
  theWindow();
  listener().tell({ type: "front" });
  expect(focus).toHaveBeenCalled();
});

test("the window's camera hands its picture to the outpost's message box", async () => {
  const taken: BrowserScreenshot[] = [];
  renderHook(() => useBrowserShots((shot) => { taken.push(shot); return true; }));
  const win = theWindow();
  await act(() => win.result.current.attach(SHOT));
  expect(taken).toEqual([SHOT]);
});

test("with no message box to take it, the camera says so", async () => {
  const win = theWindow();
  const page = renderHook(() => useBrowserShots(() => false)); // a page of the outpost's with no message box
  await expect(win.result.current.attach(SHOT)).rejects.toThrow(/no message box open/);
  page.unmount(); // and with the outpost's page closed
  const alone = win.result.current.attach(SHOT);
  const said = expect(alone).rejects.toThrow(/isn't open in another window/);
  wait(ATTACH_MS);
  await said;
});

test("the ··· menu's browser row says where the browser is", async () => {
  const { Header } = await import("../components/Header.tsx");
  const { createFeedStore } = await import("../feed/store.ts");
  const onBrowser = vi.fn();
  render(<Header S={null} store={createFeedStore()} conn="live" refresh={() => {}} browser={false} browserOut onBrowser={onBrowser} />);
  act(() => screen.getByRole("button", { name: "More" }).click());
  const row = screen.getByRole("menuitemcheckbox", { name: "Browser: in its own window" });
  expect(row.textContent).toContain("Bring its window forward");
  expect(row.getAttribute("aria-checked")).toBe("true");
  act(() => row.click());
  expect(onBrowser).toHaveBeenCalled();
});
