// The CDP client against a fake socket: calls and their answers, events, and what closing does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { Cdp, CdpError, pipeSocket, type CdpSocket } from "./cdp.service.ts";

class FakeSocket implements CdpSocket {
  sent: any[] = [];
  private fns = new Map<string, ((ev: any) => void)[]>();
  closedByClient = false;
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.closedByClient = true; this.emit("close", {}); }
  addEventListener(type: string, fn: (ev: any) => void) { this.fns.set(type, [...(this.fns.get(type) ?? []), fn]); }
  emit(type: string, ev: unknown) { for (const fn of this.fns.get(type) ?? []) fn(ev); }
  reply(msg: unknown) { this.emit("message", { data: JSON.stringify(msg) }); }
}

test("a call is sent with its own id and answered by Chrome's reply", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const a = cdp.send("Target.getTargets");
  const b = cdp.send("Page.navigate", { url: "https://example.com" }, "S1");
  assert.deepEqual(s.sent[0], { id: 1, method: "Target.getTargets", params: {} });
  assert.deepEqual(s.sent[1], { id: 2, method: "Page.navigate", params: { url: "https://example.com" }, sessionId: "S1" });
  s.reply({ id: 2, result: { frameId: "F" } }); // answers can come back in any order
  s.reply({ id: 1, result: { targetInfos: [] } });
  assert.deepEqual(await b, { frameId: "F" });
  assert.deepEqual(await a, { targetInfos: [] });
});

test("an error from Chrome fails the call with its message", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const p = cdp.send("Page.navigate", { url: "x" });
  s.reply({ id: 1, error: { code: -32000, message: "Cannot navigate to invalid URL" } });
  await assert.rejects(p, (e: unknown) => e instanceof CdpError && e.code === -32000 && /Page\.navigate: Cannot navigate/.test(e.message));
});

test("events go to their listeners with the session they came from, until they stop listening", () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const got: unknown[] = [];
  const off = cdp.on("Page.frameNavigated", (params, session) => got.push([params.frame.url, session]));
  cdp.on("Target.targetCreated", () => got.push("other"));
  s.reply({ method: "Page.frameNavigated", params: { frame: { url: "https://a.test/" } }, sessionId: "S1" });
  s.reply({ method: "Page.frameNavigated", params: { frame: { url: "https://b.test/" } } });
  off();
  s.reply({ method: "Page.frameNavigated", params: { frame: { url: "https://c.test/" } }, sessionId: "S1" });
  s.emit("message", { data: "not json" }); // ignored
  assert.deepEqual(got, [["https://a.test/", "S1"], ["https://b.test/", undefined]]);
});

test("when the socket closes, waiting calls fail, later calls fail at once, and onClose is told", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const waiting = cdp.send("Page.reload", {}, "S1");
  let why = "";
  cdp.onClose((w) => (why = w));
  s.emit("close", {});
  await assert.rejects(waiting, /Page\.reload: Chrome's connection closed/);
  await assert.rejects(cdp.send("Page.reload"), /Chrome's connection closed/);
  assert.equal(why, "Chrome's connection closed");
  assert.equal(cdp.closed, true);
  let late = "";
  cdp.onClose((w) => (late = w)); // told right away
  assert.equal(late, "Chrome's connection closed");
  assert.equal(s.sent.length, 1);
});

test("closing it ourselves closes the socket and fails what's waiting", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const p = cdp.send("Browser.getVersion");
  cdp.close();
  assert.equal(s.closedByClient, true);
  await assert.rejects(p, CdpError);
});

test("connect waits for the socket to open, and fails if it closes first", async () => {
  let s!: FakeSocket;
  const pending = Cdp.connect("ws://x", () => (s = new FakeSocket()));
  s.emit("open", {});
  const cdp = await pending;
  assert.equal(cdp.closed, false);
  const failing = Cdp.connect("ws://x", () => (s = new FakeSocket()));
  s.emit("close", {});
  await assert.rejects(failing, /closed/);
});

