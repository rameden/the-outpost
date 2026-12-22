// A goal survives a restart (queue.service.ts, settleGoals): it is still there, still on its
// conversation, and whatever was moving it carries on. The three ways it used to be lost, each
// through a close or a kill and a start in one process, on the API loop against a stand-in:
// closed while its run was going, down while the judge was being asked, and down with the next
// round waiting its turn. And a run that's left for you: its goal waits with it and starts nothing.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("goal-restart");
let script: (b: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((b) => script(b));
process.env.ANTHROPIC_BASE_URL = api.url;

const { sendMessage, steerRun, SENT } = await import("./send.service.ts");
const pauses = await import("../../stores/pause.store.ts");
const q = await import("./queue.service.ts");
const goals = await import("./goals.service.ts");
const { fields } = await import("../../utils/body.ts");
const { setAsker } = await import("./ask.service.ts");
const { allTurns, turnOf, turnsOf } = await import("../../stores/threads.store.ts");
const { setParallelLimit, setPickUpMode } = await import("../outposts/settings.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");

before(() => { setAsker(async () => "y"); q.restoreQueue(); });
after(async () => { q.stopWork(); rl.close(); await api.close(); });

const say = (o: object) => sendMessage(fields(SENT)(o));
const idOf = (a: { body: unknown }) => (a.body as { id: string }).id;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, met: () => boolean) => {
  for (let i = 0; i < 1500; i++) { if (met()) return; await sleep(10); }
  assert.fail(`never happened: ${what}`);
};
const gate = () => { let open!: () => void; const p = new Promise<void>((ok) => (open = ok)); return { p, open }; };
const isJudge = (b: any) => JSON.stringify(b.system ?? "").includes("You judge whether a standing goal");
const verdict = (v: string, reason: string): Reply => ({ text: JSON.stringify({ verdict: v, reason }), whole: true }); // (the judge is asked for one whole answer, not a stream)
// A start after the process went away: nothing in memory, the files as they were left.
const restart = () => { q.reopenQueueForTests(); q.restoreQueue(); };
const threadOf = (id: string) => turnOf(id)!.thread;
const roundsIn = (thread: string) => turnsOf(thread).filter((t) => t.by === "goal");

test("closed while the goal's run is going: the goal isn't put down to you, and it goes on after the run is picked up", async () => {
  const hold = gate();
  let down = false, judged = 0;
  script = async (b) => {
    if (isJudge(b)) { judged++; return judged === 1 ? verdict("continue", "two tests still fail") : verdict("done", "all green"); }
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    if (!down) { await hold.p; return { text: "Cut off." }; }
    return { text: "One more test fixed." };
  };
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.some((s) => s.who === "Artificer"));
  const thread = threadOf(id);
  assert.equal(goals.goalFor(thread)?.status, "active");
  q.closeQueue();
  down = true;
  hold.open();
  await until("the run has wound down", () => turnOf(id)?.status !== "running");
  await sleep(100);
  assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.lastReason], ["active", undefined], "it was the outpost closing, not you stopping it");
  assert.equal(judged, 0, "and no judge is asked about a run that was cut off");

  restart();
  await until("the run is picked up, judged, and a round goes out and is judged", () => goals.goalFor(thread)?.status === "done");
  const turns = turnsOf(thread);
  assert.equal(turns.length, 3, "the run, the run that picked it up, one round");
  assert.equal(goals.goalFor(thread)?.rounds, 1);
  assert.equal(roundsIn(thread).length, 1);
  assert.equal(goals.goalFor(thread)?.thread, thread, "still on its conversation");
});

