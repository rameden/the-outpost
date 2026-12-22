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
const posted: { path: string; body: Record<string, unknown> }[] = []; // what the page sent the camp to do
let bytes = 0; // what the camp sent, in all
beforeEach(() => {
  asked.length = 0; posted.length = 0; bytes = 0; reply = null; camp = {};
  vi.useFakeTimers();
  // What the page's request helper reads of an answer, with no stream to wait on.
  const answered = (status: number, text: string) => ({ status, ok: status < 400, statusText: "", text: async () => text });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "POST") { // a changed message sent again: the copy that's made, then the send into it
      posted.push({ path, body: JSON.parse(init.body ?? "{}") });
      return answered(200, JSON.stringify(path === "/api/fork" ? { ok: true, thread: "copy", expedition: "copy-run", restored: [], skipped: [] } : { thread: "copy" }));
    }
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
  expect(older().getAttribute("aria-disabled")).toBe("true");
  expect((older() as HTMLButtonElement).disabled).toBe(false); // said, not made so: a disabled button drops the keyboard's focus
  fireEvent.click(older()); // pressed again while it's reading: nothing more is asked
  await settle();
  expect(asked).toHaveLength(2);
  expect(params(asked[1])).toEqual({ id: "c1", last: String(PAST_RUNS), before: "r7" });
  letGo();
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(line()).toContain("2 earlier runs aren't shown.");
  expect(older().textContent).toBe("Load older");
  expect(older().hasAttribute("aria-disabled")).toBe(false);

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

test("a run of an older page that the live feed holds too is left out until its page is read, then shown once, live, in its place", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  await live(store, runEvents(4, { thread: "c1" })); // seen live before the conversation was opened
  render(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(7, 12)); // not on the end, as if it were the newest
  expect(line()).toContain("7 earlier runs aren't shown.");
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
});

// The live feed is filled apart from the part that's read: the camp replays its last events to a
// page that connects, and a tab kept open keeps the runs it saw. So it can hold runs older than the
// part reaches back to. The page says and does everything by one account of which runs are on it.
const editOn = (id: string) => {
  const card = document.querySelector<HTMLElement>(`article.exp[data-id="${id}"]`)!;
  return { card, button: [...card.querySelectorAll("button")].find((b) => b.textContent === "Edit") };
};

test("thin runs: the live feed holds the whole conversation and the part its newest five: the line counts what isn't on the page, and each Load older shows", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  for (let i = 0; i < 12; i++) await live(store, runEvents(i, { thread: "c1" }));
  render(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(7, 12));
  expect(line()).toContain("7 earlier runs aren't shown.");
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(line()).toContain("2 earlier runs aren't shown.");
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(0, 12));
  expect(document.querySelector(".feed-older")).toBeNull();
  expect(asked).toHaveLength(3);
});

test("heavy runs: the live feed reaches further back than the part: Edit on the oldest run shown forks from the run before it, and is never taken for the first message", async () => {
  camp.c1 = { total: 5000, shape: FIVE };
  const store = createFeedStore();
  for (let i = 4992; i < 5000; i++) await live(store, runEvents(i, { thread: "c1" }));
  render(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(4995, 5000));
  expect(line()).toContain("4,995 earlier runs aren't shown.");
  const oldest = editOn("r4995");
  fireEvent.click(oldest.button!);
  await settle();
  expect(oldest.card.querySelector(".ask-editor-note")!.textContent).toContain("a copy of this one up to the message before");
  expect(oldest.card.querySelector(".ask-editor-files")!.textContent).toContain("this run and the 4 after it");
  fireEvent.click(within(oldest.card).getByRole("button", { name: "Send" }));
  await settle();
  expect(posted.map((p) => [p.path, p.body.id ?? p.body.replyTo])).toEqual([["/api/fork", "r4994"], ["/api/send", "copy-run"]]);
  // Its page read, the runs the live feed had are in their places, and the same holds one page up.
  posted.length = 0;
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(4990, 5000));
  const live92 = editOn("r4992");
  fireEvent.click(live92.button!);
  await settle();
  expect(live92.card.querySelector(".ask-editor-files")!.textContent).toContain("this run and the 7 after it");
  fireEvent.click(within(live92.card).getByRole("button", { name: "Send" }));
  await settle();
  expect(posted[0]).toEqual({ path: "/api/fork", body: { id: "r4991", rewind: false } });
});

test("a tab kept open through more runs than a part holds, another conversation opened and this one come back to", async () => {
  camp.c1 = { total: 2 };
  camp.c2 = { total: 1 };
  const store = createFeedStore();
  const { rerender } = render(<Probe thread="c1" store={store} />);
  await settle();
  for (let i = 2; i < 12; i++) await live(store, runEvents(i, { thread: "c1" }));
  expect(rows()).toEqual(span(0, 12)); // read whole when it was two runs, and the ten since came in live
  expect(document.querySelector(".feed-older")).toBeNull();
  const first = editOn("r0");
  fireEvent.click(first.button!);
  await settle();
  expect(first.card.querySelector(".ask-editor-note")!.textContent).toContain("This is the first message"); // the camp said so: it was read from the start
  camp.c1 = { total: 12, shape: FIVE };
  rerender(<Probe thread="c2" store={store} />);
  await settle();
  rerender(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(7, 12)); // the newest part; the live feed still has all twelve
  expect(line()).toContain("7 earlier runs aren't shown.");
  const oldest = editOn("r7");
  fireEvent.click(oldest.button!);
  await settle();
  expect(oldest.card.querySelector(".ask-editor-note")!.textContent).toContain("a copy of this one up to the message before");
  fireEvent.click(within(oldest.card).getByRole("button", { name: "Send" }));
  await settle();
  expect(posted[0]).toEqual({ path: "/api/fork", body: { id: "r6", rewind: false } });
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
});

