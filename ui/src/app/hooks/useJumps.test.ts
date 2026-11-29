// Going to one thing on the page: the next decision waiting on you, another need, or a quest
// that's out. Each opens its conversation (unless you're already there), brings its card into view
// and, for a decision, leaves its first button focused.
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { View } from "../../feed/conversation.ts";
import type { OpenAsk } from "../../feed/reducer.ts";
import type { FeedStore } from "../../feed/store.ts";
import type { Need } from "../../utils/needs.ts";
import { camp, conv } from "../app.fixtures.ts";
import { useJumps } from "./useJumps.ts";

const S = camp({ history: { projects: [], conversations: [conv({ id: "c1", expeditions: ["e1"] }), conv({ id: "c2", expeditions: ["e2"] })] } });
const ask = (id: string, expId: string): OpenAsk => ({ id, node: `n-${id}`, who: "scout", expId });
const said = vi.fn();
const setView = vi.fn();
let scrolled: Element[] = [];

beforeEach(() => {
  vi.clearAllMocks(); scrolled = [];
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
  document.body.innerHTML = "";
});
afterEach(() => { cleanup(); vi.useRealTimers(); document.body.innerHTML = ""; });

const store = (items: unknown[] = []) => ({ addSys: said, getState: () => ({ items }) }) as unknown as FeedStore;
const jumps = (o: { view?: View; asks?: OpenAsk[]; items?: unknown[] } = {}) =>
  renderHook(() => useJumps({ S, store: store(o.items), view: o.view ?? { kind: "home" }, setView, asks: o.asks ?? [] })).result.current;
const card = (id: string, html = `<button class="primary">Approve</button><button>Deny</button>`) => {
  const el = document.createElement("div"); el.id = id; el.innerHTML = html; document.body.append(el); return el;
};

test("with nothing waiting, it says so", () => {
  jumps().nextDecision();
  expect(said).toHaveBeenCalledWith("Nothing is waiting on you.");
  expect(setView).not.toHaveBeenCalled();
});

test("the next decision opens its conversation, scrolls to its card and focuses the primary button", () => {
  const el = card("ask-a2", `<button class="primary">Approve</button><button>Deny</button>`);
  jumps({ asks: [ask("a2", "e2")] }).nextDecision();
  expect(setView).toHaveBeenCalledWith({ kind: "conversation", id: "c2" });
  expect(scrolled).toEqual([el]);
  expect(document.activeElement).toBe(el.querySelector("button.primary"));
});

test("a decision in the conversation that is named is the one it goes to", () => {
  card("ask-a2");
  jumps({ asks: [ask("a1", "e1"), ask("a2", "e2")] }).nextDecision("c2");
  expect(setView).toHaveBeenCalledWith({ kind: "conversation", id: "c2" });
});

test("it stays put when already in that conversation or on All runs", () => {
  const el = card("ask-a1");
  jumps({ asks: [ask("a1", "e1")], view: { kind: "conversation", id: "c1" } }).nextDecision();
  jumps({ asks: [ask("a1", "e1")], view: { kind: "all" } }).nextDecision();
  expect(setView).not.toHaveBeenCalled();
  expect(scrolled).toEqual([el, el]);
});

test("a card that is drawn a moment later is still found", () => {
  vi.useFakeTimers();
  jumps({ asks: [ask("a1", "e1")] }).nextDecision();
  expect(scrolled).toEqual([]);
  const el = card("ask-a1");
  vi.advanceTimersByTime(60);
  expect(scrolled).toEqual([el]);
  expect(document.activeElement).toBe(el.querySelector("button.primary"));
});

test("a need that is a decision goes to the decision; any other opens its conversation", () => {
  card("ask-a1");
  const { goToNeed } = jumps({ asks: [ask("a1", "e1")] });
  goToNeed({ key: "decision:c1", kind: "decision", conversation: "c1", title: "t", says: "s" } as Need);
  expect(scrolled).toHaveLength(1);
  goToNeed({ key: "failed:c2", kind: "failed", conversation: "c2", title: "t", says: "s" } as Need);
  expect(setView).toHaveBeenLastCalledWith({ kind: "conversation", id: "c2" });
});

test("a quest opens its run's conversation and scrolls to its block", () => {
  const block = card("quest-q7", "");
  jumps({ items: [{ kind: "exp", expId: "e2", thread: "c2" }] }).openQuest({ expId: "e2", node: "q7" });
  expect(setView).toHaveBeenCalledWith({ kind: "conversation", id: "c2" });
  expect(scrolled).toEqual([block]);
});

test("a quest in the conversation already open doesn't move the page", () => {
  card("quest-q7", "");
  jumps({ view: { kind: "conversation", id: "c2" }, items: [{ kind: "exp", expId: "e2", thread: "c2" }] }).openQuest({ expId: "e2", node: "q7" });
  expect(setView).not.toHaveBeenCalled();
  expect(scrolled).toHaveLength(1);
});
