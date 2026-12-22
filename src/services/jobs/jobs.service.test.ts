// Where a job's runs happen: a new conversation each run (what a job does when nothing says
// otherwise, so every job written before the setting) or the same conversation each run.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("jobs-service");
const { saveJobs, loadJobs, jobExtras, saveJobByHand, scheduleJob, describeJobs, sameConversation, JOBS_PATH, JOBS_LOCK } = await import("./jobs.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const held = (name: string) => loadJobs().find((j) => j.name === name)!;
beforeEach(() => saveJobs([]));

test("a job from before the setting runs in a new conversation each run", () => {
  writeFileSync(JOBS_PATH, JSON.stringify([{ name: "old", schedule: "every 1h", task: "Look around.", created: "2026-01-01T00:00:00.000Z", enabled: true, lastReport: "all quiet" }]));
  const old = held("old");
  assert.equal(old.conversation, undefined);
  assert.equal(sameConversation(old), false);
  assert.doesNotMatch(describeJobs(), /same conversation/);
  // Saving it again from the form, which sends "each", leaves nothing behind either.
  saveJobByHand({ name: "old", schedule: "every 1h", task: "Look around.", conversation: "each" });
  assert.equal(held("old").conversation, undefined);
  assert.equal(held("old").lastReport, "all quiet");
});

test("the setting is read wherever a job is written, and anything else is turned down", () => {
  assert.deepEqual(jobExtras({ conversation: "same" }, "a", []), { conversation: "same" });
  assert.deepEqual(jobExtras({ conversation: "each" }, "a", []), {}, "the default isn't written down");
  assert.deepEqual(jobExtras({ conversation: "" }, "a", []), {});
  assert.match((jobExtras({ conversation: "always" }, "a", []) as { error: string }).error, /'each'.*'same'/);
  assert.match((jobExtras({ conversation: "same", script: "date", noAgent: true }, "a", []) as { error: string }).error, /no conversation to continue/);
  assert.equal(sameConversation({ conversation: "same" }), true);
  assert.equal(sameConversation({ conversation: "same", noAgent: true }), false, "a job that is only its script has no conversation");
});

test("an edit keeps the conversation a job continues, until it's set back to a new one each run", () => {
  saveJobByHand({ name: "log", schedule: "every 1h", task: "Keep the log.", conversation: "same" });
  assert.equal(held("log").conversation, "same");
  assert.equal(held("log").thread, undefined, "its first run is what starts the conversation");
  assert.match(describeJobs(), /every run in the same conversation/);
  saveJobs(loadJobs().map((j) => ({ ...j, thread: "run-1" })));
  saveJobByHand({ name: "log", schedule: "every 2h", task: "Keep the log, briefly.", conversation: "same" });
  assert.deepEqual([held("log").schedule, held("log").conversation, held("log").thread], ["every 2h", "same", "run-1"]);
  saveJobByHand({ name: "log", schedule: "every 2h", task: "Keep the log, briefly.", conversation: "each" });
  assert.deepEqual([held("log").conversation, held("log").thread], [undefined, undefined]);
});

test("schedule_job takes the setting, and the card says so", async () => {
  const cards: string[] = [];
  setAsker(async (q) => { cards.push(q.body); return "y"; });
  assert.match(String(await scheduleJob.run!({ name: "log", schedule: "daily 08:00", task: "Carry the research on.", conversation: "same" })), /^Scheduled "log"/);
  assert.match(cards.at(-1)!, /Every run is a reply in the same conversation/);
  assert.equal(held("log").conversation, "same");
  assert.match(String(await scheduleJob.run!({ name: "plain", schedule: "daily 08:00", task: "Say hello." })), /^Scheduled "plain"/);
  assert.doesNotMatch(cards.at(-1)!, /same conversation/);
  assert.equal(held("plain").conversation, undefined);
  assert.match(String(await scheduleJob.run!({ name: "bad", schedule: "daily 08:00", task: "x", conversation: "forever" })), /'each'.*'same'/);
  assert.equal(cards.length, 2, "turned down before you're asked");
  const def = scheduleJob.def as { input_schema: { properties: Record<string, { enum?: string[] }> } };
  assert.deepEqual(def.input_schema.properties.conversation?.enum, ["each", "same"]);
});

// ---------- Two processes writing camp/jobs.json (D2-g) ----------
// Mission control and the watcher are separate processes: each read-change-write of the file
// must see the other's last change, or one of them puts back what the other just changed.
const writer = `
import { existsSync, writeFileSync } from "node:fs";
const { saveJobByHand } = await import(process.env.JOBS_MODULE);
const [tag, n] = [process.argv[2], Number(process.argv[3])];
writeFileSync("ready-" + tag, "");
while (!existsSync("go")) await new Promise((r) => setTimeout(r, 2));
for (let i = 0; i < n; i++) {
  const saved = saveJobByHand({ name: tag + "-" + i, schedule: "every 1h", task: "Count." });
  if ("error" in saved) throw new Error(saved.error);
}
`;
function runWriter(tag: string, n: number) {
  const child = spawn(process.execPath, ["--import", "tsx", "writer.mjs", tag, String(n)], {
    cwd: process.cwd(), env: { ...process.env, JOBS_MODULE: pathToFileURL(resolve(import.meta.dirname, "jobs.service.ts")).href }, stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  return { done: new Promise<void>((ok, fail) => child.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`writer ${tag} exited ${code}: ${err.slice(-2000)}`))))) };
}

