// The scheduler lock (scheduler.service.ts): held while the process it names is alive and started
// when the lock says, so a pid reused after a reboot doesn't hold the jobs up; a stale lock is taken
// over by one claimer only, however many find it stale at once.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const dir = enterSandbox("schedlock");
const { claimScheduler, releaseScheduler, schedulerOwner, holderText, SCHEDULER_LOCK, runJob, jobRunner, INBOX_PATH, INBOX_KEEP, INBOX_SLACK, inboxEntries, toInbox } = await import("./scheduler.service.ts");
const { loadJobs, saveJobs, approveScript, claimJob, claimSlot } = await import("./jobs.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { markCampClosing } = await import("../run/oplog.service.ts");
const { processName, processStart } = await import("../../utils/procstart.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { sandboxAvailable } = await import("../run/sandbox.service.ts");
// Nobody is watching a job, so its script runs only in the sandbox: with none here, a test of one is
// skipped. CI has one (ci.yml) and sets OUTPOST_EXPECT_BWRAP, so there they fail and never skip.
const boxed = { skip: !sandboxAvailable() && !process.env.OUTPOST_EXPECT_BWRAP && "no sandbox here" };
const { recordTurn } = await import("../../stores/threads.store.ts");

const children: ChildProcess[] = [];
after(() => { rl.close(); for (const c of children) c.kill("SIGKILL"); });
// A live process that isn't ours: `sleep` (not node), or an idle node.
function live(node = false): number {
  const c = node ? spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" }) : spawn("sleep", ["60"], { stdio: "ignore" });
  children.push(c);
  return c.pid!;
}
// A child has its own name a moment after it's started.
async function named(pid: number, name: string) {
  for (let i = 0; i < 500 && processName(pid) !== name; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(processName(pid), name);
}
const lock = () => JSON.parse(readFileSync(SCHEDULER_LOCK, "utf8"));
const hold = (l: object) => writeFileSync(SCHEDULER_LOCK, JSON.stringify(l) + "\n");

test("a lock held by its live owner is respected, and says who holds it", () => {
  const pid = live();
  const started = processStart(pid);
  assert.ok(started, "the start of a live process can be read");
  hold({ pid, owner: "watch", since: "2026-12-10T09:00:00.000Z", started });
  assert.equal(claimScheduler("ui"), false);
  assert.equal(schedulerOwner()?.pid, pid);
  assert.match(holderText(schedulerOwner()!), new RegExp(`^a watcher \\(pid ${pid}, since 12/10/2026, `));
  releaseScheduler();
  assert.equal(lock().pid, pid, "release leaves another's lock alone");
  rmSync(SCHEDULER_LOCK);
});

test("a lock naming a live pid that isn't its owner (a pid reused after a reboot) is taken over", () => {
  const pid = live();
  hold({ pid, owner: "watch", since: "2026-12-01T09:00:00.000Z", started: "Mon Dec  1 08:59:58 2026" });
  assert.equal(schedulerOwner(), null, "nobody holds it");
  assert.equal(claimScheduler("ui"), true);
  assert.equal(lock().pid, process.pid);
  assert.equal(lock().started, processStart(process.pid));
  releaseScheduler();
  assert.ok(!existsSync(SCHEDULER_LOCK));
});

test("a lock with this process's pid that it didn't write is an earlier process's, and is replaced", () => {
  hold({ pid: process.pid, owner: "watch", started: "an earlier boot" });
  assert.equal(claimScheduler("ui"), true);
  assert.equal(lock().owner, "ui");
  assert.equal(lock().started, processStart(process.pid));
  releaseScheduler();
  assert.ok(!existsSync(SCHEDULER_LOCK));
});

test("an old lock (no start time) holds while its pid is a live node process, not any process", async () => {
  const node = live(true);
  hold({ pid: node, owner: "ui" });
  assert.equal(claimScheduler("watch"), false, "a node process: likely the old server, so it keeps it");
  // Node 24 on Linux goes by its main thread's name once it's up. Here that name comes from the file it's
  // started by, so it's there from the start, and on macOS too.
  const renamed = join(dir, "MainThread");
  symlinkSync(process.execPath, renamed);
  const c = spawn(renamed, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" });
  children.push(c);
  await named(c.pid!, "MainThread");
  hold({ pid: c.pid, owner: "ui" });
  assert.equal(claimScheduler("watch"), false, "still a node process, under its main thread's name");
  const sleep = live();
  await named(sleep, "sleep");
  hold({ pid: sleep, owner: "ui" });
  assert.equal(claimScheduler("watch"), true, "a sleep has the pid now: stale");
  releaseScheduler();
});

test("an unreadable lock, or one naming a dead pid, is taken over", () => {
  writeFileSync(SCHEDULER_LOCK, "{not json");
  assert.equal(claimScheduler("ui"), true);
  releaseScheduler();
  hold({ pid: 2 ** 22 + 12345, owner: "watch", started: "whenever" });
  assert.equal(claimScheduler("ui"), true);
  releaseScheduler();
  assert.ok(!existsSync(SCHEDULER_LOCK));
});

// Each claimer waits for the same moment, claims, says whether it got it, and keeps it a while.
const CLAIMER = join(dir, "claimer.mts");
writeFileSync(CLAIMER, `
const { claimScheduler } = await import(${JSON.stringify(join(import.meta.dirname, "scheduler.service.ts"))});
const go = Number(process.argv[2]);
while (Date.now() < go) { /* wait for the others */ }
console.log("claimed " + JSON.stringify({ pid: process.pid, got: claimScheduler("watch") }));
setTimeout(() => process.exit(0), 1_500);
`);
function claimer(go: number): Promise<{ pid: number; got: boolean }> {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--import", "tsx", CLAIMER, String(go)], { cwd: dir, stdio: ["ignore", "pipe", "inherit"] });
    children.push(c);
    let out = "";
    c.stdout!.on("data", (d) => {
      out += d;
      const said = /^claimed (.*)$/m.exec(out);
      if (said) resolve(JSON.parse(said[1]));
    });
    c.on("exit", (code) => reject(new Error(`a claimer exited (${code}) without saying: ${out}`)));
  });
}

test("claimers racing for a stale lock end with exactly one holder", { timeout: 60_000 }, async () => {
  for (let round = 0; round < 2; round++) {
    hold({ pid: live(), owner: "watch", since: "2026-12-01T09:00:00.000Z", started: "not this process's" });
    const go = Date.now() + 4_000;
    const said = await Promise.all([1, 2, 3, 4].map(() => claimer(go)));
    const got = said.filter((s) => s.got);
    assert.equal(got.length, 1, `round ${round}: ${JSON.stringify(said)}`);
    assert.equal(lock().pid, got[0].pid, "and the lock names it");
    for (const c of children.splice(0)) c.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 200));
    rmSync(SCHEDULER_LOCK, { force: true });
  }
});

