// The devtools' lists from Chrome's events, without Chrome: console lines (with sources, stacks
// and uncaught errors), and a tab's ring of requests (redirects, failures, headers, timing, bodies).
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiLine, bodyOf, BODY_MAX, consoleText, describe, exceptionLine, keptLine, logLine, Requests, sourceOf } from "./devtools.service.ts";

const str = (value: string) => ({ type: "string", value });
const num = (value: number) => ({ type: "number", value });

test("values in words: strings plain or quoted, objects and arrays from their preview", () => {
  assert.equal(describe(str("hi")), "hi");
  assert.equal(describe(str("hi"), true), '"hi"');
  assert.equal(describe(num(2)), "2");
  assert.equal(describe({ type: "undefined" }), "undefined");
  assert.equal(describe({ type: "object", subtype: "null", value: null }), "null");
  assert.equal(describe({ type: "number", unserializableValue: "NaN", description: "NaN" }), "NaN");
  assert.equal(describe({ type: "object", className: "Object", description: "Object", preview: { type: "object", overflow: false, properties: [{ name: "a", type: "number", value: "1" }, { name: "b", type: "string", value: "x" }] } }), '{a: 1, b: "x"}');
  assert.equal(describe({ type: "object", subtype: "array", description: "Array(3)", preview: { type: "object", subtype: "array", overflow: true, properties: [{ name: "0", type: "number", value: "1" }] } }), "Array(3) [1, …]");
  assert.equal(describe({ type: "object", subtype: "node", description: "div#app" }), "div#app");
  assert.equal(describe({ type: "function", description: "function f() {}" }), "function f() {}");
});

test("console.log's arguments: joined, with format specifiers filled in and %c dropped", () => {
  assert.equal(consoleText([str("hello from"), str("/")]), "hello from /");
  assert.equal(consoleText([str("%s is %d years, %c styled"), str("Ann"), num(41.7), str("color:red"), str("extra")]), "Ann is 41 years,  styled extra");
  assert.equal(consoleText([str("100%% done")]), "100% done");
  assert.equal(consoleText([]), "");
});

test("a console call keeps its level and where it was made; an error keeps its stack", () => {
  const frames = { callFrames: [{ functionName: "go", url: "http://x/app.js", lineNumber: 9, columnNumber: 4 }, { functionName: "", url: "http://x/app.js", lineNumber: 20, columnNumber: 0 }] };
  assert.deepEqual(apiLine({ type: "warning", args: [str("careful")], stackTrace: frames }), { level: "warn", text: "careful", source: "http://x/app.js:10" });
  const err = apiLine({ type: "error", args: [str("bad")], stackTrace: frames });
  assert.equal(err.level, "error");
  assert.equal(err.stack, "    at go (http://x/app.js:10:5)\n    at (anonymous) (http://x/app.js:21:1)");
  assert.equal(apiLine({ type: "assert", args: [] }).level, "error");
  assert.equal(apiLine({ type: "debug", args: [] }).level, "debug");
  assert.deepEqual(logLine({ level: "error", text: "Failed to load resource: 404", url: "http://x/missing.png" }), { level: "error", text: "Failed to load resource: 404", source: "http://x/missing.png" });
  assert.equal(logLine({ level: "verbose", text: "v" }).level, "debug");
  assert.equal(sourceOf("http://x/a.js", 0), "http://x/a.js:1");
  assert.equal(sourceOf(undefined, 3), undefined);
});

test("an uncaught error: Chrome's words, the message, the stack from the error itself", () => {
  const l = exceptionLine({
    text: "Uncaught", url: "http://x/", lineNumber: 4,
    exception: { type: "object", subtype: "error", className: "Error", description: "Error: boom\n    at fail (http://x/:5:9)\n    at http://x/:6:1" },
  });
  assert.deepEqual(l, { level: "error", kind: "exception", text: "Uncaught Error: boom", stack: "    at fail (http://x/:5:9)\n    at http://x/:6:1", source: "http://x/:5" });
  // Something thrown that isn't an Error: no stack of its own, so the call frames'.
  const s = exceptionLine({ text: "Uncaught", exception: str("just a string"), stackTrace: { callFrames: [{ functionName: "f", url: "http://x/a.js", lineNumber: 0, columnNumber: 0 }] } });
  assert.equal(s.text, 'Uncaught "just a string"');
  assert.equal(s.stack, "    at f (http://x/a.js:1:1)");
  assert.equal(s.source, "http://x/a.js:1");
  // A promise nobody caught.
  assert.equal(exceptionLine({ text: "Uncaught (in promise)", exception: { type: "object", description: "TypeError: x is undefined" } }).text, "Uncaught (in promise) TypeError: x is undefined");
});

