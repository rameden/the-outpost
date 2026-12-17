// Older runs a page at a time (feedBefore), for a page that let its oldest finished cards go:
// each run whole, newest first, with what belonged to no run, and an end to the paging.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import type { CampEvent } from "../services/run/events.service.ts";
import { readJsonl } from "../utils/atomic.ts";

enterSandbox("feed-before");
const { feedBefore, feedSince, loadFeed, readLinesBackwards, FEED_LOAD_CHUNK, FEED_SINCE_CHUNK, FEED_PATH } = await import("./feed.store.ts");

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

// ---------- P3 (loadFeed) and O1 (feedSince) parity, UTF-8 edges & copy bounds ----------

// Reference implementations of the previous loadFeed tail/closure logic and old feedSince window
// semantics, used to assert identical output across fixtures.
function refLoadFeed(path: string, limit: number): CampEvent[] {
  const events = readJsonl<CampEvent>(path);
  let recent = events.slice(-limit);
  const firstStart = recent.findIndex((e) => e.type === "expedition_start");
  if (recent.length === limit && firstStart > 0) recent = recent.slice(firstStart);
  let seq = recent.reduce((m, e) => Math.max(m, e.seq ?? 0), 0);
  const openAsks = new Map<string, CampEvent>();
  const openExps = new Set<string>();
  const openQuests = new Map<string, Extract<CampEvent, { type: "dispatch" }>>();
  for (const e of recent) {
    if (e.type === "ask") openAsks.set(e.id, e);
    else if (e.type === "answered") openAsks.delete(e.id);
    else if (e.type === "expedition_start") openExps.add(e.id);
    else if (e.type === "expedition_end") openExps.delete(e.id);
    else if (e.type === "dispatch" && e.questId) openQuests.set(e.questId, e);
    else if (e.type === "return" && e.questId) openQuests.delete(e.questId);
  }
  const closing: CampEvent[] = [];
  for (const a of openAsks.values()) closing.push({ type: "answered", id: (a as any).id, answer: "n", why: "closed", expeditionId: a.expeditionId, time: "", seq: ++seq } as CampEvent);
  for (const q of openQuests.values()) closing.push({ type: "return", who: q.who, emoji: q.emoji, status: "interrupted", questId: q.questId, expeditionId: q.expeditionId, time: "", seq: ++seq } as CampEvent);
  for (const id of openExps) closing.push({ type: "expedition_end", id, status: "interrupted", text: "The {camp} was restarted while this was running.", expeditionId: id, time: "", seq: ++seq } as CampEvent);
  return [...recent, ...closing];
}

function refFeedSince(raw: Buffer, since: number, limit = 6000): CampEvent[] {
  const parse = (l: string): CampEvent[] => { try { const e = JSON.parse(l) as CampEvent; return e && typeof e === "object" && e.time ? [e] : []; } catch { return []; } };
  let got = Buffer.alloc(0), from = raw.length;
  while (from > 0) {
    const to = from;
    from = Math.max(0, from - FEED_SINCE_CHUNK);
    got = Buffer.concat([raw.subarray(from, to), got]);
    const start = from > 0 ? got.indexOf(10) + 1 : 0;
    const end = got.indexOf(10, start);
    const [first] = parse(got.subarray(start, end < 0 ? got.length : end).toString("utf8"));
    if ((first && Date.parse(first.time) < since) || got.length > 24_000_000) break;
  }
  const text = got.subarray(from > 0 ? got.indexOf(10) + 1 : 0).toString("utf8");
  let events = text.split("\n").flatMap((l) => (l ? parse(l) : [])).filter((e) => Date.parse(e.time) >= since);
  if (events.length > limit) events = events.slice(-limit);
  const began = new Set(events.flatMap((e) => (e.type === "expedition_start" ? [e.id] : [])));
  return events.filter((e) => e.type === "expedition_start" || !e.expeditionId || began.has(e.expeditionId));
}

const stripClosingTime = (events: CampEvent[], keptCount: number) =>
  events.map((e, i) => (i >= keptCount ? { ...e, time: "" } : e));

const makeEvent = (seq: number, ms: number, body: object) =>
  JSON.stringify({ ...body, seq, time: new Date(ms).toISOString() });