// ---------- A job that watches files (audit D2) ----------
// A change in what a watch job watches counts as handled only once a run of it has ended well
// (reported, or said there was nothing new). A run that fails, is stopped, or is cut off by the
// outpost closing leaves it unhandled, so the next pass sees the same change again; and so does a
// run the outpost went down under between its slot being stamped and its end.
const HOUR = 3_600_000;
function watchJob(name: string, more: Record<string, unknown> = {}) {
  const folder = join(dir, `watched-${name}`);
  mkdirSync(folder, { recursive: true });
  const t0 = Date.now() - 2 * HOUR;
  // What it watches changed once, an hour ago: after the last run that reported, before any run here.
  const changed = new Date(t0 + HOUR);
  writeFileSync(join(folder, "notes.md"), "a change\n");
  utimesSync(join(folder, "notes.md"), changed, changed);
  utimesSync(folder, changed, changed);
  const at = new Date(t0).toISOString();
  saveJobs([...loadJobs().filter((j) => j.name !== name), {
    name, schedule: "every 30m", task: "Look at the notes.", created: at, enabled: true,
    lastRun: at, lastReport: "what it said last time", lastReportAt: at, watch: [folder], noAgent: true, ...more,
  }]);
}
const jobNow = (name: string) => loadJobs().find((j) => j.name === name)!;
function setScript(name: string, script: string) {
  saveJobs(loadJobs().map((j) => (j.name === name ? { ...j, script } : j)));
  approveScript(name, script);
}
// One pass of the scheduler over the job, as it comes due: what the run came to.
async function pass(name: string, signal?: AbortSignal): Promise<string> {
  let outcome = "none";
  const off = onEvent((e: any) => { if (e.type === "job" && e.name === name && e.outcome !== "running") outcome = e.outcome; });
  try { await runJob(jobNow(name), signal); } finally { off(); }
  return outcome;
}

test("a watch job whose run ended well isn't run again until what it watches changes", boxed, async () => {
  watchJob("w-ok");
  setScript("w-ok", "echo all looked at");
  assert.equal(await pass("w-ok"), "reported");
  assert.equal(await pass("w-ok"), "quiet", "nothing changed since: skipped");
});

test("a watch job whose run failed sees the same change on the next pass", boxed, async () => {
  watchJob("w-fail"); // no agent and no script: the run fails
  assert.equal(await pass("w-fail"), "failed");
  setScript("w-fail", "echo looked at it now");
  assert.equal(await pass("w-fail"), "reported", "the change it failed on is still there to see");
  assert.equal(await pass("w-fail"), "quiet");
});

test("a watch job whose run was stopped sees the same change on the next pass", boxed, async () => {
  watchJob("w-stop");
  setScript("w-stop", "sleep 5");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  assert.equal(await pass("w-stop", stop.signal), "failed");
  setScript("w-stop", "echo looked at it now");
  assert.equal(await pass("w-stop"), "reported");
});

test("a watch job cut off by the outpost closing sees the same change on the next pass", boxed, async () => {
  watchJob("w-closed");
  setScript("w-closed", "sleep 5");
  const stop = new AbortController();
  setTimeout(() => { markCampClosing(true); stop.abort(); }, 300);
  try { assert.equal(await pass("w-closed", stop.signal), "failed"); } finally { markCampClosing(false); }
  const { cutOffHere } = await import("./scheduler.service.ts");
  assert.ok(cutOffHere.has("w-closed"), "it's known as one the close cut off, so the clock doesn't then say it was never started");
  cutOffHere.clear();
  setScript("w-closed", "echo looked at it now");
  assert.equal(await pass("w-closed"), "reported");
});

test("a watch job the outpost went down under after its slot was stamped sees the change when it next runs", boxed, async () => {
  watchJob("w-down");
  setScript("w-down", "echo looked at it now");
  const before = claimJob("w-down");
  assert.ok(before, "handed out: lastRun stamped now");
  // …and the outpost dies here, the run never ending and its slot never handed back.
  assert.equal(await pass("w-down"), "reported");
});

test("a watch job that keeps failing runs once per slot, not on every tick", () => {
  watchJob("w-again");
  assert.ok(claimJob("w-again"), "due: handed out");
  assert.equal(claimJob("w-again"), null, "the same slot isn't handed out twice, however its run ends");
});

