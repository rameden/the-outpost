// A request from Slack that the outpost restarts under is still answered in its thread, all the way
// through: the message comes in, the restart cuts its run off, the queue picks the work up as a run
// with an id of its own, and that run's answer goes where the first one's would have gone.
// The restart is played in one process: the queue's file and the turn record as a kill (or a clean
// close) leaves them, then what a start does. Against a fake API; nothing here reaches Slack.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi } from "../helpers/fake-api.ts";

enterSandbox("gateway-restart");
const api = await startFakeApi(() => ({ text: "The answer." }));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { recordTurn, turnOf } = await import("../../src/stores/threads.store.ts");
const { QUEUE_PATH } = await import("../../src/stores/queuefile.store.ts");
await import("../../src/services/run/send.service.ts"); // (what picks a run up, as the server loads it)
const { restoreQueue, runningWork, queuedWork, leftForYou } = await import("../../src/services/run/queue.service.ts");
const { markStopped } = await import("../../src/stores/runchain.store.ts");
const { sendMessage } = await import("../../src/services/run/send.service.ts");
const { setPickUpMode } = await import("../../src/services/outposts/settings.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { Gateway, fileStore } = await import("../../src/services/integrations/gateway.service.ts");
const { gatewayHost } = await import("../../src/services/integrations/gateway-host.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");

// The outpost's /api/send, as far as this needs it: the run gets the id the test gives it, and is never begun.
let id = "";
const outpost = createServer((req, res) => { req.resume(); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id, thread: id })); });
await new Promise<void>((ok) => outpost.listen(0, "127.0.0.1", ok));
after(async () => { rl.close(); outpost.close(); await api.close(); });

const ends: any[] = [];
onEvent((e: any) => { if (e.type === "expedition_end") ends.push(e); });
beforeEach(() => { ends.length = 0; setPickUpMode("on"); });
async function until(cond: () => boolean, what: string) {
  for (let i = 0; i < 3000 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(cond(), `waited for ${what}`);
}
const quiet = () => runningWork().size === 0 && queuedWork().length === 0;

function gateway() {
  const posted: { thread: string; text: string }[] = [];
  const host = gatewayHost({ base: `http://127.0.0.1:${(outpost.address() as AddressInfo).port}`, token: "t", busy: () => false, left: leftForYou });
  const gw = new Gateway({ provider: "slack", label: "Slack", host, rules: () => ({ users: ["UALLOWED"] }), limit: 4000, store: fileStore(), post: async (p, text) => void posted.push({ thread: p.thread, text }) });
  return { gw, posted };
}
// A message comes in, its run is going, and the outpost goes down: `status` is how that leaves the turn.
async function askedThenDown(run: string, thread: string, status: string) {
  id = run;
  const before = gateway();
  await before.gw.receive({ id: `D1:${thread}`, sender: "UALLOWED", channel: "D1", direct: true, thread, addressed: false, text: "What's left to do?" });
  before.gw.stop();
  recordTurn({ thread: run, expedition: run, agent: "quartermaster", direct: false, task: "What's left to do?", reply: "", status });
  mkdirSync(dirname(QUEUE_PATH), { recursive: true });
  writeFileSync(QUEUE_PATH, JSON.stringify({ queued: [], running: [{ id: run, label: "chat", task: "What's left to do?", thread: run }] }));
  return before;
}

for (const [how, status] of [["killed", "interrupted"], ["closed", "stopped"]]) {
  test(`the outpost is ${how} under a request from Slack: the run that picks it up answers in the thread`, async () => {
    const run = `cut-${how}`, thread = `${status.length}.1`;
    const before = await askedThenDown(run, thread, status);
    restoreQueue();
    const now = gateway();
    now.gw.catchUp();
    await until(() => ends.length === 1 && quiet(), "the picked-up run");
    assert.notEqual(ends[0].id, run, "it's a run of its own");
    assert.equal(turnOf(run)?.carriedOnBy, ends[0].id);
    await until(() => now.posted.length > 0, "the answer in the thread");
    assert.deepEqual(now.posted, [{ thread, text: "The answer." }]);
    assert.deepEqual(before.posted, []);
    now.gw.stop();
    // The next start has nothing left to say.
    const later = gateway();
    later.gw.catchUp();
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(later.posted, []);
    later.gw.stop();
  });
}

test("set to ask first, the thread is told it waits, and a Resume in the outpost answers it", async () => {
  setPickUpMode("ask");
  await askedThenDown("cut-ask", "30.1", "interrupted");
  restoreQueue();
  const now = gateway();
  now.gw.catchUp();
  await until(() => now.posted.length === 1, "the note");
  assert.match(now.posted[0].text, /waiting to be resumed/);
  const resumed = await sendMessage({ resume: "cut-ask", text: "" } as any);
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await until(() => now.posted.length === 2, "the answer");
  assert.deepEqual(now.posted[1], { thread: "30.1", text: "The answer." });
  now.gw.stop();
});

test("set to pick nothing up, a run that had ended is answered as it ended, and only one cut off is said to wait", async () => {
  setPickUpMode("off");
  // Ended while no gateway was there to hear it: as the outpost closed, or with Slack away.
  const ended: [string, string, string, string][] = [
    ["off-done", "40.1", "done", "All of it."],
    ["off-failed", "40.2", "error", "[Failed: the model refused]"],
    ["off-stopped", "40.3", "stopped", "As far as I got."],
  ];
  for (const [run, thread, status, reply] of ended) {
    await askedThenDown(run, thread, status);
    recordTurn({ thread: run, expedition: run, agent: "quartermaster", direct: false, task: "What's left to do?", reply, status });
  }
  markStopped("off-stopped", "off-stopped");
  await askedThenDown("off-cut", "40.4", "interrupted");
  await askedThenDown("off-closed", "40.5", "stopped");
  const now = gateway();
  now.gw.catchUp();
  await until(() => now.posted.length === 5, "every thread to hear");
  const said = (thread: string) => now.posted.filter((p) => p.thread === thread).map((p) => p.text);
  assert.deepEqual(said("40.1"), ["All of it."]);
  assert.match(said("40.2")[0], /didn't finish: error[\s\S]*the model refused/);
  assert.match(said("40.3")[0], /didn't finish: stopped[\s\S]*As far as I got/);
  assert.match(said("40.4")[0], /waiting to be resumed/);
  assert.match(said("40.5")[0], /waiting to be resumed/);
  // A Resume in the outpost still brings the answer.
  const resumed = await sendMessage({ resume: "off-cut", text: "" } as any);
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  await until(() => said("40.4").length === 2, "the answer");
  assert.equal(said("40.4")[1], "The answer.");
  now.gw.stop();
});