test("readLinesBackwards matches forward split across tiny chunks, split UTF-8, and multi-chunk lines", () => {
  const text = [
    "first-é-line",
    "second-中-line-with-🧭-emoji-🚀-spanning-many-chunks-0123456789abcdef",
    "",
    "third-line-─-box",
    "last-line-no-newline-🎉",
  ].join("\n");
  writeFileSync(FEED_PATH, text);
  const expected = text.split("\n").filter(Boolean).reverse();
  for (const chunkSize of [1, 2, 3, 4, 5, 7, 13, 32, 1024]) {
    const got: string[] = [];
    readLinesBackwards(FEED_PATH, chunkSize, (line) => { got.push(line); });
    assert.deepEqual(got, expected, `chunkSize=${chunkSize}`);
  }
});

test("loadFeed and feedSince handle empty, missing, small, fewer-than-800, no-trailing-newline, and partial/garbage lines", () => {
  const base = Date.UTC(2026, 5, 1, 12, 0, 0);

  // Missing file
  rmSync(FEED_PATH, { force: true });
  assert.deepEqual(loadFeed(800), []);
  assert.deepEqual(feedSince(0), []);

  // Empty file
  writeFileSync(FEED_PATH, "");
  assert.deepEqual(loadFeed(800), []);
  assert.deepEqual(feedSince(0), []);

  // Small file (< 1 chunk), fewer than 800 events, no leading expedition_start, blank/garbage/torn lines, no trailing newline
  const fixture = [
    makeEvent(1, base - 5_000, { type: "inbox", heading: "before" }),
    "not json at all",
    "",
    "   ",
    makeEvent(2, base, { type: "expedition_start", id: "e1", task: "Task 1", source: "user" }),
    makeEvent(3, base + 1_000, { type: "dispatch", who: "Scout", emoji: "🧭", questId: "q1", expeditionId: "e1" }),
    makeEvent(4, base + 2_000, { type: "ask", id: "a1", kind: "plan", title: "t", body: "b", expeditionId: "e1" }),
    makeEvent(5, base + 3_000, { type: "text", who: "Scout", emoji: "🧭", text: "café 中 🚀", expeditionId: "e1" }),
    '{"type":"text","truncated":true',
  ].join("\n"); // intentionally no trailing newline
  writeFileSync(FEED_PATH, fixture);
  const raw = Buffer.from(fixture, "utf8");

  // feedSince exact cutoff at base: seq 1 (base - 5s) excluded; seq 2 (exact base) included
  assert.deepEqual(feedSince(base), refFeedSince(raw, base));
  assert.deepEqual(feedSince(base).map((e) => e.seq), [2, 3, 4, 5]);
  assert.deepEqual(feedSince(base + 1), refFeedSince(raw, base + 1)); // e1 started before base+1, so e1's events drop

  // loadFeed parity (including synthetic closures and no trim before firstStart when < 800 events)
  const expectedLoad = refLoadFeed(FEED_PATH, 800);
  const actualLoad = loadFeed(800);
  assert.deepEqual(stripClosingTime(actualLoad, 5), expectedLoad);
  assert.equal(actualLoad[0].seq, 1, "fewer than 800 events keeps events before the first expedition_start");
  assert.equal(loadFeed(800).length, actualLoad.length, "second loadFeed adds no duplicate closures");

  // Single valid line with no trailing newline
  const single = makeEvent(10, base, { type: "inbox", heading: "solo 🚀" });
  writeFileSync(FEED_PATH, single);
  assert.deepEqual(loadFeed(800), refLoadFeed(FEED_PATH, 800));
  assert.deepEqual(feedSince(base), refFeedSince(Buffer.from(single, "utf8"), base));
});