test("two processes saving jobs at once both keep every change", async () => {
  writeFileSync("writer.mjs", writer);
  rmSync("go", { force: true });
  const n = 60;
  const a = runWriter("a", n), b = runWriter("b", n);
  while (!existsSync("ready-a") || !existsSync("ready-b")) await new Promise((r) => setTimeout(r, 10));
  writeFileSync("go", "");
  await Promise.all([a.done, b.done]);
  const names = new Set(loadJobs().map((j) => j.name));
  const lost = [...Array(n).keys()].flatMap((i) => [`a-${i}`, `b-${i}`]).filter((x) => !names.has(x));
  assert.deepEqual(lost, [], "no job one process saved was put back by the other");
});

test("a lock left behind by a process that has ended is taken over", () => {
  const gone = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  writeFileSync(JOBS_LOCK, `${gone.stdout} left-behind\n`);
  const t = performance.now();
  assert.ok(!("error" in saveJobByHand({ name: "after-crash", schedule: "every 1h", task: "x" })));
  assert.ok(performance.now() - t < 1_000, "not waited out");
  assert.ok(held("after-crash"));
  assert.ok(!existsSync(JOBS_LOCK), "let go once the write is done");
});

test("a lock held far longer than any write is taken over, even if its pid is alive", () => {
  writeFileSync(JOBS_LOCK, `${process.ppid} stuck\n`);
  const old = new Date(Date.now() - 60_000);
  utimesSync(JOBS_LOCK, old, old);
  assert.ok(!("error" in saveJobByHand({ name: "after-stuck", schedule: "every 1h", task: "x" })));
  assert.ok(held("after-stuck"));
});

// ---------- D2-f: an edit keeps what a watch job has looked at ----------
test("saving a watch job by hand keeps how far it has looked, unless what it watches changed", () => {
  saveJobByHand({ name: "w", schedule: "every 1h", task: "Read the notes.", watch: ["notes"] });
  saveJobs(loadJobs().map((j) => ({ ...j, lastRun: "2026-12-01T00:00:00.000Z", seenUpTo: "2026-12-01T00:00:00.000Z" })));
  saveJobByHand({ name: "w", schedule: "every 2h", task: "Read the notes, briefly.", watch: ["notes"] });
  assert.equal(held("w").seenUpTo, "2026-12-01T00:00:00.000Z");
  saveJobByHand({ name: "w", schedule: "every 2h", task: "Read the notes, briefly.", watch: ["notes", "docs"] });
  assert.equal(held("w").seenUpTo, undefined, "something new to watch is looked at from the start");
});

// ---------- A clock put right, and a schedule nobody can read ----------

