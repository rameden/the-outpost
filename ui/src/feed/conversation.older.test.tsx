// A long conversation on the page: it asks for a bounded part and draws that, "Load older" reads
// the runs before a page at a time (saying so while it does, and when it couldn't), stops at the
// first run and keeps the reader where they were; and what's read sits right with the live feed,
// with another conversation opened in between, with a fresh read after a gap, and in a second window.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Feed } from "./Feed.tsx";
import { createFeedStore, type FeedStore } from "./store.ts";
import { usePast } from "./conversation.ts";
import { answerTo, runEvents, runId, type Shape } from "./past.fixtures.ts";
import { PAST_RUNS } from "./past.ts";
import type { CampEvent } from "../types/camp.ts";

type Answer = { status: number; body: unknown };
// Each conversation the stand-in camp has: how many runs, and their shape.
let camp: Record<string, { total: number; shape?: Shape }>;
let reply: ((url: string) => Answer | undefined | Promise<Answer | undefined>) | null; // a test's own answer for a request (nothing: the camp's), which it may hold back
const asked: string[] = [];
let bytes = 0; // what the camp sent, in all
beforeEach(() => {
  asked.length = 0; bytes = 0; reply = null; camp = {};
  vi.useFakeTimers();
  // What the page's request helper reads of an answer, with no stream to wait on.
  const answered = (status: number, text: string) => ({ status, ok: status < 400, statusText: "", text: async () => text });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    if (!path.startsWith("/api/conversation?")) return answered(200, JSON.stringify({ side: [] })); // (the side notes ask for theirs)
    asked.push(path);
    const id = new URL(path, "http://x").searchParams.get("id")!;
    const mine = (await reply?.(path)) ?? (() => {
      const c = camp[id];
      const part = c && answerTo(path, c.total, { thread: id, ...c.shape });
      return part ? { status: 200, body: part } : { status: 404, body: { error: "That run isn't in this conversation." } };
    })();
    const text = JSON.stringify(mine.body);
    bytes += text.length;
    return answered(mine.status, text);
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Probe({ thread, again, store }: { thread: string; again?: number; store: FeedStore }) {
  const past = usePast(thread, again);
  return <Feed store={store} onReply={() => {}} onExample={() => {}} view={{ kind: "conversation", id: thread }} past={past.items} reading={past} />;
}
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const rows = (within_: HTMLElement = document.body) => [...within_.querySelectorAll<HTMLElement>("article.exp")].map((a) => a.dataset.id);
const span = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => runId(from + i));
const older = () => screen.getByRole("button", { name: /Load older|Loading…|Try again/ });
const line = () => document.querySelector(".feed-older")!.textContent;
const params = (url: string) => Object.fromEntries(new URL(url, "http://x").searchParams);

test("a 5,000-run conversation asks for its newest part and draws that: thirty rows, not five thousand", async () => {
  camp.c1 = { total: 5000 };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  expect(asked).toHaveLength(1);
  expect(params(asked[0])).toEqual({ id: "c1", last: String(PAST_RUNS) });
  expect(rows()).toEqual(span(4970, 5000));
  expect(screen.getByRole("heading", { name: "Ask 4999" })).toBeTruthy();
  expect(line()).toContain("4,970 earlier runs aren't shown.");
  const whole = JSON.stringify(answerTo("/api/conversation?id=c1", 5000)).length;
  expect(bytes * 100).toBeLessThan(whole); // under a hundredth of what the whole conversation is
}, 30_000);

// From here on the stand-in camp sends five runs at a time (a camp sends fewer than asked when runs
// are large), so each step draws a handful of cards: a conversation of twelve runs is 7 to 11, then
// 2 to 6, then 0 and 1.
const FIVE = { most: 5 };

test("Load older reads the page before, says it's loading, and adds each run once, in order, down to the first", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  expect(rows()).toEqual(span(7, 12));
  expect(line()).toContain("7 earlier runs aren't shown.");

  let letGo!: () => void;
  reply = (url) => (params(url).before ? new Promise<undefined>((r) => { letGo = () => r(undefined); }) : undefined);
  fireEvent.click(older());
  await settle();
  expect(older().textContent).toBe("Loading…");
  expect((older() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(older()); // pressed again while it's reading: nothing more is asked
  await settle();
  expect(asked).toHaveLength(2);
  expect(params(asked[1])).toEqual({ id: "c1", last: String(PAST_RUNS), before: "r7" });
  letGo();
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(line()).toContain("2 earlier runs aren't shown.");
  expect(older().textContent).toBe("Load older");

  reply = null;
  fireEvent.click(older());
  await settle();
  expect(params(asked[2]).before).toBe("r2");
  expect(rows()).toEqual(span(0, 12));
  expect(document.querySelector(".feed-older")).toBeNull(); // the first run is here: nothing more to load
  expect(asked).toHaveLength(3);
});

test("one earlier run is said as one", async () => {
  camp.c1 = { total: 6, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  expect(line()).toContain("1 earlier run isn't shown.");
});

test("a page that couldn't be read says so, and can be asked for again", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  reply = (url) => (params(url).before ? { status: 500, body: { error: "The camp fell over" } } : undefined);
  fireEvent.click(older());
  await settle();
  expect(line()).toContain("The earlier runs couldn't be loaded.");
  expect(older().textContent).toBe("Try again");
  expect(rows()).toEqual(span(7, 12)); // what was there is still there
  reply = null;
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(older().textContent).toBe("Load older");
});

test("a short conversation, and one from a camp that sends everything, are shown whole with nothing to load", async () => {
  camp.c1 = { total: 3 };
  const { unmount } = render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  expect(rows()).toEqual(span(0, 3));
  expect(document.querySelector(".feed-older")).toBeNull();
  unmount();
  // A camp from before parts ignores last= and answers with every event.
  reply = () => ({ status: 200, body: { events: Array.from({ length: 8 }, (_, i) => runEvents(i, { thread: "c2" })).flat() } });
  render(<Probe thread="c2" store={createFeedStore()} />);
  await settle();
  expect(rows()).toEqual(span(0, 8));
  expect(document.querySelector(".feed-older")).toBeNull();
});

test("opening another conversation and coming back starts from the newest part again, with no run twice", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  camp.c2 = { total: 2 };
  const store = createFeedStore();
  const { rerender } = render(<Probe thread="c1" store={store} />);
  await settle();
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
  rerender(<Probe thread="c2" store={store} />);
  await settle();
  expect(rows()).toEqual(span(0, 2));
  rerender(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(7, 12));
  expect(line()).toContain("7 earlier runs aren't shown.");
});

test("an older page that lands after you've left for another conversation isn't put into it", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  camp.c2 = { total: 9, shape: FIVE };
  const store = createFeedStore();
  const { rerender } = render(<Probe thread="c1" store={store} />);
  await settle();
  let letGo!: () => void;
  reply = (url) => (params(url).before ? new Promise<undefined>((r) => { letGo = () => r(undefined); }) : undefined);
  fireEvent.click(older());
  await settle();
  rerender(<Probe thread="c2" store={store} />);
  await settle();
  expect(rows()).toEqual(span(4, 9));
  expect(older().textContent).toBe("Load older"); // the other conversation's read isn't this one's
  letGo();
  await settle();
  expect(rows()).toEqual(span(4, 9));
});