test("loadFeed preserves multi-byte UTF-8 split across FEED_LOAD_CHUNK boundaries and matches full-file recovery over 800+ events", () => {
  const base = Date.UTC(2026, 5, 1, 12, 0, 0);
  // Build ~160 KB of events (> 2 chunks of 64 KiB) with multi-byte text placed across exact chunk edges.
  const lines: string[] = [];
  let seq = 0;
  for (let i = 0; i < 1100; i++) {
    const id = `r${Math.floor(i / 5)}`;
    const mod = i % 5;
    if (mod === 0) lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_start", id, task: `T${i} 中🧭é`, source: "user" }));
    else if (mod === 4) lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_end", id, status: "done", text: "ok", expeditionId: id }));
    else lines.push(makeEvent(++seq, base + seq * 1000, { type: "text", who: "Scout", emoji: "🧭", text: `café-${"🧭中é".repeat(12)}-${i}`, expeditionId: id }));
    if (i === 700 || i === 1050) lines.push("{corrupt-line-in-tail");
  }
  // Append one padded line so (newSize - FEED_LOAD_CHUNK) lands right inside a 4-byte emoji (byte 2 of 4).
  let raw = Buffer.from(lines.join("\n") + "\n", "utf8");
  const edge = raw.length - FEED_LOAD_CHUNK;
  const emojiAt = raw.indexOf(Buffer.from("🧭", "utf8"), edge + 200);
  assert.ok(emojiAt >= edge + 200, "fixture has an emoji after the chunk edge");
  const probe = makeEvent(++seq, base + seq * 1000, { type: "inbox", pad: "" }) + "\n";
  const padLen = (emojiAt + 2 - edge) - Buffer.byteLength(probe, "utf8");
  assert.ok(padLen >= 0);
  lines.push(makeEvent(seq, base + seq * 1000, { type: "inbox", pad: "a".repeat(padLen) }));
  raw = Buffer.from(lines.join("\n") + "\n", "utf8");
  const actualEdge = raw.length - FEED_LOAD_CHUNK;
  assert.equal(actualEdge, emojiAt + 2, "chunk edge lands mid-emoji");
  assert.ok(raw[actualEdge] >= 0x80 && raw[actualEdge] < 0xc0, "chunk edge splits a UTF-8 continuation byte");

  writeFileSync(FEED_PATH, raw);
  const expected = refLoadFeed(FEED_PATH, 800);
  const actual = loadFeed(800);
  assert.deepEqual(actual, expected);
  assert.equal(actual[0].type, "expedition_start", "trimmed to the first expedition_start within the 800-event tail");
  assert.ok(actual.every((e) => !JSON.stringify(e).includes("\uFFFD")), "no replacement characters from split UTF-8");
});

test("loadFeed stops early on a large feed without reading the full file", () => {
  const base = Date.UTC(2026, 5, 1, 12, 0, 0);
  const oldPad = "o".repeat(2000);
  const lines: string[] = [];
  let seq = 0;
  // ~8 MB of older history
  for (let i = 0; i < 4000; i++) {
    lines.push(makeEvent(++seq, base + seq * 1000, { type: "inbox", pad: oldPad }));
  }
  // 850 small recent events (~130 KB)
  for (let i = 0; i < 850; i++) {
    const id = `r${Math.floor(i / 5)}`;
    const mod = i % 5;
    if (mod === 0) lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_start", id, task: `T${i}`, source: "user" }));
    else if (mod === 4) lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_end", id, status: "done", text: "ok", expeditionId: id }));
    else lines.push(makeEvent(++seq, base + seq * 1000, { type: "text", who: "Scout", emoji: "🧭", text: `hi ${i}`, expeditionId: id }));
  }
  const raw = Buffer.from(lines.join("\n") + "\n", "utf8");
  assert.ok(raw.length > 8_000_000, "fixture > 8 MB");
  writeFileSync(FEED_PATH, raw);

  let carryCopies = 0;
  let allocBytes = 0;
  const origFrom = Buffer.from;
  const origAllocUnsafe = Buffer.allocUnsafe;
  let actual: CampEvent[];
  try {
    (Buffer as any).from = function (...args: any[]) {
      const out = (origFrom as any).apply(Buffer, args);
      if (args[0] instanceof Uint8Array) carryCopies++;
      return out;
    };
    (Buffer as any).allocUnsafe = function (size: number) {
      allocBytes += size;
      return origAllocUnsafe.call(Buffer, size);
    };
    actual = loadFeed(800);
  } finally {
    Buffer.from = origFrom;
    Buffer.allocUnsafe = origAllocUnsafe;
  }

  const expected = refLoadFeed(FEED_PATH, 800);
  writeFileSync(FEED_PATH, "");
  assert.deepEqual(actual, expected);
  assert.ok(carryCopies <= 5, `loadFeed only crossed ${carryCopies} chunk boundaries on an 8 MB file`);
  assert.equal(allocBytes, FEED_LOAD_CHUNK, "loadFeed allocated one 64 KiB read buffer");
});