test("down while the judge is being asked: the run is judged at the next start, and the goal goes on", async () => {
  const stale = gate();
  let judging = 0, down = false;
  script = async (b) => {
    if (isJudge(b)) {
      judging++;
      if (!down) { await stale.p; return verdict("blocked", "(an answer to a process that is gone)"); }
      return judging === 2 ? verdict("continue", "two tests still fail") : verdict("done", "all green");
    }
    return { text: whoAsks(b) === "Artificer" ? "Two tests still fail." : "ok" };
  };
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the judge is being asked", () => judging === 1);
  const thread = threadOf(id);
  assert.equal(turnOf(id)?.status, "done", "the run is on record as done, so nothing of it is brought back");
  down = true;
  restart();
  await until("the goal is reached", () => goals.goalFor(thread)?.status === "done");
  assert.equal(goals.goalFor(thread)?.rounds, 1, "judged once it was back, and one round went out");
  assert.equal(roundsIn(thread).length, 1);
  goals.clearGoal(thread); // (so the answer to the process that is gone moves nothing)
  stale.open();
});

test("down with the next round waiting its turn: it's sent at the next start, and counted once", async () => {
  setParallelLimit(1);
  const blocker = gate();
  let judged = 0, asked = 0;
  script = async (b) => {
    if (isJudge(b)) { judged++; return judged === 1 ? verdict("continue", "two tests still fail") : verdict("done", "all green"); }
    if (whoAsks(b) === "Artificer") asked++;
    return { text: "Some progress." };
  };
  const hold = gate();
  const first = script;
  script = async (b) => { if (!isJudge(b) && whoAsks(b) === "Artificer" && asked === 0) await hold.p; return first(b); };
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > 0);
  // Something else takes the one place as the run ends, so the round has to wait.
  q.enqueue({ label: "job:other", run: async (signal) => { await Promise.race([blocker.p, new Promise((ok) => signal.addEventListener("abort", ok))]); } });
  hold.open();
  const thread = threadOf(id);
  await until("round 1 waits in the queue", () => q.queuedWork().some((w) => w.label === "goal" && w.thread === thread));
  assert.deepEqual([goals.goalFor(thread)?.rounds, goals.goalFor(thread)?.due], [1, id]);
  assert.equal(roundsIn(thread).length, 0, "it hasn't started");

  restart();
  blocker.open();
  setParallelLimit(3);
  await until("the goal is reached", () => goals.goalFor(thread)?.status === "done");
  assert.equal(goals.goalFor(thread)?.rounds, 1, "the round wasn't counted a second time");
  assert.equal(roundsIn(thread).length, 1, "and went out once");
});

test("a run cut off and left for you: its goal waits with it, says so, and starts nothing; Resume carries both on", async () => {
  setPickUpMode("ask");
  try {
    const hold = gate();
    let down = false, judged = 0;
    script = async (b) => {
      if (isJudge(b)) { judged++; return verdict("done", "all green"); }
      if (whoAsks(b) !== "Artificer") return { text: "ok" };
      if (!down) { await hold.p; return { text: "Cut off." }; }
      return { text: "All tests pass." };
    };
    const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
    await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > 0);
    const thread = threadOf(id);
    q.closeQueue();
    down = true;
    hold.open();
    await until("the run has wound down", () => turnOf(id)?.status !== "running");
    await sleep(100);
    restart();
    await sleep(200);
    assert.deepEqual(q.cutOffWaiting().map((c) => c.id), [id], "the run waits on you");
    assert.equal(goals.goalFor(thread)?.status, "active");
    assert.match(goals.goalFor(thread)?.lastReason ?? "", /cut off by a restart and is waiting on you/);
    assert.equal(turnsOf(thread).length, 1, "nothing started by itself");
    assert.equal(judged, 0);
    assert.equal(q.threadBusy(thread), false);
    // A second start changes nothing: the goal still waits with its run.
    restart();
    await sleep(100);
    assert.equal(goals.goalFor(thread)?.status, "active");
    assert.equal(turnsOf(thread).length, 1);
    assert.equal(judged, 0);

    const resumed = idOf(await say({ resume: id }));
    await until("the resumed run is judged", () => goals.goalFor(thread)?.status === "done");
    assert.equal(turnOf(resumed)?.status, "done");
    assert.equal(allTurns().filter((t) => t.thread === thread).length, 2);
  } finally { setPickUpMode("on"); }
});

