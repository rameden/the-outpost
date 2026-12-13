// Bounding the live feed's memory (trimFeed): a tab left open keeps the newest finished cards, by
// count and by size, never lets go of work that's going or waiting on you, and reads older runs
// back on demand (older.ts) without losing or repeating one.
import { describe, expect, test } from "vitest";
import type { CampEvent } from "../types/camp.ts";
import { cardsFrom } from "./conversation.ts";
import { addPage, olderCards, type Older, type OlderPage } from "./older.ts";
import { applyLive, emptyFeed, FEED_DONE_BYTES, FEED_KEEP_DONE, findNodes, pinThread, type ExpNode, type FeedNode, type FeedState } from "./reducer.ts";

const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const scout = { who: "Scout", emoji: "🔭", depth: 1 };

// A camp: what it sent (its log, as feed.jsonl keeps it) and the page's live feed built from it.
function camp(from: FeedState = emptyFeed) {
  let seq = 0;
  const log: CampEvent[] = [];
  let state = from;
  const send = (...bodies: object[]) => {
    for (const b of bodies) {
      const e = { ...b, seq: ++seq, time: new Date(Date.UTC(2026, 0, 1) + seq * 1000).toISOString() } as CampEvent;
      log.push(e);
      state = applyLive(state, e);
    }
  };
  return { send, log, get state() { return state; }, set state(s: FeedState) { state = s; } };
}
const run = (id: string, text = `Answer for ${id}`, thread?: string): object[] => [
  { type: "expedition_start", id, task: `Task ${id}`, source: "user", ...(thread ? { thread } : {}) },
  { type: "text", ...qm, text, expeditionId: id },
  { type: "expedition_end", id, status: "done", text: "ok" },
];
const runs = (n: number, prefix = "r", text?: (i: number) => string) => Array.from({ length: n }, (_, i) => run(`${prefix}${i}`, text?.(i))).flat();
const exps = (nodes: FeedNode[]) => nodes.filter((n): n is ExpNode => n.kind === "exp");
const finished = (s: FeedState) => exps(s.items).filter((n) => n.end);
const startSeq = (log: CampEvent[], id: string) => log.find((e) => e.type === "expedition_start" && e.id === id)!.seq;

describe("the cap", () => {
  test("2,000 finished runs leave the newest 100, and say where the rest were", () => {
    const c = camp();
    c.send(...runs(2000));
    expect(c.state.items).toHaveLength(FEED_KEEP_DONE);
    expect(finished(c.state).map((n) => n.expId)).toEqual(Array.from({ length: 100 }, (_, i) => `r${1900 + i}`));
    expect(c.state.open).toEqual({});
    // Everything started below this is what was let go: the newest of those is r1899.
    expect(c.state.older).toBe(startSeq(c.log, "r1899") + 1);
  });

  test("a feed under the cap is left as it is (the same object)", () => {
    const c = camp();
    c.send(...runs(FEED_KEEP_DONE));
    expect(finished(c.state)).toHaveLength(FEED_KEEP_DONE);
    expect(c.state.older).toBeUndefined();
  });

  test("words streaming into a running card never trim", () => {
    const c = camp();
    c.send(...runs(FEED_KEEP_DONE), { type: "expedition_start", id: "live", task: "Go", source: "user" });
    const before = c.state.items;
    c.send({ type: "text_delta", ...qm, delta: "Looking ", expeditionId: "live" }, { type: "text_delta", ...qm, delta: "into it", expeditionId: "live" });
    expect(c.state.items.slice(0, FEED_KEEP_DONE)).toEqual(before.slice(0, FEED_KEEP_DONE));
    expect(c.state.older).toBeUndefined();
  });
});

