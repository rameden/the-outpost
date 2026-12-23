// The work queue: work starts in the order it was put on, no more at once than the limit, a
// chained piece waits for the one it follows, and stopping takes a waiting piece off.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("queue");

const { enqueue, queuedWork, runningWork, stopWork, isRunning, inFlight, endOf, planStarted, markPlanStarted, queuedJob, threadBusy, followResumed, closeQueue, restoreQueue, onLostSlot, drain, ledBy, sentWork } = await import("./queue.service.ts");
const { campClosing, markCampClosing } = await import("./oplog.service.ts");
after(() => markCampClosing(false));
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

test("a scheduled job the last camp closed under has its slot handed back at the next start", async () => {
  const slot = (name: string) => ({ name, stamp: "2026-03-01T10:00:00.000Z", before: "2026-03-01T09:00:00.000Z" });
  mkdirSync("camp", { recursive: true });
  writeFileSync("camp/queue.json", JSON.stringify({
    running: [{ id: "r1", label: "job:digest", job: slot("digest") }, { id: "r2", label: "goal" }],
    queued: [{ id: "q1", label: "job:sweep", job: slot("sweep") }],
  }));
  const lost: [string, boolean][] = [];
  onLostSlot((s, wasRunning) => { lost.push([s.name, wasRunning]); });
  restoreQueue();
  onLostSlot(null);
  assert.deepEqual(lost, [["digest", true], ["sweep", false]]);
  assert.equal(queuedWork().length, 0); // the job comes back through the scheduler, not as kept work
  assert.deepEqual(JSON.parse(readFileSync("camp/queue.json", "utf8")), { queued: [], running: [] }); // and only once

  // A job's work is kept with its slot, waiting or running.
  setParallelLimit(1);
  const started: string[] = [];
  const a = piece("job:digest", started, { job: slot("digest") }); piece("job:sweep", started, { job: slot("sweep") });
  const kept = JSON.parse(readFileSync("camp/queue.json", "utf8"));
  assert.deepEqual(kept.running.map((w: any) => w.job?.name), ["digest"]);
  assert.deepEqual(kept.queued.map((w: any) => w.job?.name), ["sweep"]);
  await a.finish();
});

test("F4: a run you stopped is marked so in the queue's file while it winds down and gone from it once it has ended, so a restart at either point picks nothing up", async () => {
  const { loadQueue, planRestore } = await import("../../stores/queuefile.store.ts");
  setParallelLimit(1); // (the queue is kept on disk from the test above on)
  const request = { text: "Build it", thread: "t-stop" };
  let ended!: () => void;
  // A run that takes a moment to wind down after Stop, as one with a command to kill does.
  const w = enqueue({ label: "build", thread: "t-stop", request, run: () => new Promise<void>((resolve) => { ended = resolve; }) } as any);
  await soon();
  const record = { began: () => true, endedAs: () => "running" };
  try {
    const going = loadQueue();
    assert.deepEqual(going.running.map((r) => [r.id, !!r.stopped]), [[w.id, false]]);
    assert.deepEqual(planRestore(going, record).pickUp.map((p) => p.id), [w.id], "killed while it runs, it is picked up");
    stopWork(w.id);
    const winding = loadQueue();
    assert.deepEqual(winding.running.map((r) => [r.id, r.stopped]), [[w.id, true]]);
    // The outpost is killed here: the start after it leaves the run alone, though its turn still reads "running".
    assert.deepEqual(planRestore(winding, record).pickUp, []);
  } finally { ended(); await soon(); await soon(); }
  const over = loadQueue();
  assert.deepEqual([over.running, over.queued], [[], []]);
  assert.deepEqual(planRestore(over, record).pickUp, []);
});