test("a call Chrome doesn't answer in time fails saying so, and its answer, if it comes, is dropped", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s, 30);
  const slow = cdp.send("Runtime.evaluate", { expression: "confirm('?')" }, "S1");
  const patient = cdp.send("Page.navigate", { url: "https://slow.example" }, "S1", 0); // (0: for as long as it takes)
  const quick = cdp.send("Page.captureScreenshot", {}, "S1", 5_000);
  await assert.rejects(slow, (e: unknown) => e instanceof CdpError && e.late && /^Runtime\.evaluate: Chrome didn't answer in 0 seconds$/.test(e.message));
  s.reply({ id: 1, result: { late: true } }); // nobody is waiting for it now
  s.reply({ id: 3, result: { data: "x" } });
  assert.deepEqual(await quick, { data: "x" });
  s.reply({ id: 2, result: { frameId: "F" } });
  assert.deepEqual(await patient, { frameId: "F" });
  const usual = new Cdp(new FakeSocket()).send("Page.enable");
  usual.catch(() => {});
  await assert.rejects(Promise.race([usual, new Promise((_ok, no) => setTimeout(() => no(new Error("still waiting")), 60))]), /still waiting/, "half a minute by default");
});

test("when a tab's session ends, the calls waiting on that tab fail, and no others", async () => {
  const s = new FakeSocket();
  const cdp = new Cdp(s);
  const seen: string[] = [];
  cdp.on("Target.detachedFromTarget", (p) => seen.push(p.sessionId));
  const one = cdp.send("Runtime.evaluate", {}, "S1"), two = cdp.send("Page.captureScreenshot", {}, "S1");
  const other = cdp.send("Runtime.evaluate", {}, "S2"), browser = cdp.send("Target.getTargets");
  s.reply({ method: "Target.detachedFromTarget", params: { sessionId: "S1", targetId: "T1" } });
  await assert.rejects(one, /Runtime\.evaluate: the tab closed/);
  await assert.rejects(two, /Page\.captureScreenshot: the tab closed/);
  assert.deepEqual(seen, ["S1"], "and whoever listens for it still hears");
  cdp.failSession("S2", "the page crashed");
  await assert.rejects(other, /the page crashed/);
  s.reply({ id: 4, result: { targetInfos: [] } });
  assert.deepEqual(await browser, { targetInfos: [] });
});

test("over a pipe: each message ends with a NUL, however Chrome's bytes are cut up, and the pipe ending fails what's waiting", async () => {
  const toChrome = new PassThrough(), fromChrome = new PassThrough();
  const cdp = new Cdp(pipeSocket(toChrome, fromChrome));
  const written: Buffer[] = [];
  toChrome.on("data", (b: Buffer) => written.push(b));
  const a = cdp.send("Browser.getVersion");
  const b = cdp.send("Target.getTargets");
  await new Promise((ok) => setImmediate(ok));
  const said = Buffer.concat(written).toString("utf8");
  assert.equal(said, `${JSON.stringify({ id: 1, method: "Browser.getVersion", params: {} })}\0${JSON.stringify({ id: 2, method: "Target.getTargets", params: {} })}\0`);
  const events: string[] = [];
  cdp.on("Page.loadEventFired", (p) => events.push(p.at));
  // Two answers and an event, cut in the middle of a message and of a character (é is two bytes).
  const bytes = Buffer.from(`{"id":1,"result":{"product":"Chrome é"}}\0{"method":"Page.loadEventFired","params":{"at":"x"}}\0{"id":2,"result":{"targetInfos":[]}}\0`);
  const cut = bytes.indexOf(Buffer.from("é")) + 1;
  fromChrome.write(bytes.subarray(0, cut));
  fromChrome.write(bytes.subarray(cut, cut + 30));
  fromChrome.write(bytes.subarray(cut + 30));
  assert.deepEqual(await a, { product: "Chrome é" });
  assert.deepEqual(await b, { targetInfos: [] });
  assert.deepEqual(events, ["x"]);
  const waiting = cdp.send("Page.navigate", { url: "about:blank" });
  fromChrome.end();
  await assert.rejects(waiting, (e: unknown) => e instanceof CdpError && /closed/.test(e.message));
  assert.equal(cdp.closed, true);
  await assert.rejects(cdp.send("Browser.getVersion"), CdpError);
});
