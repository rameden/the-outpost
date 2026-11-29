// The work queue: work starts in the order it was put on, no more at once than the limit, a
// chained piece waits for the one it follows, and stopping takes a waiting piece off.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("queue");

const { enqueue, queuedWork, runningWork, stopWork, isRunning, inFlight, endOf, planStarted, markPlanStarted, queuedJob, threadBusy, followResumed, closeQueue, restoreQueue } = await import("./queue.service.ts");
const { setParallelLimit } = await import("../outposts/settings.service.ts");
const { RESTARTED } = await import("../../stores/queuefile.store.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close()); // the terminal's reader holds the process open otherwise

const soon = () => new Promise((r) => setImmediate(r));
// A piece of work that runs until it's let go (or stopped), and says when it started.
function piece(label: string, started: string[], more: Record<string, unknown> = {}) {
  let finish!: () => void;
  const w = enqueue({ label, ...more, run: (signal) => new Promise<void>((resolve) => {
    started.push(label);
    finish = resolve;
    signal.addEventListener("abort", () => resolve());
  }) });
  return { w, finish: async () => { finish(); await soon(); await soon(); } };
}
afterEach(async () => { stopWork(); for (const w of [...queuedWork()]) stopWork(w.id); await soon(); await soon(); });

test("work starts in the order it was put on, no more at once than the limit", async () => {
  setParallelLimit(2);
  const started: string[] = [];
  const a = piece("a", started), b = piece("b", started), c = piece("c", started), d = piece("d", started);
  assert.deepEqual(started, ["a", "b"]);
  assert.deepEqual(queuedWork().map((w) => w.label), ["c", "d"]);
  assert.equal(queuedWork().indexOf(c.w) + 1, 1);
  assert.equal(queuedWork().indexOf(a.w) + 1, 0); // 0: it started right away
  assert.ok(isRunning(a.w.id) && isRunning(d.w.id));
  await b.finish();
  assert.deepEqual(started, ["a", "b", "c"]);
  assert.deepEqual([...runningWork().values()].map((w) => w.label), ["a", "c"]);
  await a.finish();
  assert.deepEqual(started, ["a", "b", "c", "d"]);
  assert.equal(isRunning(a.w.id), false);
  assert.ok(typeof endOf(a.w.id) === "number" && endOf(a.w.id)! <= Date.now());
  assert.equal(endOf(d.w.id), undefined); // still going
});

test("a chained piece waits for the one it follows, even with room to run", async () => {
  setParallelLimit(3);
  const started: string[] = [];
  const first = piece("first", started);
  const then = piece("then", started, { after: first.w.id });
  const other = piece("other", started);
  assert.deepEqual(started, ["first", "other"]);
  assert.equal(inFlight(then.w.id), true);
  await first.finish();
  assert.deepEqual(started, ["first", "other", "then"]);
  void other;
});

test("a run that was cut off and resumed takes what waited behind it", async () => {
  setParallelLimit(3);
  const started: string[] = [];
  const resumed = piece("resumed", started);
  const behind = piece("behind", started, { after: "cut-off-run", held: RESTARTED });
  const other = piece("other", started, { after: "another-run", held: RESTARTED });
  assert.deepEqual(started, ["resumed"]);
  followResumed("cut-off-run", resumed.w.id);
  assert.equal(behind.w.after, resumed.w.id);
  assert.equal(behind.w.held, undefined);
  assert.equal(other.w.after, "another-run"); // it waited for a different run
  await resumed.finish();
  assert.deepEqual(started, ["resumed", "behind"]);
});

test("stopping a waiting piece takes it off the queue; stopping a running one cancels it", async () => {
  setParallelLimit(1);
  const started: string[] = [];
  const a = piece("a", started), b = piece("b", started);
  piece("c", started);
  assert.deepEqual(stopWork(b.w.id), ["b"]);
  assert.deepEqual(queuedWork().map((w) => w.label), ["c"]);
  assert.deepEqual(stopWork(a.w.id), ["a"]);
  assert.equal(a.w.controller!.signal.aborted, true);
  await soon(); await soon();
  assert.deepEqual(started, ["a", "c"]); // b never started
  assert.deepEqual(stopWork("no-such-run"), []);
});

test("a job is found on the queue by name, and a conversation is busy while a turn of it is", async () => {
  setParallelLimit(1);
  const started: string[] = [];
  piece("a", started, { thread: "t1" });
  const reply = piece("b", started, { thread: "t2" });
  piece("job:brief", started, { task: "brief" });
  assert.equal(threadBusy("t1"), true);
  assert.equal(threadBusy("t2"), true);
  assert.equal(threadBusy("t2", reply.w.id), false); // but for that turn itself
  assert.equal(threadBusy("t3"), false);
  assert.equal(queuedJob("brief"), true);
  assert.equal(queuedJob("retro"), false);
});

test("a plan is started once", () => {
  assert.equal(planStarted("ask-1"), false);
  markPlanStarted("ask-1");
  assert.equal(planStarted("ask-1"), true);
  assert.equal(planStarted("ask-2"), false);
});

test("closing stops what's running, empties the queue and says how many of each", async () => {
  setParallelLimit(1);
  const started: string[] = [];
  const a = piece("a", started); piece("b", started); piece("c", started);
  const { stopped, waiting } = closeQueue();
  assert.deepEqual(stopped, ["a"]);
  assert.equal(waiting, 2);
  assert.equal(queuedWork().length, 0);
  assert.equal(a.w.controller!.signal.aborted, true);
  await soon(); await soon();
  assert.deepEqual(started, ["a"]); // nothing new starts while closing
  restoreQueue(); // and nothing is brought back once it's closing
  assert.equal(queuedWork().length, 0);
  if (existsSync("camp/queue.json")) assert.doesNotThrow(() => JSON.parse(readFileSync("camp/queue.json", "utf8")));
});
