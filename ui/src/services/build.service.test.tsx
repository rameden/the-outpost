// Telling a page left open across a rebuild: the camp's build against the page's own, and one
// reload (never a loop) when a view's file has gone.
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { noteServerBuild, page, pageBuild, reloadOnce, resetNewVersion, lazyView } from "./build.service.ts";

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetNewVersion(); });
afterEach(() => { document.head.innerHTML = ""; });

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

test("it reloads once, and not again within a minute", () => {
  const reload = vi.fn();
  expect(reloadOnce(reload, 1_000_000)).toBe(true);
  expect(reloadOnce(reload, 1_030_000)).toBe(false);
  expect(reloadOnce(reload, 1_070_000)).toBe(true);
  expect(reload).toHaveBeenCalledTimes(2);
});

test("a view whose file can't be fetched asks for one reload, and the failure shows if that was already tried", async () => {
  const { render, screen } = await import("@testing-library/react");
  const { Suspense } = await import("react");
  const { ErrorBoundary } = await import("../components/ErrorBoundary.tsx");
  const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
  const Gone = lazyView(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
  render(<Suspense fallback="waiting"><Gone /></Suspense>);
  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  // A second view in the same minute: no loop; the error is the view's own to show.
  const Gone2 = lazyView(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<ErrorBoundary fallback={() => <span>broken</span>}><Suspense fallback="waiting"><Gone2 /></Suspense></ErrorBoundary>);
  await screen.findByText("broken");
  expect(reload).toHaveBeenCalledTimes(1);
  spy.mockRestore();
  reload.mockRestore();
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
  expect(await screen.findByText("Ahead")).toBeTruthy();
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
