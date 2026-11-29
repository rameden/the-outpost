// A request brought back after a restart, waiting behind the run the restart cut off: what the
// page says about it, in each place it shows (the stack above the message box, the line above it
// elsewhere, the Inbox's list), in the theme pack's words, with its buttons as before.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import { emptyFeed, type FeedState } from "../feed/reducer.ts";
import type { FeedStore } from "../feed/store.ts";
import { heldNote, heldShort, RESTARTED } from "./held.ts";
import { needsOf } from "./needs.ts";
import type { CampState } from "../types/camp.ts";
import { setWords } from "./words.ts";
import { StatusStack } from "../components/StatusStack.tsx";
import { Chained, Waiting } from "../components/Waiting.tsx";

const calls: { path: string; body: any }[] = [];
beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    calls.push({ path: url, body: JSON.parse(String(init?.body ?? "{}")) });
    return Promise.resolve(new Response(JSON.stringify({ ok: true })));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setWords(undefined); });

const store = { getState: () => ({ ...emptyFeed }) as FeedState, subscribe: () => () => {} } as unknown as FeedStore;
const back = { id: "b", label: "chat", task: "Then label the shelves", text: "Then label the shelves", after: "run-1", held: RESTARTED };
const S = (queued: object[]) => ({ running: [], queued }) as unknown as CampState;

test("held as restarted, it says the camp was restarted and what lets it go; other reasons read as before", () => {
  expect(heldShort(RESTARTED)).toBe("Waiting: the camp was restarted while the request before this was running");
  expect(heldNote(RESTARTED)).toBe("Waiting: the camp was restarted while the request before this was running. It goes once you resume that run.");
  expect(heldNote("stopped")).toBe("The work it was waiting on ended as stopped, so it hasn't started.");
  expect(heldNote("failed", "gone")).toBe("The work it was waiting on ended as failed, so it hasn't gone.");
  expect(heldShort("stopped")).toBe("Held: the work it was waiting on ended as stopped");
  setWords("starship", PACKS);
  expect(heldShort(RESTARTED)).toBe("Waiting: the ship was restarted while the request before this was running");
});

test("in the stack above the message box it keeps its buttons: send it anyway, edit it, or remove it", async () => {
  render(<StatusStack S={S([back])} store={store} anchor="run-1" live={null} draftKey="c:r" refresh={() => {}} />);
  expect(screen.getByText(/^Waiting: the camp was restarted while the request before this was running/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Take off queued message 1" })); });
  expect(calls).toEqual([{ path: "/api/stop", body: { id: "b" } }]);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send it anyway" })); });
  expect(calls[1]).toEqual({ path: "/api/queue/release", body: { id: "b" } });
});

test("elsewhere, the line above the message box and the Inbox say why it waits", () => {
  const { unmount } = render(<Waiting S={S([back])} onOpenInbox={() => {}} />);
  expect(screen.getByText("Waiting: the camp was restarted while the request before this was running. It goes once you resume that run, or start it anyway in the Inbox.")).toBeTruthy();
  unmount();
  render(<Waiting S={S([back, { ...back, id: "c", task: "And sweep up" }])} onOpenInbox={() => {}} />);
  expect(screen.getByText("Waiting: the camp was restarted while the requests before them were running. They go once you resume that run, or start them anyway in the Inbox.")).toBeTruthy();
  cleanup();
  render(<Chained S={S([back])} onOpen={() => {}} refresh={() => {}} />);
  const box = screen.getByRole("group", { name: "Waiting to start" });
  expect(within(box).getByText(heldNote(RESTARTED))).toBeTruthy();
  expect(within(box).getByRole("button", { name: "Start it anyway" })).toBeTruthy();
  expect(within(box).getByRole("button", { name: "Take it off" })).toBeTruthy();
  const needs = needsOf({ conversations: [], queued: S([back]).queued, activity: {}, seen: { since: "", at: {} } });
  expect(needs.map((n) => [n.kind, n.says])).toEqual([["held", "Waiting: the camp was restarted while the request before this was running"]]);
});
