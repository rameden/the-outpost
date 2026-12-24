import { test } from "node:test";
import assert from "node:assert/strict";
import { afterKept, appGone, asksToKeep, asksAgain, keepLineIn, keepRefusal, keeperOf, keepingFor, ownToStop, restartRefusal, restartTold, stopKept, stopOwn, takenOver, tellsWhenGone, waitsOut, ASK_TRIES, type Keeping } from "./keeping.ts";

const kind = (fifo: boolean, socket: boolean) => ({ isFIFO: () => fifo, isSocket: () => socket });
const ORPHAN: Keeping = { keeper: "app", held: false };

test("keeperOf: a terminal's unless the app or a job started it, and a job's whatever else is said", () => {
  assert.equal(keeperOf(["--no-open"], {}), "terminal");
  assert.equal(keeperOf(["--no-open", "--in-app"], {}), "app");
  assert.equal(keeperOf([], { OUTPOST_SUPERVISED: "1" }), "job");
  assert.equal(keeperOf(["--in-app"], { OUTPOST_SUPERVISED: "1" }), "job");
  assert.equal(keeperOf([], { OUTPOST_SUPERVISED: "0" }), "terminal");
});

test("tellsWhenGone: only an input whose other end something holds", () => {
  assert.equal(tellsWhenGone(kind(true, false)), true);   // a pipe
  assert.equal(tellsWhenGone(kind(false, true)), true);   // what Node gives a child for one
  assert.equal(tellsWhenGone(kind(false, false)), false); // a terminal, /dev/null
});

test("keepingFor: a terminal's chart is never held, a job's and a new app's are", () => {
  assert.deepEqual(keepingFor("terminal"), { keeper: "terminal", held: false });
  assert.deepEqual(keepingFor("job"), { keeper: "job", held: true });
  assert.deepEqual(keepingFor("app"), { keeper: "app", held: true });
});

test("appGone: the chart never stops, it only stops counting on being started again, and says so once", () => {
  const went = appGone(keepingFor("app"));
  assert.equal(went.stop, false);
  assert.deepEqual(went.keeping, ORPHAN);
  assert.match(went.say ?? "", /carry on/);
  // It already knew: nothing more to say.
  assert.deepEqual(appGone(ORPHAN), { keeping: ORPHAN, stop: false, say: null });
  // A terminal's input ending, or a job's, changes nothing.
  for (const k of [keepingFor("terminal"), keepingFor("job")]) assert.deepEqual(appGone(k), { keeping: k, stop: false, say: null });
});

test("restartRefusal: a restart only when something will start the chart again", () => {
  assert.equal(restartRefusal(keepingFor("job")), null);
  assert.equal(restartRefusal(keepingFor("app")), null);
  assert.match(restartRefusal(keepingFor("terminal")) ?? "", /started in a terminal.*npm start again/);
  assert.match(restartRefusal(ORPHAN) ?? "", /app that started the star chart has gone.*Open Outpost/);
  assert.equal(restartRefusal(takenOver(ORPHAN)), null);
});

test("restartTold: the Updates panel's answer follows, with the reason when a terminal isn't it", () => {
  const status = { canRestart: true, behind: 2 };
  assert.equal(restartTold(status, keepingFor("app")), status);
  assert.equal(restartTold(status, keepingFor("job")), status);
  const orphan = restartTold(status, ORPHAN);
  assert.equal(orphan.canRestart, false);
  assert.equal(orphan.behind, 2);
  assert.equal(orphan.cantRestart, restartRefusal(ORPHAN));
  // A terminal's: the page has its own words for that, so none are sent.
  assert.deepEqual(restartTold({ canRestart: false }, keepingFor("terminal")), { canRestart: false });
});

test("keepRefusal: only a chart started for an app whose app has gone is taken over, and only from here with a proof", () => {
  const ask = { here: true, proven: true, closing: false };
  assert.equal(keepRefusal(ORPHAN, ask), null);
  assert.equal(keepRefusal(ORPHAN, { ...ask, here: false })?.status, 403);
  assert.equal(keepRefusal(ORPHAN, { ...ask, proven: false })?.status, 403); // the key itself, as a page sends it, isn't enough
  assert.match(keepRefusal(ORPHAN, { ...ask, closing: true })?.error ?? "", /closing/);
  assert.match(keepRefusal(keepingFor("terminal"), ask)?.error ?? "", /terminal/);
  assert.match(keepRefusal(keepingFor("job"), ask)?.error ?? "", /job/);
  assert.match(keepRefusal(keepingFor("app"), ask)?.error ?? "", /still open/);
  // Taken over, it's held again: a second app is told no, and when that one goes it's an orphan once more.
  const taken = takenOver(ORPHAN);
  assert.match(keepRefusal(taken, ask)?.error ?? "", /still open/);
  // One still stopping says that, whoever kept it: a taken-over chart counts as held until it has gone.
  assert.match(keepRefusal(taken, { ...ask, closing: true })?.error ?? "", /closing/);
  assert.match(keepRefusal(keepingFor("terminal"), { ...ask, closing: true })?.error ?? "", /terminal/);
  assert.match(keepRefusal(keepingFor("job"), { ...ask, closing: true })?.error ?? "", /job/);
  assert.deepEqual(appGone(taken).keeping, ORPHAN);
});

