// Telling a page left open across a rebuild: the camp's build against the page's own, and what a view
// whose file can't be fetched says about it (never a reload by itself).
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { lazyView, mendStyles, noteServerBuild, page, pageBuild, resetNewVersion } from "./build.service.ts";

beforeEach(() => { localStorage.clear(); resetNewVersion(); });
afterEach(async () => { (await import("@testing-library/react")).cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.head.innerHTML = ""; });

test("the page's own build is the hash in its main script's name; none in the dev server", () => {
  expect(pageBuild()).toBeNull();
  document.head.innerHTML = '<script type="module" src="/assets/index-OLD123.js"></script>';
  expect(pageBuild()).toBe("OLD123");
});

test("a different build from the camp's is a new version; the same, or no way to tell, is not", async () => {
  const { useNewVersion } = await import("./build.service.ts");
  const { renderHook, act } = await import("@testing-library/react");
  const seen = renderHook(() => useNewVersion());
  expect(seen.result.current).toBe(false);
  act(() => noteServerBuild("NEW456", "OLD123"));
  expect(seen.result.current).toBe(true);
  act(() => noteServerBuild("OLD123", "OLD123"));
  expect(seen.result.current).toBe(false);
  act(() => noteServerBuild("NEW456", null)); // the dev server: no build of its own to compare
  expect(seen.result.current).toBe(false);
  act(() => noteServerBuild(undefined, "OLD123")); // an older camp that doesn't say
  expect(seen.result.current).toBe(false);
});

const GONE = () => new TypeError("Failed to fetch dynamically imported module");
// The camp as a view that couldn't be fetched finds it: the build its page names now, or not there at all.
// Returns the error reports the page sent.
function campServes(build: string | null) {
  const reports: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/client-error") { reports.push(String(init?.body)); return new Response(null, { status: 204 }); }
    if (build === null) throw new TypeError("Failed to fetch");
    return new Response(`<script type="module" src="/assets/index-${build}.js"></script>`);
  }));
  document.head.innerHTML = '<script type="module" src="/assets/index-OLD123.js"></script>';
  vi.spyOn(console, "error").mockImplementation(() => {});
  return reports;
}
// A view that can't be fetched until the camp has it, and a page round it.
async function openView(load: () => Promise<{ default: () => ReactElement }>, Boundary: (p: { children: ReactElement }) => ReactElement) {
  const { render } = await import("@testing-library/react");
  const View = lazyView(load);
  return { View, ...render(<Boundary><View /></Boundary>) };
}

