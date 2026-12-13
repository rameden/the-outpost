// Older runs a page at a time (feedBefore), for a page that let its oldest finished cards go:
// each run whole, newest first, with what belonged to no run, and an end to the paging.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("feed-before");
const { feedBefore, FEED_PATH } = await import("./feed.store.ts");

// 50 runs (r0…r49), each a start, a line said, a steer and a feedback by id, and an end; a job line every 10.
function camp() {
  let seq = 0;
  const lines: object[] = [];
  const add = (e: object) => lines.push({ ...e, seq: ++seq, time: new Date(Date.UTC(2026, 0, 1) + seq * 1000).toISOString() });
  const starts: Record<string, number> = {};
  for (let i = 0; i < 50; i++) {
    const id = `r${i}`;
    add({ type: "expedition_start", id, task: `Task ${i}`, source: "user" });
    starts[id] = seq;
    add({ type: "text", who: "Quartermaster", emoji: "🧭", depth: 0, text: `answer ${i}`, expeditionId: id });
    add({ type: "steer", id, text: `more on ${i}` });
    add({ type: "expedition_end", id, status: "done", text: "ok" });
    add({ type: "feedback", id, rating: "up" });
    if (i % 10 === 9) add({ type: "job", name: `job ${i}`, outcome: "quiet" });
  }
  writeFileSync(FEED_PATH, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return starts;
}
const runsIn = (events: { type: string; id?: string }[]) => events.filter((e) => e.type === "expedition_start").map((e) => e.id);

test("a page is the newest runs that started below the cursor, each whole, in order", () => {
  const starts = camp();
  const { events, next } = feedBefore(starts.r40, 10);
  assert.deepEqual(runsIn(events), ["r30", "r31", "r32", "r33", "r34", "r35", "r36", "r37", "r38", "r39"]);
  assert.equal(next, starts.r30);
  // Whole: each run's start, what was said, its steer, its end and its feedback (the last two name it by id).
  const of35 = events.filter((e) => (e as { expeditionId?: string }).expeditionId === "r35" || (e as { id?: string }).id === "r35").map((e) => e.type);
  assert.deepEqual(of35, ["expedition_start", "text", "steer", "expedition_end", "feedback"]);
  // What belonged to no run between them comes too; nothing at or above the cursor does (a run below it ends above it all the same).
  assert.deepEqual(events.filter((e) => e.type === "job").map((e) => (e as { name?: string }).name), ["job 39"]);
  assert.ok(events.every((e, i) => i === 0 || events[i - 1].seq < e.seq));
});

test("paging back reaches the first run and then says there's nothing older", () => {
  const starts = camp();
  const seen: string[] = [];
  let before: number | null = starts.r49 + 1;
  let pages = 0;
  while (before !== null && pages++ < 20) {
    const page = feedBefore(before, 15);
    seen.unshift(...(runsIn(page.events) as string[]));
    before = page.next;
  }
  assert.deepEqual(seen, Array.from({ length: 50 }, (_, i) => `r${i}`));
  assert.equal(feedBefore(starts.r0, 15).next, null);
  assert.deepEqual(feedBefore(starts.r0, 15).events, []);
});

test("a missing cursor or file reads nothing", () => {
  camp();
  assert.deepEqual(feedBefore(0, 10), { events: [], next: null });
  writeFileSync(FEED_PATH, "");
  assert.deepEqual(feedBefore(100, 10), { events: [], next: null });
});