test("asksToKeep: never another machine's chart, never one that says it isn't this checkout's, and not without this checkout's key", () => {
  assert.equal(asksToKeep({ remote: false, key: true, found: "ours" }), true);
  assert.equal(asksToKeep({ remote: false, key: true, found: "unknown" }), true, "one that doesn't say whose it is: only this checkout's can answer the proof");
  assert.equal(asksToKeep({ remote: true, key: true, found: "ours" }), false);
  assert.equal(asksToKeep({ remote: true, key: true, found: "unknown" }), false);
  assert.equal(asksToKeep({ remote: false, key: false, found: "ours" }), false);
  for (const found of ["theirs", "mute", "nothing"] as const) assert.equal(asksToKeep({ remote: false, key: true, found }), false, found);
});

test("keepLineIn: what the chart says on the open answer, and nothing else", () => {
  assert.deepEqual(keepLineIn({ kept: true, pid: 4321 }), { kept: 4321 });
  assert.deepEqual(keepLineIn({ restarting: true }), { restarting: true });
  for (const not of [null, {}, { kept: true }, { kept: true, pid: "4321" }, { kept: true, pid: 1 }, { kept: true, pid: 0 }, { kept: true, pid: -5 }, { kept: true, pid: 1.5 }, { kept: false, pid: 4321 }, { restarting: "yes" }, { error: "no" }]) {
    assert.equal(keepLineIn(not), null, JSON.stringify(not));
  }
});

test("afterKept: what the app does when the answer closes", () => {
  assert.equal(afterKept({ quitting: true, restarting: false, answers: false }), "quit");
  assert.equal(afterKept({ quitting: true, restarting: true, answers: false }), "quit"); // a quit asked for wins
  assert.equal(afterKept({ quitting: false, restarting: true, answers: false }), "relaunch");
  assert.equal(afterKept({ quitting: false, restarting: true, answers: true }), "relaunch");
  assert.equal(afterKept({ quitting: false, restarting: false, answers: false }), "stopped");
  assert.equal(afterKept({ quitting: false, restarting: false, answers: true }), "leave"); // only the pipe went
});

test("stopKept: the chart's pid is told to stop only while its answer is open, and never killed", () => {
  const sent: [number, string][] = [];
  const kill = (pid: number, signal: string) => { sent.push([pid, signal]); };
  let open = true;
  const kept = { pid: 4321, open: () => open, drop: () => {} };
  assert.equal(stopKept(kept, kill), true);
  open = false; // the chart has gone: the pid may be another process's by now
  assert.equal(stopKept(kept, kill), false);
  assert.deepEqual(sent, [[4321, "SIGTERM"]]);
  open = true;
  assert.equal(stopKept(kept, () => { throw new Error("EPERM"); }), false); // said, so a quit isn't left waiting on it
});

// A chart the app started, as main.ts holds it, that's told by a signal.
function startedChart(takes = true) {
  const sent: unknown[] = [];
  const child = { exitCode: null as number | null, signalCode: null as NodeJS.Signals | null, kill: (s?: unknown) => { sent.push(s); return takes; } };
  return { sent, child };
}

test("ownToStop: the chart the app started, or the one it took over, while it's up", () => {
  const { child, sent } = startedChart();
  const own = ownToStop(child, null)!;
  assert.equal(own.up(), true);
  assert.equal(own.tell(), true);
  assert.deepEqual(sent, ["SIGTERM"]);
  child.exitCode = 0;
  assert.equal(own.up(), false);
  assert.equal(ownToStop(child, null), null);
  child.exitCode = null; child.signalCode = "SIGTERM";
  assert.equal(ownToStop(child, null), null);
  let open = true, dropped = 0;
  const held = { pid: 4321, open: () => open, drop: () => { dropped++; } };
  ownToStop(null, held)!.drop();
  assert.equal(dropped, 1);
  open = false;
  assert.equal(ownToStop(null, held), null);
  assert.equal(ownToStop(null, null), null);
});