test("read afresh after a gap, the older runs you'd loaded stay, the newer ones come in, and no run is there twice", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  const { rerender } = render(<Probe thread="c1" store={store} again={0} />);
  await settle();
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
  camp.c1 = { total: 14, shape: FIVE }; // two runs while the page was away
  rerender(<Probe thread="c1" store={store} again={1} />);
  await settle();
  expect(rows()).toEqual(span(2, 14));
  expect(line()).toContain("2 earlier runs aren't shown.");
  // Away so long that the newest part doesn't reach what was held: it starts again from the newest.
  camp.c1 = { total: 40, shape: FIVE };
  rerender(<Probe thread="c1" store={store} again={2} />);
  await settle();
  expect(rows()).toEqual(span(35, 40));
});

test("the run asked before has left the conversation: it's read again instead of failing for good", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  reply = (url) => (params(url).before ? { status: 404, body: { error: "That run isn't in this conversation." } } : undefined);
  fireEvent.click(older());
  await settle();
  expect(asked.map((u) => params(u).before)).toEqual([undefined, "r7", undefined]);
  expect(older().textContent).toBe("Load older");
  expect(rows()).toEqual(span(7, 12));
});

// ---------- With the live feed ----------
let seq = 0;
// The store tells the page of a change a moment later (once a frame or so): the clock is moved past it.
const live = (store: FeedStore, events: CampEvent[]) => act(async () => { for (const e of events) store.apply({ ...e, seq: ++seq }); await vi.advanceTimersByTimeAsync(40); });

test("live events sit right with a part: a new run goes on the end, a run in both is shown once, one that isn't loaded makes no row and is there when its page is read", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  render(<Probe thread="c1" store={store} />);
  await settle();
  // A run the page already holds arrives on the stream as well (the replay after a reconnect).
  await live(store, runEvents(11, { thread: "c1" }));
  expect(rows()).toEqual(span(7, 12));
  // A new run starts and ends.
  await live(store, runEvents(12, { thread: "c1" }));
  expect(rows()).toEqual(span(7, 13));
  // Something said in a run that isn't on the page, and whose start the stream never sent.
  await live(store, [{ ...runEvents(3, { thread: "c1" })[1], text: "A late word in run 3" } as CampEvent]);
  expect(rows()).toEqual(span(7, 13));
  expect(screen.queryByText("A late word in run 3")).toBeNull();
  // The camp's record has that late word: reading the run's page brings it, and each run is there once.
  camp.c1 = { total: 12, shape: { ...FIVE, say: (i) => (i === 3 ? "A late word in run 3" : `Answer ${i}`) } };
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 13));
  expect(screen.getByText("A late word in run 3")).toBeTruthy();
});

