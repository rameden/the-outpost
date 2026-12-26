// The live stream's upkeep: a connection that goes quiet is reopened, and a run the camp says has
// finished is closed even when its end is further back than the camp replays. A page away longer
// than the camp's replay reaches is told so, and starts its feed over and reads its conversation again.
import { act, cleanup, renderHook } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cardsFor, usePast } from "../feed/conversation.ts";
import type { ExpNode } from "../feed/reducer.ts";
import { createFeedStore, useFeed, type FeedStore } from "../feed/store.ts";
import type { CampEvent } from "../types/camp.ts";
import { resetNewVersion } from "../services/build.service.ts";
import { useCampEvents } from "./useCampEvents.ts";

class FakeSource {
  static all: FakeSource[] = [];
  readyState = 0;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  private on = new Map<string, ((m: { data: string }) => void)[]>();
  constructor(readonly url: string) { FakeSource.all.push(this); }
  addEventListener(name: string, fn: (m: { data: string }) => void) { this.on.set(name, [...(this.on.get(name) ?? []), fn]); }
  close() { this.closed = true; }
  emit(name: string, data: unknown) { for (const fn of this.on.get(name) ?? []) fn({ data: JSON.stringify(data) }); }
  message(e: Partial<CampEvent>) { this.onmessage?.({ data: JSON.stringify(e) }); }
}