// A run that didn't finish (out of turns, over budget, refused, cut off by the model's token limit)
// isn't a report: it's filed as what it was, the change it was looking at is looked at again next
// slot, and the next run isn't handed its partial text as "what you reported last time".
const endings = [
  ["out_of_turns", "ran out of turns"],
  ["over_budget", "over budget"],
  ["refused", "refused"],
  ["cut_off", "reached the model's limit"],
] as const;
for (const [status, heading] of endings) {
  test(`a watch job whose run ended ${status} isn't a report, and sees the same change next slot`, async () => {
    const name = `w-${status}`;
    watchJob(name, { noAgent: false });
    const real = jobRunner.runExpedition;
    let asked = 0;
    let said: string | undefined;
    const off = onEvent((e: any) => { if (e.type === "job" && e.name === name && e.outcome === "failed") said = e.text; });
    try {
      jobRunner.runExpedition = (async () => { asked++; return { text: "half of a report", status, turns: 3 }; }) as any;
      assert.equal(await pass(name), "failed");
      assert.ok(said, "the failure says why");
      const inbox = readFileSync(INBOX_PATH, "utf8");
      assert.match(inbox, new RegExp(`## .* · ${name} \\(${heading}\\)\n\n[^\n]+\n\nWhat it said:\n\nhalf of a report\n`));
      const after = jobNow(name);
      assert.equal(after.lastReport, "what it said last time", "the partial text isn't the last report");
      assert.equal(after.seenUpTo, undefined, "the change isn't counted as looked at");
      jobRunner.runExpedition = (async () => { asked++; return { text: "the whole report", status: "done", turns: 3 }; }) as any;
      assert.equal(await pass(name), "reported", "the next slot looks at the same change");
      assert.equal(jobNow(name).lastReport, "the whole report");
      assert.equal(await pass(name), "quiet", "and once it has, it isn't run again");
      assert.equal(asked, 2);
    } finally { jobRunner.runExpedition = real; off(); }
  });
}

test("a run that ended in error is a failed run, not a report", async () => {
  watchJob("w-error", { noAgent: false });
  const real = jobRunner.runExpedition;
  try {
    jobRunner.runExpedition = (async () => ({ text: "The API answered 500.", status: "error", turns: 1 })) as any;
    assert.equal(await pass("w-error"), "failed");
    assert.match(readFileSync(INBOX_PATH, "utf8"), /· w-error \(failed\)\n\nThe API answered 500\.\n/);
    assert.equal(jobNow("w-error").lastReport, "what it said last time");
    assert.equal(jobNow("w-error").seenUpTo, undefined);
  } finally { jobRunner.runExpedition = real; }
});

