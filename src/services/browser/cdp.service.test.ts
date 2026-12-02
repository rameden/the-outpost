// The CDP client against a fake socket: calls and their answers, events, and what closing does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cdp, CdpError, type CdpSocket } from "./cdp.service.ts";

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