describe("what's never let go", () => {
  test("a running run, its quest out and its streaming reply, and an approval waiting, outlast hundreds of finished runs", () => {
    const c = camp();
    c.send(
      { type: "expedition_start", id: "R", task: "Long job", source: "user" },
      { type: "dispatch", ...scout, questId: "q1", expeditionId: "R", brief: "Dig" },
      { type: "text_delta", ...scout, questId: "q1", delta: "Still reading", expeditionId: "R" },
      { type: "ask", id: "k1", kind: "shell", title: "Run a command?", body: "ls" }, // no run: a card of its own at the top
    );
    c.send(...runs(300));
    const s = c.state;
    const R = exps(s.items).find((n) => n.expId === "R")!;
    expect(R.end).toBeNull();
    expect(findNodes(R.nodes, "quest")).toHaveLength(1);
    expect(Object.values(s.live)).toHaveLength(1);
    expect(findNodes(R.nodes, "msg").find((m) => m.id === Object.values(s.live)[0])?.streaming).toBe(true);
    expect(s.quests.map((q) => q.id)).toEqual(["q1"]);
    expect(findNodes(s.items, "ask").map((a) => a.askId)).toEqual(["k1"]);
    expect(s.asks.map((a) => a.id)).toEqual(["k1"]);
    expect(finished(s)).toHaveLength(FEED_KEEP_DONE);

    // Answered, the approval is a finished card like any other, and goes with the next run that finishes.
    c.send({ type: "answered", id: "k1", answer: "y" }, ...run("one-more"));
    expect(findNodes(c.state.items, "ask")).toEqual([]);
    // The running run stays until it ends, and then is the oldest finished card: next to go.
    c.send({ type: "return", ...scout, questId: "q1", status: "done", expeditionId: "R" }, { type: "expedition_end", id: "R", status: "done", text: "ok" });
    expect(exps(c.state.items).some((n) => n.expId === "R")).toBe(false);
    expect(finished(c.state)).toHaveLength(FEED_KEEP_DONE);
  });

  test("the conversation on screen keeps all its runs", () => {
    const c = camp(pinThread(emptyFeed, "mine"));
    for (let i = 0; i < 5; i++) c.send(...run(`m${i}`, "x", "mine"), ...runs(40, `o${i}-`));
    const s = c.state;
    expect(exps(s.items).filter((n) => n.thread === "mine").map((n) => n.expId)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
    expect(exps(s.items).filter((n) => n.thread !== "mine")).toHaveLength(FEED_KEEP_DONE);
    // Left, it's a conversation like any other.
    c.state = pinThread(c.state, null);
    c.send(...runs(FEED_KEEP_DONE, "after"));
    expect(exps(c.state.items).filter((n) => n.thread === "mine")).toEqual([]);
  });
});

describe("the memory ceiling", () => {
  test("big finished cards are kept by size, under the ceiling, fewer than the count allows", () => {
    const c = camp();
    c.send(...runs(80, "big", (i) => `${i} `.repeat(60_000))); // about 120 KB each
    const kept = finished(c.state);
    const bytes = kept.reduce((sum, n) => sum + JSON.stringify(n).length, 0);
    expect(bytes).toBeLessThanOrEqual(FEED_DONE_BYTES);
    expect(kept.length).toBeGreaterThan(20);
    expect(kept.length).toBeLessThan(40);
    expect(kept.at(-1)!.expId).toBe("big79"); // the newest stay
  });

  test("the newest card stays even when it's bigger than the ceiling on its own", () => {
    const c = camp();
    c.send(...runs(3), ...run("huge", "x".repeat(FEED_DONE_BYTES + 10)));
    expect(finished(c.state).map((n) => n.expId)).toEqual(["huge"]);
  });
});

test("history read back (cardsFrom) is shown whole: it isn't capped", () => {
  const c = camp();
  c.send(...runs(150));
  expect(exps(cardsFrom(c.log))).toHaveLength(150);
});

describe("load older", () => {
  // What GET /api/feed/before answers (src/stores/feed.store.ts, feedBefore), from the camp's log.
  function pageOf(log: CampEvent[], before: number, n: number): OlderPage {
    const starts = log.filter((e) => e.type === "expedition_start" && e.seq < before).slice(-n);
    const ids = new Set(starts.map((e) => (e as { id: string }).id));
    const events = log.filter((e) => ids.has(e.expeditionId ?? (e as { id?: string }).id ?? ""));
    return { events, next: starts.length === n ? starts[0].seq : null };
  }
  const shown = (s: FeedState, older: Older | null) => {
    const live = new Set(exps(s.items).map((n) => n.expId));
    return [...exps(older ? olderCards(older.events) : []).filter((n) => !live.has(n.expId)), ...exps(s.items)].map((n) => n.expId);
  };

  test("pages read back fill in every run let go, in order, once each", () => {
    const c = camp();
    c.send(...runs(300));
    let older: Older | null = null;
    let before: number | null = c.state.older!;
    while (before !== null) {
      older = addPage(older, pageOf(c.log, before, 20), { top: c.state.older!, back: true });
      before = older.next;
    }
    expect(shown(c.state, older)).toEqual(Array.from({ length: 300 }, (_, i) => `r${i}`).slice(-200 - FEED_KEEP_DONE));
  });

  test("cards let go while older ones are shown are read in too, and next stays put", () => {
    const c = camp();
    c.send(...runs(150));
    let older = addPage(null, pageOf(c.log, c.state.older!, 20), { top: c.state.older!, back: true });
    const next = older.next;
    c.send(...runs(5, "new"));
    older = addPage(older, pageOf(c.log, c.state.older!, 20), { top: c.state.older!, back: false });
    expect(older.next).toBe(next);
    expect(older.top).toBe(c.state.older);
    const ids = shown(c.state, older);
    expect(ids).toEqual([...Array.from({ length: 150 - 30 }, (_, i) => `r${30 + i}`), ...Array.from({ length: 5 }, (_, i) => `new${i}`)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("what's read back is bounded too: past 200 runs the oldest go, and next points at them", () => {
    const c = camp();
    c.send(...runs(400));
    let older: Older | null = null;
    for (let i = 0; i < 13; i++) older = addPage(older, pageOf(c.log, older ? older.next! : c.state.older!, 20), { top: c.state.older!, back: true });
    const starts = older!.events.filter((e) => e.type === "expedition_start");
    expect(starts).toHaveLength(200);
    expect(older!.full).toBe(true); // the page says so, and stops offering Load older
    expect(older!.next).toBe(starts[0].seq);
    expect(exps(olderCards(older!.events)).map((n) => n.expId)).toEqual(Array.from({ length: 200 }, (_, i) => `r${100 + i}`));
  });
});
