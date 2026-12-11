// What one streamed word costs (audit U4): the reducer applying a text_delta, and each reader
// that takes the whole feed working out what it shows again once the store says it changed.
// Skipped in `npm test`; run it with
//   FEED_BENCH=1 npx vitest run --config ui/vite.config.ts --pool threads ui/src/feed/delta.bench.test.ts
// Each line is the median of 15 batches of 20 ms, in microseconds per call.
import { describe, expect, test } from "vitest";
import type { CampEvent } from "../types/camp.ts";
import { applyEvent, findNodes, worksInRepo, type ExpNode, type FeedState, type PlanNode } from "./reducer.ts";
import { longFeed } from "./feed.fixtures.ts";
import { cardsFor } from "./conversation.ts";
import { findingsNow, reviewsIn, runningIn } from "./findingsDock.ts";
import { plansOf } from "../trail/Ground.tsx";
import { asksOf, questsOf, runsOf } from "../orbit/doing.ts";

const SIZES = [200, 1000, 5000];
const FRAMES = 64; // states one after another, each one delta on from the last, round the streams

function frames(target: number, first = false) {
  const { state, nodes, streams } = longFeed(target, { first });
  let seq = state.lastSeq;
  const delta = (i: number): CampEvent => ({ type: "text_delta", ...streams[i % streams.length], delta: " word", seq: ++seq, time: "2026-12-11T10:00:00.000Z" } as CampEvent);
  const out: FeedState[] = [];
  let s = state;
  for (let i = 0; i < FRAMES; i++) { s = applyEvent(s, delta(i)); out.push(s); }
  const liveExp = streams.at(-1)!.expeditionId;
  const thread = s.items.find((n): n is ExpNode => n.kind === "exp" && n.expId === liveExp)!.thread!;
  return { nodes, base: state, out, delta, liveExp, thread };
}

function time(fn: () => unknown): number {
  for (let w = 0; w < 200; w++) fn();
  const per: number[] = [];
  for (let b = 0; b < 15; b++) {
    let n = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 20) { fn(); n++; }
    per.push(((performance.now() - t0) * 1000) / n);
  }
  return per.sort((a, b) => a - b)[7];
}

describe.skipIf(!process.env.FEED_BENCH)("one delta's cost", () => {
  test("measured", () => {
    const rows = ["| Feed | Reducer: one delta | Reducer, streaming run oldest | Inbox | Trail | FindingsDock | StatusStack | orbit Panel |", "|---|---|---|---|---|---|---|---|"];
    for (const size of SIZES) {
      const f = frames(size);
      const g = frames(size, true);
      let i = 0, k = 0, s = f.base, s2 = g.base;
      const next = () => f.out[i++ % FRAMES];
      const us = [
        time(() => { s = applyEvent(s, f.delta(k++)); }),
        time(() => { s2 = applyEvent(s2, g.delta(k++)); }),
        time(() => {
          const items = next().items;
          const cards = new Map(findNodes(items, "ask").map((n) => [n.id, n]));
          const thread = new Map(findNodes(items, "exp").filter((x) => x.thread).map((x) => [x.expId, x.thread!]));
          return cards.size + thread.size;
        }),
        time(() => plansOf(next().items).length),
        time(() => {
          const items = cardsFor({ kind: "conversation", id: f.thread }, next().items, []);
          const reviews = reviewsIn(items), running = runningIn(items);
          return findingsNow(reviews, {}, running.size > 0).size + Number(worksInRepo(items));
        }),
        time(() => {
          const items = next().items;
          const run = items.find((n): n is ExpNode => n.kind === "exp" && n.expId === f.liveExp) ?? findNodes(items, "exp").find((n) => n.expId === f.liveExp);
          return run ? (findNodes(run.nodes, "plan").at(-1) as PlanNode | undefined) : null;
        }),
        time(() => { const st = next(); return questsOf(st, "Quartermaster").length + runsOf(st, "Quartermaster").length + asksOf(st).length; }),
      ];
      rows.push(`| ${f.nodes} nodes, ${f.base.items.length} runs | ${us.map((u) => `${u.toFixed(1)} µs`).join(" | ")} |`);
    }
    console.log(rows.join("\n"));
    expect(rows).toHaveLength(SIZES.length + 2);
  }, 120_000);
});
