// What the page keeps from the camp: an answer shows at once the next time it's asked for (after a
// reload too), it's asked for again behind it when stale, and two places asking share one request.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { clearCache, invalidate, setCached, useCached } from "./cache.service.ts";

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
  expect(JSON.parse(localStorage.getItem("camp-cache")!)["/api/x"].data).toEqual({ n: 7 });
  render(<Show url="/api/x" />);
  expect(screen.getByText("n=7")).toBeTruthy();
  act(() => invalidate("/api/"));
  await screen.findByText("n=1");
  clearCache();
  expect(localStorage.getItem("camp-cache")).toBe("{}");
});
