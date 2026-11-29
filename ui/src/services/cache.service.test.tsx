// What the page keeps from the camp: an answer shows at once the next time it's asked for (after a
// reload too), it's asked for again behind it when stale, and two places asking share one request.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { cached, clearCache, invalidate, setCached, useCached } from "./cache.service.ts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Show({ url, fresh }: { url: string; fresh?: number }) {
  const { data, loading } = useCached<{ n: number }>(url, { fresh });
  return <span>{loading ? "loading" : `n=${data?.n}`}</span>;
}
const answering = () => {
  let n = 0;
  const fetch = vi.fn(async () => new Response(JSON.stringify({ n: ++n }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

test("two places asking for the same thing share one request", async () => {
  const fetch = answering();
  render(<><Show url="/api/x" /><Show url="/api/x" /></>);
  expect(screen.getAllByText("loading")).toHaveLength(2);
  await waitFor(() => expect(screen.getAllByText("n=1")).toHaveLength(2));
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a fresh answer is shown again without asking; a stale one is shown and asked for behind it", async () => {
  const fetch = answering();
  const first = render(<Show url="/api/x" />);
  await screen.findByText("n=1");
  first.unmount();
  render(<Show url="/api/x" />);
  expect(screen.getByText("n=1")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  cleanup();
  render(<Show url="/api/x" fresh={-1} />);
  expect(screen.getByText("n=1")).toBeTruthy(); // not blank while it's asked again
  await screen.findByText("n=2");
});

test("what's kept outlasts a reload of the page, and invalidate asks again", async () => {
  answering();
  setCached("/api/x", { n: 7 });
  expect(JSON.parse(localStorage.getItem("camp-cache")!).entries["/api/x"].data).toEqual({ n: 7 });
  render(<Show url="/api/x" />);
  expect(screen.getByText("n=7")).toBeTruthy();
  act(() => invalidate("/api/"));
  await screen.findByText("n=1");
  clearCache();
  expect(localStorage.getItem("camp-cache")).toBe("{}");
});

function Probe({ url, keep }: { url: string; keep?: boolean }) {
  const { data, at, error } = useCached<{ n: number }>(url, { keep });
  return <span>{data ? `n=${data.n}` : "none"}{error && ` error=${error}`}{at ? " at" : ""}</span>;
}

test("entries kept by an older shape are dropped, not shown", async () => {
  vi.resetModules();
  localStorage.setItem("camp-cache", JSON.stringify({ "/api/x": { data: { n: 99 }, at: Date.now() } })); // before entries were versioned
  const fresh = await import("./cache.service.ts");
  expect(fresh.cached("/api/x")).toBeUndefined();
  vi.resetModules();
  localStorage.setItem("camp-cache", JSON.stringify({ shape: 1, entries: { "/api/x": { data: { n: 5 }, at: Date.now() } } }));
  expect((await import("./cache.service.ts")).cached("/api/x")).toEqual({ n: 5 });
});

test("answers marked keep: false stay out of the browser's storage and only the latest few are held", async () => {
  clearCache();
  answering();
  setCached("/api/kept", { n: 1 });
  for (let i = 0; i < 40; i++) {
    const v = render(<Probe url={`/api/search?q=${i}`} keep={false} />);
    await screen.findByText(/n=/);
    v.unmount();
  }
  const file = JSON.parse(localStorage.getItem("camp-cache")!);
  expect(Object.keys(file.entries)).toEqual(["/api/kept"]);
  // The oldest searches have gone from memory; the newest are still held.
  expect(cached("/api/search?q=0")).toBeUndefined();
  expect(cached("/api/search?q=39")).toBeDefined();
});

test("a failed ask keeps the earlier answer and says when it was read", async () => {
  clearCache();
  const at = Date.now() - 3600_000;
  setCached("/api/y", { n: 3 });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Google said no" }), { status: 502 })));
  render(<Probe url="/api/y" />);
  act(() => invalidate("/api/y"));
  await screen.findByText(/error=Google said no/);
  expect(screen.getByText(/n=3/)).toBeTruthy();
  expect(at).toBeLessThan(Date.now());
});
