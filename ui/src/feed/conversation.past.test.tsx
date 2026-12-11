// An open conversation's earlier runs, read back from the camp: loading, loaded and failed are kept
// apart, a failure that may pass is tried again before it's said, a conversation that's gone says
// so, and an answer that comes in late for a conversation you've left is ignored.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Feed } from "./Feed.tsx";
import { createFeedStore } from "./store.ts";
import { PAST_BACKOFF_MS, usePast } from "./conversation.ts";

type Answer = { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
let answer: (id: string, n: number) => Answer;
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    const id = new URL(path, "http://x").searchParams.get("id")!;
    asked.push(id);
    const a = await answer(id, asked.filter((x) => x === id).length);
    return new Response(JSON.stringify(a.body), { status: a.status });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const ok = (task: string) => ({ status: 200, body: { events: [{ type: "expedition_start", id: `exp-${task}`, task, source: "user", seq: 1, time: new Date().toISOString() }] } });
const down = { status: 503, body: { error: "Service Unavailable" } };
const store = createFeedStore();
function Probe({ thread, again }: { thread: string; again?: number }) {
  const past = usePast(thread, again);
  return <Feed store={store} onReply={() => {}} onExample={() => {}} view={{ kind: "conversation", id: thread }} past={past.items} reading={past} />;
}
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const allBackoff = PAST_BACKOFF_MS.reduce((a, b) => a + b, 0);

test("a read that keeps failing is tried again with a back-off, then says so with Try again", async () => {
  answer = () => down;
  render(<Probe thread="c1" />);
  await settle();
  expect(screen.getByText("Loading this conversation…")).toBeTruthy(); // still trying: not said yet
  expect(asked).toEqual(["c1"]);
  await settle(PAST_BACKOFF_MS[0]);
  expect(asked).toHaveLength(2);
  await settle(allBackoff);
  expect(asked).toHaveLength(PAST_BACKOFF_MS.length + 1);
  expect(screen.getByRole("alert").textContent).toContain("This conversation couldn't be loaded.");
  expect(screen.queryByText("Loading this conversation…")).toBeNull();
  await settle(60_000);
  expect(asked).toHaveLength(PAST_BACKOFF_MS.length + 1); // gave up: no more reads until asked

  answer = () => ok("Research memory");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();
  expect(screen.getByRole("heading", { name: "Research memory" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a failure that passes (the camp restarting) is recovered from without saying anything", async () => {
  answer = (_id, n) => (n < 3 ? down : ok("Write the changelog"));
  render(<Probe thread="c1" />);
  await settle(allBackoff);
  expect(asked).toHaveLength(3);
  expect(screen.getByRole("heading", { name: "Write the changelog" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a conversation that's gone (404) says so and isn't tried again", async () => {
  answer = () => ({ status: 404, body: { error: "Not found" } });
  render(<Probe thread="c1" />);
  await settle(allBackoff + 10_000);
  expect(asked).toEqual(["c1"]);
  expect(screen.getByText(/There's no conversation at this address/)).toBeTruthy();
  expect(screen.queryByText("Loading this conversation…")).toBeNull();
});

test("a loaded conversation with nothing in it isn't shown as loading", async () => {
  answer = () => ({ status: 200, body: { events: [] } });
  render(<Probe thread="c1" />);
  await settle();
  expect(screen.getByText("Nothing has been said in this conversation yet.")).toBeTruthy();
});

test("switching away stops the retries, and a late answer for the old conversation is ignored", async () => {
  let late!: (a: { status: number; body: unknown }) => void;
  answer = (id, n) => id === "c1" ? (n === 1 ? down : new Promise((r) => { late = r; })) : ok("The other one");
  const { rerender } = render(<Probe thread="c1" />);
  await settle(PAST_BACKOFF_MS[0]); // c1 failed once, and its second read is out
  expect(asked).toEqual(["c1", "c1"]);
  rerender(<Probe thread="c2" />);
  await settle();
  expect(screen.getByRole("heading", { name: "The other one" })).toBeTruthy();
  late(ok("Stale")); // c1's answer turns up after you left
  await settle(allBackoff + 10_000);
  expect(screen.queryByRole("heading", { name: "Stale" })).toBeNull();
  expect(screen.getByRole("heading", { name: "The other one" })).toBeTruthy();
  expect(asked).toEqual(["c1", "c1", "c2"]); // nothing more was asked for c1

  // And one still waiting out its back-off is dropped too.
  answer = (id) => (id === "c3" ? down : ok("Fourth"));
  rerender(<Probe thread="c3" />);
  await settle();
  rerender(<Probe thread="c4" />);
  await settle(allBackoff + 10_000);
  expect(asked.filter((x) => x === "c3")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Fourth" })).toBeTruthy();
});

test("bumping again reads the conversation afresh, keeping what was read on screen meanwhile", async () => {
  let next!: (a: { status: number; body: unknown }) => void;
  answer = (_id, n) => (n === 1 ? ok("Before") : new Promise((r) => { next = r; }));
  const { rerender } = render(<Probe thread="c1" again={0} />);
  await settle();
  expect(screen.getByRole("heading", { name: "Before" })).toBeTruthy();
  rerender(<Probe thread="c1" again={1} />); // the page reconnected after a gap
  await settle();
  expect(asked).toEqual(["c1", "c1"]);
  expect(screen.getByRole("heading", { name: "Before" })).toBeTruthy(); // not blanked while it's read
  next(ok("After"));
  await settle();
  expect(screen.getByRole("heading", { name: "After" })).toBeTruthy();
});