const { giveBackSlot, isDue, lookedUpTo, nothingChanged, tellJobProblems } = await import("./jobs.service.ts");
const { dueJobs, INBOX_PATH } = await import("./scheduler.service.ts");
const { readFileSync } = await import("node:fs");
const HOUR = 3_600_000;
const inbox = () => (existsSync(INBOX_PATH) ? readFileSync(INBOX_PATH, "utf8") : "");
const plain = (name: string, more = {}) => ({ name, schedule: "every 1h", task: "Look around.", created: "2026-01-01T00:00:00.000Z", enabled: true, ...more });

test("a last run in the future (the clock was wrong, and has been put right) doesn't hold a job up until then", (t) => {
  const now = Date.parse("2026-03-04T10:00:00.000Z"); // a Wednesday
  t.mock.timers.enable({ apis: ["Date"], now });
  const ahead = new Date(now + 400 * 24 * HOUR).toISOString();
  saveJobs([plain("hourly", { lastRun: ahead }), plain("morning", { schedule: "daily 08:00", timezone: "UTC", lastRun: ahead }), plain("made-later", { created: ahead }), plain("steady", { lastRun: new Date(now - 10 * 60_000).toISOString() })]);
  dueJobs();
  t.mock.timers.setTime(now + HOUR);
  assert.ok(dueJobs().some((j) => j.name === "hourly"), "an hour on, the hourly one is due");
  t.mock.timers.setTime(now + 22 * HOUR);
  assert.deepEqual(dueJobs().map((j) => j.name).sort(), ["hourly", "made-later", "morning", "steady"], "and the daily one at its next 08:00");
});

