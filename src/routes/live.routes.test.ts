// The page's event stream as a reconnecting page meets it: the hello says when the replay can't
// cover what the page missed, judged by how far the page had got (Last-Event-ID or ?since=), and
// a page that says which start of the camp its number is from is sent only what came after it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("live-routes");

const { emit } = await import("../services/run/events.service.ts");
const { BOOT_ID, startLiveFeed, recentEvents, dropStream } = await import("../services/run/livefeed.service.ts");
const { runningWork } = await import("../services/run/queue.service.ts");
const { liveRoutes } = await import("./live.routes.ts");
const { rl } = await import("../services/run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

startLiveFeed();
const events = liveRoutes.find((r) => r.path === "/events")!;

// Opens the stream as a page would, and reads what it's sent before going live.
// lastEventId: a bare number is what an older camp's events carried; boot goes with since, as the page sends it.
function connect(opts: { since?: number | string; boot?: string; lastEventId?: number | string } = {}) {
  const req = Object.assign(new EventEmitter(), { headers: opts.lastEventId ? { "last-event-id": String(opts.lastEventId) } : {} });
  const lines: string[] = [];
  const res = { writeHead() {}, write(l: string) { lines.push(l); return true; }, writableLength: 0, end() {}, destroy() {} };
  const url = new URL(`http://x/events${opts.since ? `?since=${opts.since}${opts.boot ? `&boot=${opts.boot}` : ""}` : ""}`);
  events.handler!({ req, res, url, body: undefined } as any);
  req.emit("close");
  dropStream(res as any);
  const hello = JSON.parse(lines[0].replace(/^event: hello\ndata: /, ""));
  const doneIdx = lines.findIndex((l) => l.startsWith("event: replay_done\n"));
  const replayLines = doneIdx >= 0 ? lines.slice(1, doneIdx) : lines.slice(1);
  const replayed = replayLines.map((l) => Number(new RegExp(`^id: ${BOOT_ID}-(\\d+)\ndata: `).exec(l)?.[1]));
  const replayDone = doneIdx >= 0 ? JSON.parse(lines[doneIdx].replace(/^event: replay_done\ndata: /, "")) : null;
  return { hello, replayed, replayDone, lines };
}

test("a page opening for the first time is replayed the buffer, and told nothing is missing", () => {
  for (let i = 0; i < 5; i++) emit({ type: "changed", what: "queue" });
  const { hello, replayed, replayDone } = connect();
  assert.equal(hello.missed, undefined);
  assert.deepEqual(replayed, recentEvents().map((e) => e.seq), "each event carries its number, and which start of the camp it's from");
  assert.ok(replayDone, "server sends explicit replay_done event after replay");
  assert.equal(replayDone.bootId, hello.bootId);
  assert.deepEqual(replayDone.running, hello.running);
  assert.equal(replayDone.lastSeq, recentEvents().at(-1)?.seq ?? 0);
});

test("replay_done is emitted after all replayed events and strictly before any live event", () => {
  const req = Object.assign(new EventEmitter(), { headers: {} });
  const lines: string[] = [];
  const res = { writeHead() {}, write(l: string) { lines.push(l); return true; }, writableLength: 0, end() {}, destroy() {} };
  events.handler!({ req, res, url: new URL("http://x/events"), body: undefined } as any);
  const beforeLive = lines.length;
  emit({ type: "changed", what: "queue" });
  req.emit("close");
  dropStream(res as any);
  assert.ok(lines[0].startsWith("event: hello\n"), "first frame is hello");
  assert.ok(lines[beforeLive - 1].startsWith("event: replay_done\n"), "last frame before live subscription is replay_done");
  assert.ok(lines.length === beforeLive + 1 && lines[beforeLive].startsWith("id: "), "live event arrives strictly after replay_done");
});

test("a page reconnecting inside the buffer is replayed it, and told nothing is missing", () => {
  const seen = recentEvents().at(-1)!.seq;
  for (let i = 0; i < 20; i++) emit({ type: "changed", what: "queue" });
  assert.equal(connect({ since: seen }).hello.missed, undefined);
  assert.equal(connect({ lastEventId: seen }).hello.missed, undefined);
});

test("a page reconnecting after more than the buffer holds is told it missed some", () => {
  const seen = recentEvents().at(-1)!.seq;
  for (let i = 0; i < 801; i++) emit({ type: "changed", what: "queue" });
  assert.equal(connect({ since: seen }).hello.missed, true, "by ?since=");
  assert.equal(connect({ lastEventId: seen }).hello.missed, true, "by the browser's own Last-Event-ID");
  // The browser's retry keeps the address it was opened with: the newer of the two counts.
  assert.equal(connect({ since: seen, lastEventId: recentEvents().at(-1)!.seq }).hello.missed, undefined);
});

test("a page reconnecting with a number from this start of the camp is sent only what came after it", () => {
  const all = () => recentEvents().map((e) => e.seq);
  const seen = recentEvents().at(-1)!.seq;
  for (let i = 0; i < 3; i++) emit({ type: "changed", what: "queue" });
  const newer = all().slice(-3);
  // The browser's own retry names the last event it was sent; a stream the page opens itself says the same in the address.
  for (const how of [{ lastEventId: `${BOOT_ID}-${seen}` }, { since: seen, boot: BOOT_ID }]) {
    const { hello, replayed, replayDone } = connect(how);
    assert.deepEqual(replayed, newer, JSON.stringify(how));
    assert.equal(hello.missed, undefined);
    assert.equal(replayDone.lastSeq, newer.at(-1), "the end of the replay is where it always was");
  }
  // The browser's retry keeps the address it was opened with: the newer of the two counts.
  assert.deepEqual(connect({ since: seen, boot: BOOT_ID, lastEventId: `${BOOT_ID}-${newer[0]}` }).replayed, newer.slice(1));
  // A page that has everything is sent nothing again. (Text as it streams is numbered too, and isn't in the buffer.)
  assert.deepEqual(connect({ lastEventId: `${BOOT_ID}-${newer.at(-1)}` }).replayed, []);
  assert.deepEqual(connect({ lastEventId: `${BOOT_ID}-${newer.at(-1)! + 5}` }).replayed, []);
  // A page opening for the first time is still sent it all.
  assert.deepEqual(connect().replayed, all());
});

test("a number the camp can't be sure of is replayed everything, as before", () => {
  const all = recentEvents().map((e) => e.seq);
  const seen = all.at(-2)!;
  const full = (how: Parameters<typeof connect>[0], why: string) => assert.deepEqual(connect(how).replayed, all, why);
  // Another start of the camp numbered its own events: the page starts over when the hello says so, and needs them all.
  full({ lastEventId: `0123456789ab-${seen}` }, "an id from another start");
  full({ since: seen, boot: "0123456789ab" }, "a number from another start, in the address");
  full({ since: seen, boot: "0123456789ab", lastEventId: `${BOOT_ID}-${seen}` }, "the two disagree about the start");
  full({ since: seen, boot: BOOT_ID, lastEventId: `0123456789ab-${seen}` }, "the two disagree about the start, the other way");
  // A page that doesn't say which start (one loaded from an older camp), and what can't be read at all.
  full({ lastEventId: seen }, "a bare number, as an older camp's events carried");
  full({ since: seen }, "a bare number in the address");
  for (const junk of ["garbage", `${BOOT_ID}-`, `${BOOT_ID}-1e3`, `${BOOT_ID}-${seen}.5`, `-${seen}`, `${BOOT_ID} ${seen}`]) full({ lastEventId: junk }, `Last-Event-ID: ${junk}`);
  for (const junk of ["garbage", "1e3", `${seen}.5`, `-${seen}`]) full({ since: junk, boot: BOOT_ID }, `?since=${junk}`);
  full({ since: "garbage", boot: BOOT_ID, lastEventId: `${BOOT_ID}-${seen}` }, "one of the two can't be read");
});

test("a page whose last event has left the buffer is replayed everything, and told it missed some", () => {
  const seen = recentEvents().at(-1)!.seq;
  for (let i = 0; i < 801; i++) emit({ type: "changed", what: "queue" });
  const all = recentEvents().map((e) => e.seq);
  for (const how of [{ lastEventId: `${BOOT_ID}-${seen}` }, { since: seen, boot: BOOT_ID }]) {
    const { hello, replayed } = connect(how);
    assert.equal(hello.missed, true);
    assert.deepEqual(replayed, all);
  }
  // The very last one to leave: everything after it is still here, and that's all of the buffer.
  const { hello, replayed } = connect({ lastEventId: `${BOOT_ID}-${all[0] - 1}` });
  assert.equal(hello.missed, undefined);
  assert.deepEqual(replayed, all);
});

test("a long run's start is read back from the feed for a page that doesn't have it, and not for one that does", () => {
  emit({ type: "expedition_start", id: "long", task: "A long one", source: "user" } as any);
  const start = recentEvents().at(-1)!.seq;
  (runningWork() as Map<string, unknown>).set("long", { id: "long" });
  try {
    for (let i = 0; i < 801; i++) emit({ type: "changed", what: "queue" });
    const buffer = recentEvents().map((e) => e.seq);
    assert.ok(buffer[0] > start, "the run's start has left the buffer");
    assert.deepEqual(connect().replayed, [start, ...buffer], "a page opening now gets the start first");
    // A page that was here all along has the start already: only what's newer than its last event.
    assert.deepEqual(connect({ lastEventId: `${BOOT_ID}-${buffer.at(-3)}` }).replayed, buffer.slice(-2));
    // One that has the start and nothing since has missed what left the buffer after it: it's told so, and sent it all.
    const away = connect({ lastEventId: `${BOOT_ID}-${start}` });
    assert.equal(away.hello.missed, true);
    assert.deepEqual(away.replayed, [start, ...buffer]);
  } finally { (runningWork() as Map<string, unknown>).delete("long"); }
});
