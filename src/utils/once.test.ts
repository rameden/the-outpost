// A repeat of a request is answered with the first answer, not done again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOnce, keyOf } from "./once.ts";

const ok = (n: number) => ({ status: 200, body: { n } });

test("the same key is done once, also while the first is still under way", async () => {
  const once = createOnce();
  let done = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const work = async () => { done++; await gate; return ok(done); };
  const first = once.run("key-12345678", "send", work);
  const second = once.run("key-12345678", "send", work);
  release();
  assert.deepEqual(await first, ok(1));
  assert.deepEqual(await second, ok(1));
  assert.deepEqual(await once.run("key-12345678", "send", work), ok(1));
  assert.equal(done, 1);
});

test("no key: every request is done; a refusal isn't remembered, so trying again can work", async () => {
  const once = createOnce();
  let n = 0;
  await once.run(undefined, "send", async () => ok(++n));
  await once.run(undefined, "send", async () => ok(++n));
  assert.equal(n, 2);
  await assert.rejects(once.run("key-aaaaaaaa", "steer", async () => { throw new Error("not running"); }));
  assert.deepEqual(await once.run("key-aaaaaaaa", "steer", async () => ok(7)), ok(7));
  assert.deepEqual(await once.run("key-bbbbbbbb", "send", async () => ({ status: 409, body: {} })), { status: 409, body: {} });
  assert.deepEqual(await once.run("key-bbbbbbbb", "send", async () => ok(8)), ok(8));
});

test("a repeat on the other route gets that route's answer for what the first did", async () => {
  const once = createOnce();
  await once.run("key-cccccccc", "steer", async () => ok(1));
  const again = await once.run("key-cccccccc", "send", async () => ok(99), (via) => (via === "steer" ? { status: 200, body: { steered: true } } : null));
  assert.deepEqual(again, { status: 200, body: { steered: true } });
});

test("keys are forgotten after a while and the oldest go first past the limit", async () => {
  let now = 0;
  const once = createOnce({ max: 2, ttlMs: 1000, now: () => now });
  for (const k of ["key-00000001", "key-00000002", "key-00000003"]) await once.run(k, "send", async () => ok(1));
  assert.equal(once.size(), 2);
  now = 2000;
  let n = 0;
  await once.run("key-00000003", "send", async () => ok(++n));
  assert.equal(n, 1); // past its time: done again
});

test("the time counts from the answer, and again from each repeat; work still under way is never forgotten for its age", async () => {
  let now = 0;
  const once = createOnce({ ttlMs: 1000, now: () => now });
  let n = 0;
  let done!: () => void;
  const first = once.run("key-dddddddd", "send", async () => { await new Promise<void>((r) => { done = r; }); return ok(++n); });
  now = 5000; // slow work: longer than a key is kept
  const waiting = once.run("key-dddddddd", "send", async () => ok(++n));
  done();
  assert.deepEqual(await first, ok(1));
  assert.deepEqual(await waiting, ok(1));
  now = 5900; // within the time of its answer
  assert.deepEqual(await once.run("key-dddddddd", "send", async () => ok(++n)), ok(1));
  now = 6800; // within the time of the last repeat
  assert.deepEqual(await once.run("key-dddddddd", "send", async () => ok(++n)), ok(1));
  now = 7900;
  assert.deepEqual(await once.run("key-dddddddd", "send", async () => ok(++n)), ok(2));
});

test("work that never answers is let go after an hour, so the same thing can be sent again", async () => {
  let now = 0;
  const once = createOnce({ ttlMs: 1000, now: () => now });
  let n = 0;
  void once.run("key-eeeeeeee", "send", () => new Promise(() => { n++; })); // hung
  now = 59 * 60_000;
  void once.run("key-eeeeeeee", "send", async () => ok(++n)); // still waits on the first
  assert.equal(n, 1);
  now = 61 * 60_000; // an hour from when it began, whatever came in between
  assert.deepEqual(await once.run("key-eeeeeeee", "send", async () => ok(++n)), ok(2));
});

test("only a short plain id is taken as a key", () => {
  assert.equal(keyOf("abc-12345678"), "abc-12345678");
  assert.equal(keyOf("short"), undefined);
  assert.equal(keyOf("has spaces in it!"), undefined);
  assert.equal(keyOf(undefined), undefined);
  assert.equal(keyOf(["abc-12345678"]), "abc-12345678");
});
