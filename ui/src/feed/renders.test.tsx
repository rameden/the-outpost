// How many components are drawn when something happens in a long conversation, counted over the
// whole page (App), so a prop or a context value made afresh above the feed counts too. A word
// streamed in has to cost what its own card costs, not what the conversation holds: the feed's
// items are memoised (Nodes.tsx, log/Log.tsx), and one inline callback on the way down undoes it.
// Counts, not times: the same on any machine. A limit that fails says which components were drawn.
import type { ReactElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// React tells its DevTools hook of every commit; the hook has to be there before React loads.
// Each commit is walked for the components it drew: new ones, and ones whose function ran again.
const drawn = vi.hoisted(() => {
  type Fiber = { tag: number; flags: number; type: any; alternate: Fiber | null; child: Fiber | null; sibling: Fiber | null };
  const names = new Map<string, number>();
  const COMPONENTS = new Set([0, 1, 11, 14, 15]); // function, class, forwardRef, memo, simple memo
  const PERFORMED_WORK = 1;
  const nameOf = ({ type }: Fiber): string => type?.displayName || type?.name || type?.render?.name || type?.type?.name || "unnamed";
  (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(), supportsFiber: true, isDisabled: false, inject: () => 1, checkDCE() {},
    onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onScheduleFiberRoot() {}, setStrictMode() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      const left = [root.current];
      for (let f = left.pop(); f; f = left.pop()) {
        if (COMPONENTS.has(f.tag) && (!f.alternate || f.flags & PERFORMED_WORK)) names.set(nameOf(f), (names.get(nameOf(f)) ?? 0) + 1);
        if (f.alternate && f.child === f.alternate.child) continue; // nothing under it was touched
        for (let c = f.child; c; c = c.sibling) left.push(c);
      }
    },
  };
  return names;
});

import type { CampEvent } from "../types/camp.ts";
import { App } from "../app/App.tsx";
import { Feed } from "./Feed.tsx";
import { createFeedStore, type FeedStore } from "./store.ts";
import { markFindings } from "../stores/findings.store.ts";
import { usePast } from "./conversation.ts";
import { answerTo } from "./past.fixtures.ts";