test("a view whose file went with an update says so, and offers a reload: nothing reloads by itself", async () => {
  const { fireEvent, screen } = await import("@testing-library/react");
  const { ZoneBoundary } = await import("../components/ErrorBoundary.tsx");
  const reports = campServes("NEW456");
  const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
  const { Suspense } = await import("react");
  await openView(() => Promise.reject(GONE()), ({ children }) => <ZoneBoundary name="Settings"><Suspense fallback="waiting">{children}</Suspense></ZoneBoundary>);
  expect((await screen.findByRole("alert")).textContent).toMatch(/Settings couldn't be shown.*has been updated since this page was opened/);
  expect(reload).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(); // the old file won't come back
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(reports).toEqual([]); // an update isn't a fault to report
});

test("with the camp down it can only be tried again, since a reload would lose the page; trying again fetches it again", async () => {
  const { fireEvent, screen } = await import("@testing-library/react");
  const { OverlayBoundary } = await import("../components/ErrorBoundary.tsx");
  const reports = campServes(null);
  let up = false;
  const load = vi.fn(async () => { if (!up) throw GONE(); return { default: () => <h2>The file</h2> }; });
  await openView(load, ({ children }) => <OverlayBoundary name="This file" onClose={() => {}}>{children}</OverlayBoundary>);
  expect(screen.getByRole("status").textContent).toBe("Loading…"); // what it's in had no wait of its own
  expect((await screen.findByRole("alertdialog", { name: "This file couldn't be shown" })).textContent).toMatch(/isn't answering/);
  expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await screen.findByRole("alertdialog"); // still down: says so again, and can be tried again
  up = true;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("The file")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(3);
  expect(reports).toEqual([]);
});

test("a file this very build should have offers both, and is reported; closing and opening it again fetches it again", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { OverlayBoundary } = await import("../components/ErrorBoundary.tsx");
  const reports = campServes("OLD123");
  let tries = 0;
  const { View, unmount } = await openView(async () => { if (++tries === 1) throw GONE(); return { default: () => <h2>The file</h2> }; },
    ({ children }) => <OverlayBoundary name="This file" onClose={() => {}}>{children}</OverlayBoundary>);
  await screen.findByRole("alertdialog");
  for (const name of ["Close", "Reload", "Try again"]) expect(screen.getAllByRole("button", { name }).length).toBeGreaterThan(0);
  expect(reports).toHaveLength(1);
  unmount();
  render(<OverlayBoundary name="This file" onClose={() => {}}><View /></OverlayBoundary>);
  expect(await screen.findByText("The file")).toBeTruthy();
});

test("the whole page, when it is the view that couldn't be fetched, says so in the same words", async () => {
  const { screen } = await import("@testing-library/react");
  const { PageBoundary } = await import("../components/ErrorBoundary.tsx");
  const { Suspense } = await import("react");
  campServes("NEW456");
  localStorage.setItem("camp-view", "{}"); // a saved place isn't what's wrong, so forgetting it isn't offered
  await openView(() => Promise.reject(GONE()), ({ children }) => <PageBoundary><Suspense fallback={null}>{children}</Suspense></PageBoundary>);
  await screen.findByRole("heading", { name: "The page couldn't be loaded" });
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Reload"]);
});

test("a stylesheet that couldn't be fetched is asked for again before the view that needs it is drawn", async () => {
  document.head.innerHTML = '<link rel="stylesheet" href="/assets/view.css"><link rel="stylesheet" href="/assets/fine.css">';
  const [dead, fine] = document.querySelectorAll("link");
  dead.dispatchEvent(new Event("error"));
  let mended = false;
  const mending = mendStyles().then(() => { mended = true; });
  const again = document.querySelector("link")!;
  expect(again).not.toBe(dead);
  expect(again.getAttribute("href")).toBe("/assets/view.css");
  expect(document.querySelectorAll("link")[1]).toBe(fine); // in its own place, and the others left alone
  await Promise.resolve();
  expect(mended).toBe(false);
  again.dispatchEvent(new Event("load"));
  await mending;
  await mendStyles(); // nothing left to mend
  // Gone for good: the view fails rather than coming up with no styles, and the next try asks once more.
  again.dispatchEvent(new Event("error"));
  const failing = mendStyles();
  document.querySelector("link")!.dispatchEvent(new Event("error"));
  await expect(failing).rejects.toThrow(/view\.css/);
  const last = mendStyles();
  document.querySelector("link")!.dispatchEvent(new Event("load"));
  await last;
});

test("a view fetched when it's opened shows its fallback until it comes, then itself; one fetched ahead (preload) is fetched once", async () => {
  const { act, cleanup, render, screen } = await import("@testing-library/react");
  const { Suspense } = await import("react");
  let arrive = (_: { default: () => ReactElement }) => {};
  const load = vi.fn(() => new Promise<{ default: () => ReactElement }>((done) => { arrive = done; }));
  const Late = lazyView(load);
  render(<Suspense fallback={<p>Loading the page…</p>}><Late /></Suspense>);
  expect(screen.getByText("Loading the page…")).toBeTruthy();
  expect(screen.queryByText("The page")).toBeNull();
  await act(async () => arrive({ default: () => <h2>The page</h2> }));
  expect(await screen.findByText("The page")).toBeTruthy();
  expect(screen.queryByText("Loading the page…")).toBeNull();
  cleanup();

  // Fetched ahead: asked for once, however often it's preloaded or opened, and drawn in the first frame once it's here.
  const ahead = vi.fn(async () => ({ default: () => <h2>Ahead</h2> }));
  const Early = lazyView(ahead);
  Early.preload(); Early.preload();
  await act(async () => { await Promise.resolve(); });
  render(<Suspense fallback={<p>Loading…</p>}><Early /></Suspense>);
  expect(screen.getByText("Ahead")).toBeTruthy(); // at once, with no moment of the fallback
  expect(ahead).toHaveBeenCalledTimes(1);
  cleanup();

  // A preload that fails is forgotten: opening the view asks again.
  let tries = 0;
  const Flaky = lazyView(async () => { if (++tries === 1) throw new TypeError("offline"); return { default: () => <h2>Back</h2> }; });
  Flaky.preload();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  render(<Suspense fallback={<p>Loading…</p>}><Flaky /></Suspense>);
  expect(await screen.findByText("Back")).toBeTruthy();
  expect(tries).toBe(2);
});
