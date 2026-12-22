// GET /api/conversation: whole when nothing more is asked (the Markdown export, and a page from
// before parts), and a part on run boundaries with ?last= and &before= (what the page opens a long
// conversation with, and its "Load older").
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startRouteServer } from "../helpers/route-server.ts";

const camp = enterSandbox("routes-conversation-part");
// Written before the server starts: 120 runs of one conversation, the eleventh still going.
const { recordTurn } = await import("../../src/stores/threads.store.ts");
for (let i = 0; i < 120; i++) recordTurn({ thread: "long", expedition: `long${i}`, agent: "quartermaster", direct: false, task: `Ask ${i}`, reply: `Answer ${i}.`, status: i === 10 ? "running" : "done" });
const s = await startRouteServer(camp);

const runs = (events: { expeditionId?: string }[]) => [...new Set(events.map((e) => e.expeditionId))];
const span = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `long${from + i}`);

test("asked for nothing more, the whole conversation is sent, as it always was", async () => {
  const r = await s.get("/api/conversation?id=long");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json), ["events"]);
  assert.deepEqual(runs(r.json.events), span(0, 120));
});

test("last: the newest runs whole, with the one still going from further back, where each sits and how many there are", async () => {
  const r = await s.get("/api/conversation?id=long&last=30");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ["events", "inRepo", "runs", "total"]);
  assert.equal(r.json.total, 120);
  assert.deepEqual(r.json.runs.map((x: { id: string }) => x.id), ["long10", ...span(90, 120)]);
  assert.deepEqual(r.json.runs.map((x: { at: number }) => x.at), [10, ...Array.from({ length: 30 }, (_, i) => 90 + i)]);
  assert.deepEqual(runs(r.json.events), ["long10", ...span(90, 120)]);
  // Never half a run: each one sent that has ended has its start and its end.
  for (const id of span(90, 120)) {
    const mine = r.json.events.filter((e: { expeditionId: string }) => e.expeditionId === id).map((e: { type: string }) => e.type);
    assert.deepEqual([mine[0], mine.at(-1)], ["expedition_start", "expedition_end"], id);
  }
  assert.ok(r.text.length * 3 < (await s.get("/api/conversation?id=long")).text.length, "a third of the whole answer at most");
});

test("before: the runs just before that one, page after page down to the first, each run once", async () => {
  const seen: string[] = [];
  let before = "long90";
  for (let page = 0; page < 10 && before; page++) {
    const r = await s.get(`/api/conversation?id=long&last=30&before=${before}`);
    assert.equal(r.status, 200);
    const ids: string[] = r.json.runs.map((x: { id: string }) => x.id);
    assert.deepEqual(runs(r.json.events), ids);
    seen.unshift(...ids);
    before = r.json.runs[0]?.at > 0 ? ids[0] : "";
  }
  assert.deepEqual(seen, span(0, 90), "three pages, in order, with the run that's going in its own place");
  assert.deepEqual((await s.get("/api/conversation?id=long&last=30&before=long0")).json.runs, [], "nothing is before the first run");
});

test("before alone is a part too; a run the conversation doesn't have is a 404; a conversation that isn't there is an empty part", async () => {
  const alone = await s.get("/api/conversation?id=long&before=long5");
  assert.deepEqual(alone.json.runs.map((x: { id: string }) => x.id), span(0, 5));
  const missing = await s.get("/api/conversation?id=long&last=30&before=not-a-run");
  assert.equal(missing.status, 404);
  assert.match(missing.json.error, /isn't in this conversation/);
  const nobody = await s.get("/api/conversation?id=nope&last=30");
  assert.deepEqual([nobody.status, nobody.json], [200, { events: [], runs: [], total: 0, inRepo: false }]);
  const odd = await s.get("/api/conversation?id=long&last=banana");
  assert.equal(odd.json.runs.length, 31, "a size that isn't a number is the usual one");
  const under = await s.get("/api/conversation?id=long&last=-5");
  assert.deepEqual(under.json.runs.map((x: { id: string }) => x.id), odd.json.runs.map((x: { id: string }) => x.id), "and so is one under one");
});
