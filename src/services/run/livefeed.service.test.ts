// The live feed: what's buffered and replayed, what a page's stream is sent, and what leaves it.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ServerResponse } from "node:http";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("livefeed");

const { emit } = await import("./events.service.ts");
const { BOOT_ID, startLiveFeed, recentEvents, forgetRuns, addStream, dropStream, endStreams, missedSince } = await import("./livefeed.service.ts");

// A page's stream, as far as the feed uses one.
function page(backlog = 0) {
  const got: any[] = [];
  const ids: string[] = [];
  const p = { got, ids, ended: false, destroyed: false, writableLength: backlog,
    write(line: string) { ids.push(/^id: (\S+)\n/.exec(line)?.[1] ?? ""); got.push(JSON.parse(line.replace(/^id: \S+\n/, "").replace(/^data: /, ""))); return true; },
    end() { p.ended = true; }, destroy() { p.destroyed = true; } };
  return p;
}
const as = (p: ReturnType<typeof page>) => p as unknown as ServerResponse;

test("nothing is buffered until the feed is started", () => {
  emit({ type: "changed", what: "queue" });
  assert.equal(recentEvents().length, 0);
  startLiveFeed();
  emit({ type: "changed", what: "queue" });
  assert.equal(recentEvents().length, 1);
});

test("an open stream is sent each event as a data line, until it's dropped", () => {
  const p = page();
  addStream(as(p));
  emit({ type: "changed", what: "jobs" });
  dropStream(as(p));
  emit({ type: "changed", what: "queue" });
  assert.deepEqual(p.got.map((e) => e.what), ["jobs"]);
  assert.equal(p.got[0].seq, recentEvents().at(-2)!.seq);
  assert.deepEqual(p.ids, [`${BOOT_ID}-${p.got[0].seq}`], "each line carries its number and which start of the camp it's from, for the browser's Last-Event-ID");
});

test("text as it streams goes out but isn't kept for replay", () => {
  const p = page();
  addStream(as(p));
  const before = recentEvents().length;
  emit({ type: "text_delta", expeditionId: "e1", agent: "scout", text: "hel" } as any);
  dropStream(as(p));
  assert.equal(p.got.length, 1);
  assert.equal(recentEvents().length, before);
});

test("a stream that has stopped reading is dropped instead of having events held for it", () => {
  const stalled = page(9_000_000);
  addStream(as(stalled));
  emit({ type: "changed", what: "queue" });
  assert.equal(stalled.destroyed, true);
  assert.equal(stalled.got.length, 0);
  stalled.writableLength = 0;
  emit({ type: "changed", what: "queue" });
  assert.equal(stalled.got.length, 0); // it's gone for good: the page reconnects
});

test("the buffer keeps the newest 800", () => {
  for (let i = 0; i < 810; i++) emit({ type: "changed", what: "queue" });
  const kept = recentEvents();
  assert.equal(kept.length, 800);
  assert.equal(kept.at(-1)!.seq - kept[0].seq, 799);
});

test("a page is told it missed events only once one after what it saw has left the buffer", () => {
  const newest = recentEvents().at(-1)!.seq;
  assert.equal(missedSince(newest), false, "a page that has everything");
  emit({ type: "changed", what: "queue" });
  const oldest = recentEvents()[0].seq;
  assert.equal(missedSince(oldest - 1), false, "a page whose next event is still the buffer's first");
  assert.equal(missedSince(oldest - 2), true, "a page whose next event has gone");
  for (let i = 0; i < 800; i++) emit({ type: "changed", what: "queue" });
  assert.equal(missedSince(newest), true, "a page that saw the newest event, 801 events ago");
});

test("a moved conversation's runs leave the buffer, and nothing else does", () => {
  emit({ type: "expedition_start", id: "gone", goal: "x" } as any);
  emit({ type: "text", expeditionId: "gone", agent: "scout", text: "hi" } as any);
  emit({ type: "expedition_start", id: "stays", goal: "y" } as any);
  emit({ type: "expedition_end", id: "gone" } as any);
  const before = recentEvents().length;
  forgetRuns(new Set(["gone"]));
  const left = recentEvents() as readonly any[];
  assert.equal(left.length, before - 3);
  assert.ok(left.some((e) => e.id === "stays"));
  assert.ok(!left.some((e) => e.id === "gone" || e.expeditionId === "gone"));
});

test("closing ends every open stream", () => {
  const a = page(), b = page();
  addStream(as(a)); addStream(as(b));
  endStreams();
  assert.ok(a.ended && b.ended);
  dropStream(as(a)); dropStream(as(b));
});