test("F4: that you stopped a run is said and written down when Stop is pressed, so the outpost closing or being killed while it winds down doesn't make it a break", async () => {
  const { leftBy, replyingTo } = await import("./kept.service.ts");
  const { stoppedByYou, carryOn, closeCarried } = await import("../../stores/runchain.store.ts");
  const { recordTurn } = await import("../../stores/threads.store.ts");
  const { OpJournal, OPS_DIR, markCampClosing: closing } = await import("./oplog.service.ts");
  const { RunStore, runsSettled } = await import("../../stores/runstore.store.ts");
  setParallelLimit(1);
  let ended!: () => void;
  const w = enqueue({ label: "build", thread: "t-wind", request: { text: "Build it", thread: "t-wind" }, run: () => new Promise<void>((resolve) => { ended = resolve; }) } as any);
  await soon();
  recordTurn({ thread: "t-wind", expedition: w.id, agent: "quartermaster", direct: false, task: "Build it", reply: "", status: "running" } as any);
  // What the run has on record when Stop lands: a transcript, and a journal with a call done.
  const journal = new OpJournal("t-wind:scribe", `${w.id}:q1:scribe:1`, undefined, w.id);
  const store = new RunStore("t-wind", "scribe", `${w.id}:q1:scribe:1`);
  journal.begin();
  const op = journal.opId("bash", { command: "git push" });
  journal.started(op, "bash"); journal.done(op, "bash", "pushed");
  store.save({ model: "m", turn: 1, messages: [{ role: "user", content: "Build it" }], authorOf: () => undefined, ops: journal.callCounts() });
  try {
    stopWork(w.id);
    assert.equal(stoppedByYou("t-wind", w.id), true, "marked in its conversation as Stop is pressed, before the run has closed");
    // The outpost closes while the run winds down: it is still the run you stopped.
    closing();
    assert.equal(leftBy("stopped", w.controller!.signal), "stopped");
    closing(false);
    // Or it is killed outright: nothing of the run closes. As the kill leaves it, and the next start finds it:
    journal.abandon(); store.abandon(); // (no more than the process going would do: neither writes anything)
    await runsSettled();
    closeCarried("t-wind", w.id, "broke-off");
    const kinds = () => readFileSync(`${OPS_DIR}/t-wind_scribe.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
    assert.deepEqual(kinds(), ["run_start", "started", "done"]);
    const left = readFileSync("camp/queue.json", "utf8");
    assert.equal(JSON.parse(left).running[0].stopped, true);
  } finally { ended(); await soon(); await soon(); }
  // The next start: the queue's file is as the kill left it.
  writeFileSync("camp/queue.json", JSON.stringify({ queued: [], running: [{ id: w.id, label: "build", thread: "t-wind", request: { text: "Build it", thread: "t-wind" }, stopped: true }] }));
  const started: string[] = [];
  restoreQueue();
  await soon();
  assert.deepEqual([queuedWork().length, runningWork().size, started.length], [0, 0, 0], "it isn't picked up");
  assert.equal(stoppedByYou("t-wind", w.id), true);
  const kinds = readFileSync(`${OPS_DIR}/t-wind_scribe.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
  assert.deepEqual(kinds, ["run_start", "started", "done", "run_stopped"], "its journal has it as a run you stopped, so it isn't kept for ever");
  // A new message in the conversation starts clean, and what the run left is let go.
  assert.deepEqual(replyingTo("t-wind", w.id), { picksUp: false, resumed: false });
  const next = new RunStore("t-wind", "scribe", "n1:q1:scribe:1", carryOn("t-wind", "n1", w.id, true));
  assert.equal(next.restored, null);
  next.finish(); closeCarried("t-wind", "n1", false);
});

test("a run whose card lapsed, killed while it winds down, isn't saved as one you stopped: the next start leaves it for you as a break", async () => {
  const { mock } = await import("node:test");
  const { loadQueue, planRestore } = await import("../../stores/queuefile.store.ts");
  const { ask, askOnThePage, openAsks, CARD_LIMIT_MS, setAsker } = await import("./ask.service.ts");
  const { withExpedition } = await import("./context.service.ts");
  const { cutOffWaiting, leaveCutOff } = await import("./queue.service.ts");
  const { stoppedByYou } = await import("../../stores/runchain.store.ts");
  const { recordTurn } = await import("../../stores/threads.store.ts");
  setParallelLimit(1);
  askOnThePage();
  let ended!: () => void;
  mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() }); // (the card's minute look is on node's mock clock)
  // A run that asks on a card, and takes a moment to wind down once the card has lapsed.
  const w = enqueue({ label: "build", thread: "t-lapse", request: { text: "Build it", thread: "t-lapse" }, run: (signal: AbortSignal, id: string) =>
    withExpedition({ id, signal }, async () => { await ask({ id: `q-${id}`, kind: "shell", title: "Run it?", body: "make" } as any); await new Promise<void>((r) => { ended = r; }); }) } as any);
  recordTurn({ thread: "t-lapse", expedition: w.id, agent: "quartermaster", direct: false, task: "Build it", reply: "", status: "running" } as any);
  try {
    for (let i = 0; i < 20 && !openAsks().length; i++) await soon();
    assert.equal(openAsks().length, 1, "its card is up");
    mock.timers.setTime(Date.now() + CARD_LIMIT_MS);
    mock.timers.tick(60_000);
    for (let i = 0; i < 20 && !w.controller!.signal.aborted; i++) await soon();
    const winding = loadQueue().running.find((r) => r.id === w.id);
    assert.deepEqual([winding?.stopped, winding?.lapsed], [undefined, true], "a lapse isn't your Stop");
    // The outpost is killed here. The next start doesn't pick it up by itself (it was waiting on you), and doesn't make it yours.
    const plan = planRestore({ queued: [], running: [winding!] }, { began: () => true, endedAs: () => "running" });
    assert.deepEqual(plan.pickUp.map((p) => [p.id, p.lapsed]), [[w.id, true]]);
  } finally { mock.timers.reset(); ended?.(); await soon(); await soon(); setAsker(async () => "y"); }
  writeFileSync("camp/queue.json", JSON.stringify({ queued: [], running: [{ id: w.id, label: "build", thread: "t-lapse", request: { text: "Build it", thread: "t-lapse" }, lapsed: true }] }));
  restoreQueue();
  await soon();
  assert.deepEqual([queuedWork().length, runningWork().size], [0, 0], "it isn't picked up by itself");
  assert.deepEqual(cutOffWaiting().map((c) => c.id), [w.id], "it's on the page as waiting on you");
  assert.equal(stoppedByYou("t-lapse", w.id), false, "and what it left is a break's: Resume, or a reply, carries it on");
  leaveCutOff(w.id);
});