test("until the conversation has been read, a live run isn't taken for its first message: Edit isn't offered where the run before isn't known", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  for (const i of [10, 11]) await live(store, runEvents(i, { thread: "c1" }));
  let letGo!: () => void;
  reply = () => new Promise<undefined>((r) => { letGo = () => r(undefined); });
  render(<Probe thread="c1" store={store} />);
  await settle();
  expect(rows()).toEqual(span(10, 12)); // the read hasn't answered: what the live feed has
  expect(editOn("r10").button).toBeUndefined();
  expect(editOn("r11").button).toBeTruthy(); // it follows the one above it
  letGo();
  await settle();
  expect(rows()).toEqual(span(7, 12));
  expect(editOn("r10").button).toBeTruthy();
  expect(editOn("r7").button).toBeTruthy(); // the camp named the run before it
});

test("an older page with nothing in it, where the page believed there were runs: the conversation is read again, not asked the same thing for good", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  camp.c1 = { total: 5, shape: FIVE }; // the runs before have gone (the camp filed them elsewhere)
  reply = (url) => (params(url).before ? { status: 200, body: { events: [], runs: [], total: 5, inRepo: false } } : undefined);
  fireEvent.click(older());
  await settle();
  expect(asked.map((u) => params(u).before)).toEqual([undefined, "r7", undefined]);
  expect(rows()).toEqual(span(0, 5));
  expect(document.querySelector(".feed-older")).toBeNull();
});

test("how a load is going is each conversation's own: one's page answering doesn't free the other's control", async () => {
  camp.c1 = { total: 12, shape: FIVE }; camp.c2 = { total: 12, shape: FIVE };
  const store = createFeedStore();
  const held: Record<string, () => void> = {};
  reply = (url) => (params(url).before ? new Promise<undefined>((r) => { held[params(url).id] = () => r(undefined); }) : undefined);
  const { rerender } = render(<Probe thread="c1" store={store} />);
  await settle();
  fireEvent.click(older());
  await settle();
  rerender(<Probe thread="c2" store={store} />);
  await settle();
  fireEvent.click(older());
  await settle();
  expect(older().textContent).toBe("Loading…");
  held.c1();
  await settle();
  expect([older().textContent, older().getAttribute("aria-disabled")]).toEqual(["Loading…", "true"]); // its own page is still on its way
  held.c2();
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(older().textContent).toBe("Load older");
  rerender(<Probe thread="c1" store={store} />);
  await settle();
  expect(older().textContent).toBe("Load older"); // and the first one's has been let go of
});

// ---------- With the keyboard, and read aloud ----------
test("the control keeps the focus through a load; when the last runs are in and the line goes, focus is on the first run they brought", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  let letGo!: () => void;
  reply = (url) => (params(url).before ? new Promise<undefined>((r) => { letGo = () => r(undefined); }) : undefined);
  const control = older();
  control.focus();
  fireEvent.click(control);
  await settle();
  expect(document.activeElement).toBe(control); // loading: said to be disabled, still the same button
  letGo();
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect(document.activeElement).toBe(older());
  reply = null;
  fireEvent.click(older());
  await settle();
  expect(document.querySelector(".feed-older")).toBeNull();
  expect((document.activeElement as HTMLElement).dataset.id).toBe("r0");
});

test("older runs going in aren't read out one by one: the thread is quiet while they do, and one line says what was loaded", async () => {
  camp.c1 = { total: 12, shape: FIVE };
  render(<Probe thread="c1" store={createFeedStore()} />);
  await settle();
  const feed = document.getElementById("feed")!;
  const told = () => screen.getByRole("status").textContent;
  expect([feed.getAttribute("aria-live"), feed.hasAttribute("aria-busy"), told()]).toEqual(["polite", false, ""]);
  fireEvent.click(older());
  await settle();
  expect(rows()).toEqual(span(2, 12));
  expect([feed.getAttribute("aria-live"), feed.getAttribute("aria-busy")]).toEqual(["off", "true"]);
  expect(told()).toBe("5 earlier runs loaded. 2 more aren't shown.");
  expect(feed.contains(screen.getByRole("status"))).toBe(false); // said outside the thread, which is quiet
  await settle(1500);
  expect([feed.getAttribute("aria-live"), feed.hasAttribute("aria-busy")]).toEqual(["polite", false]); // the answer being written is read out again
  fireEvent.click(older());
  await settle();
  expect(told()).toBe("2 earlier runs loaded. That's the start of the conversation.");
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

test("an old run that's still going is in the live feed too (the stream sends it whole): it's drawn from there, once, above the line", async () => {
  const shape = { ...FIVE, open: [12] };
  camp.c1 = { total: 5000, shape };
  const store = createFeedStore();
  await live(store, runEvents(12, { thread: "c1", ...shape }));
  render(<Probe thread="c1" store={store} />);
  await settle();
  const order = () => [...document.getElementById("feed")!.querySelectorAll("article.exp, .feed-older")].map((el) => (el.classList.contains("feed-older") ? "line" : el.getAttribute("data-id")));
  expect(order()).toEqual(["r12", "line", ...span(4995, 5000)]);
  expect(line()).toContain("4,994 earlier runs aren't shown.");
  // What it says next comes in on the stream, into the card that's there.
  await live(store, [{ ...runEvents(12, { thread: "c1" })[1], text: "Still at it" } as CampEvent]);
  expect(within(document.querySelector<HTMLElement>('article.exp[data-id="r12"]')!).getByText("Still at it")).toBeTruthy();
  expect(order()).toEqual(["r12", "line", ...span(4995, 5000)]);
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
