// The trigger poll: once a minute (decision 42, 12/10/2026), one pass at a time, and a call that
// comes in while a pass is going runs it once more when it ends: never dropped, never two at once.
// A pass that throws doesn't stop the next.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("trigger-work");
const { oneAtATime, startTriggerPolls } = await import("./trigger-work.service.ts");
const { POLL_MS } = await import("./triggers.service.ts");

// A pass that waits until it's let go, counting how many have started.
function heldPasses() {
  const gates: (() => void)[] = [];
  let started = 0, running = 0, most = 0;
  const pass = async () => {
    started++; running++; most = Math.max(most, running);
    await new Promise<void>((r) => gates.push(r));
    running--;
  };
  const letGo = async () => { await settle(); gates.shift()?.(); await settle(); };
  return { pass, letGo, started: () => started, most: () => most };
}
const settle = () => new Promise<void>((r) => setImmediate(r));

test("triggers poll every minute, and once 15s after start", () => {
  assert.equal(POLL_MS, 60_000);
  mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  try {
    let calls = 0;
    const stop = startTriggerPolls(() => { calls++; });
    mock.timers.tick(14_999);
    assert.equal(calls, 0);
    mock.timers.tick(1);
    assert.equal(calls, 1, "the first look, soon after start");
    mock.timers.tick(45_000);
    assert.equal(calls, 2, "then one a minute");
    mock.timers.tick(60_000);
    assert.equal(calls, 3);
    mock.timers.tick(5 * 60_000);
    assert.equal(calls, 8);
    stop();
    mock.timers.tick(10 * 60_000);
    assert.equal(calls, 8, "stopped");
  } finally { mock.timers.reset(); }
});

test("a call during a pass runs the pass once more when it ends", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  const first = poll();
  await settle();
  assert.equal(h.started(), 1);
  const second = poll();
  await settle();
  assert.equal(h.started(), 1, "not two at once");
  await h.letGo();
  assert.equal(h.started(), 2, "the call wasn't dropped: the pass runs again");
  await h.letGo();
  await Promise.all([first, second]);
  assert.equal(h.started(), 2);
  assert.equal(h.most(), 1, "never two passes at the same time");
});

test("two calls during a pass make one more pass, not two", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  const calls = [poll()];
  await settle();
  calls.push(poll(), poll());
  await h.letGo();
  assert.equal(h.started(), 2);
  await h.letGo();
  await Promise.all(calls);
  assert.equal(h.started(), 2, "one rerun covers both calls");
  assert.equal(h.most(), 1);
  // Done: the next call starts a pass of its own.
  const next = poll();
  await h.letGo();
  await next;
  assert.equal(h.started(), 3);
});

test("a call made during a pass waits for the pass that covers it", async () => {
  const h = heldPasses();
  const poll = oneAtATime(h.pass);
  void poll();
  await settle();
  let done = false;
  const late = poll().then(() => { done = true; });
  await h.letGo();
  assert.equal(done, false, "the first pass started before the call, so it doesn't count for it");
  await h.letGo();
  await late;
  assert.equal(done, true);
});

test("a pass that throws doesn't stop the next one, or the rerun it owes", async () => {
  const errors: unknown[] = [];
  let n = 0, release: () => void = () => {};
  const poll = oneAtATime(async () => {
    n++;
    if (n === 1) { await new Promise<void>((r) => { release = r; }); throw new Error("GitHub said no"); }
    if (n === 3) throw new Error("again");
  }, (e) => errors.push(e));
  const first = poll();
  await settle();
  const during = poll();
  release();
  await Promise.all([first, during]); // neither rejects
  assert.equal(n, 2, "the rerun still ran after the throw");
  await poll();
  assert.equal(n, 3);
  await poll();
  assert.equal(n, 4, "a pass after one that threw runs as ever");
  assert.deepEqual(errors.map((e) => (e as Error).message), ["GitHub said no", "again"], "each throw is reported");
});

test("a forced call (Check now) during an ordinary pass makes the rerun forced", async () => {
  const seen: boolean[] = [];
  let release: () => void = () => {};
  const poll = oneAtATime(async (force) => {
    seen.push(force);
    if (seen.length === 1) await new Promise<void>((r) => { release = r; });
  });
  const first = poll(false);
  await settle();
  const a = poll(false), b = poll(true);
  release();
  await Promise.all([first, a, b]);
  assert.deepEqual(seen, [false, true]);
});