beforeEach(() => { FakeSource.all = []; resetNewVersion(); vi.useFakeTimers(); vi.stubGlobal("EventSource", FakeSource); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const noop = () => {};
const hello = (src: FakeSource, extra: object = {}) => act(() => src.emit("hello", { bootId: "b1", ...extra }));
const replayDone = (src: FakeSource, extra: object = {}) => act(() => src.emit("replay_done", { bootId: "b1", ...extra }));
const ev = (seq: number, e: object) => ({ seq, time: new Date(2026, 0, 1, 9, 0, seq).toISOString(), ...e }) as Partial<CampEvent>;

test("a connection that goes quiet is reopened; the camp's pings keep it open", () => {
  const store = createFeedStore();
  const { result } = renderHook(() => useCampEvents(store, noop));
  hello(FakeSource.all[0]);
  expect(result.current).toBe("live");
  // Pings every 20 seconds: nothing to do.
  for (let i = 0; i < 6; i++) { act(() => { vi.advanceTimersByTime(20_000); FakeSource.all[0].emit("ping", {}); }); }
  expect(FakeSource.all).toHaveLength(1);
  // Then nothing for a minute: the old connection is dropped and a new one opened.
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(FakeSource.all).toHaveLength(2);
  expect(FakeSource.all[0].closed).toBe(true);
  expect(result.current).toBe("reconnecting");
  hello(FakeSource.all[1]);
  expect(result.current).toBe("live");
});

test("coming back online, or back into view after a silence, reopens it at once", () => {
  const store = createFeedStore();
  renderHook(() => useCampEvents(store, noop));
  hello(FakeSource.all[0]);
  act(() => { window.dispatchEvent(new Event("online")); });
  expect(FakeSource.all).toHaveLength(2);
  hello(FakeSource.all[1]);
  // Visible again with the last word recent: leave it be. After a silence: reopen.
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(FakeSource.all).toHaveLength(2);
  vi.setSystemTime(Date.now() + 50_000);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(FakeSource.all).toHaveLength(3);
});

test("a run the camp says has finished is closed once replay_done arrives, not on a 1.5s timer", () => {
  const store = createFeedStore();
  renderHook(() => useCampEvents(store, noop));
  const first = FakeSource.all[0];
  hello(first);
  replayDone(first);
  act(() => { first.message(ev(1, { type: "expedition_start", id: "old", task: "Old", source: "user" })); first.message(ev(2, { type: "expedition_start", id: "going", task: "Going", source: "user" })); });
  expect(Object.keys(store.getState().open).sort()).toEqual(["going", "old"]);
  // The connection drops and comes back much later: the camp has only "going" running.
  act(() => { first.onerror?.(); });
  act(() => { vi.advanceTimersByTime(5_000); });
  const second = FakeSource.all.at(-1)!;
  hello(second, { running: ["going"] });
  expect(Object.keys(store.getState().open).sort()).toEqual(["going", "old"]); // not yet: replay hasn't finished
  // Even past 1.5 s (e.g. 5 s of slow replay), nothing is prematurely closed.
  act(() => { vi.advanceTimersByTime(5_000); });
  expect(Object.keys(store.getState().open).sort()).toEqual(["going", "old"]);
  // Once the server announces replay_done, "old" (whose end was genuinely missing) is closed and "going" stays open.
  replayDone(second, { running: ["going"] });
  expect(Object.keys(store.getState().open)).toEqual(["going"]);
});

test("replay delayed beyond 1.5s still delivers the real done status instead of marking interrupted", () => {
  const store = createFeedStore();
  renderHook(() => useCampEvents(store, noop));
  const first = FakeSource.all[0];
  hello(first);
  replayDone(first);
  act(() => { first.message(ev(1, { type: "expedition_start", id: "r1", task: "Work", source: "user" })); });
  act(() => { window.dispatchEvent(new Event("online")); });
  const second = FakeSource.all.at(-1)!;
  hello(second, { running: [] });
  // Slow network: 4 seconds pass before the replayed expedition_end arrives.
  act(() => { vi.advanceTimersByTime(4_000); });
  expect(Object.keys(store.getState().open)).toEqual(["r1"]);
  act(() => { second.message(ev(2, { type: "expedition_end", id: "r1", status: "done", text: "Finished." })); });
  replayDone(second, { running: [] });
  const card = store.getState().items.find((n): n is ExpNode => n.kind === "exp" && n.expId === "r1")!;
  expect(card.end?.status).toBe("done");
  expect(card.nodes.filter((n) => n.kind === "notice")).toEqual([]);
});

test("an interrupted reconnect mid-replay discards stale stream events and lets the next connection finish replay", () => {
  const store = createFeedStore();
  renderHook(() => useCampEvents(store, noop));
  const first = FakeSource.all[0];
  hello(first);
  replayDone(first);
  act(() => { first.message(ev(1, { type: "expedition_start", id: "r1", task: "Work", source: "user" })); });

  // Reconnect #1 gets hello (running: []) then drops before replay_done.
  act(() => { window.dispatchEvent(new Event("online")); });
  const stale = FakeSource.all.at(-1)!;
  hello(stale, { running: [] });
  act(() => { window.dispatchEvent(new Event("online")); });
  const fresh = FakeSource.all.at(-1)!;
  // A late replay_done from the closed stale stream must be ignored.
  replayDone(stale, { running: [] });
  expect(Object.keys(store.getState().open)).toEqual(["r1"]);

  // Fresh stream replays the real done outcome and completes replay cleanly.
  hello(fresh, { running: [] });
  act(() => { fresh.message(ev(2, { type: "expedition_end", id: "r1", status: "done", text: "ok" })); });
  replayDone(fresh, { running: [] });
  const card = store.getState().items.find((n): n is ExpNode => n.kind === "exp" && n.expId === "r1")!;
  expect(card.end?.status).toBe("done");
});

test("if an older server never sends replay_done, a 30s fallback reconciles open runs and exits replay mode", () => {
  const store = createFeedStore();
  const refresh = vi.fn();
  renderHook(() => useCampEvents(store, refresh));
  const first = FakeSource.all[0];
  hello(first);
  replayDone(first);
  act(() => { first.message(ev(1, { type: "expedition_start", id: "old", task: "Old", source: "user" })); });
  act(() => { window.dispatchEvent(new Event("online")); });
  const second = FakeSource.all.at(-1)!;
  hello(second, { running: [] });
  // Still open at 29s (well past the old 1.5s timer).
  act(() => { vi.advanceTimersByTime(29_000); });
  expect(Object.keys(store.getState().open)).toEqual(["old"]);
  // At 30s with no replay_done from an older server, fallback closes the orphaned run and exits replay mode.
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(Object.keys(store.getState().open)).toEqual([]);
  const beforeFeedback = refresh.mock.calls.length;
  act(() => { second.message(ev(2, { type: "feedback", id: "old", rating: "up" } as object)); });
  expect(refresh.mock.calls.length).toBe(beforeFeedback + 1); // live feedback triggers refresh because replaying is now false
});

test("the camp's build is compared with the page's own", async () => {
  const store = createFeedStore();
  document.head.innerHTML = '<script type="module" src="/assets/index-OLD123.js"></script>';
  const { useNewVersion } = await import("../services/build.service.ts");
  const { result } = renderHook(() => ({ conn: useCampEvents(store, noop), fresh: useNewVersion() }));
  hello(FakeSource.all[0], { build: "NEW456" });
  expect(result.current.fresh).toBe(true);
  document.head.innerHTML = "";
});

// The page as App wires it: the stream, and the open conversation (its earlier runs read from the
// camp, read again when the feed starts over) shown as its cards.
const conversationReads: string[] = [];
let saved: Partial<CampEvent>[] = []; // what the camp has on file for the conversation
function stubConversation() {
  conversationReads.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    conversationReads.push(path);
    return new Response(JSON.stringify({ events: saved }), { status: 200 });
  }));
}
function usePage(store: FeedStore, refresh: () => void) {
  useCampEvents(store, refresh);
  const resets = useSyncExternalStore(store.subscribe, store.resets);
  const past = usePast("c1", resets);
  const live = useFeed(store, (s) => s.items);
  return cardsFor({ kind: "conversation", id: "c1" }, live, past.items).filter((n): n is ExpNode => n.kind === "exp");
}
const said = (seq: number) => ev(seq, { type: "text", who: "scout", text: "…" } as object); // something else going on
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const start = (seq: number, id: string) => ev(seq, { type: "expedition_start", id, task: id, source: "user", thread: "c1" });
const end = (seq: number, id: string, status: string, text = "") => ev(seq, { type: "expedition_end", id, status, text } as object);
const runs = (cards: ExpNode[]) => Object.fromEntries(cards.map((x) => [x.expId, x.end?.status ?? "going"]));
const notices = (card: ExpNode | undefined) => card?.nodes.flatMap((n) => (n.kind === "notice" ? [n.text] : [])) ?? [];