test("a run you stopped: the goal stops with it, and a start afterwards leaves it stopped", async () => {
  const hold = gate();
  let judged = 0;
  script = async (b) => {
    if (isJudge(b)) { judged++; return verdict("continue", "more"); }
    if (whoAsks(b) === "Artificer") await hold.p;
    return { text: "Too late." };
  };
  const before = api.seen.filter((s) => s.who === "Artificer").length;
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > before);
  const thread = threadOf(id);
  q.stopWork(id);
  hold.open();
  await until("the goal stops", () => goals.goalFor(thread)?.status === "stopped");
  assert.equal(goals.goalFor(thread)?.lastReason, "You stopped the run.");
  restart();
  await sleep(100);
  assert.equal(goals.goalFor(thread)?.status, "stopped");
  assert.equal(turnsOf(thread).length, 1);
  assert.equal(judged, 0);
});

// ---------- What a start doesn't do by itself ----------
test("a goal left active with nothing on record to say what it waited for: a start asks no judge and starts no round; it needs you, and says so", async () => {
  let judged = 0;
  script = async (b) => {
    if (isJudge(b)) { judged++; return verdict("done", "all green"); }
    return { text: "All green." };
  };
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  const thread = threadOf(id);
  await until("the goal is reached", () => goals.goalFor(thread)?.status === "done");
  // As a version that lost goals across a restart left one: active, its last run long done, nothing owed.
  goals.resumeGoal(thread);
  assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.due, goals.goalFor(thread)?.checking], ["active", undefined, undefined]);
  const [asked, turns] = [judged, turnsOf(thread).length];
  restart();
  await sleep(200);
  assert.equal(goals.goalFor(thread)?.status, "blocked");
  assert.match(goals.goalFor(thread)?.lastReason ?? "", /restart came before this goal's last run was checked\. Take the goal up again/);
  assert.equal(judged, asked, "no judge was asked");
  assert.equal(turnsOf(thread).length, turns, "and no round started");
  // Lifting a pause doesn't touch one either: it settles what the pause held, nothing else.
  goals.resumeGoal(thread);
  q.afterResume();
  await sleep(100);
  assert.equal(goals.goalFor(thread)?.status, "active");
  assert.equal(judged, asked);
  // You take it up: a round goes out, and the judge is asked after it.
  assert.equal(q.kickGoal(thread), true);
  await until("the goal is reached again", () => goals.goalFor(thread)?.status === "done");
  assert.equal(roundsIn(thread).length, 1);
});

test("set to ask before it picks work up: a start doesn't ask the judge or send a round that was owed; the goal waits for you", async () => {
  setPickUpMode("ask");
  try {
    const stale = gate();
    let judging = 0;
    script = async (b) => {
      if (isJudge(b)) { judging++; await stale.p; return verdict("blocked", "(an answer to a process that is gone)"); }
      return { text: "Two tests still fail." };
    };
    const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
    await until("the judge is being asked", () => judging === 1);
    const thread = threadOf(id);
    assert.equal(goals.goalFor(thread)?.checking, id, "on record that this run's verdict is owed");
    restart();
    await sleep(200);
    assert.equal(goals.goalFor(thread)?.status, "blocked");
    assert.match(goals.goalFor(thread)?.lastReason ?? "", /restart came before this goal's next step/);
    assert.equal(judging, 1, "nobody asked again");
    assert.equal(turnsOf(thread).length, 1);
    goals.clearGoal(thread);
    stale.open();
  } finally { setPickUpMode("on"); }
});

test("you stopped the run, and the outpost went down before it had wound down: the goal stops with it, and Resume doesn't bring its rounds back", async () => {
  const hold = gate();
  let judged = 0;
  script = async (b) => {
    if (isJudge(b)) { judged++; return verdict("continue", "more"); }
    if (whoAsks(b) === "Artificer") await hold.p;
    return { text: "Too late." };
  };
  const before = api.seen.filter((s) => s.who === "Artificer").length;
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > before);
  const thread = threadOf(id);
  q.stopWork(id);
  assert.equal(turnOf(id)?.status, "running", "it hasn't wound down");
  restart(); // (killed there: the record still has the run as going)
  await sleep(150);
  assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.lastReason], ["stopped", "You stopped the run."]);
  assert.equal(turnsOf(thread).length, 1, "and it isn't picked up");
  assert.equal(judged, 0);
  hold.open();
  await sleep(100);
});