test("feedSince preserves multi-byte UTF-8 across FEED_SINCE_CHUNK edges and matches old behavior at the 24 MB bound without quadratic copying", () => {
  const base = Date.UTC(2026, 5, 1, 12, 0, 0);

  // 1. Multi-byte UTF-8 split across a real 1 MB FEED_SINCE_CHUNK boundary (~2.5 MB fixture).
  const mbLines: string[] = [];
  let seq = 0;
  mbLines.push(makeEvent(++seq, base - 3_600_000, { type: "expedition_start", id: "old", task: "Old", source: "user" }));
  mbLines.push(makeEvent(++seq, base + 1_000, { type: "text", who: "Scout", emoji: "🧭", text: "tail of old", expeditionId: "old" }));
  for (let i = 0; i < 7500; i++) {
    const id = `e${Math.floor(i / 3)}`;
    const mod = i % 3;
    if (mod === 0) mbLines.push(makeEvent(++seq, base + (i + 2) * 1000, { type: "expedition_start", id, task: `Task ${i}`, source: "user" }));
    else if (mod === 1) mbLines.push(makeEvent(++seq, base + (i + 2) * 1000, { type: "text", who: "Scout", emoji: "🚀", text: `${"🚀中é".repeat(80)}-${i}`, expeditionId: id }));
    else mbLines.push(makeEvent(++seq, base + (i + 2) * 1000, { type: "expedition_end", id, status: "done", text: "ok", expeditionId: id }));
  }
  let mbRaw = Buffer.from(mbLines.join("\n") + "\n", "utf8");
  assert.ok(mbRaw.length > 2 * FEED_SINCE_CHUNK, `fixture spans > 2 chunks (got ${mbRaw.length})`);
  const edge = mbRaw.length - FEED_SINCE_CHUNK;
  const rocketAt = mbRaw.indexOf(Buffer.from("🚀", "utf8"), edge + 200);
  assert.ok(rocketAt >= edge + 200);
  const probe = makeEvent(++seq, base + 10_000_000, { type: "inbox", pad: "" }) + "\n";
  const padLen = (rocketAt + 2 - edge) - Buffer.byteLength(probe, "utf8");
  assert.ok(padLen >= 0);
  mbLines.push(makeEvent(seq, base + 10_000_000, { type: "inbox", pad: "p".repeat(padLen) }));
  mbRaw = Buffer.from(mbLines.join("\n") + "\n", "utf8");
  const splitByte = mbRaw.length - FEED_SINCE_CHUNK;
  assert.equal(splitByte, rocketAt + 2, "1 MB chunk edge lands mid-emoji");
  assert.ok(mbRaw[splitByte] >= 0x80 && mbRaw[splitByte] < 0xc0, "1 MB chunk edge splits a UTF-8 continuation byte");
  writeFileSync(FEED_PATH, mbRaw);
  const gotUtf8 = feedSince(base, 10_000);
  assert.deepEqual(gotUtf8, refFeedSince(mbRaw, base, 10_000));
  assert.ok(gotUtf8.every((e) => !JSON.stringify(e).includes("\uFFFD")));

  // 2. 26 MB fixture hitting the 24,000,000-byte bound: verify identical events AND bounded bytes copied.
  const pad = "x".repeat(4800);
  const bigLines: string[] = [];
  for (let i = 1; i <= 5400; i++) {
    bigLines.push(makeEvent(i, base + i * 1000, { type: "inbox", pad }));
  }
  const bigRaw = Buffer.from(bigLines.join("\n") + "\n", "utf8");
  assert.ok(bigRaw.length > 25_500_000, `fixture is ${bigRaw.length} bytes (> 25.5 MB)`);
  writeFileSync(FEED_PATH, bigRaw);

  let concatBytes = 0;
  let allocBytes = 0;
  const origConcat = Buffer.concat;
  const origAlloc = Buffer.alloc;
  const origAllocUnsafe = Buffer.allocUnsafe;
  const origFrom = Buffer.from;
  let actualBig: CampEvent[];
  try {
    (Buffer as any).concat = function (list: readonly Uint8Array[], totalLength?: number) {
      const out = origConcat.call(Buffer, list, totalLength);
      concatBytes += out.length;
      return out;
    };
    (Buffer as any).alloc = function (size: number, ...rest: any[]) {
      allocBytes += size;
      return (origAlloc as any).call(Buffer, size, ...rest);
    };
    (Buffer as any).allocUnsafe = function (size: number) {
      allocBytes += size;
      return origAllocUnsafe.call(Buffer, size);
    };
    (Buffer as any).from = function (...args: any[]) {
      const out = (origFrom as any).apply(Buffer, args);
      if (args[0] instanceof Uint8Array) allocBytes += out.length;
      return out;
    };
    actualBig = feedSince(base, 100_000);
  } finally {
    Buffer.concat = origConcat;
    Buffer.alloc = origAlloc;
    Buffer.allocUnsafe = origAllocUnsafe;
    Buffer.from = origFrom;
    writeFileSync(FEED_PATH, ""); // free disk space in sandbox
  }

  const expectedBig = refFeedSince(bigRaw, base, 100_000);
  assert.equal(actualBig.length, expectedBig.length);
  assert.equal(actualBig[0].seq, expectedBig[0].seq);
  assert.equal(actualBig.at(-1)!.seq, expectedBig.at(-1)!.seq);
  assert.deepEqual(actualBig, expectedBig);
  // Old implementation copied ~325 MB in Buffer.concat alone; new implementation copies only chunk boundary lines + one 1 MB read buffer.
  assert.ok(concatBytes < 1_000_000, `Buffer.concat copied ${concatBytes} bytes (expected < 1 MB)`);
  assert.ok(concatBytes + allocBytes < 5_000_000, `total buffer bytes copied/allocated was ${concatBytes + allocBytes} (expected << 25 MB window)`);
});

