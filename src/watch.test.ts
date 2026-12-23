// The watcher (watch.ts): a job it was running when it died (killed, crashed, the machine went
// down) isn't lost. The next start, the watcher's or mission control's, hands the slot back once:
// the job runs one more time and the inbox says "(cut off)". A watcher that's only slow keeps it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../tests/helpers/sandbox.ts";

const dir = enterSandbox("watch");
const { loadJobs, saveJobs, approveScript, isDue } = await import("./services/jobs/jobs.service.ts");
const { claimScheduler, releaseScheduler, handBackLeftSlot, inboxEntries, SCHEDULER_LOCK, WATCH_SLOT } = await import("./services/jobs/scheduler.service.ts");
const { watchLog, WATCH_LOG_MAX } = await import("./services/jobs/watcher.service.ts");
const { rl } = await import("./tools/tools.tool.ts");
const { sandboxAvailable } = await import("./services/run/sandbox.service.ts");
// Nobody is watching a job, so its script runs only in the sandbox: with none here, a test of one is
// skipped. CI has one (ci.yml) and sets OUTPOST_EXPECT_BWRAP, so there they fail and never skip.
const boxed = { skip: !sandboxAvailable() && !process.env.OUTPOST_EXPECT_BWRAP && "no sandbox here" };

const children: ChildProcess[] = [];
const killAll = (c: ChildProcess) => { try { process.kill(-c.pid!, "SIGKILL"); } catch { /* gone */ } };
after(() => { rl.close(); for (const c of children) killAll(c); });

const work = join(dir, "work");
mkdirSync(work, { recursive: true });
const ran = join(work, "ran");
const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").split("\n").filter(Boolean).length : 0);
const cutOff = (name: string) => inboxEntries(100).filter((e) => e.heading.endsWith(`· ${name} (cut off)`)).length;

// A job that notes each run, and whose first run hangs (until the watcher under it is killed).
function slowJob(name: string) {
  const script = `echo x >> '${ran}'; [ "$(wc -l < '${ran}')" -ge 2 ] || sleep 60`;
  const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
  saveJobs([...loadJobs().filter((j) => j.name !== name), { name, schedule: "every 30m", task: "Note a run.", created: at, enabled: true, lastRun: at, noAgent: true, script }]);
  approveScript(name, script);
}

// `npm run watch -- --once`, in a process group of its own so a kill takes its script with it.
function watcher(): ChildProcess {
  const c = spawn(process.execPath, ["--import", "tsx", join(REPO, "src/watch.ts"), "--once"], { cwd: dir, detached: true, stdio: "ignore" });
  children.push(c);
  return c;
}
const exited = (c: ChildProcess) => new Promise<void>((r) => (c.exitCode !== null || c.signalCode !== null ? r() : c.once("exit", () => r())));
async function until(what: string, ok: () => boolean, ms = 30_000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test("a job the watcher was killed under runs once more on its next start, with one (cut off) in the inbox", { ...boxed, timeout: 120_000 }, async () => {
  slowJob("slow");
  const first = watcher();
  await until("the first run to start", () => runs() === 1);
  killAll(first);
  await exited(first);
  assert.equal(cutOff("slow"), 0);

  const second = watcher();
  await exited(second);
  assert.equal(runs(), 2, "the slot was handed back and the job ran again");
  assert.equal(cutOff("slow"), 1, "the inbox says it was cut off");

  const third = watcher();
  await exited(third);
  assert.equal(runs(), 2, "and only once");
  assert.equal(cutOff("slow"), 1);
});

test("mission control hands back a slot a dead watcher left, once, and leaves a live one's alone", { ...boxed, timeout: 120_000 }, async () => {
  rmSync(ran, { force: true });
  slowJob("slow2");
  const first = watcher();
  await until("the first run to start", () => runs() === 1);
  assert.ok(existsSync(WATCH_SLOT), "the watcher keeps a record of the slot it's running");
  // A watcher that's only slow: alive, so its slot is its own (the scheduler lock is beside the point here).
  assert.equal(handBackLeftSlot(), false, "a live watcher's slot isn't handed back");
  killAll(first);
  await exited(first);

  rmSync(SCHEDULER_LOCK, { force: true });
  assert.ok(claimScheduler("ui"));
  assert.equal(handBackLeftSlot(), true, "the dead watcher's slot is handed back");
  assert.equal(handBackLeftSlot(), false, "once");
  assert.equal(cutOff("slow2"), 1);
  assert.ok(isDue(loadJobs().find((j) => j.name === "slow2")!), "due again, for the next tick to run");
  assert.ok(!existsSync(WATCH_SLOT));
  releaseScheduler();
});

test("a watch started every minute says once in its log that it's standing by, and moves a big log aside", { timeout: 120_000 }, async () => {
  rmSync(SCHEDULER_LOCK, { force: true });
  assert.ok(claimScheduler("ui")); // the outpost is open: this process
  const log = watchLog(dir);
  // As launchd does it: the log opened afresh for each run, to add to.
  const minute = async () => {
    const fd = openSync(log, "a");
    const c = spawn(process.execPath, ["--import", "tsx", join(REPO, "src/watch.ts"), "--once"], { cwd: dir, detached: true, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    children.push(c);
    await exited(c);
  };
  const said = (path: string) => readFileSync(path, "utf8").split("\n").filter((l) => l.endsWith("standing by.")).length;
  rmSync(log, { force: true });
  await minute(); await minute(); await minute();
  assert.equal(said(log), 1);

  writeFileSync(log, "x".repeat(WATCH_LOG_MAX) + "\n");
  await minute(); // moves it, and still writes to the one it was given
  assert.equal(said(`${log}.1`), 1);
  await minute(); await minute();
  assert.equal(said(log), 1);
  assert.ok(statSync(log).size < 1000);
  releaseScheduler();
});
