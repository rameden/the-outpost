// The page's event stream as a reconnecting page meets it: the hello says when the replay can't
// cover what the page missed, judged by how far the page had got (Last-Event-ID or ?since=).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("live-routes");

const { emit } = await import("../services/run/events.service.ts");
const { startLiveFeed, recentEvents, dropStream } = await import("../services/run/livefeed.service.ts");
const { liveRoutes } = await import("./live.routes.ts");

startLiveFeed();
const events = liveRoutes.find((r) => r.path === "/events")!;

// Opens the stream as a page would, and reads what it's sent before going live.
function connect(opts: { since?: number; lastEventId?: number } = {}) {
  const req = Object.assign(new EventEmitter(), { headers: opts.lastEventId ? { "last-event-id": String(opts.lastEventId) } : {} });
  const lines: string[] = [];
  const res = { writeHead() {}, write(l: string) { lines.push(l); return true; }, writableLength: 0, end() {}, destroy() {} };
  const url = new URL(`http://x/events${opts.since ? `?since=${opts.since}` : ""}`);
  events.handler!({ req, res, url, body: undefined } as any);
  req.emit("close");
  dropStream(res as any);
  const hello = JSON.parse(lines[0].replace(/^event: hello\ndata: /, ""));
  const replayed = lines.slice(1).map((l) => /^id: (\d+)\ndata: /.exec(l) ? Number(/^id: (\d+)/.exec(l)![1]) : NaN);
  return { hello, replayed };
}

test("a page opening for the first time is replayed the buffer, and told nothing is missing", () => {
  for (let i = 0; i < 5; i++) emit({ type: "changed", what: "queue" });
  const { hello, replayed } = connect();
  assert.equal(hello.missed, undefined);
  assert.deepEqual(replayed, recentEvents().map((e) => e.seq), "each event carries its number");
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