test("a schedule that can't be read, and a time zone nobody knows, are said once where you'd see them", () => {
  rmSync(INBOX_PATH, { force: true });
  saveJobs([plain("typo", { schedule: "evry 1h" }), plain("lost", { schedule: "daily 08:00", timezone: "Mars/Olympus" }), plain("off", { schedule: "nonsense", enabled: false }), plain("fine")]);
  dueJobs(); dueJobs();
  assert.equal(inbox().match(/evry 1h/g)?.length, 1, "in the inbox, once");
  assert.equal(inbox().match(/Mars\/Olympus/g)?.length, 1);
  assert.doesNotMatch(inbox(), /nonsense|fine/);
  assert.match(describeJobs(), /typo[\s\S]*Can't read schedule 'evry 1h'/);
  assert.equal(isDue(held("typo")), false);
});

test("a slot goes back while the clock is behind the date it was stamped with", (t) => {
  const now = Date.parse("2026-03-04T10:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const before = "2026-03-04T07:00:00.000Z", stamp = new Date(now + 48 * HOUR).toISOString();
  saveJobs([plain("going", { lastRun: stamp })]);
  dueJobs();
  assert.equal(held("going").lastRun, stamp, "the date is left as it is");
  assert.ok(giveBackSlot({ name: "going", stamp, before }));
  assert.equal(held("going").lastRun, before);
});

test("a clock that's briefly behind doesn't make a job that has run today run again", (t) => {
  const real = Date.parse("2026-03-04T14:00:00.000Z"), ran = "2026-03-04T08:00:30.000Z", made = "2026-03-04T07:30:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: real - 48 * HOUR });
  const jobs = [
    plain("morning", { schedule: "daily 08:00", timezone: "UTC", lastRun: ran }), plain("cron", { schedule: "0 8 * * *", timezone: "UTC", lastRun: ran }),
    plain("half-day", { schedule: "every 12h", lastRun: ran }), plain("new", { created: made }),
    plain("looks", { schedule: "every 12h", watch: ["notes"], lastRun: ran, seenUpTo: ran }),
  ];
  saveJobs(jobs);
  // A machine that has just started and hasn't been given the time yet: two days behind for four minutes.
  for (let m = 0; m <= 4; m++) {
    t.mock.timers.setTime(real - 48 * HOUR + m * 60_000);
    assert.deepEqual(dueJobs(), [], `${m} minutes in`);
  }
  assert.ok(held("morning").ahead?.[ran], "it was noticed");
  t.mock.timers.setTime(real);
  assert.deepEqual(dueJobs().map((j) => j.name), ["new"], "only the one that has never run");
  assert.deepEqual(loadJobs(), jobs, "and nothing is left of it");
  t.mock.timers.setTime(real + 18 * HOUR + 60_000);
  assert.deepEqual(dueJobs().map((j) => j.name).sort(), ["cron", "half-day", "looks", "morning", "new"], "the next one is at its usual time");
});

test("when a date was first seen to be ahead is kept through a restart and an edit, so the wait does run out", (t) => {
  const now = Date.parse("2026-03-04T10:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  saveJobs([plain("hourly", { lastRun: new Date(now + 400 * 24 * HOUR).toISOString() })]);
  dueJobs();
  t.mock.timers.setTime(now + HOUR / 2);
  saveJobByHand({ name: "hourly", schedule: "every 1h", task: "Look around, briefly." });
  dueJobs();
  t.mock.timers.setTime(now + HOUR);
  assert.deepEqual(dueJobs().map((j) => j.name), ["hourly"]);
});

test("a watch job that looked while the clock was ahead doesn't miss what changed before that date came round", (t) => {
  const folder = resolve("watched-late"), file = resolve(folder, "notes.md");
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, "x");
  const now = Date.parse("2026-03-04T10:00:00.000Z"), seen = new Date(now + 2 * HOUR).toISOString();
  t.mock.timers.enable({ apis: ["Date"], now });
  for (const p of [file, folder]) utimesSync(p, new Date(now - HOUR), new Date(now - HOUR));
  for (const dates of [{ lastRun: seen, seenUpTo: seen }, { lastRun: seen, lastReportAt: seen }]) { // the second from before seenUpTo was kept
    t.mock.timers.setTime(now);
    saveJobs([plain("w", { schedule: "daily 08:00", timezone: "UTC", watch: [folder], lastReport: "all fine", ...dates })]);
    dueJobs();
    utimesSync(file, new Date(now + HOUR), new Date(now + HOUR));
    t.mock.timers.setTime(now + 6 * 60_000);
    dueJobs();
    t.mock.timers.setTime(now + 22 * HOUR + 60_000);
    assert.deepEqual(dueJobs().map((j) => j.name), ["w"]);
    assert.equal(nothingChanged(held("w"), lookedUpTo(held("w"))), false);
  }
});

test("two runs of one job that both hand their slot back leave it due, whichever ends first", () => {
  const before = "2026-03-04T07:00:00.000Z", one = "2026-03-04T08:00:00.000Z", two = "2026-03-04T09:00:00.000Z";
  const first = { name: "j", stamp: one, before }, second = { name: "j", stamp: two, before: one };
  saveJobs([plain("j", { lastRun: two })]);
  assert.equal(giveBackSlot(first), false, "the later run's stamp stands");
  assert.equal(held("j").lastRun, two);
  assert.ok(giveBackSlot(second));
  assert.equal(held("j").lastRun, before);
  assert.equal(held("j").handedBack, undefined);
  saveJobs([plain("j", { lastRun: two })]);
  assert.ok(giveBackSlot(second)); assert.ok(giveBackSlot(first));
  assert.equal(held("j").lastRun, before);
  // The later one ran to its end: the earlier one's slot is not given a second run.
  saveJobs([plain("j", { lastRun: two })]);
  giveBackSlot(first);
  assert.equal(held("j").lastRun, two);
});

test("a bad schedule that couldn't be put in the inbox is said on a later look, and only once", () => {
  rmSync(INBOX_PATH, { force: true });
  mkdirSync(INBOX_PATH); // nothing can be written there, whoever runs this
  saveJobs([plain("one", { schedule: "evry 2h" }), plain("two", { schedule: "evry 3h" })]);
  dueJobs();
  rmSync(INBOX_PATH, { recursive: true });
  dueJobs(); dueJobs();
  assert.equal(inbox().match(/'evry 2h'/g)?.length, 1);
  assert.equal(inbox().match(/'evry 3h'/g)?.length, 1);
  // One that can't be told doesn't hold up the next.
  saveJobs([plain("three", { schedule: "evry 4h" }), plain("four", { schedule: "evry 5h" })]);
  const told: string[] = [];
  assert.throws(() => tellJobProblems((name) => { if (name === "three") throw new Error("no room"); told.push(name); }), /no room/);
  tellJobProblems((name) => told.push(name));
  assert.deepEqual(told, ["four", "three"]);
});

test("a watch job whose last look is dated well ahead of the clock runs, rather than taking nothing as changed", () => {
  const folder = resolve("watched-ahead");
  mkdirSync(folder, { recursive: true });
  const job = { watch: [folder], lastReport: "all fine" };
  assert.equal(nothingChanged(job, new Date(Date.now() + 60_000).toISOString()), true, "a minute is two clocks differing");
  assert.equal(nothingChanged(job, new Date(Date.now() + 48 * HOUR).toISOString()), false);
});

test("U16: why a due job isn't starting, said in the watcher's log, is still said in the feed once the outpost looks", async () => {
  const { tellWaiting, doneWaiting } = await import("./jobs.service.ts");
  doneWaiting({ causes: ["pause", "limit"] });
  const log: string[] = [], feed: string[] = [];
  const watcher = () => tellWaiting(["digest"], "pause", (name) => log.push(name), false);
  const outpost = () => tellWaiting(["digest"], "pause", (name) => feed.push(name));
  watcher(); watcher();
  assert.deepEqual(log, ["digest"], "once in the watcher's log, however often it looks");
  outpost(); outpost();
  assert.deepEqual(feed, ["digest"], "and once in the feed, which hadn't heard");
  watcher();
  assert.deepEqual(log, ["digest"], "the watcher doesn't say again what the feed has had");
  outpost();
  assert.deepEqual(feed, ["digest"]);
  // The pause lifts, whoever was told: the next one is said afresh.
  doneWaiting({ causes: ["pause", "limit"] });
  watcher();
  doneWaiting({ causes: ["pause", "limit"] });
  outpost();
  assert.deepEqual([log.length, feed.length], [2, 2]);
  doneWaiting({ causes: ["pause", "limit"] });
});

// ---------- A failing job is one notification a day (U1) ----------
test("U1: a daily job that fails every day is told every day, whichever second of the minute its run starts in", async () => {
  const { ranBadly, toldOnPhone } = await import("./jobs.service.ts");
  saveJobs([plain("daily", { schedule: "daily 08:00" })]);
  // Each day's run starts a little sooner than the day before's: where the clock's look fell, a wait behind another run, a restart.
  const starts = [new Date(2026, 11, 20, 8, 3, 0), new Date(2026, 11, 21, 8, 0, 20), new Date(2026, 11, 22, 8, 0, 5), new Date(2026, 11, 23, 8, 0, 0)];
  const told = starts.map((at) => { const r = ranBadly("daily", at, true); if (r.phone) toldOnPhone("daily", at); return [r.tell, r.phone]; });
  assert.deepEqual(told, [[true, true], [true, true], [true, true], [true, true]]);
  assert.equal(loadJobs()[0].failing?.times, 4);
});

test("U1: a job that fails every other run, every five minutes for a day, is two notifications and not one a failure", async () => {
  const { ranBadly, ranWell, toldOnPhone } = await import("./jobs.service.ts");
  saveJobs([plain("flaky", { schedule: "every 5m" })]);
  let fails = 0, told = 0, phone = 0, last = { times: 0, bad: 0 };
  const t0 = new Date(2026, 11, 20, 8, 0, 0).getTime();
  for (let i = 0; i < 288; i++) {
    const at = new Date(t0 + i * 5 * 60_000);
    if (i % 2) { ranWell("flaky", at, {}); continue; }
    fails++;
    const r = ranBadly("flaky", at, true);
    if (r.tell) told++;
    if (r.phone) { phone++; toldOnPhone("flaky", at); }
    last = r;
  }
  assert.deepEqual({ fails, told, phone }, { fails: 144, told: 2, phone: 2 }, "the first, and one twenty hours on");
  assert.deepEqual([last.times, last.bad], [1, 144], "each is one failure in a row, and it knows how many there have been");
  // A day with nothing failing, and a run that ends well: it's over, and the next failure is the first again.
  ranWell("flaky", new Date(t0 + 3 * 24 * 3_600_000), {});
  assert.equal(loadJobs()[0].failing, undefined);
  assert.deepEqual([ranBadly("flaky", new Date(t0 + 3 * 24 * 3_600_000 + 60_000), true).bad], [1]);
  saveJobs([]);
});