vi.mock("@xterm/xterm", () => ({ Terminal: class { options = {}; loadAddon() {} open() {} focus() {} dispose() {} write() {} reset() {} onData() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

// Long pages, and a busy machine takes its time over them: nothing here is about how long.
vi.setConfig({ testTimeout: 60_000 });

const RUNS = 300;
const at = (n: number) => new Date(Date.UTC(2026, 11, 20, 9, 0, n)).toISOString();
const qm = { who: "Quartermaster", emoji: "", depth: 0 };
const review = (i: number) => `Looked it over.\n\n\`\`\`findings\n${JSON.stringify([{ title: `Null check missing in ${i}`, severity: "blocker", file: `src/${i}.ts`, line: 12 }])}\n\`\`\``;

// Finished runs: a message and an answer each, and a review with a finding in every tenth.
function finished(thread: string, runs: number): CampEvent[] {
  return Array.from({ length: runs }, (_, i) => {
    const id = `${thread}-r${i}`;
    return [
      { type: "expedition_start", id, task: `Ask ${i}`, source: "user", thread },
      { type: "text", ...qm, text: i % 10 ? `Answer ${i}. **Bold** and \`code\`.` : review(i), expeditionId: id },
      { type: "expedition_end", id, status: "done", text: "Done", changed: 0 },
    ];
  }).flat().map((e, i) => ({ ...e, seq: i + 1, time: at(i) }) as CampEvent);
}

const conversation = (id: string) => ({ id, title: id, project: "general", created: at(0), updated: at(1), agent: "quartermaster", direct: false, expeditions: [`${id}-r0`], status: "done" });
const camp = {
  characters: [], quests: [], queued: [], parallel: 3, limits: [], pausedUntil: null, pauseMessage: null, spend: { today: 0, week: 0, total: 0 }, budgetUsd: null, runtime: "api", login: null,
  history: { conversations: [conversation("c1"), conversation("c2")], projects: [{ id: "general", name: "General" }] },
  prs: [], packs: [], links: [], memory: [], memoryProposals: [], wiki: [], settings: { memoryCare: { tidy: false, suggest: false } },
};

beforeEach(() => {
  // A fixed clock, two hours on from the events (at, above): a row's "2h 0m" doesn't turn over between
  // one draw and the next. (Under an hour on, it would count seconds, and turn over on every draw.)
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 20, 11, 0, 50) });
  localStorage.clear();
  history.replaceState(null, "", "/c/c1");
  vi.stubGlobal("fetch", vi.fn((path: string) => {
    if (path.startsWith("/api/state")) return Promise.resolve(new Response(JSON.stringify(camp)));
    if (path.startsWith("/api/conversation?id=c1")) return Promise.resolve(new Response(JSON.stringify({ events: finished("c1", RUNS) })));
    return new Promise(() => {}); // the rest of the page's reads never answer, so none of them draws anything
  }));
  vi.stubGlobal("EventSource", class {
    readyState = 1; close() {}
    addEventListener(name: string, heard: (ev: { data: string }) => void) { if (name === "hello") setTimeout(() => heard({ data: JSON.stringify({ bootId: "b1" }) })); }
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const settle = (ms = 300) => act(() => vi.advanceTimersByTimeAsync(ms));
let seq = 0;
beforeEach(() => { seq = 100_000; });
// One event the camp sends, and what the page drew for it.
async function drawnBy(store: FeedStore, event: object) {
  await settle();
  drawn.clear();
  act(() => { store.apply({ ...event, seq: ++seq, time: at(5000 + seq) } as CampEvent); vi.advanceTimersByTime(20); }); // the store tells React once per frame
  const all = [...drawn].sort((a, b) => b[1] - a[1]);
  const count = all.reduce((sum, [, n]) => sum + n, 0);
  return { count, most: all.slice(0, 8).map(([name, n]) => `${name} ${n}`).join(", ") };
}
const delta = (expeditionId: string, text = "word ") => ({ type: "text_delta", ...qm, delta: text, expeditionId });

async function openPage() {
  const store = createFeedStore();
  const page = render(<App store={store} />);
  for (let i = 0; i < 20 && page.container.querySelectorAll("article.exp").length < RUNS; i++) await settle(50);
  expect(page.container.querySelectorAll("article.exp")).toHaveLength(RUNS);
  return { store, page };
}

// The limits are about double what each takes now (in the comments, at 300 runs), and a tenth or less
// of what it took when every event drew every item again.
describe("what an event draws in a conversation of 300 runs", () => {
  const start = (id: string, thread: string) => ({ type: "expedition_start", id, task: "Another", source: "user", thread });

  test("a word streamed in, in another conversation and in the open one", async () => {
    const { store } = await openPage();
    await drawnBy(store, start("x2", "c2"));
    await drawnBy(store, delta("x2"));
    const elsewhere = await drawnBy(store, delta("x2")); // 40, most of them the findings dock's rows (642 before)
    expect(elsewhere.count, elsewhere.most).toBeLessThan(80);

    await drawnBy(store, start("x1", "c1"));
    await drawnBy(store, delta("x1"));
    const here = await drawnBy(store, delta("x1")); // 64 (870 before)
    expect(here.count, here.most).toBeLessThan(130);
  });

  // Every finished message loses its Edit while a run is out and gets it back after, so these grow
  // with the conversation: by one small component a run, and by the button's three.
  test("a run starting and ending", async () => {
    const { store } = await openPage();
    const started = await drawnBy(store, start("x1", "c1")); // 646 (10,457 before)
    expect(started.count, started.most).toBeLessThan(1000);
    const ended = await drawnBy(store, { type: "expedition_end", id: "x1", status: "done", text: "Done", changed: 0 }); // 1,115 (2,222 before)
    expect(ended.count, ended.most).toBeLessThan(1500);
  });

  test("a word streamed in, on All runs", async () => {
    const store = createFeedStore();
    for (const e of finished("c1", RUNS)) store.apply(e);
    const page = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
    expect(page.container.querySelectorAll("article.exp")).toHaveLength(100); // what the live feed keeps
    await drawnBy(store, start("x2", "c2"));
    await drawnBy(store, delta("x2"));
    const all = await drawnBy(store, delta("x2")); // 27 (294 before)
    expect(all.count, all.most).toBeLessThan(60);
  });
});

// The other side of it: an item that's kept as it was drawn mustn't hide a change. After every
// event, the page that has been open all along reads the same as one opened just now.
describe("everything that changes in place is drawn", () => {
  const scout = { who: "Scout", emoji: "", depth: 1, questId: "q1", expeditionId: "a" };
  const run = { expeditionId: "a" };
  const events: object[] = [
    ...finished("c1", 3),
    { type: "expedition_start", id: "a", task: "Look into it", source: "user", thread: "c1" },
    delta("a", "Thinking"), delta("a", " it over"),
    { type: "text", ...qm, text: "Thought it over.", ...run },
    { type: "ask", id: "k1", kind: "plan", title: "The plan", body: "1. Read\n2. Change", ...run },
    { type: "explained", id: "k1", text: "It reads, then changes.", ...run },
    { type: "answered", id: "k1", answer: "", why: "you", ...run },
    { type: "plan", steps: [{ n: 1, text: "Read" }, { n: 2, text: "Change" }], ...run },
    { type: "dispatch", ...scout, step: 1, brief: "Read it" },
    { type: "tool", ...scout, tool: "read_file", input: "src/a.ts" },
    { type: "text_delta", ...scout, delta: "Reading" }, { type: "text_delta", ...scout, delta: " on" },
    { type: "notice", ...scout, text: "Asked again", retry: true },
    { type: "route", ...scout, model: "claude-haiku-5-5", choice: "fast", trigger: "retry", reason: "A small job.", switched: true },
    { type: "quest_tree", ...scout, link: "app", branch: "scout-1", state: "working" },
    { type: "quest_tree", ...scout, link: "app", branch: "scout-1", state: "merged", files: 2 },
    { type: "process", ...scout, id: "p1", state: "started", command: "npm run dev" },
    { type: "process", ...scout, id: "p1", state: "ready", command: "npm run dev", port: 5173 },
    { type: "process", ...scout, id: "p1", state: "exited", command: "npm run dev", exitCode: 0 },
    { type: "ask", id: "k2", kind: "shell", title: "Run a command", body: "rm -r dist", questId: "q1", ...run },
    { type: "answered", id: "k2", answer: "no", why: "you", ...run },
    { type: "file", ...scout, path: "camp/agents/scout/outputs/notes.md", change: "created", bytes: 1200 },
    { type: "text", ...scout, text: review(77) },
    { type: "return", ...scout, status: "failed" },
    { type: "dispatch", ...scout, questId: "q2", step: 1, brief: "Read it" }, // the step tried again
    { type: "return", ...scout, questId: "q2", status: "done" },
    { type: "steer", id: "a", text: "Also the tests" },
    { type: "text", ...qm, text: "All read.", ...run },
    { type: "expedition_end", id: "a", status: "stopped", text: "Stopped", changed: 1 },
    { type: "feedback", id: "a", rating: "up", note: "Good" },
    { type: "expedition_start", id: "b", task: "Go on", source: "user", thread: "c1", replyTo: "a" },
    { type: "carried_on", id: "a", by: "b" },
    { type: "expedition_end", id: "b", status: "done", text: "Done", changed: 0 },
  ];
  const conversationView = (id: string) => ({ kind: "conversation", id }) as const;
  const feed = (store: FeedStore, view: ReturnType<typeof conversationView>, stopInBox?: string) =>
    <Feed store={store} view={view} stopInBox={stopInBox} onReply={noReply} onExample={noReply} />;
  const noReply = () => {};
  // Left out: what React numbers by page (its ids), and a line on its way out (a Fold closing).
  const drawnIn = (box: HTMLElement) => {
    const all = box.cloneNode(true) as HTMLElement;
    for (const shut of all.querySelectorAll(".lg-fold.shut")) shut.remove();
    return all.innerHTML.replace(/(id|for|aria-[a-z]+)="[^"]*[_«:]r[^"]*"/g, "$1");
  };
  function likeNew(open: HTMLElement, ui: ReactElement, after: string) {
    const fresh = render(ui);
    expect(drawnIn(open), after).toBe(drawnIn(fresh.container));
    fresh.unmount();
  }

  test("event by event, and when the conversation or the message box's Stop changes", () => {
    const store = createFeedStore();
    const c1 = conversationView("c1"), c2 = conversationView("c2");
    const open = render(feed(store, c1));
    let before = drawnIn(open.container);
    const unseen: string[] = [];
    events.forEach((e, i) => {
      act(() => { store.apply({ ...e, seq: i + 1, time: at(i) } as CampEvent); vi.advanceTimersByTime(20); });
      const type = (e as { type: string }).type;
      likeNew(open.container, feed(store, c1), `after ${type} (${i})`);
      const now = drawnIn(open.container);
      if (now === before) unseen.push(type);
      before = now;
      if (type === "steer") for (const inBox of ["a", undefined]) { // its Stop goes to the message box, and comes back
        open.rerender(feed(store, c1, inBox));
        expect(open.container.querySelectorAll(".run-stop")).toHaveLength(inBox ? 0 : 1);
      }
    });
    expect(unseen).toEqual(["route", "process"]); // the model it's on, and a process's port: only an open row says them

    for (const e of finished("c2", 3)) store.apply({ ...e, seq: e.seq + 1000 } as CampEvent);
    open.rerender(feed(store, c2));
    likeNew(open.container, feed(store, c2), "another conversation");
    expect(open.container.querySelectorAll("article.exp")).toHaveLength(3);
  });

  test("a finding sent to be fixed is marked in the review it's in", () => {
    const store = createFeedStore();
    for (const e of finished("c1", 3)) store.apply(e);
    store.apply({ type: "expedition_start", id: "a", task: "Fix it", source: "user", thread: "c1", seq: 100, time: at(100) } as CampEvent); // (it's marked while something is out)
    const open = render(feed(store, conversationView("c1")));
    const box = () => open.container.querySelector<HTMLInputElement>(".finding input")!;
    expect(box().disabled).toBe(false);
    act(() => markFindings([{ title: "Null check missing in 0", severity: "blocker", file: "src/0.ts", line: 12, detail: "" }], "sent"));
    expect(open.container.querySelector(".finding")!.textContent).toContain("sent");
  });
});

// A long conversation is read a part at a time (past.ts). The runs Load older reads back are drawn;
// the ones already there are the same cards as before, and aren't.
describe("what Load older draws", () => {
  const nothing = () => {}; // (the same function each draw, as the page's own are: a new one would draw every item again)
  const long = { kind: "conversation", id: "long" } as const;
  function Long({ store }: { store: FeedStore }) {
    const past = usePast("long");
    return <Feed store={store} onReply={nothing} onExample={nothing} view={long} past={past.items} reading={past} />;
  }

  test("the thirty runs read back, and none of the thirty already on the page", async () => {
    vi.stubGlobal("fetch", vi.fn((path: string) => (path.startsWith("/api/conversation?id=long")
      ? Promise.resolve(new Response(JSON.stringify(answerTo(path, 90, { thread: "long" }))))
      : new Promise(() => {}))));
    const page = render(<Long store={createFeedStore()} />);
    const rows = () => page.container.querySelectorAll("article.exp").length;
    for (let i = 0; i < 20 && rows() < 30; i++) await settle(50);
    expect(rows()).toBe(30);
    await settle();
    drawn.clear();
    act(() => { page.container.querySelector<HTMLButtonElement>(".feed-older button")!.click(); });
    for (let i = 0; i < 20 && rows() < 60; i++) await settle(50);
    expect(rows()).toBe(60);
    const most = [...drawn].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => `${name} ${n}`).join(", ");
    expect(drawn.get("ExpeditionCard"), most).toBe(30);
    expect(drawn.get("NodeView") ?? 0, most).toBeLessThanOrEqual(60); // each new run's card and its answer
  });
});