// The model's limit isn't the outpost going down: "(cut off)" is returnSlot's alone (a run that is
// run again now), so the soak's count of restarts explained isn't thrown by a run that hit a limit.
test("a run that reached the model's limit isn't filed as cut off", async () => {
  watchJob("w-limit", { noAgent: false });
  const real = jobRunner.runExpedition;
  try {
    jobRunner.runExpedition = (async () => ({ text: "[Stopped: responses kept hitting the output token limit.]", status: "cut_off", turns: 2 })) as any;
    assert.equal(await pass("w-limit"), "failed");
    const headings = readFileSync(INBOX_PATH, "utf8").split("\n").filter((l) => l.startsWith("## ") && l.includes("· w-limit"));
    assert.equal(headings.length, 1);
    assert.match(headings[0]!, /· w-limit \(reached the model's limit\)$/);
  } finally { jobRunner.runExpedition = real; }
});

// A run that didn't finish tells nobody it reported: no system notification, no "reported" event
// (which is what sends the phone one), and the job's report and its time stay as they were.
test("a run that didn't finish is no report: it leaves lastReportAt alone, and five in a row are one notification", async () => {
  watchJob("w-quiet-fail", { noAgent: false });
  const before = jobNow("w-quiet-fail").lastReportAt;
  const real = { ...jobRunner };
  const notified: string[] = [];
  const outcomes: string[] = [];
  const off = onEvent((e: any) => { if (e.type === "job" && e.name === "w-quiet-fail") outcomes.push(e.outcome); });
  try {
    jobRunner.notify = (title: string) => { notified.push(title); };
    for (const status of ["out_of_turns", "over_budget", "refused", "cut_off", "error"]) {
      jobRunner.runExpedition = (async () => ({ text: "half of a report", status, turns: 3 })) as any;
      await pass("w-quiet-fail");
    }
    assert.equal(notified.length, 1, "the first failure, and not the four after it");
    assert.match(notified[0], /: w-quiet-fail failed$/);
    assert.equal(jobNow("w-quiet-fail").failing?.times, 5);
    assert.ok(!outcomes.includes("reported"), outcomes.join(","));
    assert.equal(jobNow("w-quiet-fail").lastReportAt, before);
    assert.equal(jobNow("w-quiet-fail").lastReport, "what it said last time");
    jobRunner.runExpedition = (async () => ({ text: "the whole report", status: "done", turns: 3 })) as any;
    await pass("w-quiet-fail");
    assert.equal(notified.length, 2, "the report");
    assert.equal(jobNow("w-quiet-fail").failing?.times, 0, "and its runs aren't failing any more (when you were told is kept for its day)");
  } finally { Object.assign(jobRunner, real); off(); }
});

// A job that keeps one conversation: a run that ran out of turns is a turn of it, but not its
// report. The next run carries on the conversation and is still given the last real report.
test("a job that keeps one conversation isn't handed an unfinished run as its last report", async () => {
  const name = "conv-unfinished";
  const at = new Date(Date.now() - 2 * HOUR).toISOString();
  saveJobs([...loadJobs().filter((j) => j.name !== name), {
    name, schedule: "every 30m", task: "Carry the research on.", created: at, enabled: true,
    lastRun: at, lastReport: "what it said last time", lastReportAt: at, conversation: "same",
  }]);
  const real = jobRunner.runExpedition;
  const runs: { brief: string; opts: any }[] = [];
  const answer = (text: string, status: string) => (async (brief: string, opts: any) => {
    runs.push({ brief, opts });
    recordTurn({ thread: jobNow(name).thread!, expedition: opts.id, agent: "quartermaster", direct: false, task: "Carry the research on.", reply: text, status, by: opts.by });
    return { text, status, turns: 3 };
  }) as any;
  try {
    jobRunner.runExpedition = answer("half of a report", "out_of_turns");
    assert.equal(await pass(name), "failed");
    assert.match(readFileSync(INBOX_PATH, "utf8"), new RegExp(`· ${name} \\(ran out of turns\\)\n`));
    assert.equal(jobNow(name).lastReport, "what it said last time");
    const thread = jobNow(name).thread;
    assert.ok(thread, "the run started the job's conversation");
    jobRunner.runExpedition = answer("the whole report", "done");
    assert.equal(await pass(name), "reported");
    const second = runs[1]!;
    assert.equal(second.opts.replyTo, runs[0]!.opts.id, "it carries on the same conversation");
    assert.equal(jobNow(name).thread, thread);
    assert.match(second.brief, /What you reported last time [^\n]*:\nwhat it said last time/, "given the last real report, not the unfinished run's text");
    assert.equal(jobNow(name).lastReport, "the whole report");
  } finally { jobRunner.runExpedition = real; }
});

// ---------- A run that fails while the plan's limit is in force ----------

const { noteRateLimit, pauseMessage, pausedUntil, resetLimitsForTests } = await import("../../stores/limits.store.ts");
const { pause, resume } = await import("../../stores/pause.store.ts");
const inboxText = () => (existsSync(INBOX_PATH) ? readFileSync(INBOX_PATH, "utf8") : "");
// With the crew on Claude Code (the one a plan's limit holds up), and what a run said when it failed.
async function onThePlan(fn: (said: string[]) => Promise<void>) {
  const { CAMP_RUNTIME } = process.env;
  const real = jobRunner.runExpedition;
  const said: string[] = [];
  const off = onEvent((e) => { if (e.type === "job" && e.outcome === "failed") said.push(e.text ?? ""); });
  process.env.CAMP_RUNTIME = "claude-code";
  resetLimitsForTests();
  rmSync(INBOX_PATH, { force: true });
  try { await fn(said); } finally { off(); jobRunner.runExpedition = real; process.env.CAMP_RUNTIME = CAMP_RUNTIME; resetLimitsForTests(); resume(); saveJobs([]); }
}
const useUpThePlan = () => noteRateLimit({ status: "rejected", rateLimitType: "five_hour", resetsAt: Date.now() + 2 * HOUR });
const usedUp = () => pauseMessage(pausedUntil()!);
const every1h = (more = {}) => ({ name: "digest", schedule: "every 1h", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true, lastRun: "2026-03-01T09:00:00.000Z", ...more });

test("a run the plan's limit stopped gives its slot back and isn't reported as a failure", async () => {
  for (const how of ["thrown", "in the reply"]) await onThePlan(async (said) => {
    saveJobs([every1h()]);
    const claim = claimSlot("digest")!;
    jobRunner.runExpedition = (async () => {
      useUpThePlan();
      if (how === "thrown") throw new Error(usedUp());
      return { text: `[Failed: ${usedUp()}]`, status: "error", turns: 1 };
    }) as any;
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.equal(jobNow("digest").lastRun, "2026-03-01T09:00:00.000Z", `${how}: due again after the reset`);
    assert.match(said.join(), /It will run after the reset\.$/, how);
    assert.equal(jobNow("digest").failing, undefined, `${how}: not counted as a failure of the job's`);
    assert.equal(inboxText(), "", how);
  });
});

test("a run that failed for a reason of its own while the limit is in force is reported, and its slot is spent", boxed, async () => {
  await onThePlan(async (said) => {
    saveJobs([every1h()]);
    const claim = claimSlot("digest")!;
    jobRunner.runExpedition = (async () => { useUpThePlan(); throw new Error("The wiki's folder is gone."); }) as any;
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.match(inboxText(), /digest \(failed\)\n+The wiki's folder is gone\./);
    assert.equal(jobNow("digest").lastRun, claim.slot.stamp);
    assert.doesNotMatch(said.join(), /after the reset/);
  });
  // A job that is only its script has nothing to do with the plan at all.
  await onThePlan(async () => {
    saveJobs([every1h({ script: "echo the disk is full; exit 3", noAgent: true })]);
    approveScript("digest", "echo the disk is full; exit 3");
    const claim = claimSlot("digest")!;
    useUpThePlan();
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.match(inboxText(), /digest \(failed\)[\s\S]*the disk is full/);
    assert.equal(jobNow("digest").lastRun, claim.slot.stamp);
  });
});

test("a slot is given back only while the job still carries that claim's stamp", async () => {
  const newer = "2026-03-01T12:00:00.000Z";
  const runSince = () => saveJobs(loadJobs().map((j) => ({ ...j, lastRun: newer })));
  // Paused before it started, and it has run since it was claimed.
  await onThePlan(async () => {
    saveJobs([every1h()]);
    const claim = claimSlot("digest")!;
    pause();
    runSince();
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.equal(jobNow("digest").lastRun, newer, "paused");
  });
  // Out of usage part-way, and it has run since.
  await onThePlan(async () => {
    saveJobs([every1h()]);
    const claim = claimSlot("digest")!;
    jobRunner.runExpedition = (async () => { useUpThePlan(); runSince(); throw new Error(usedUp()); }) as any;
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.equal(jobNow("digest").lastRun, newer, "out of usage");
  });
  // "Run now", waiting in the queue with the job as it was: what goes back is what the file said when it started.
  await onThePlan(async () => {
    saveJobs([every1h()]);
    const stale = jobNow("digest");
    runSince();
    jobRunner.runExpedition = (async () => { useUpThePlan(); throw new Error(usedUp()); }) as any;
    await runJob(stale, undefined, undefined, { asked: true });
    assert.equal(jobNow("digest").lastRun, newer, "asked for");
  });
});

// ---------- A job that failed, was skipped or didn't start says so ----------
// (U1, U14 and U16 in notes/hardening/unattended.md.)
const { dueJobs } = await import("./scheduler.service.ts");
const { TELL_AGAIN_MS, toldOnPhone } = await import("./jobs.service.ts");
type JobEvent = { outcome: string; text?: string; notify?: boolean; away?: true | string };
let phoneThere = true, phoneTakes = true;
// What the outpost says about one job while `fn` runs: its events but "running" (a notice under its
// name among them, as "notice"), and the system's notifications.
async function saidOf(name: string, fn: () => unknown): Promise<{ events: JobEvent[]; notified: { title: string; message: string }[] }> {
  const events: JobEvent[] = [], notified: { title: string; message: string }[] = [];
  const real = { ...jobRunner };
  const off = onEvent((e: any) => {
    if (e.type === "job" && e.name === name && e.outcome !== "running") events.push({ outcome: e.outcome, ...(e.text ? { text: e.text } : {}), ...(e.notify ? { notify: true } : {}), ...(e.away !== undefined ? { away: e.away } : {}) });
    if (e.type === "notice" && e.who === name) events.push({ outcome: "notice", text: e.text });
    if (e.type === "job" && e.name === name && e.notify && phoneTakes) toldOnPhone(name); // the bridge's part: ntfy took it
  });
  jobRunner.notify = (title: string, message: string) => { notified.push({ title, message }); };
  jobRunner.phone = () => phoneThere; // (no bridge runs in this file: whether there's a phone to hear, and whether ntfy takes what it's sent, is the test's to say)
  try { await fn(); } finally { off(); Object.assign(jobRunner, real); }
  return { events, notified };
}
const scripted = (name: string, script: string, more: Record<string, unknown> = {}) => {
  saveJobs([...loadJobs().filter((j) => j.name !== name), { name, schedule: "every 30m", task: "Say what it printed.", created: "2026-01-01T00:00:00.000Z", enabled: true, lastRun: "2026-03-01T09:00:00.000Z", script, ...more }]);
  approveScript(name, script);
};

test("U1: a job that fails tells you, by the system's notification and an event marked for the phone", boxed, async () => {
  scripted("breaks", "echo the feed is gone >&2; exit 2", { noAgent: true });
  const first = await saidOf("breaks", () => runJob(jobNow("breaks")));
  assert.equal(first.events.length, 1);
  assert.equal(first.events[0].outcome, "failed");
  assert.equal(first.events[0].notify, true, "marked for the phone");
  assert.equal(first.notified.length, 1, "and the system's notification");
  assert.match(first.notified[0].title, /: breaks failed$/);
  assert.match(first.notified[0].message, /the feed is gone/);
  assert.deepEqual({ times: jobNow("breaks").failing?.times, told: !!jobNow("breaks").failing?.told }, { times: 1, told: true });
});

test("U1: a job that fails on every run is in the inbox every time, and one notification a day", boxed, async () => {
  rmSync(INBOX_PATH, { force: true });
  scripted("stuck", "exit 2", { noAgent: true });
  const runs = await saidOf("stuck", async () => { for (let i = 0; i < 4; i++) await runJob(jobNow("stuck")); });
  assert.deepEqual(runs.events.map((e) => [e.outcome, !!e.notify]), [["failed", true], ["failed", false], ["failed", false], ["failed", false]]);
  assert.equal(runs.notified.length, 1, "the first, and not one a run");
  assert.match(runs.events[3].text ?? "", /\(4 runs in a row have failed, since /, "a later one says how long it has gone on");
  assert.equal((readFileSync(INBOX_PATH, "utf8").match(/· stuck \(failed\)/g) ?? []).length, 4, "each failure is still in the inbox");

  // The count is the job's own, on file: another process that runs it next (a restart, the watcher) goes on from it.
  assert.equal(JSON.parse(readFileSync(join(dir, "camp", "jobs.json"), "utf8")).find((j: any) => j.name === "stuck").failing.times, 4);

  // A day after you were last told, you're told again, with how many there have been.
  const told = new Date(Date.now() - TELL_AGAIN_MS - 60_000).toISOString();
  saveJobs(loadJobs().map((j) => (j.name === "stuck" ? { ...j, failing: { ...j.failing!, told, toldPhone: told } } : j)));
  const later = await saidOf("stuck", async () => { await runJob(jobNow("stuck")); await runJob(jobNow("stuck")); });
  assert.deepEqual(later.events.map((e) => !!e.notify), [true, false]);
  assert.match(later.notified[0].message, /\(5 runs in a row have failed/);

  // A run that works ends the run of failures, and not the day you were told in: a job that fails
  // on and off is one notification a day too, and says that's what it has been doing.
  setScript("stuck", "echo all well");
  assert.equal(await pass("stuck"), "reported");
  assert.equal(jobNow("stuck").failing?.times, 0);
  setScript("stuck", "exit 2");
  const again = await saidOf("stuck", () => runJob(jobNow("stuck")));
  assert.deepEqual(again.events.map((e) => !!e.notify), [false]);
  assert.equal(again.notified.length, 0);
  assert.match(again.events[0].text ?? "", /\(It has been failing on and off: 7 runs have failed since /);
  assert.equal(jobNow("stuck").failing?.times, 1);

  // Once the day is over and it works, nothing of it is left: the next failure is news again.
  saveJobs(loadJobs().map((j) => (j.name === "stuck" ? { ...j, failing: { ...j.failing!, told, toldPhone: told } } : j)));
  setScript("stuck", "echo all well");
  assert.equal(await pass("stuck"), "reported");
  assert.equal(jobNow("stuck").failing, undefined);
  setScript("stuck", "exit 2");
  const fresh = await saidOf("stuck", () => runJob(jobNow("stuck")));
  assert.deepEqual(fresh.events.map((e) => !!e.notify), [true]);
  assert.equal(fresh.notified.length, 1);
  assert.doesNotMatch(fresh.events[0].text ?? "", /on and off|in a row/);
});

test("U1: a phone notification ntfy never took doesn't count as told: the next failure it can hear of is sent", async () => {
  scripted("unheard", "exit 2", { noAgent: true });
  phoneTakes = false; // sent the phone's way, and never taken
  try {
    const first = await saidOf("unheard", () => runJob(jobNow("unheard")));
    assert.deepEqual(first.events.map((e) => !!e.notify), [true]);
    assert.equal(jobNow("unheard").failing?.toldPhone, undefined, "nothing says the phone was told");
    assert.ok(jobNow("unheard").failing?.told, "the system's notification was shown, and is counted");
    phoneTakes = true;
    const next = await saidOf("unheard", async () => { await runJob(jobNow("unheard")); await runJob(jobNow("unheard")); });
    assert.deepEqual(next.events.map((e) => !!e.notify), [true, false], "sent again, taken, and then it's the day's one");
    assert.equal(next.notified.length, 0, "the system's notification isn't shown again for it");
    assert.ok(jobNow("unheard").failing?.toldPhone);
  } finally { phoneTakes = true; }
});

test("a confidential project's job says on the event what may leave the outpost; any other job's text may", boxed, async () => {
  const { addProject, updateProject } = await import("../projects/conversations.service.ts");
  const sealed = addProject("Sealed books");
  assert.ok(updateProject(sealed.id, { settings: { web: "careful" } }));
  scripted("sealed-digest", "echo Revenue fell 40% this week.", { noAgent: true, project: sealed.id });
  scripted("open-digest", "echo Nothing to hide.", { noAgent: true });
  const kept = await saidOf("sealed-digest", () => runJob(jobNow("sealed-digest")));
  assert.equal(kept.events[0].text, "Revenue fell 40% this week.", "the page still shows it");
  assert.match(String(kept.events[0].away), /^It left a report\. It's in a project marked confidential, so what it said stays in /);
  const open = await saidOf("open-digest", () => runJob(jobNow("open-digest")));
  assert.equal(open.events[0].away, true);
  setScript("sealed-digest", "echo the ledger at /books/2026 is gone >&2; exit 2");
  const broke = await saidOf("sealed-digest", () => runJob(jobNow("sealed-digest")));
  assert.equal(broke.events[0].notify, true);
  assert.match(String(broke.events[0].away), /^It failed\. It's in a project marked confidential/);
});

test("U1: failures the watcher ran, with no phone to tell, don't use up the phone's first notification", async () => {
  scripted("closed", "exit 2", { noAgent: true });
  phoneThere = false; // the outpost is closed: the watcher runs the job, and shows the system's notification
  try {
    const away = await saidOf("closed", async () => { await runJob(jobNow("closed")); await runJob(jobNow("closed")); });
    assert.deepEqual(away.events.map((e) => !!e.notify), [false, false]);
    assert.equal(away.notified.length, 1);
    phoneThere = true; // the outpost is open again, phone and all
    const back = await saidOf("closed", async () => { await runJob(jobNow("closed")); await runJob(jobNow("closed")); });
    assert.deepEqual(back.events.map((e) => !!e.notify), [true, false], "the phone hears of the next failure, once");
    assert.match(back.events[0].text ?? "", /\(3 runs in a row have failed/);
    assert.deepEqual(back.notified, [], "the system's notification was shown for this run of failures already");
  } finally { phoneThere = true; }
});

test("U1: a run you stopped, or one the outpost closed under, is neither a notification nor a failure of the job's", async () => {
  scripted("halted", "sleep 30", { noAgent: true });
  const stop = new AbortController();
  const said = await saidOf("halted", async () => { const run = runJob(jobNow("halted"), stop.signal); stop.abort(); await run; });
  assert.deepEqual(said.events.map((e) => [e.outcome, !!e.notify]), [["failed", false]]);
  assert.match(said.events[0].text ?? "", /stopped by you/);
  assert.deepEqual(said.notified, []);
  assert.equal(jobNow("halted").failing, undefined);
});

test("U1: a job that can't run as it's written tells you once, by notification too", async () => {
  saveJobs([{ name: "unreadable", schedule: "whenever", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true }]);
  const said = await saidOf("unreadable", () => { dueJobs(); dueJobs(); });
  assert.deepEqual(said.events.map((e) => [e.outcome, !!e.notify]), [["failed", true]]);
  assert.equal(said.notified.length, 1);
  assert.match(said.notified[0].title, /: unreadable can't run$/);
  saveJobs([]);
});

test("U14: a script that printed nothing says so, apart from one that gave its skip code, and the job keeps how long it has gone on", boxed, async () => {
  scripted("silent", "true");
  const first = await saidOf("silent", () => runJob(jobNow("silent")));
  assert.deepEqual(first.events.map((e) => e.outcome), ["quiet"]);
  assert.match(first.events[0].text ?? "", /^its script printed nothing and gave no skip code, so no model was asked\.$/);
  assert.equal(jobNow("silent").scriptSkips?.why, "no output");
  const second = await saidOf("silent", () => runJob(jobNow("silent")));
  assert.match(second.events[0].text ?? "", /That's 2 runs in a row, since .*run the script by hand\.$/);
  assert.equal(jobNow("silent").scriptSkips?.times, 2);
  assert.deepEqual(first.notified.concat(second.notified), [], "quiet all the same: nothing pings you");

  // The skip code is the script saying there's nothing to do: a reason, and a count of its own.
  scripted("silent", "exit 3", { skipExit: 3, scriptSkips: jobNow("silent").scriptSkips });
  const coded = await saidOf("silent", () => runJob(jobNow("silent")));
  assert.match(coded.events[0].text ?? "", /^its script said there was nothing to do \(exit code 3, the job's skip code\), so no model was asked\.$/);
  assert.deepEqual({ why: jobNow("silent").scriptSkips?.why, times: jobNow("silent").scriptSkips?.times }, { why: "exit code 3", times: 1 });

  // Once it prints something it isn't skipping any more.
  scripted("silent", "echo three new", { noAgent: true, scriptSkips: jobNow("silent").scriptSkips });
  assert.equal(await pass("silent"), "reported");
  assert.equal(jobNow("silent").scriptSkips, undefined);
});

test("U14: a run whose model found nothing new gives no reason of the script's", boxed, async () => {
  scripted("nothing-new", "echo the same as before");
  const real = jobRunner.runExpedition;
  jobRunner.runExpedition = (async () => ({ text: "NOTHING_NEW", status: "done", turns: 1 })) as any;
  try {
    const said = await saidOf("nothing-new", () => runJob(jobNow("nothing-new")));
    assert.deepEqual(said.events, [{ outcome: "quiet" }]);
    assert.equal(jobNow("nothing-new").scriptSkips, undefined);
  } finally { jobRunner.runExpedition = real; }
});

const waitsOnFile = () => { try { return JSON.parse(readFileSync(join(dir, "camp", "job-waits.json"), "utf8")); } catch { return {}; } };
test("U16: a job that comes due while everything is paused says so once, not on every look, and again the next time", async () => {
  saveJobs([every1h(), every1h({ name: "later", lastRun: new Date().toISOString() })]);
  pause("hold still");
  try {
    const said = await saidOf("digest", () => { for (let i = 0; i < 5; i++) assert.deepEqual(dueJobs(), []); });
    assert.deepEqual(said.events.map((e) => e.outcome), ["notice"], "once for five looks");
    assert.equal(said.events[0].text, 'Scheduled job "digest" came due while everything is paused. It runs once you resume.');
    assert.deepEqual(waitsOnFile(), { digest: "pause" }, "kept on file, so a restart or the watcher's next pass doesn't say it again; the job that isn't due isn't there");
    resume();
    assert.deepEqual(dueJobs().map((j) => j.name), ["digest"]);
    assert.deepEqual(waitsOnFile(), {}, "resumed: nothing holds it");
    pause();
    const again = await saidOf("digest", () => { dueJobs(); dueJobs(); });
    assert.equal(again.events.length, 1, "a second pause is said afresh, once");
  } finally { resume(); saveJobs([]); dueJobs(); }
});

test("U16: a job that comes due while the plan's limit is used up says so once, and when it resets", async () => {
  await onThePlan(async (said) => {
    saveJobs([every1h()]);
    useUpThePlan();
    const waiting = await saidOf("digest", () => { for (let i = 0; i < 3; i++) assert.deepEqual(dueJobs(), []); });
    assert.equal(waiting.events.length, 1, "once for three looks");
    assert.match(waiting.events[0].text ?? "", /^Scheduled job "digest" came due while your Claude plan's .* is used up \(it resets .*\)\. It runs after the reset\.$/);
    assert.deepEqual(said, [], "and it isn't a failure");
    resetLimitsForTests();
    assert.deepEqual(dueJobs().map((j) => j.name), ["digest"]);
  });
  dueJobs();
});

test("U16: a job that starts has nothing holding it any more", async () => {
  saveJobs([every1h({ script: "echo here", noAgent: true })]);
  approveScript("digest", "echo here");
  pause();
  dueJobs();
  resume();
  assert.deepEqual(waitsOnFile(), { digest: "pause" }, "nobody has looked since the pause lifted");
  await runJob(jobNow("digest"), undefined, undefined, { asked: true });
  assert.deepEqual(waitsOnFile(), {});
  saveJobs([]);
});

test("U1: a run the script skipped, between failures, doesn't make the next failure news again", boxed, async () => {
  scripted("patchy", "exit 2", { noAgent: true, skipExit: 3 });
  const first = await saidOf("patchy", () => runJob(jobNow("patchy")));
  assert.deepEqual(first.events.map((e) => !!e.notify), [true]);
  setScript("patchy", "exit 3"); // a run with nothing to do: it got no further than the script
  assert.equal(await pass("patchy"), "quiet");
  assert.equal(jobNow("patchy").failing?.times, 0, "its runs aren't failing now, and when you were told is kept");
  setScript("patchy", "exit 2");
  const next = await saidOf("patchy", () => runJob(jobNow("patchy")));
  assert.deepEqual(next.events.map((e) => [e.outcome, !!e.notify]), [["failed", false]], "told within the day already");
  assert.equal(next.notified.length, 0);
  assert.doesNotMatch(next.events[0].text ?? "", /runs in a row/, "and it's one failure, not a run of them");
  assert.equal(jobNow("patchy").failing?.times, 1);

  // A day on from the last telling, a skip leaves nothing behind.
  const told = new Date(Date.now() - TELL_AGAIN_MS - 60_000).toISOString();
  saveJobs(loadJobs().map((j) => (j.name === "patchy" ? { ...j, failing: { ...j.failing!, told, toldPhone: told } } : j)));
  setScript("patchy", "exit 3");
  assert.equal(await pass("patchy"), "quiet");
  assert.equal(jobNow("patchy").failing, undefined);
});

test("U14: a script that fails after skipping isn't still said to be skipping", boxed, async () => {
  scripted("turned", "true", { noAgent: true });
  await runJob(jobNow("turned"));
  await runJob(jobNow("turned"));
  assert.equal(jobNow("turned").scriptSkips?.times, 2);
  setScript("turned", "exit 2");
  await saidOf("turned", () => runJob(jobNow("turned")));
  assert.equal(jobNow("turned").scriptSkips, undefined);
  assert.equal(jobNow("turned").failing?.times, 1);
});

// ---------- The inbox's length ----------

const { ARCHIVE_DIR } = await import("../../stores/archive.store.ts");
const many = (n: number) => Array.from({ length: n }, (_, i) => `\n## Entry ${i + 1}\n\nBody ${i + 1}\n\n### A part of it\n`).join("");
const archived = () => (existsSync(`${ARCHIVE_DIR}/inbox`) ? readdirSync(`${ARCHIVE_DIR}/inbox`, { recursive: true }).map(String).filter((f) => f.endsWith(".gz")) : []);

test("a long inbox keeps its newest entries, and the older ones go to the archive", () => {
  rmSync(ARCHIVE_DIR, { recursive: true, force: true });
  const most = INBOX_KEEP + INBOX_SLACK;
  writeFileSync(INBOX_PATH, many(most - 1));
  toInbox(`Entry ${most}`, "Body");
  assert.equal(inboxEntries(5000).length, most, "not over yet");
  assert.deepEqual(archived(), []);
  toInbox(`Entry ${most + 1}`, "Body");
  const left = inboxEntries(5000);
  assert.equal(left.length, INBOX_KEEP);
  assert.equal(left[0].heading, `Entry ${most + 1}`);
  assert.equal(left.at(-1)!.heading, `Entry ${INBOX_SLACK + 2}`);
  assert.match(left.at(-1)!.body, /Body \d+\n\n### A part of it/);
  const [file, ...more] = archived();
  assert.deepEqual(more, []);
  const gone = gunzipSync(readFileSync(`${ARCHIVE_DIR}/inbox/${file}`)).toString("utf8");
  assert.equal(gone.match(/^## /gm)!.length, INBOX_SLACK + 1);
  assert.ok(gone.includes("## Entry 1\n") && gone.includes(`## Entry ${INBOX_SLACK + 1}\n`));
});

test("an inbox whose older entries can't be archived keeps them, and the new entry", () => {
  rmSync(ARCHIVE_DIR, { recursive: true, force: true });
  writeFileSync(ARCHIVE_DIR, "in the way");
  try {
    writeFileSync(INBOX_PATH, many(INBOX_KEEP + INBOX_SLACK));
    toInbox("The new one", "Body");
    assert.equal(inboxEntries(5000).length, INBOX_KEEP + INBOX_SLACK + 1);
    assert.equal(inboxEntries(1)[0].heading, "The new one");
  } finally { rmSync(ARCHIVE_DIR, { force: true }); rmSync(INBOX_PATH, { force: true }); }
});

test("a cut of the inbox never falls inside a report's code block", () => {
  rmSync(ARCHIVE_DIR, { recursive: true, force: true });
  rmSync(INBOX_PATH, { force: true });
  const most = INBOX_KEEP + INBOX_SLACK;
  const report = (i: number) => `\n## Entry ${i}\n\n\`\`\`md\n## In the code ${i}\n\`\`\`\n\nEnd ${i}\n`;
  writeFileSync(INBOX_PATH, Array.from({ length: most }, (_, i) => report(i + 1)).join(""));
  toInbox("The new one", "~~~\nleft open");
  const text = readFileSync(INBOX_PATH, "utf8");
  assert.ok(text.startsWith(`\n## Entry ${INBOX_SLACK + 2}\n`), text.slice(0, 40));
  assert.equal(text.match(/^## (Entry|The new)/gm)!.length, INBOX_KEEP);
  assert.match(text, /~~~\nleft open\n~~~\n$/, "one it left open is closed, or it would hide the entries after it");
  rmSync(INBOX_PATH, { force: true });
});

test("a finished job's report is in the inbox, and the job isn't failed, when another process holds the inbox's lock", boxed, async () => {
  watchJob("w-held");
  setScript("w-held", "echo the kiln is at 900");
  writeFileSync("camp/inbox.lock", `${process.ppid} someone-else\n`);
  try { assert.equal(await pass("w-held"), "reported"); } finally { rmSync("camp/inbox.lock", { force: true }); }
  assert.match(inboxEntries(1)[0].body, /the kiln is at 900/);
  rmSync(INBOX_PATH, { force: true });
});

// ---------- A weekly limit on one model ----------

const useUpOpus = () => noteRateLimit({ status: "rejected", rateLimitType: "seven_day_opus", resetsAt: Date.now() + 5 * 24 * HOUR });

test("a weekly limit on one model holds the jobs that run on it, says so once, and the rest go on", async () => {
  await onThePlan(async (failures) => {
    saveJobs([every1h({ name: "on-opus", model: "claude-opus-5-5" }), every1h({ name: "on-sonnet", model: "claude-sonnet-5-5" }), every1h({ name: "a-script", script: "echo hi", noAgent: true, model: "claude-opus-5-5" })]);
    useUpOpus();
    let due: string[] = [];
    const said = await saidOf("on-opus", () => { for (let i = 0; i < 3; i++) due = dueJobs().map((j) => j.name); });
    assert.deepEqual(due, ["on-sonnet", "a-script"], "a script asks no model");
    assert.equal(said.events.length, 1, "once for three looks");
    assert.match(said.events[0].text ?? "", /came due while your Claude plan's weekly Opus limit is used up \(it resets .*\)\. It runs after the reset, or sooner if you give it another model\.$/);
    assert.deepEqual(waitsOnFile(), { "on-opus": "limit" });
    assert.deepEqual(failures, []);
    // Given another model, it isn't held any more.
    saveJobs(loadJobs().map((j) => (j.name === "on-opus" ? { ...j, model: "claude-sonnet-5-5" } : j)));
    assert.ok(dueJobs().some((j) => j.name === "on-opus"));
    assert.deepEqual(waitsOnFile(), {});
  });
  dueJobs();
});

test("a run that fails over another model's limit is a failure, not put back to come due again at once", async () => {
  for (const [model, back] of [["claude-opus-5-5", true], ["claude-sonnet-5-5", false]] as const) await onThePlan(async () => {
    saveJobs([every1h({ model })]);
    const claim = claimSlot("digest")!;
    jobRunner.runExpedition = (async () => {
      useUpOpus();
      throw new Error(pauseMessage(pausedUntil(Date.now(), "claude-opus-5-5")!, "claude-opus-5-5"));
    }) as any;
    await runJob(claim.job, undefined, undefined, { claimed: claim.slot });
    assert.equal(jobNow("digest").lastRun, back ? "2026-03-01T09:00:00.000Z" : claim.slot.stamp, model);
    if (back) assert.equal(inboxText(), "", "it runs after the reset");
    else assert.match(inboxText(), /digest \(failed\)[\s\S]*weekly Opus limit/, "reported");
  });
});