test("U7: a trigger's run waiting in the queue is kept with what it was for, and comes back after a restart rebuilt by the trigger's side", async () => {
  const { onTriggerWork } = await import("./queue.service.ts");
  const trigger = { trigger: { name: "issues", kind: "github-issue" as const, task: "Fix it.", link: "web" }, item: { id: "#5", title: "Broken", url: "u", body: "" }, by: "trigger:issues" };
  mkdirSync("camp", { recursive: true });
  writeFileSync("camp/queue.json", JSON.stringify({ queued: [], running: [] }));
  restoreQueue(); // (the queue is kept from here on, as after a start)
  setParallelLimit(1);
  const started: string[] = [];
  const a = piece("a", started);
  piece("trigger:issues", started, { trigger, task: "Issue #5: Broken" });
  const kept = JSON.parse(readFileSync("camp/queue.json", "utf8"));
  assert.deepEqual(kept.queued.map((w: any) => w.trigger?.item.id), ["#5"]);
  // As a new start finds it.
  const waiting = kept.queued[0];
  stopWork(); for (const w of [...queuedWork()]) stopWork(w.id); await soon();
  writeFileSync("camp/queue.json", JSON.stringify({ queued: [waiting], running: [] }));
  const rebuilt: string[] = [];
  onTriggerWork((s) => { rebuilt.push(s.item.id); return { label: s.by, run: async () => { started.push("rebuilt"); } }; });
  restoreQueue();
  onTriggerWork(null);
  await soon(); await soon();
  assert.deepEqual(rebuilt, ["#5"]);
  assert.ok(started.includes("rebuilt"), "it ran, under the id it had");
  void a;
});