test("a line as kept: the tab's, timed, and cut to size", () => {
  const l = keptLine("T", { level: "log", text: "x".repeat(20_000), kind: "input" }, 5);
  assert.equal(l.text.length, 10_000);
  assert.deepEqual({ ...l, text: "" }, { tab: "T", level: "log", text: "", at: 5, kind: "input" });
});

const sent = (id: string, url: string, more: Record<string, unknown> = {}) => ({ requestId: id, request: { url, method: "GET", headers: { Accept: "*/*" } }, timestamp: 100, wallTime: 1_700_000_000, type: "Fetch", frameId: "F", ...more });

test("a request from sent to done: its row, then its size and time", () => {
  const r = new Requests("T");
  const [row] = r.sent(sent("1", "http://x/api"));
  assert.deepEqual(row, { tab: "T", id: "1", url: "http://x/api", method: "GET", type: "Fetch", at: 1_700_000_000_000, done: false });
  const [answered] = r.received({ requestId: "1", type: "Fetch", response: { url: "http://x/api", status: 200, statusText: "OK", mimeType: "application/json", headers: { "content-type": "application/json" } } });
  assert.equal(answered.status, 200);
  assert.equal(answered.mimeType, "application/json");
  const [done] = r.finished({ requestId: "1", timestamp: 100.25, encodedDataLength: 512 });
  assert.equal(done.done, true);
  assert.equal(done.size, 512);
  assert.equal(done.ms, 250);
  assert.deepEqual(r.failures(), []);
  // Events for a request it doesn't know change nothing.
  assert.deepEqual(r.finished({ requestId: "nope", timestamp: 1 }), []);
  assert.deepEqual(r.received({ requestId: "nope", response: { url: "", status: 200 } }), []);
});

test("the page's own document is marked as a new page; a frame's isn't", () => {
  const r = new Requests("T");
  assert.equal(r.sent(sent("1", "http://x/", { type: "Document", frameId: "T" }))[0].nav, true);
  assert.equal(r.sent(sent("2", "http://x/frame", { type: "Document", frameId: "child" }))[0].nav, undefined);
});

test("a redirect: the answer that sent it on is a row of its own, and the request goes on", () => {
  const r = new Requests("T");
  r.sent(sent("1", "http://x/old", { type: "Document", frameId: "T" }));
  const rows = r.sent(sent("1", "http://x/new", { type: "Document", frameId: "T", timestamp: 100.1, redirectResponse: { url: "http://x/old", status: 302, statusText: "Found", headers: { location: "/new" } } }));
  assert.deepEqual(rows.map((x) => [x.id, x.url, x.status, x.done]), [["1:1", "http://x/old", 302, true], ["1", "http://x/new", undefined, false]]);
  assert.deepEqual(r.list().map((x) => x.id), ["1:1", "1"]);
  assert.deepEqual(r.details("1:1")?.responseHeaders, { location: "/new" });
});

