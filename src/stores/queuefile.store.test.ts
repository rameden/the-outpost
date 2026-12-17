// Which of the runs a restart cut off the outpost may pick up by itself (planRestore's pickUp), and
// which it leaves: a scheduled job's, one you had stopped, one that ended another way, and one cut
// off again minutes after it was picked up. (What goes back on the queue: tests/server/queue-restart.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("queuefile-store");
const { planRestore, PICKUP_LOOP_MS } = await import("./queuefile.store.ts");
type SavedWork = import("./queuefile.store.ts").SavedWork;

const work = (id: string, more: Partial<SavedWork> = {}): SavedWork => ({ id, label: "chat", task: `task ${id}`, ...more });
const record = (began: Record<string, string>) => ({ began: (id: string) => id in began, endedAs: (id: string) => began[id] });
const NOW = Date.parse("2026-12-09T12:00:00Z");

test("a run the restart cut off part-way is picked up: one the outpost went down under, or closed under", () => {
  // ("interrupted": the start closed the record of one it went down under before the queue came back.)
  const p = planRestore({ queued: [], running: [work("crashed"), work("closed"), work("goal", { label: "goal" }), work("killed")] }, record({ crashed: "running", closed: "stopped", goal: "running", killed: "interrupted" }), NOW);
  assert.deepEqual(p.pickUp, [
    { id: "crashed", task: "task crashed", times: 1, again: false },
    { id: "closed", task: "task closed", times: 1, again: false },
    { id: "goal", task: "task goal", times: 1, again: false },
    { id: "killed", task: "task killed", times: 1, again: false },
  ]);
  assert.deepEqual(p.cutOff, ["crashed", "closed", "goal", "killed"]);
});

test("not picked up: a run that finished, failed or ended with something for you, one you had stopped, a scheduled job's, and one that never began", () => {
  const job = { name: "digest", stamp: "2026-12-09T10:00:00.000Z" };
  const p = planRestore({ queued: [], running: [
    work("done"), work("failed"), work("asked"),
    work("yours", { stopped: true }),                 // you stopped it; it was still winding down
    work("job", { label: "job:digest", job }),        // the scheduler hands its slot back and runs it again
    work("oldjob", { label: "job:sweep" }),
    work("never"),                                    // nothing records it as started
    work("norecord"),                                 // seen starting in the feed, but with no turn to carry on
  ] }, { began: (id) => id !== "never", endedAs: (id) => ({ done: "done", failed: "error", asked: "needs_input", yours: "stopped", job: "running", oldjob: "running" } as Record<string, string>)[id] }, NOW);
  assert.deepEqual(p.pickUp, []);
  assert.deepEqual(p.cutOff, ["failed", "asked", "yours", "job", "oldjob", "norecord"], "what's queued behind them still waits");
});

test("a run that was itself picked up counts on: picked up again after a while, left for you if it was cut off within minutes", () => {
  const p = planRestore({ queued: [], running: [
    work("soon", { resumedFrom: 1, resumedAt: NOW - 60_000 }),
    work("later", { resumedFrom: 2, resumedAt: NOW - PICKUP_LOOP_MS - 1 }),
    work("first", { resumedAt: NOW - 1000 }), // (no count: it wasn't the outpost that started it)
  ] }, record({ soon: "running", later: "running", first: "running" }), NOW);
  assert.deepEqual(p.pickUp.map((c) => [c.id, c.times, c.again]), [["soon", 2, true], ["later", 3, false], ["first", 1, false]]);
});

test("a run picked up that was still waiting its turn goes back on the queue as it was, count and all", () => {
  const request = { kind: "chat" as const, text: "Pick up", attachments: [], isNew: false, where: { project: "", links: [] }, editable: false, replyTo: "cut" };
  const p = planRestore({ running: [], queued: [work("r2", { request, resumedFrom: 1, resumedAt: NOW - 5, restored: 42 })] }, record({}), NOW);
  assert.deepEqual(p.queue.map((w) => [w.id, w.resumedFrom, w.restored]), [["r2", 1, 42]]);
  assert.deepEqual(p.pickUp, []);
});

test("U7: a trigger's run still waiting its turn goes back on the queue, with what it was for", () => {
  const trigger = { trigger: { name: "issues", kind: "github-issue" as const, task: "Fix it.", link: "web" }, item: { id: "#5", title: "Broken", url: "https://github.com/o/r/issues/5", body: "" }, by: "trigger:issues" };
  const p = planRestore({ queued: [work("waiting", { label: "trigger:issues", trigger })], running: [work("taken", { label: "trigger:issues", trigger })] }, record({}), NOW);
  assert.deepEqual(p.queue.map((w) => w.id), ["taken", "waiting"]);
  assert.deepEqual(p.dropped, []);
  assert.equal(p.queue[1].trigger?.item.id, "#5");
});