// ---------- A weekly limit on one model ----------
const { noteRateLimit, resetLimitsForTests, LIMITS_PATH } = await import("../../stores/limits.store.ts");
const { onEvent } = await import("./events.service.ts");
const { setAgentSettings } = await import("../outposts/settings.service.ts");

test("work whose own model is at its weekly limit waits, said once, while what's behind it on another model starts", async (t) => {
  const { CAMP_RUNTIME } = process.env;
  process.env.CAMP_RUNTIME = "claude-code";
  const said: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice" && e.who === "Queue") said.push(e.text); });
  t.after(() => {
    off(); rmSync(LIMITS_PATH, { force: true }); resetLimitsForTests(); setAgentSettings("scout", { model: null });
    if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME;
  });
  setParallelLimit(1);
  noteRateLimit({ status: "rejected", rateLimitType: "seven_day_opus", resetsAt: Math.floor(Date.now() / 1000) + 3 * 24 * 3600 });
  setAgentSettings("scout", { model: "claude-opus-5-5" });
  const started: string[] = [];
  const held = piece("held", started, { model: ledBy("scout") });
  const goes = piece("goes", started, { model: ledBy("scout", null, "claude-sonnet-5-5") });
  piece("behind", started, { after: held.w.id });
  const unnamed = piece("unnamed", started);
  assert.deepEqual(started, ["goes"], "the one held back keeps nobody's place");
  await goes.finish();
  assert.deepEqual(started, ["goes", "unnamed"], "one that names no model waits only for the whole plan");
  await unnamed.finish();
  assert.deepEqual(queuedWork().map((w) => w.label), ["held", "behind"], "and what's chained to it still comes after it");
  assert.equal(said.length, 1, "said once, however often the queue is looked at");
  assert.match(said[0], /^"held" is waiting: Your Claude plan's weekly Opus limit is used up\. It resets .+ It starts by itself after that\./);

  setAgentSettings("scout", { model: "claude-sonnet-5-5" });
  drain();
  assert.deepEqual(started, ["goes", "unnamed", "held"], "given another model, it goes");
});

test("which model a piece of work is on: what it was given, else the member's own, and none for someone who has left", () => {
  setAgentSettings("scribe", { model: "claude-haiku-5-5" });
  assert.equal(ledBy("scribe")(), "claude-haiku-5-5");
  assert.equal(ledBy("scribe", null, "claude-opus-5-5")(), "claude-opus-5-5");
  assert.ok(ledBy("quartermaster")());
  assert.equal(ledBy("nobody-here")(), undefined);
  setAgentSettings("scribe", { model: null });
  const sent = (more: object) => sentWork({ kind: "direct", to: "scribe", text: "hello", attachments: [], editable: false, isNew: true, where: { project: "general", links: [] }, ...more } as any, { content: "hello" } as any).model!();
  assert.equal(sent({}), ledBy("scribe")());
  assert.equal(sent({ kind: "expedition", to: undefined }), ledBy("quartermaster")());
});

test("closing stops what's running, empties the queue and says how many of each", async () => {
  setParallelLimit(1);
  const started: string[] = [];
  const a = piece("a", started); piece("b", started); piece("c", started);
  assert.equal(campClosing(), false);
  const { stopped, waiting } = closeQueue();
  assert.equal(campClosing(), true); // so a run stopped by this stays open to be picked up (agent.service.ts)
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
