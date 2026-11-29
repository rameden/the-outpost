// What needs you: opening a conversation marks it seen (so its "finished" line goes), "mark them
// seen" clears the rest, and the inbox counts the decisions open in the feed.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Activity } from "../../feed/conversation.ts";
import { camp, conv } from "../app.fixtures.ts";
import { useNeeds } from "./useNeeds.ts";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("camp-seen", JSON.stringify({ since: "2026-01-01T00:00:00.000Z", at: {} })); // before the conversation last changed
});
afterEach(cleanup);

const c1 = conv();
const S = camp({ history: { projects: [], conversations: [c1, conv({ id: "c2", title: "Second", updated: "2026-01-03T00:00:00.000Z" })] } });
const none = {} as Activity;

test("a conversation that finished since you looked is a need", () => {
  const { result } = renderHook(() => useNeeds(S, undefined, null, none, 0));
  expect(result.current.needs.map((n) => n.key)).toEqual(["finished:c1", "finished:c2"]);
  expect(result.current.inbox).toMatchObject({ waiting: 0, fresh: 2 });
});

test("opening a conversation marks it seen, so its finished line goes", () => {
  const { result } = renderHook(() => useNeeds(S, c1, null, none, 0));
  expect(result.current.needs.map((n) => n.key)).toEqual(["finished:c2"]);
  expect(JSON.parse(localStorage.getItem("camp-seen")!).at).toEqual({ c1: c1.updated });
});

test("a conversation that changes while open is seen again", () => {
  const { result, rerender } = renderHook(({ c }) => useNeeds(S, c, null, none, 0), { initialProps: { c: c1 } });
  rerender({ c: { ...c1, updated: "2026-02-01T00:00:00.000Z" } });
  expect(JSON.parse(localStorage.getItem("camp-seen")!).at.c1).toBe("2026-02-01T00:00:00.000Z");
  expect(result.current.needs.some((n) => n.conversation === "c1")).toBe(false);
});

test("marking them all seen clears the ones that are only news", () => {
  const { result } = renderHook(() => useNeeds(S, undefined, null, none, 0));
  act(() => result.current.onSeenAll());
  expect(result.current.needs).toEqual([]);
  expect(result.current.inbox.total).toBe(0);
});

test("a decision waiting is a need, and the inbox counts the asks open in the feed", () => {
  const { result } = renderHook(() => useNeeds(S, c1, "c1", { c1: { needs: 2 } } as unknown as Activity, 3));
  expect(result.current.needs[0]).toMatchObject({ kind: "decision", conversation: "c1", says: "2 decisions waiting on you" });
  expect(result.current.inbox.waiting).toBe(3);
});