// Connected, with "r1" started and the conversation read once; then the connection drops and the
// page opens a new one (as it does when the network comes back).
async function awayAndBack(store: FeedStore, refresh: () => void) {
  stubConversation();
  saved = [];
  const page = renderHook(() => usePage(store, refresh));
  const first = FakeSource.all[0];
  expect(first.url).not.toContain("since=");
  hello(first);
  act(() => { first.message(start(1, "r1")); first.message(said(2)); });
  replayDone(first);
  await flush(20);
  expect(conversationReads).toHaveLength(1);
  expect(runs(page.result.current)).toEqual({ r1: "going" });
  act(() => { window.dispatchEvent(new Event("online")); });
  const second = FakeSource.all.at(-1)!;
  expect(second.url).toContain("since=2&boot=b1"); // how far it had got, and with which start of the camp
  return { page, second };
}

test("back inside the camp's buffer: what was missed is replayed, and nothing is read again", async () => {
  const store = createFeedStore();
  const refresh = vi.fn();
  const { page, second } = await awayAndBack(store, refresh);
  const before = store.getState().items;
  hello(second, { running: [] });
  act(() => { for (const e of [start(1, "r1"), said(2), end(3, "r1", "done")]) second.message(e); });
  replayDone(second, { running: [] });
  await flush(20);
  expect(runs(page.result.current)).toEqual({ r1: "done" });
  expect(notices(page.result.current[0])).toEqual([]);
  expect(store.getState().items[0].id).toBe(before[0].id); // the same feed, carried on
  expect(store.resets()).toBe(0);
  expect(conversationReads).toHaveLength(1); // the conversation isn't read again
  expect(refresh).toHaveBeenCalledTimes(3); // the state is, once each hello as before (and once for r1's end)
});

