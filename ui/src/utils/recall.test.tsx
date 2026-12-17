// ↑ in an empty message box brings back what you asked earlier in this conversation; ↓ goes forward
// again, ending on an empty box. Only while the box is empty or shows, unedited, what ↑ put back,
// and never while the / or @ menu is open.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { CampEvent, CampState } from "../types/camp.ts";
import { Composer, type ComposerHandle } from "../components/Composer.tsx";
import { forgetModelLists } from "../hooks/useModelList.ts";
import { NO_RECALL, pastRequests, recallStep } from "./recall.ts";

// ---- The rules, on their own

test("what you asked in a conversation, oldest first: not other conversations', not jobs'", () => {
  const store = createFeedStore();
  let seq = 0;
  const start = (id: string, task: string, thread?: string, source: "user" | "direct" | "job" = "user") =>
    store.apply({ type: "expedition_start", id, task, source, thread, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  start("a1", "First", "a");
  start("b1", "Elsewhere", "b");
  start("j1", "Nightly check", undefined, "job");
  start("a2", "Second", "a", "direct");
  start("a3", "Second", "a"); // the same again counts once
  expect(pastRequests(store.getState().items, "a")).toEqual(["First", "Second"]);
  expect(pastRequests(store.getState().items, "c")).toEqual([]);
});

test("↑ steps back to the oldest, ↓ forward to an empty box; your own words are left alone", () => {
  const past = ["one", "two", "three"];
  let r = recallStep(past, NO_RECALL, "", "back")!;
  expect(r.shown).toBe("three");
  r = recallStep(past, r, r.shown, "back")!;
  expect(r.shown).toBe("two");
  r = recallStep(past, r, r.shown, "back")!;
  expect(r.shown).toBe("one");
  expect(recallStep(past, r, r.shown, "back")).toBeNull(); // nothing older
  r = recallStep(past, r, r.shown, "on")!;
  expect(r.shown).toBe("two");
  r = recallStep(past, r, r.shown, "on")!;
  r = recallStep(past, r, r.shown, "on")!;
  expect(r).toEqual(NO_RECALL); // past the newest: an empty box
  expect(recallStep(past, r, "", "on")).toBeNull(); // ↓ in an empty box does nothing

  expect(recallStep(past, NO_RECALL, "my own words", "back")).toBeNull();
  const shown = recallStep(past, NO_RECALL, "", "back")!;
  expect(recallStep(past, shown, "three, edited", "back")).toBeNull(); // you changed it: it's yours now
  expect(recallStep([], NO_RECALL, "", "back")).toBeNull();
});

// ---- In the message box

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {}; // jsdom has none (the / menu keeps its choice in view)
  localStorage.clear();
  forgetModelLists();
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    Promise.resolve(new Response(JSON.stringify(url === "/api/repos" ? { repos: [] } : { live: true, models: [], files: [] })))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = { characters: [{ id: "scout", name: "Scout", emoji: "🔭", role: "scout" }], links: [], running: [], queued: [], parallel: 3, pausedUntil: null, runtime: "api", providers: [],
  history: { projects: [{ id: "general", name: "General" }], conversations: [] } } as unknown as CampState;

function setup() {
  const ref = createRef<ComposerHandle>();
  const store = createFeedStore();
  let seq = 0;
  for (const [id, task] of [["t1", "Check the build"], ["t2", "Now fix the test"]]) {
    store.apply({ type: "expedition_start", id, task, source: "user", thread: "t1", seq: ++seq, time: new Date().toISOString() } as CampEvent);
  }
  render(<Composer ref={ref} S={S} store={store} refresh={() => {}} patch={() => {}} context={{ placeholder: "Ask…" }} draftKey="c:t1" />);
  const box = screen.getAllByRole("textbox")[0];
  const shows = () => box.textContent ?? "";
  const key = (k: string) => act(() => { fireEvent.keyDown(box, { key: k }); });
  return { ref, box, shows, key };
}

test("in an empty box, ↑ brings back your last message here, ↑ again the one before, ↓ forward to empty", () => {
  const { shows, key } = setup();
  key("ArrowUp");
  expect(shows()).toBe("Now fix the test");
  key("ArrowUp");
  expect(shows()).toBe("Check the build");
  key("ArrowDown");
  expect(shows()).toBe("Now fix the test");
  key("ArrowDown");
  expect(shows()).toBe("");
});

test("with your own words in the box, ↑ doesn't replace them", () => {
  const { ref, shows, key } = setup();
  act(() => ref.current!.setText("half a thought"));
  key("ArrowUp");
  expect(shows()).toBe("half a thought");
});

test("while the / menu is open, ↑ moves in the menu and doesn't bring anything back", () => {
  const { ref, box, shows, key } = setup();
  act(() => ref.current!.setText("/"));
  act(() => { // the caret after the "/", then the box looks at what's typed and offers the commands
    box.focus();
    const range = document.createRange();
    range.selectNodeContents(box); range.collapse(false);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
    fireEvent.click(box);
  });
  const menu = screen.getByRole("listbox");
  const active = () => menu.querySelector('[aria-selected="true"]')?.textContent;
  const was = active();
  key("ArrowUp");
  expect(shows()).toBe("/");
  expect(active()).not.toBe(was); // it moved in the menu instead
});
