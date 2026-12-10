import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CREW_BROWSING, hear, OPEN_BROWSER, type Ask } from "../services/bus.service.ts";
import type { FeedNode } from "./reducer.ts";

const browser = vi.hoisted(() => ({ frontTab: vi.fn(), takeOver: vi.fn() }));
vi.mock("../services/browser.service.ts", () => browser);
const { BrowsingRow, browsingOf, THUMB_EVERY_MS } = await import("./BrowsingRow.tsx");

// The thumb route's answers: a picture, or the status it gives when the tab has closed.
let status = 200;
const asked: string[] = [];
let made = 0;
const revoked: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  status = 200; asked.length = 0; made = 0; revoked.length = 0;
  browser.frontTab.mockReset().mockResolvedValue({});
  browser.takeOver.mockReset().mockResolvedValue({});
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); return { status, ok: status === 200, blob: async () => new Blob(["jpeg"]) }; }));
  URL.createObjectURL = () => `blob:shot-${++made}`;
  URL.revokeObjectURL = (u: string) => { revoked.push(u); };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tool = (id: string, name: string, tab?: string): FeedNode => ({ kind: "tool", id, who: "Test Pilot", tool: name, input: "", ...(tab ? { tab } : {}) });

test("a stretch of steps is on a tab when its latest call is one of the browser's and says which", () => {
  expect(browsingOf([tool("t1", "read_file"), tool("t2", "browser_read", "T1")])).toEqual({ tab: "T1", who: "Test Pilot" });
  expect(browsingOf([tool("t1", "browser_open", "T1"), tool("t2", "mcp__camp__browser_click", "T2")])).toEqual({ tab: "T2", who: "Test Pilot" });
  expect(browsingOf([tool("t1", "browser_read", "T1"), tool("t2", "read_file")])).toBeNull(); // they've moved on
  expect(browsingOf([tool("t1", "browser_open")])).toBeNull(); // no tab yet
  expect(browsingOf([])).toBeNull();
});

test("while the step is going, the picture is asked for every two seconds, and at once when they open a page", async () => {
  render(<BrowsingRow tab="T1" who="Test Pilot" running />);
  expect(screen.getByText(/is on a page in the browser/)).toBeTruthy();
  await settle();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("/api/browser/thumb?tab=T1");
  expect((screen.getByRole("img", { name: "Test Pilot's page" }) as HTMLImageElement).src).toBe("blob:shot-1");
  await later(THUMB_EVERY_MS);
  expect(asked).toHaveLength(2);
  expect((screen.getByRole("img") as HTMLImageElement).src).toBe("blob:shot-2");
  expect(revoked).toEqual(["blob:shot-1"]);
  act(() => { window.dispatchEvent(new Event(CREW_BROWSING)); });
  await settle();
  expect(asked).toHaveLength(3);
});

test("once the step ends the last picture stays, stilled: nothing more is asked for, and there's nothing to take over", async () => {
  const { rerender } = render(<BrowsingRow tab="T1" who="Test Pilot" running />);
  await settle();
  rerender(<BrowsingRow tab="T1" who="Test Pilot" running={false} />);
  await later(THUMB_EVERY_MS * 3);
  expect(asked).toHaveLength(1);
  expect((screen.getByRole("img") as HTMLImageElement).src).toBe("blob:shot-1");
  expect(screen.getByText(/was on this page when the step ended/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open the browser" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
});

test("a step that ended before the page saw it has no picture, so no row, and asks for none", async () => {
  const { container } = render(<BrowsingRow tab="T1" who="Test Pilot" running={false} />);
  await later(THUMB_EVERY_MS);
  expect(container.innerHTML).toBe("");
  expect(asked).toHaveLength(0);
});

test("off screen, no picture is asked for; scrolled back to, they are again", async () => {
  let tell: (entries: { isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal("IntersectionObserver", class { constructor(fn: typeof tell) { tell = fn; } observe() {} disconnect() {} });
  render(<BrowsingRow tab="T1" who="Test Pilot" running />);
  await later(THUMB_EVERY_MS * 2);
  expect(asked).toHaveLength(0);
  act(() => tell([{ isIntersecting: true }]));
  await settle();
  expect(asked).toHaveLength(1);
  act(() => tell([{ isIntersecting: false }]));
  await later(THUMB_EVERY_MS * 2);
  expect(asked).toHaveLength(1);
});

test("a tab that has closed: the asking stops; with no picture there is no row, with one it stays and says so", async () => {
  status = 404;
  const none = render(<BrowsingRow tab="T1" who="Test Pilot" running />);
  await settle();
  await later(THUMB_EVERY_MS * 2);
  expect(asked).toHaveLength(1);
  expect(none.container.innerHTML).toBe("");
  none.unmount();

  status = 200; asked.length = 0;
  render(<BrowsingRow tab="T2" who="Test Pilot" running />);
  await settle();
  status = 404;
  for (let i = 0; i < 3; i++) await later(THUMB_EVERY_MS);
  expect(asked).toHaveLength(2);
  expect(screen.getByText(/tab has closed/)).toBeTruthy();
  expect(screen.getByRole("img")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
  // Opening the browser still works: it just doesn't ask for a tab that isn't there.
  fireEvent.click(screen.getByRole("button", { name: "Open the browser" }));
  expect(browser.frontTab).not.toHaveBeenCalled();
});

test("\"Open the browser\" asks for the browser and puts their tab in front; \"Take over\" takes the page first", async () => {
  const opened = vi.fn();
  window.addEventListener(OPEN_BROWSER, opened);
  render(<BrowsingRow tab="T1" who="Test Pilot" running />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Open the browser" }));
  expect(opened).toHaveBeenCalledTimes(1);
  expect(browser.frontTab).toHaveBeenCalledWith("T1");
  expect(browser.takeOver).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Take over" }));
  await settle();
  expect(browser.takeOver).toHaveBeenCalledWith("T1");
  expect(opened).toHaveBeenCalledTimes(2);
  expect(browser.frontTab).toHaveBeenCalledTimes(2);

  // Refused (they've finished, say): said by the message box, and nothing opens.
  const told: Ask[] = [];
  const stop = hear((a) => told.push(a));
  browser.takeOver.mockRejectedValueOnce(new Error("Nobody is using the page."));
  fireEvent.click(screen.getByRole("button", { name: "Take over" }));
  await settle();
  expect(told).toEqual([{ do: "tell", text: "Nobody is using the page.", error: true }]);
  expect(opened).toHaveBeenCalledTimes(2);
  stop();
  window.removeEventListener(OPEN_BROWSER, opened);
});