test("back inside the camp's buffer, sent only what came after the last event it has: the feed carries on", async () => {
  const store = createFeedStore();
  const { page, second } = await awayAndBack(store, vi.fn());
  const before = store.getState().items;
  hello(second, { running: [] });
  act(() => { second.message(end(3, "r1", "done")); });
  replayDone(second, { running: [] });
  await flush(20);
  expect(runs(page.result.current)).toEqual({ r1: "done" });
  expect(notices(page.result.current[0])).toEqual([]);
  expect(store.getState().items[0].id).toBe(before[0].id);
  expect(store.resets()).toBe(0);
  expect(conversationReads).toHaveLength(1);
});

test("after the camp restarts, the next stream the page opens names the new start", async () => {
  const store = createFeedStore();
  const { second } = await awayAndBack(store, vi.fn());
  // The camp that answers is a new one: the feed starts over, from everything it replays.
  hello(second, { bootId: "b2", running: [] });
  expect(store.resets()).toBe(1);
  act(() => { for (const e of [start(1, "r1"), end(2, "r1", "stopped"), said(3), said(4)]) second.message(e); });
  replayDone(second, { bootId: "b2", running: [] });
  act(() => { window.dispatchEvent(new Event("online")); });
  expect(FakeSource.all.at(-1)!.url).toContain("since=4&boot=b2");
});

test("back after the buffer has moved on, with the run finished: it shows its ending, read again once", async () => {
  const store = createFeedStore();
  const refresh = vi.fn();
  const { page, second } = await awayAndBack(store, refresh);
  // r1's start and end are both out of the buffer; the camp has it on file, finished. r2 ran in the gap.
  saved = [start(1, "r1"), end(900, "r1", "done"), start(950, "r2"), end(990, "r2", "error", "It broke.")];
  hello(second, { running: [], missed: true });
  act(() => { for (let seq = 1000; seq < 1010; seq++) second.message(said(seq)); });
  replayDone(second, { running: [] });
  await flush(20);
  expect(store.resets()).toBe(1);
  expect(conversationReads).toHaveLength(2); // once for the reconnect, not once per event
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(runs(page.result.current)).toEqual({ r1: "done", r2: "error" });
  expect(notices(page.result.current.find((x) => x.expId === "r1"))).toEqual([]); // not "stopped while the page was away"
  expect(store.getState().open).toEqual({});
});

test("back after the buffer has moved on, with the run still going: it shows as going", async () => {
  const store = createFeedStore();
  const { page, second } = await awayAndBack(store, vi.fn());
  saved = [start(1, "r1")];
  hello(second, { running: ["r1"], missed: true });
  // The camp sends a running run's beginning from its file, then the buffer.
  act(() => { second.message(start(1, "r1")); for (let seq = 1000; seq < 1005; seq++) second.message(said(seq)); });
  replayDone(second, { running: ["r1"] });
  await flush(20);
  expect(runs(page.result.current)).toEqual({ r1: "going" });
  expect(Object.keys(store.getState().open)).toEqual(["r1"]);
  expect(conversationReads).toHaveLength(2);
});

test("a run a restart cut off still shows as cut off, and the run that picks it up as going", async () => {
  const store = createFeedStore();
  const { page, second } = await awayAndBack(store, vi.fn());
  const restarted = "The {camp} was restarted while this was running.";
  saved = [start(1, "r1"), end(3, "r1", "interrupted", restarted), start(4, "r2")];
  // The camp started again: a new bootId. Its feed closed r1 as it loaded, and r2 resumed it.
  act(() => second.emit("hello", { bootId: "b2", running: ["r2"] }));
  act(() => { second.message(start(1, "r1")); second.message(end(3, "r1", "interrupted", restarted)); second.message(start(4, "r2")); });
  act(() => second.emit("replay_done", { bootId: "b2", running: ["r2"] }));
  await flush(20);
  expect(runs(page.result.current)).toEqual({ r1: "interrupted", r2: "going" });
  expect(notices(page.result.current.find((x) => x.expId === "r1"))).toHaveLength(1);
  expect(notices(page.result.current.find((x) => x.expId === "r1"))[0]).toMatch(/restarted while this was running/);
  expect(conversationReads).toHaveLength(2);
});