test("a run of an older page that the live feed holds too is shown once (live, where the live feed has it)", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  await live(store, runEvents(4, { thread: "c1" })); // seen live before the conversation was opened
  render(<Probe thread="c1" store={store} />);
  await settle();
  fireEvent.click(older());
  await settle();
  const all = rows();
  expect(new Set(all).size).toBe(all.length);
  expect([...all].sort()).toEqual(span(2, 12).sort());
});

test("a second window on the same conversation: each reads its own part, and both end with the same rows after the same events", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const one = createFeedStore(), two = createFeedStore();
  const a = render(<Probe thread="c1" store={one} />);
  const b = render(<Probe thread="c1" store={two} />);
  await settle();
  fireEvent.click(within(a.container).getByRole("button", { name: "Load older" })); // only the first window goes back
  await settle();
  const next = runEvents(12, { thread: "c1" });
  await act(async () => { for (const [i, e] of next.entries()) { one.apply({ ...e, seq: 900 + i }); two.apply({ ...e, seq: 900 + i }); one.apply({ ...e, seq: 900 + i }); } await vi.advanceTimersByTimeAsync(40); }); // (and one of them is sent it twice)
  expect(rows(a.container)).toEqual(span(2, 13));
  expect(rows(b.container)).toEqual(span(7, 13));
});

// ---------- What waits on you in an old run ----------
test("a question waiting in a run far older than the newest part is on the page, above the line: the jump to it finds its card", async () => {
  camp.c1 = { total: 5000, shape: { ...FIVE, open: [12], asks: { 12: "q-old" } } };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  expect(rows()).toEqual(["r12", ...span(4995, 5000)]);
  const card = document.getElementById("ask-q-old"); // what "next decision" scrolls to (app/hooks/useJumps.ts)
  expect(card).toBeTruthy();
  expect(card!.closest("article.exp")!.getAttribute("data-id")).toBe("r12");
  // It sits above the line, since the runs between it and the newest aren't shown; one of the 4,970 older runs is here.
  const feed = document.getElementById("feed")!;
  const order = [...feed.querySelectorAll("article.exp, .feed-older")].map((el) => (el.classList.contains("feed-older") ? "line" : el.getAttribute("data-id")));
  expect(order.slice(0, 3)).toEqual(["r12", "line", "r4995"]);
  expect(line()).toContain("4,994 earlier runs aren't shown."); // 4,995 before the newest five, and one of them is here
});

// ---------- The reader's place ----------
test("Load older keeps you where you were: the card you were looking at stays put, and nothing is called new", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  // A stand-in for layout: every card is 100 tall, under one another, in a box 300 tall.
  const feedTop = () => (document.getElementById("feed") as HTMLElement).scrollTop;
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const cards = [...document.querySelectorAll("article.exp")];
    const at = cards.indexOf(this);
    const top = at < 0 ? 0 : at * 100 - feedTop();
    return { top, bottom: top + (at < 0 ? 300 : 100), left: 0, right: 0, width: 0, height: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  try {
    render(<Probe thread="c1" store={createFeedStore()} />);
    await settle();
    const feed = document.getElementById("feed") as HTMLElement;
    Object.defineProperty(feed, "scrollHeight", { configurable: true, get: () => document.querySelectorAll("article.exp").length * 100 });
    Object.defineProperty(feed, "clientHeight", { configurable: true, get: () => 300 });
    // You scroll up to the top: run 7's card is at the top of what you see.
    feed.scrollTop = 200;
    fireEvent.scroll(feed);
    feed.scrollTop = 0;
    fireEvent.scroll(feed);
    expect(screen.getByText("Jump to latest")).toBeTruthy();
    const card = () => document.querySelector<HTMLElement>('article.exp[data-id="r7"]')!;
    expect(card().getBoundingClientRect().top).toBe(0);

    fireEvent.click(older());
    await settle();
    expect(rows()).toEqual(span(2, 12));
    expect(feed.scrollTop).toBe(500); // five cards went in above
    expect(card().getBoundingClientRect().top).toBe(0); // and run 7 is where it was
    expect(screen.getByText("Jump to latest")).toBeTruthy();
    expect(screen.queryByText("New messages")).toBeNull();
    expect(document.querySelector(".arrived")).toBeNull();
  } finally { rect.mockRestore(); }
});