test("paused, and the run ends stopped by something other than you: when the pause is lifted the goal stops, and says the run stopped part-way", async () => {
  const hold = gate();
  script = async (b) => {
    if (isJudge(b)) return verdict("continue", "more");
    if (whoAsks(b) === "Artificer") await hold.p;
    return { text: "Too late." };
  };
  const before = api.seen.filter((s) => s.who === "Artificer").length;
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > before);
  const thread = threadOf(id);
  pauses.pause();
  try {
    q.runningWork().get(id)!.controller!.abort(); // (as a runner that cancelled itself: no Stop of yours on record)
    hold.open();
    await until("the run has ended", () => !q.isRunning(id));
    assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.owed], ["active", id], "held while paused");
  } finally { pauses.resume(); }
  q.afterResume();
  await until("the goal stops", () => goals.goalFor(thread)?.status === "stopped");
  assert.equal(goals.goalFor(thread)?.lastReason, "The run stopped part-way.");
  assert.equal(turnsOf(thread).length, 1);
});

// ---------- A message held behind a run that didn't land ----------
test("a run fails with something said to it unread: the message is held for your say, and the goal is settled all the same", async () => {
  const hold = gate();
  script = async (b) => {
    if (isJudge(b)) return verdict("continue", "more");
    if (whoAsks(b) !== "Artificer") return { text: "ok" };
    await hold.p;
    return { status: 400, message: "boom" };
  };
  const before = api.seen.filter((s) => s.who === "Artificer").length;
  const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
  await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > before);
  const thread = threadOf(id);
  steerRun(id, "And the other thing QUOKKA");
  hold.open();
  await until("the run has ended", () => !q.isRunning(id));
  await until("the goal is settled", () => goals.goalFor(thread)?.status !== "active");
  assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.lastReason], ["stopped", "The run failed."]);
  const held = q.queuedWork().filter((w) => w.request?.replyTo === id);
  assert.deepEqual(held.map((w) => [w.request?.text, w.held]), [["And the other thing QUOKKA", "error"]], "what was said waits, held");
  assert.equal(q.threadBusy(thread), true);
  assert.equal(q.threadGoing(thread), false, "held for your say isn't something going");
  // Taking it off the queue is no Stop of a round: the goal stays as it was settled.
  q.stopWork(held[0].id);
  assert.deepEqual([goals.goalFor(thread)?.status, goals.goalFor(thread)?.lastReason], ["stopped", "The run failed."]);
});

test("set to leave cut-off runs alone: the goal waits with its run and says so, at this start and the next", async () => {
  setPickUpMode("off");
  try {
    const hold = gate();
    let down = false, judged = 0;
    script = async (b) => {
      if (isJudge(b)) { judged++; return verdict("done", "all green"); }
      if (whoAsks(b) !== "Artificer") return { text: "ok" };
      if (!down) { await hold.p; return { text: "Cut off." }; }
      return { text: "Fixed." };
    };
    const before = api.seen.filter((s) => s.who === "Artificer").length;
    const id = idOf(await say({ text: "@artificer get the tests green", goal: true }));
    await until("the run's request is out", () => api.seen.filter((s) => s.who === "Artificer").length > before);
    const thread = threadOf(id);
    q.closeQueue();
    down = true;
    hold.open();
    await until("the run has left", () => !q.runningWork().has(id));
    for (const _start of [1, 2]) {
      restart();
      await sleep(150);
      assert.equal(goals.goalFor(thread)?.status, "active");
      assert.match(goals.goalFor(thread)?.lastReason ?? "", /cut off by a restart and is waiting on you/);
      assert.equal(turnsOf(thread).length, 1, "nothing started by itself");
      assert.equal(judged, 0);
    }
    const resumed = idOf(await say({ resume: id }));
    await until("the resumed run is judged", () => goals.goalFor(thread)?.status === "done");
    assert.equal(turnOf(resumed)?.status, "done");
  } finally { setPickUpMode("on"); }
});