// ---------- R4: feedBefore past 24 MB, multi-chunk lines, cursor resumption & rotation ----------

test("feedBefore finds older runs beyond 24 MB of newer events without stopping early", () => {
  const base = Date.UTC(2026, 6, 1, 12, 0, 0);
  const lines: string[] = [];
  let seq = 0;
  // Two older runs at the start of the file (bytes 0..~500).
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_start", id: "ancient-0", task: "First", source: "user" }));
  const s0 = seq;
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_end", id: "ancient-0", status: "done", text: "ok" }));
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_start", id: "ancient-1", task: "Second", source: "user" }));
  const s1 = seq;
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_end", id: "ancient-1", status: "done", text: "ok" }));
  // > 39 MB of newer events belonging to a later run (approaching MAX_FILE_BYTES = 40 MB).
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_start", id: "huge-new", task: "Big", source: "user" }));
  const newerStart = seq;
  const pad = "x".repeat(9_950);
  for (let i = 0; i < 3_950; i++) {
    lines.push(makeEvent(++seq, base + seq * 1000, { type: "text", who: "Scout", emoji: "🧭", depth: 1, text: pad, expeditionId: "huge-new" }));
  }
  lines.push(makeEvent(++seq, base + seq * 1000, { type: "expedition_end", id: "huge-new", status: "done", text: "ok" }));
  const raw = Buffer.from(lines.join("\n") + "\n", "utf8");
  assert.ok(raw.length > 39_000_000, `fixture is ${raw.length} bytes (> 39 MB)`);
  writeFileSync(FEED_PATH, raw);
  try {
    // Page 1: ask for 1 run before huge-new -> must cross the >39 MB newer suffix WITHOUT calling
    // JSON.parse on the 3,950+ newer lines (seq >= before), and return ancient-1 with next = s1.
    let parseCalls = 0;
    const origParse = JSON.parse;
    let page1: ReturnType<typeof feedBefore>;
    try {
      JSON.parse = function (text: string, reviver?: any) {
        parseCalls++;
        return origParse.call(JSON, text, reviver);
      };
      page1 = feedBefore(newerStart, 1);
    } finally {
      JSON.parse = origParse;
    }
    assert.deepEqual(runsIn(page1.events), ["ancient-1"]);
    assert.equal(page1.next, s1);
    assert.ok(parseCalls < 20, `skipped JSON.parse for seq >= before (parsed only ${parseCalls} lines across 3,950+ newer events)`);

    // Page 2: ask for 1 run before s1 -> resumes from cached offset (does NOT re-read the 25 MB suffix),
    // returns ancient-0, and stops (next: null, reached start of file).
    let allocOnPage2 = 0;
    const origAllocUnsafe = Buffer.allocUnsafe;
    let page2: ReturnType<typeof feedBefore>;
    try {
      (Buffer as any).allocUnsafe = function (size: number) {
        allocOnPage2 += size;
        return origAllocUnsafe.call(Buffer, size);
      };
      page2 = feedBefore(page1.next!, 1);
    } finally {
      Buffer.allocUnsafe = origAllocUnsafe;
    }
    assert.deepEqual(runsIn(page2.events), ["ancient-0"]);
    assert.equal(page2.next, null);
    assert.equal(page2.events[0].seq, s0);
    assert.ok(allocOnPage2 < 10_000, `page 2 resumed from cached offset (allocated ${allocOnPage2} bytes, not a 1 MB scan from EOF)`);
  } finally {
    writeFileSync(FEED_PATH, ""); // free disk space in sandbox
  }
});