test("failures are what the crew see: 400 and up, or no answer, never a cancel, never a header", () => {
  const r = new Requests("T");
  r.sent(sent("1", "http://x/missing"));
  r.received({ requestId: "1", response: { url: "http://x/missing", status: 404, statusText: "Not Found", headers: { "set-cookie": "s=1" } } });
  r.finished({ requestId: "1", timestamp: 101 });
  r.sent(sent("2", "http://down/"));
  r.failed({ requestId: "2", timestamp: 101, errorText: "net::ERR_CONNECTION_REFUSED" });
  r.sent(sent("3", "http://x/slow"));
  r.failed({ requestId: "3", timestamp: 101, errorText: "net::ERR_ABORTED", canceled: true });
  r.sent(sent("4", "http://x/fine"));
  r.received({ requestId: "4", response: { url: "http://x/fine", status: 200 } });
  const f = r.failures();
  assert.deepEqual(f.map((x) => [x.url, x.status, x.statusText, x.error]), [["http://x/missing", 404, "Not Found", undefined], ["http://down/", undefined, undefined, "net::ERR_CONNECTION_REFUSED"]]);
  assert.ok(f.every((x) => !("requestHeaders" in x) && !("responseHeaders" in x)));
  assert.equal(r.get("3")?.canceled, true);
  assert.equal(r.get("2")?.error, "net::ERR_CONNECTION_REFUSED");
});

test("the ring keeps the newest few hundred, oldest first", () => {
  const r = new Requests("T", 3);
  for (let i = 1; i <= 5; i++) r.sent(sent(String(i), `http://x/${i}`));
  assert.deepEqual(r.list().map((x) => x.id), ["3", "4", "5"]);
  assert.deepEqual(r.finished({ requestId: "1", timestamp: 101 }), [], "one that fell off isn't brought back");
  r.clear();
  assert.equal(r.size, 0);
});

test("details: the headers as they really went (cookies too, from ExtraInfo, even when it comes first), post data, timing", () => {
  const r = new Requests("T");
  r.extraRequest({ requestId: "1", headers: { Accept: "*/*", Cookie: "session=secret" } }); // before the request's own event
  r.sent(sent("1", "http://x/api", { request: { url: "http://x/api", method: "POST", headers: { Accept: "*/*" }, postData: '{"a":1}' } }));
  r.received({ requestId: "1", response: {
    url: "http://x/api", status: 201, headers: { "content-type": "application/json" }, remoteIPAddress: "127.0.0.1", remotePort: 8080, protocol: "http/1.1",
    timing: { requestTime: 100.002, dnsStart: 1, dnsEnd: 3, connectStart: 3, connectEnd: 8, sslStart: -1, sslEnd: -1, sendStart: 8, sendEnd: 9, receiveHeadersEnd: 40 },
  } });
  r.extraResponse({ requestId: "1", headers: { "content-type": "application/json", "set-cookie": "session=new" } });
  r.finished({ requestId: "1", timestamp: 100.062 });
  const d = r.details("1")!;
  assert.deepEqual(d.requestHeaders, { Accept: "*/*", Cookie: "session=secret" });
  assert.deepEqual(d.responseHeaders, { "content-type": "application/json", "set-cookie": "session=new" });
  assert.equal(d.postData, '{"a":1}');
  assert.equal(d.remote, "127.0.0.1:8080");
  assert.equal(d.protocol, "http/1.1");
  assert.deepEqual(d.timing, { blocked: 3, dns: 2, connect: 5, send: 1, wait: 31, download: 20 });
  assert.equal(r.details("nope"), undefined);
  // The row the page is sent has none of it.
  assert.ok(!("requestHeaders" in r.list()[0]));
});

test("bodies: text as it is, cut past 1 MB; base64 text made text again; a picture whole, or not at all past 2 MB", () => {
  assert.deepEqual(bodyOf({ body: '{"a":1}', base64Encoded: false }, "application/json"), { body: '{"a":1}', base64: false, cut: false, size: 7, mimeType: "application/json" });
  const long = bodyOf({ body: "x".repeat(BODY_MAX + 10), base64Encoded: false });
  assert.equal(long.body.length, BODY_MAX);
  assert.equal(long.cut, true);
  assert.deepEqual(bodyOf({ body: Buffer.from("hello").toString("base64"), base64Encoded: true }, "text/plain"), { body: "hello", base64: false, cut: false, size: 5, mimeType: "text/plain" });
  const png = bodyOf({ body: Buffer.from([1, 2, 3, 4]).toString("base64"), base64Encoded: true }, "image/png");
  assert.equal(png.base64, true);
  assert.equal(png.size, 4);
  const huge = bodyOf({ body: "A".repeat(4 * 1024 * 1024), base64Encoded: true }, "image/png");
  assert.deepEqual([huge.body, huge.cut], ["", true]);
});