test("stopOwn: told once and never killed; one still stopping after the wait is let go of, one that stopped in time isn't", async () => {
  const wait = 30, past = () => new Promise((done) => setTimeout(done, 90));
  const without: string[] = [];
  const slow = startedChart();
  stopOwn(ownToStop(slow.child, null)!, wait, (why) => without.push(why));
  assert.equal(without.length, 0);
  await past();
  assert.deepEqual([without, slow.sent], [["slow"], ["SIGTERM"]]);

  const quick = startedChart();
  stopOwn(ownToStop(quick.child, null)!, wait, (why) => without.push(why));
  quick.child.exitCode = 0;
  await past();
  assert.deepEqual([without, quick.sent], [["slow"], ["SIGTERM"]]);

  // Taken over: told by its pid, and the answer is dropped before the app goes on without it.
  const order: string[] = [];
  const own = { up: () => true, tell: () => { order.push("tell"); return true; }, drop: () => { order.push("drop"); } };
  stopOwn(own, wait, (why) => order.push(why));
  await past();
  assert.deepEqual(order, ["tell", "drop", "slow"]);
});

test("stopOwn: one that can't be told is let go of at once, but not from inside the quit that asks", async () => {
  const deaf = startedChart(false);
  const without: string[] = [];
  stopOwn(ownToStop(deaf.child, null)!, 60_000, (why) => without.push(why));
  assert.equal(without.length, 0);
  await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual([without, deaf.sent], [["untold"], ["SIGTERM"]]);
});

test("asksAgain: a miss as the app opens is asked again, but not of a chart that will never say yes", () => {
  const kept = { pid: 4321, open: () => true, drop: () => {} };
  assert.equal(asksAgain({ kept }, 0), false);
  // Not now: asked each time the app looks, for as long as that's the answer.
  assert.equal(asksAgain({ refused: "The desktop app that keeps the star chart is still open.", never: false, closing: false }, 0), true);
  assert.equal(asksAgain({ refused: "The star chart is closing.", never: false, closing: true }, 9), true);
  // Not ever: a terminal's, a job's.
  assert.equal(asksAgain({ refused: "The star chart was started in a terminal, and stays that terminal's.", never: true, closing: false }, 0), false);
  // Nothing that holds the key answered: a few times, then it's left alone.
  for (let missed = 1; missed < ASK_TRIES; missed++) assert.equal(asksAgain({ down: true }, missed), true);
  assert.equal(asksAgain({ down: true }, ASK_TRIES), false);
  // Unless it's this checkout's and had said it's closing: then until it has gone, or answers.
  assert.equal(asksAgain({ down: true }, ASK_TRIES * 10, true), true);
  assert.equal(asksAgain({ kept }, 0, true), false);
  assert.equal(asksAgain({ refused: "The star chart was started in a terminal, and stays that terminal's.", never: true, closing: false }, 0, true), false);
  // And the chart's own refusals say which they are.
  const ask = { here: true, proven: true, closing: false };
  assert.equal(keepRefusal(keepingFor("terminal"), ask)?.never, true);
  assert.equal(keepRefusal(keepingFor("job"), ask)?.never, true);
  assert.equal(keepRefusal(keepingFor("app"), ask)?.never, false);
  assert.equal(keepRefusal(ORPHAN, { ...ask, closing: true })?.never, false);
  assert.equal(keepRefusal(ORPHAN, { ...ask, proven: false })?.never, true);
});

test("waitsOut: a chart that says it's closing isn't opened, and any other answer is no reason to wait", () => {
  assert.equal(waitsOut({ refused: "The star chart is closing.", never: false, closing: true }), true);
  assert.equal(waitsOut({ refused: "The desktop app that keeps the star chart is still open.", never: false, closing: false }), false);
  assert.equal(waitsOut({ refused: "The star chart is kept running as a job (launchd or systemd), and stays the job's.", never: true, closing: false }), false);
  assert.equal(waitsOut({ kept: { pid: 4321, open: () => true, drop: () => {} } }), false);
  assert.equal(waitsOut({ down: true }), false);
  // One that had said it's closing and now doesn't answer is on its way out; one that says yes or no isn't.
  assert.equal(waitsOut({ down: true }, true), true);
  assert.equal(waitsOut({ kept: { pid: 4321, open: () => true, drop: () => {} } }, true), false);
  assert.equal(waitsOut({ refused: "The desktop app that keeps the star chart is still open.", never: false, closing: false }, true), false);
});