test("feedBefore handles a single event line spanning multiple 1 MB chunks (with a newline-free middle chunk)", () => {
  const base = Date.UTC(2026, 6, 1, 12, 0, 0);
  const lines = [
    makeEvent(1, base + 1000, { type: "expedition_start", id: "before-big", task: "Old", source: "user" }),
    makeEvent(2, base + 2000, { type: "expedition_end", id: "before-big", status: "done", text: "ok" }),
    // One expedition_start line > 2.5 MB at EOF: chunk 1 ends on its trailing '\n', chunk 2 has zero newlines.
    makeEvent(3, base + 3000, { type: "expedition_start", id: "giant", task: "中🚀" + "g".repeat(2_600_000), source: "user" }),
  ];
  writeFileSync(FEED_PATH, lines.join("\n") + "\n");
  try {
    const p1 = feedBefore(5, 1);
    assert.deepEqual(runsIn(p1.events), ["giant"]);
    assert.equal(p1.next, 3);
    const p2 = feedBefore(p1.next!, 5);
    assert.deepEqual(runsIn(p2.events), ["before-big"]);
    assert.equal(p2.next, null);
  } finally {
    writeFileSync(FEED_PATH, "");
  }
});

test("feedBefore resumes cleanly across rotation (trimFeed) between pages", async () => {
  const { trimFeed } = await import("./feed.store.ts");
  const starts = camp(); // 50 runs: r0..r49
  const page1 = feedBefore(starts.r49 + 1, 10);
  assert.deepEqual(runsIn(page1.events), Array.from({ length: 10 }, (_, i) => `r${40 + i}`));
  assert.equal(page1.next, starts.r40);

  // Rotate the file (keep only the newer half) between page 1 and page 2.
  assert.equal(trimFeed(1), true, "trimFeed rotated the feed file");

  // Page 2 with the cursor from before rotation must still work on the rotated file and terminate.
  const seen: string[] = [];
  let cursor: number | null = page1.next;
  let guard = 0;
  while (cursor !== null && guard++ < 20) {
    const p = feedBefore(cursor, 10);
    seen.unshift(...(runsIn(p.events) as string[]));
    cursor = p.next;
  }
  assert.equal(cursor, null, "pagination reached end of rotated file");
  assert.ok(seen.length > 0 && seen.length < 40, `found remaining older runs after rotation (got ${seen.length})`);
  assert.equal(seen.at(-1), "r39", "contiguous right below r40");
});

