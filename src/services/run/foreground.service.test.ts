// The commands running in the foreground, kept on disk while they run: what's written and when it
// goes, the next start's sweep of what a killed outpost left (by pid and start, so a reused pid is
// never hit), what the picked-up run is told of each, and the exit hook.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("foreground");
const F = await import("./foreground.service.ts");
const { groupAlive } = await import("../../utils/platform.ts");
const { processStart } = await import("../../utils/procstart.ts");
const { runShell, reconcileShell, rl } = await import("../../tools/tools.tool.ts");

after(() => rl.close());

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const dir = () => join(process.cwd(), F.FOREGROUND_DIR);
const records = () => (existsSync(dir()) ? readdirSync(dir()).filter((n) => n.endsWith(".json")).map((n) => join(dir(), n)) : []);
const commandsOnRecord = () => records().flatMap((p) => JSON.parse(readFileSync(p, "utf8")).commands as { pid: number; start?: string; op?: string; command: string }[]);
const group = (script: string): ChildProcess => spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" });
const kill = (pid?: number) => { try { process.kill(-pid!, "SIGKILL"); } catch { /* gone */ } };
// A pid that was a process a moment ago and isn't now.
async function deadPid(): Promise<number> {
  const p = spawn("/bin/sh", ["-c", "exit 0"], { stdio: "ignore" });
  await new Promise((ok) => p.on("exit", ok));
  return p.pid!;
}

test("a command is on record, privately, while it runs, with its start and the journal's operation id, and is let go of when it ends", async () => {
  F.resetForegroundForTests();
  const running = runShell("echo started; sleep 0.8; echo done", { op: "op_record" });
  await wait(400);
  const [c] = commandsOnRecord();
  assert.ok(c, "on record while it runs");
  assert.equal(c.op, "op_record");
  assert.equal(c.command, "echo started; sleep 0.8; echo done");
  assert.ok(groupAlive(c.pid), "by the process group it leads");
  assert.equal(c.start, processStart(c.pid), "with its start, so a reused pid isn't taken for it");
  assert.equal(statSync(records()[0]).mode & 0o777, 0o600);
  assert.equal(statSync(dir()).mode & 0o777, 0o700);
  assert.match(await running, /started\ndone/);
  assert.deepEqual(records(), [], "the record goes once nothing is running");
});

test("one that left something running in its group (with &) stays on record until that has gone too", async () => {
  F.resetForegroundForTests();
  const said = await runShell("sleep 1.2 &", { op: "op_amp" });
  assert.match(said, /left something running in the background/);
  assert.equal(commandsOnRecord()[0]?.op, "op_amp", "still on record: its group is still there");
  await wait(1_400);
  await runShell("true");
  assert.deepEqual(records(), [], "gone from the record with the next save once its group has gone");
});

test("the next start stops what a killed outpost left running, checked by pid and start, and says what became of each", async () => {
  F.resetForegroundForTests();
  // Still running, started when the record says. One ignores the polite ask, so it's made to stop.
  const left = group("trap '' TERM; while :; do sleep 0.1; done");
  // Its leader gone, something it started still in its group.
  const strayed = group("sleep 60 & sleep 0.2");
  // A live process with a pid on record, but not the one that was started there (a reused pid).
  const stranger = group("sleep 60");
  await wait(400);
  const finished = await deadPid(); // finished on its own between the kill and the start
  const owner = { pid: await deadPid(), start: "Mon Jan  1 00:00:00 2001" };
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir(), `${owner.pid}-old.json`), JSON.stringify({ owner, commands: [
    { pid: left.pid, start: processStart(left.pid!), command: "npm test", cwd: process.cwd(), at: 1, op: "op_left" },
    { pid: strayed.pid, start: "whatever it was", command: "npm run dev &", cwd: process.cwd(), at: Date.now(), op: "op_strayed" },
    { pid: stranger.pid, start: "Mon Jan  1 00:00:00 2001", command: "make", cwd: process.cwd(), at: 1, op: "op_stranger" },
    { pid: finished, start: "Mon Jan  1 00:00:00 2001", command: "git push", cwd: process.cwd(), at: 1, op: "op_finished" },
  ] }));
  writeFileSync(join(dir(), `${owner.pid}-old.json.tmp-1-abc`), "{\"own"); // torn by the kill, and new: left for now
  try {
    assert.ok(groupAlive(strayed.pid!), "what it started is still in its group");
    const sweeping = F.sweepForeground(300);
    // The run picked up meanwhile is answered once the stop is done, not before.
    const told = await reconcileShell("op_left");
    assert.equal(groupAlive(left.pid!), false, "the one that ignored the ask is gone by the time the run is told");
    assert.equal(told.state, "unknown");
    assert.match(told.why!, /still running when the .+ came back after going down, and was stopped then, part-way through/);
    assert.equal(await sweeping, 2);
    assert.equal(groupAlive(strayed.pid!), false, "a group whose leader had gone is stopped too");
    assert.equal(groupAlive(stranger.pid!), true, "a process that only shares the pid is left alone");
    assert.equal(F.foundAtStart("op_stranger"), undefined, "and nothing is said of how that command went");
    assert.match((await reconcileShell("op_finished")).why!, /had ended by the time .+ came back after going down, but how it ended wasn't recorded/);
    assert.deepEqual(await reconcileShell("op_never_seen"), { state: "unknown" }, "a call the sweep knows nothing of: the journal says what it always has");
    assert.deepEqual(records(), [], "the file is gone");
    assert.equal(readdirSync(dir()).length, 1, "a half-written one that's new is left for the next start");
  } finally {
    kill(left.pid); kill(strayed.pid); kill(stranger.pid);
  }
});

