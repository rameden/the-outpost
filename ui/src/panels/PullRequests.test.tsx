// The pull requests panel when GitHub can't be read: it says so (and not that it's still asking),
// tries again by itself, and on the button.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { TRY_AGAIN_FIRST_MS } from "../hooks/useRead.ts";
import { PullRequests } from "./PullRequests.tsx";

let asked: string[] = [];
let answer: (path: string) => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const pulls = { pulls: [], team: { pulls: [] }, login: "ryley", fetched: "2026-12-22T10:00:00.000Z" };
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  asked = [];
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string) => { asked.push(path); return answer(path); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test("a first read that fails says so, without also saying it's asking, and is tried again by itself", async () => {
  answer = () => json({ error: "gh isn't signed in" }, 502);
  render(<PullRequests store={createFeedStore()} setView={() => {}} />);
  await tick(0);
  expect(screen.getByRole("alert").textContent).toContain("GitHub couldn't be read:");
  expect(screen.getByRole("alert").textContent).toContain("gh isn't signed in");
  expect(document.body.textContent).not.toContain("Asking GitHub…");
  expect(document.body.textContent).toContain("Your pull requests haven't been read yet.");
  expect(document.body.textContent).not.toContain("Nothing open"); // not known, so not said
  expect(asked).toEqual(["/api/pulls"]);
  await tick(TRY_AGAIN_FIRST_MS);
  expect(asked).toEqual(["/api/pulls", "/api/pulls"]);
  answer = () => json(pulls);
  await tick(TRY_AGAIN_FIRST_MS * 2);
  expect(asked).toHaveLength(3);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.body.textContent).toContain("No open pull requests by ryley");
  await tick(60_000);
  expect(asked).toHaveLength(3); // read: back to the five-minute look
});

test("Try again reads at once", async () => {
  answer = () => json({ error: "gh isn't signed in" }, 502);
  render(<PullRequests store={createFeedStore()} setView={() => {}} />);
  await tick(0);
  answer = () => json(pulls);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await tick(0);
  expect(asked).toEqual(["/api/pulls", "/api/pulls"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a read still out when the panel is closed starts nothing going again when it fails", async () => {
  let fail!: (e: Error) => void;
  vi.stubGlobal("fetch", vi.fn((path: string) => { asked.push(path); return new Promise<Response>((_, no) => { fail = no; }); }));
  const { unmount } = render(<PullRequests store={createFeedStore()} setView={() => {}} />);
  await tick(0);
  unmount();
  fail(new TypeError("Failed to fetch"));
  await tick(10 * 60_000);
  expect(asked).toEqual(["/api/pulls"]);
});
