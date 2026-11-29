// The live stream's upkeep: a connection that goes quiet is reopened, and a run the camp says has
// finished is closed even when its end is further back than the camp replays.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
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

test("a run the camp says has finished is closed once the replay has had its say", () => {
  const store = createFeedStore();
  renderHook(() => useCampEvents(store, noop));
  const first = FakeSource.all[0];
  hello(first);
  act(() => { first.message(ev(1, { type: "expedition_start", id: "old", task: "Old", source: "user" })); first.message(ev(2, { type: "expedition_start", id: "going", task: "Going", source: "user" })); });
  expect(Object.keys(store.getState().open).sort()).toEqual(["going", "old"]);
  // The connection drops and comes back much later: the camp has only "going" running.
  act(() => { first.onerror?.(); });
  act(() => { vi.advanceTimersByTime(5_000); });
  const second = FakeSource.all.at(-1)!;
  hello(second, { running: ["going"] });
  expect(Object.keys(store.getState().open).sort()).toEqual(["going", "old"]); // not yet: the replay may still end it for real
  act(() => { vi.advanceTimersByTime(1_600); });
  expect(Object.keys(store.getState().open)).toEqual(["going"]);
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