test("one that can't be told from something else with its number is left alone, kept on record, and the run is told so", async () => {
  F.resetForegroundForTests();
  // No start on record (the outpost went down before it had one), and what has the number now started well after.
  const other = group("sleep 60");
  await wait(200);
  const owner = { pid: await deadPid(), start: "Mon Jan  1 00:00:00 2001" };
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const file = join(dir(), `${owner.pid}-unsure.json`);
  const minuteAgo = Date.now() - 60_000;
  writeFileSync(file, JSON.stringify({ owner, commands: [
    { pid: other.pid, command: "npm run build", cwd: process.cwd(), at: minuteAgo, seen: minuteAgo, op: "op_unsure" },
    { pid: await deadPid(), command: "npm test", cwd: process.cwd(), at: minuteAgo, op: "op_over" },
  ] }));
  try {
    for (const time of ["the start", "a minute later"]) {
      assert.equal(await F.sweepForeground(300), 0, time);
      assert.equal(groupAlive(other.pid!), true, "never signalled");
      assert.deepEqual(commandsOnRecord().map((c) => c.op), ["op_unsure"], "what's known to be over goes, and the other stays");
      assert.deepEqual(F.commandsLeft(), [{ key: `${owner.pid}-unsure.json:${other.pid}`, how: "unknown", pid: other.pid, command: "npm run build" }]);
    }
    const told = await reconcileShell("op_unsure");
    assert.equal(told.state, "unknown");
    assert.match(told.why!, new RegExp(`may still be running: .*\\(${other.pid}\\) couldn't be told from something else.*left alone.*Don't run it again before you've looked`));
  } finally { kill(other.pid); }
  await new Promise<void>((ok) => (other.exitCode === null && other.signalCode === null ? other.once("exit", () => ok()) : ok()));
  await F.sweepForeground(300);
  assert.deepEqual([records(), F.commandsLeft()], [[], []], "once nothing has the number, it's let go of");
});

test("one that wouldn't stop stays on record, the run is told, and the next sweep tries again", async () => {
  F.resetForegroundForTests();
  const left = group("sleep 60");
  await wait(200);
  const owner = { pid: await deadPid(), start: "Mon Jan  1 00:00:00 2001" };
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir(), `${owner.pid}-stuck.json`), JSON.stringify({ owner, commands: [{ pid: left.pid, start: processStart(left.pid!), command: "make", cwd: process.cwd(), at: Date.now(), op: "op_stuck" }] }));
  try {
    F.setGroupStopForTests(async () => false);
    assert.equal(await F.sweepForeground(300), 0, "not counted as stopped");
    assert.deepEqual(commandsOnRecord().map((c) => c.op), ["op_stuck"]);
    assert.deepEqual(F.commandsLeft().map((c) => c.how), ["unstopped"]);
    assert.match((await reconcileShell("op_stuck")).why!, new RegExp(`wouldn't stop, so it may be running still \\(process group ${left.pid}\\)\\. Don't run it again before you've looked`));
    F.setGroupStopForTests(null);
    assert.equal(await F.sweepForeground(300), 1);
    assert.equal(groupAlive(left.pid!), false);
    assert.deepEqual([records(), F.commandsLeft()], [[], []]);
    assert.match((await reconcileShell("op_stuck")).why!, /was stopped then, part-way through/);
  } finally { F.setGroupStopForTests(null); kill(left.pid); }
});

test("a record whose owner is still running is that one's own, and is left alone", async () => {
  F.resetForegroundForTests();
  const owner = group("sleep 60");
  const theirs = group("sleep 60");
  await wait(200);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const file = join(dir(), `${owner.pid}-live.json`);
  writeFileSync(file, JSON.stringify({ owner: { pid: owner.pid, start: processStart(owner.pid!) }, commands: [{ pid: theirs.pid, start: processStart(theirs.pid!), command: "sleep 60", cwd: process.cwd(), at: 1, op: "op_theirs" }] }));
  try {
    assert.equal(await F.sweepForeground(300), 0);
    assert.equal(groupAlive(theirs.pid!), true);
    assert.ok(existsSync(file));
  } finally {
    kill(owner.pid); kill(theirs.pid);
  }
  // Once that owner has gone, the next start sees to it.
  await wait(100);
  assert.equal(await F.sweepForeground(300), 0, "(its command went with it here)");
  assert.equal(existsSync(file), false);
});

test("the exit hook stops what's running at once, and leaves nothing on record for the next start", async () => {
  F.resetForegroundForTests();
  const running = runShell("sleep 30", { op: "op_exit" });
  await wait(300);
  const [c] = commandsOnRecord();
  assert.ok(c && groupAlive(c.pid));
  const killed: number[] = [];
  F.killForegroundNow((pid) => { killed.push(pid); process.kill(-pid, "SIGKILL"); });
  assert.deepEqual(killed, [c.pid]);
  assert.match(await running, /^Exit code \?/);
  assert.deepEqual(records(), []);
});