test("loadFeed tells the record which runs it closed as interrupted, and only those", () => {
  const t = (i: number) => new Date(Date.UTC(2026, 0, 2) + i * 1000).toISOString();
  writeFileSync(FEED_PATH, [
    { type: "expedition_start", id: "ended", task: "a", source: "user", seq: 1, time: t(1) },
    { type: "expedition_end", id: "ended", status: "done", text: "", seq: 2, time: t(2) },
    { type: "expedition_start", id: "cut", task: "b", source: "user", seq: 3, time: t(3) },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const told: string[][] = [];
  const events = loadFeed(800, (ids) => told.push(ids));
  assert.deepEqual(told, [["cut"]]);
  assert.ok(events.some((e) => e.type === "expedition_end" && e.id === "cut" && e.status === "interrupted"));
  loadFeed(800, (ids) => told.push(ids));
  assert.equal(told.length, 1, "nothing is left open the second time");
});

// A run the outpost went down under is closed however far back it started: past the events kept
// for the page (800), whether or not anything of it is among them.
{
  const t = (i: number) => new Date(Date.UTC(2026, 0, 3) + i * 1000).toISOString();
  const long = (opts: { filler: number; others?: boolean }) => {
    let seq = 0;
    const lines: object[] = [];
    const add = (e: object) => lines.push({ ...e, time: t(++seq), seq });
    add({ type: "expedition_start", id: "done-before", task: "a", source: "user" });
    add({ type: "expedition_end", id: "done-before", status: "done", text: "", expeditionId: "done-before" });
    add({ type: "expedition_start", id: "long", task: "x", source: "user" });
    add({ type: "dispatch", who: "Artificer", emoji: "🔧", task: "build", questId: "q-long", expeditionId: "long" });
    add({ type: "ask", id: "ask-long", who: "Artificer", text: "may I?", expeditionId: "long" });
    for (let i = 0; i < opts.filler; i++) {
      // Others' runs, start to end, when `others`: nothing of "long" among the newest events.
      if (opts.others) {
        const id = `o${i}`;
        if (i % 2 === 0) add({ type: "expedition_start", id, task: "o", source: "user" });
        else add({ type: "expedition_end", id: `o${i - 1}`, status: "done", text: "", expeditionId: `o${i - 1}` });
      } else add({ type: "tool", who: "Artificer", name: "bash", expeditionId: "long" });
    }
    writeFileSync(FEED_PATH, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return t(3);
  };
  const closings = (events: CampEvent[]) => events.filter((e) => (e.type === "expedition_end" || e.type === "answered" || e.type === "return") && e.time > t(10_000));

  for (const filler of [700, 900, 5000]) test(`a run started ${filler} kept events back is closed, its quest and its ask with it`, () => {
    long({ filler });
    const told: string[][] = [];
    const events = loadFeed(800, (ids) => told.push(ids));
    assert.deepEqual(told, [["long"]]);
    const closed = closings(events);
    assert.ok(closed.some((e) => e.type === "expedition_end" && e.id === "long" && e.status === "interrupted"), "the run");
    assert.ok(closed.some((e) => e.type === "return" && e.questId === "q-long" && e.status === "interrupted"), "its quest");
    assert.ok(closed.some((e) => e.type === "answered" && e.id === "ask-long" && e.why === "closed"), "its ask");
    assert.equal(closed.length, 3, "nothing else");
    assert.ok(events.length <= 800 + 3, "the page is still sent the newest events only");
    loadFeed(800, (ids) => told.push(ids));
    assert.equal(told.length, 1, "closed for good: the next start finds nothing open");
  });

  test("a run on record as running is closed though nothing of it is among the newest events", () => {
    const since = long({ filler: 3000, others: true });
    const told: string[][] = [];
    loadFeed(800, (ids) => told.push(ids), [{ expedition: "long", time: since }]);
    assert.deepEqual(told, [["long"]]);
  });

  test("at start the record is closed too, from what it says is running (startLiveFeed's call)", async () => {
    const { recordTurn, closeCutOff, runningOnRecord, turnOf } = await import("./threads.store.ts");
    recordTurn({ thread: "long", expedition: "long", agent: "quartermaster", direct: false, task: "x", reply: "", status: "running" });
    const at = turnOf("long")!.time;
    long({ filler: 3000, others: true });
    // The feed's times are made up; the record's start is what bounds the read, so line it up.
    writeFileSync(FEED_PATH, readJsonl<CampEvent>(FEED_PATH).map((e) => JSON.stringify({ ...e, time: new Date(Date.parse(at) + e.seq * 1000).toISOString() })).join("\n") + "\n");
    loadFeed(800, closeCutOff, runningOnRecord());
    assert.equal(turnOf("long")!.status, "interrupted");
    assert.deepEqual(runningOnRecord(), []);
  });

  test("a run on record as running that the feed never had is left as it is (another process's)", () => {
    long({ filler: 3000, others: true });
    writeFileSync(FEED_PATH, readJsonl<CampEvent>(FEED_PATH).filter((e) => (e as any).id !== "long" && e.expeditionId !== "long").map((e) => JSON.stringify(e)).join("\n") + "\n");
    const told: string[][] = [];
    loadFeed(800, (ids) => told.push(ids), [{ expedition: "elsewhere", time: t(1) }]);
    assert.deepEqual(told, []);
  });
}
