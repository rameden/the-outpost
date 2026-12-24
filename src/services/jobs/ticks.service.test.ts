// The night part of the clock: a night shift that couldn't finish says so on the page, and after its
// last try for the night in the inbox too, not only in errors.jsonl.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ticks");
const T = await import("./ticks.service.ts");
const N = await import("./nightshift.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { INBOX_PATH, cutOffHere } = await import("./scheduler.service.ts");
const { parallelLimit, setDrive, setParallelLimit, setUploadKeepDays } = await import("../outposts/settings.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

test("a file one part of the clock can't read doesn't stop the parts after it", () => {
  writeFileSync("camp/tickets.json", "[]");
  chmodSync("camp/tickets.json", 0o000);
  setDrive({ debrief: true });
  try { T.unaskedTick(); } finally { chmodSync("camp/tickets.json", 0o600); setDrive({ debrief: false }); }
  assert.match(readFileSync("camp/errors.jsonl", "utf8"), /tickets\.json couldn't be read/, "the debriefs said why they didn't go");
  assert.ok(existsSync("camp/skill-usage.json"), "the skills curator, which comes after them, still had its look");
});

test("a night shift that couldn't finish says so on the page, and in the inbox once it stops trying", async () => {
  setDrive({ night: true, nightFrom: "00:00", nightTo: "23:59" });   // whatever the time the test runs at, it's tonight
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push(e.text); });
  mkdirSync(N.NIGHT_DIR, { recursive: true });
  chmodSync(N.NIGHT_DIR, 0o555);                         // the record can't be written
  try {
    for (let i = 1; i <= N.NIGHT_TRIES; i++) await N.runNight({ report: async () => [], paused: null, engine: false }).catch(T.nightFailed);
  } finally { off(); chmodSync(N.NIGHT_DIR, 0o755); }
  assert.equal(notices.length, N.NIGHT_TRIES);
  assert.ok(notices.every((t) => t.startsWith("The night shift couldn't finish")));
  assert.match(notices.at(-1)!, /waits for the next night/);
  assert.ok(existsSync(INBOX_PATH) && /## Night shift didn't finish/.test(readFileSync(INBOX_PATH, "utf8")), "the last one is in the inbox");
});

test("a clean-up that can't tell what's safe to delete says so in the feed once, with the file and why, and again only when it's news", async () => {
  const { saveUpload } = await import("../run/attachments.service.ts");
  const batch = "2026-01-01-abcdef", then = new Date(Date.now() - 400 * 86_400_000);
  const { path } = saveUpload({ name: "a.png", data: "eA==", batch });
  utimesSync(path, then, then); utimesSync(`camp/uploads/${batch}`, then, then);
  setUploadKeepDays(30);
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice" && e.who === "Housekeeping") notices.push(e.text); });
  const archive = "camp/archive/feed/2026.jsonl.gz";
  mkdirSync("camp/archive/feed", { recursive: true });
  const twice = async () => { for (let i = 0; i < 2; i++) { await T.tidyUploads(); await T.tidyOldReports(); } return notices.splice(0); };
  try {
    writeFileSync(archive, "half");
    const said = await twice();
    assert.equal(said.length, 2, "once for the uploads and once for the reports");
    assert.match(said[0], /^Unused uploads weren't all cleared\. .*camp\/archive\/feed\/2026\.jsonl\.gz can't be read right: /);
    assert.match(said[1], /^Couldn't work out which bug reports are still referred to.*camp\/archive\/feed\/2026\.jsonl\.gz can't be read right: /);
    assert.ok(existsSync(path));
    rmSync(archive);
    utimesSync(path, new Date(), new Date()); // (kept for another day, to be asked about again)
    assert.deepEqual(await twice(), [], "put right: nothing to say");
    utimesSync(path, then, then); utimesSync(`camp/uploads/${batch}`, then, then);
    writeFileSync(archive, "half");
    assert.equal((await twice()).length, 2, "and the same trouble again is news");
  } finally { off(); rmSync(archive, { force: true }); setUploadKeepDays(null); }
});

// ---------- Unasked work that keeps failing ----------
// A minute by the wall clock is what the timer goes by, so these move Date on between ticks; the
// waits go by a clock of their own (T.unaskedWaits.clock), which stands still unless a test moves it.

const { startFakeApi } = await import("../../../tests/helpers/fake-api.ts");
const { addProject, moveConversation } = await import("../projects/conversations.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { RULES_REPORTS, readRetro, weekOf, writeRulesReport } = await import("../reports/reports.service.ts");
const { BRIEFS_DIR } = await import("../reports/brief.service.ts");
const { RULES_PATH } = await import("../../stores/rules.store.ts");
const { createTicket } = await import("../projects/tickets.service.ts");
const { pause, resume } = await import("../../stores/pause.store.ts");
const { noteRateLimit, pausedUntil, resetLimitsForTests } = await import("../../stores/limits.store.ts");
const { date } = await import("../../shared/dates.ts");
let whenAsked = () => {};
const api = await startFakeApi((body) => { whenAsked(); return { text: "Nothing worth keeping.", whole: !body.stream }; });
process.env.ANTHROPIC_BASE_URL = api.url;
after(() => api.close());

const MIN = 60_000, HOUR = 60 * MIN;
const errorsOf = (what: string) => readFileSync("camp/errors.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.what === what);
const settled = async () => { for (let i = 0, n = -1; i < 40; i++) { if (n === api.seen.length && i > 6) return; n = api.seen.length; await new Promise((ok) => setTimeout(ok, 15)); } };

// These shut a folder to make a write fail, which doesn't keep root out.
const asRoot = process.getuid?.() === 0 ? "permissions don't keep this user out" : false;
const friday = new Date(2026, 11, 18, 16, 0).getTime();
const projects = ["Alder", "Birch"].map((name) => addProject({ name }).id);
const work = (thread: string, project: string, more = {}) => {
  recordTurn({ thread, expedition: thread, agent: "quartermaster", direct: false, task: "Please look at this part", reply: "Done.", status: "done", ...more });
  moveConversation(thread, project);
};

test("a retro, a debrief, a brief or a rules report that can't be written waits longer each time, and isn't paid for again every minute", { skip: asRoot }, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: friday - HOUR });
  let clock = 0;
  T.unaskedWaits.clock = () => clock;
  for (const id of projects) for (let n = 0; n < 3; n++) work(`${id}-${n}`, id);
  const ticket = createTicket({ title: "Mend the gate", status: "done", project: projects[1] });
  work("gate", projects[1], { ticket: ticket.key });
  writeFileSync(RULES_PATH, JSON.stringify({ version: 1, archive: [], tombstones: [], rules: [{ id: "r1", place: "camp", text: "Say which file.", evidence: [], added: "2026-11-02", approvedBy: "you", history: [{ time: "2026-11-02T10:00:00.000Z", change: "added" }] }] }));
  writeRulesReport(weekOf(new Date(friday - 7 * 24 * HOUR))); // last week's is due as well until it's there
  // One project's retros can't be written, nor can the debriefs, the briefs or the rules reports.
  const retros = `camp/projects/${projects[0]}/retro`;
  const shut = [retros, "camp/debriefs", BRIEFS_DIR, RULES_REPORTS];
  for (const d of shut) { mkdirSync(d, { recursive: true }); chmodSync(d, 0o555); }
  t.after(() => { for (const d of shut) chmodSync(d, 0o755); setDrive({ retro: false, brief: false, debrief: false }); });

  setDrive({ retro: true, brief: true, briefAt: "08:00", debrief: true });
  let at = friday;
  const tick = async () => { t.mock.timers.setTime(at += 2 * MIN); T.unaskedTick(); await settled(); };
  const told = () => ["retro", `debrief ${ticket.key}`, "morning brief", "rules report"].map((what) => errorsOf(what).length);
  await tick();
  const first = api.seen.length;
  assert.ok(readRetro(projects[1], weekOf(new Date(friday))), "the project whose folder can be written has its retro");
  assert.deepEqual(told(), [1, 1, 1, 1]);
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(api.seen.length, first, "nothing more was paid for in the minutes after");
  assert.deepEqual(told(), [1, 1, 1, 1]);

  clock += HOUR;
  await tick(); await tick();
  assert.deepEqual(told(), [2, 2, 2, 2], "tried once more after an hour");
  const second = api.seen.length;
  assert.ok(second > first && second < 2 * first, "and only what failed");
  clock += HOUR;
  await tick();
  assert.deepEqual(told(), [2, 2, 2, 2], "then not for two");
  assert.equal(api.seen.length, second);

  // Put right: the next try does it, and nothing is held against it after that.
  for (const d of shut) chmodSync(d, 0o755);
  clock += HOUR;
  await tick();
  assert.deepEqual(told(), [2, 2, 2, 2]);
  assert.ok(readRetro(projects[0], weekOf(new Date(friday))));
  assert.equal(T.unaskedWaits.waiting(`retro:${projects[0]}:${weekOf(new Date(friday))}`), 0);
});

test("everything paused while one retro is written: the next isn't started", async (t) => {
  const later = friday + 7 * 24 * HOUR;
  t.mock.timers.enable({ apis: ["Date"], now: later - HOUR });
  for (const id of projects) for (let n = 0; n < 3; n++) work(`${id}-later-${n}`, id);
  const before = api.seen.length;
  whenAsked = () => pause();
  t.after(() => { whenAsked = () => {}; resume(); setDrive({ retro: false }); });
  setDrive({ retro: true, brief: false, debrief: false });
  t.mock.timers.setTime(later);
  T.unaskedTick(); await settled();
  const written = () => projects.filter((id) => readRetro(id, weekOf(new Date(later)))).length;
  assert.equal(written(), 1);
  whenAsked = () => {}; resume();
  T.unaskedTick(); await settled();
  assert.equal(written(), 2, "and it goes on once you resume");
  assert.ok(api.seen.length > before);
});

test("one brief that fails after many ticks is one failure, and during a usage limit it waits like at any other time", { skip: asRoot }, async (t) => {
  const day = friday + 14 * 24 * HOUR;
  t.mock.timers.enable({ apis: ["Date"], now: day });
  let clock = 0;
  T.unaskedWaits.clock = () => clock;
  const shut = [BRIEFS_DIR, RULES_REPORTS];
  for (const d of shut) { mkdirSync(d, { recursive: true }); chmodSync(d, 0o555); }
  const { CAMP_RUNTIME } = process.env;
  t.after(() => {
    for (const d of shut) chmodSync(d, 0o755);
    if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME;
    setDrive({ brief: false }); resetLimitsForTests();
  });
  setDrive({ brief: true, briefAt: "08:00", retro: false, debrief: false });
  const told = () => ["morning brief", "rules report"].map((what) => errorsOf(what).length);
  const before = told(), more = () => told().map((n, i) => n - before[i]);
  for (let i = 0; i < 5; i++) T.unaskedTick(); // all before the first brief has had a chance to end
  await settled();
  assert.deepEqual(more(), [1, 1]);
  assert.equal(T.unaskedWaits.waiting(`brief:${date(new Date())}`), HOUR);

  clock += HOUR;
  process.env.CAMP_RUNTIME = "claude-code"; // the only one with a plan to use up
  noteRateLimit({ status: "rejected", rateLimitType: "five_hour", resetsAt: day + 3 * HOUR });
  assert.ok(pausedUntil(), "the plan is used up");
  // (The date moves on by more than a minute each time, or errors.jsonl would fold the repeats into one line.)
  for (let i = 1; i <= 4; i++) { t.mock.timers.setTime(day + i * 2 * MIN); T.unaskedTick(); await settled(); clock += 2 * MIN; }
  assert.deepEqual(more(), [2, 2], "tried once while it's used up, not every minute");
});

test("a weekly limit on the one model small jobs go to holds the retros and debriefs, and they go at the reset with no wait on top", async (t) => {
  const week = friday + 21 * 24 * HOUR;
  t.mock.timers.enable({ apis: ["Date"], now: week - HOUR });
  for (const id of projects) for (let n = 0; n < 3; n++) work(`${id}-held-${n}`, id);
  const ticket = createTicket({ title: "Oil the hinge", status: "done", project: projects[0] });
  work("hinge", projects[0], { ticket: ticket.key });
  const { CAMP_RUNTIME } = process.env;
  t.after(() => {
    if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME;
    resetLimitsForTests(); setDrive({ retro: false, debrief: false });
  });
  setDrive({ retro: true, brief: false, debrief: true });
  process.env.CAMP_RUNTIME = "claude-code"; // the only one with a plan to use up
  noteRateLimit({ status: "rejected", rateLimitType: "model:Haiku 5.5", resetsAt: (week + 2 * HOUR) / 1000 });
  assert.equal(pausedUntil(), null, "the plan as a whole has room");
  const before = api.seen.length, failed = readFileSync("camp/errors.jsonl", "utf8").length;
  const held = () => projects.filter((id) => readRetro(id, weekOf(new Date(week)))).length;
  for (let i = 0; i < 3; i++) { t.mock.timers.setTime(week + i * 2 * MIN); T.unaskedTick(); await settled(); }
  assert.equal(held(), 0);
  assert.equal(api.seen.length, before, "nothing was asked");
  assert.equal(readFileSync("camp/errors.jsonl", "utf8").length, failed, "and nothing failed");
  for (const id of projects) assert.equal(T.unaskedWaits.waiting(`retro:${id}:${weekOf(new Date(week))}`), 0);
  process.env.CAMP_RUNTIME = "api";
  t.mock.timers.setTime(week + 3 * HOUR);
  T.unaskedTick(); await settled();
  assert.equal(held(), 2);
});

test("a provider that's out of money holds the debriefs for hours and says so once, not every hour for days", async (t) => {
  const { connectProvider, disconnectProvider } = await import("../../providers/providers.provider.ts");
  const { setSmallModel } = await import("../outposts/settings.service.ts");
  const { listenLocally } = await import("../../../tests/helpers/stand-in.ts");
  const start = friday + 28 * 24 * HOUR;
  let at = start, broke = true, asked = 0;
  t.mock.timers.enable({ apis: ["Date"], now: start - HOUR });
  T.unaskedWaits.clock = () => at;
  const openai = http.createServer((req, res) => {
    if (req.url!.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }); return void res.end(JSON.stringify({ data: [{ id: "gpt-6-luna" }] })); }
    asked++;
    if (broke) { res.writeHead(429, { "content-type": "application/json" }); return void res.end(JSON.stringify({ error: { message: "Your project has reached its configured enforced spend limit.", type: "insufficient_quota", code: "project_spend_limit_exceeded" } })); }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end([{ choices: [{ delta: { content: "Nothing worth keeping." } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n");
  });
  process.env.PROVIDER_BASE_URL_OPENAI = await listenLocally(openai);
  t.after(() => { setDrive({ debrief: false }); setSmallModel(null); disconnectProvider("openai"); delete process.env.PROVIDER_BASE_URL_OPENAI; openai.closeAllConnections(); openai.close(); });
  await connectProvider("openai", "good-key-123456");
  setSmallModel("openai:gpt-6-luna");
  setDrive({ retro: false, brief: false, debrief: true });
  const tickets = ["Hang the bell", "Chop the wood", "Fill the lamps"].map((title, i) => {
    const { key } = createTicket({ title, status: "done", project: projects[0] });
    work(`broke-${i}`, projects[0], { ticket: key });
    return key;
  });
  const told = () => tickets.reduce((n, key) => n + errorsOf(`debrief ${key}`).length, 0);
  const tickAt = async (hours: number) => { at = start + hours * HOUR; t.mock.timers.setTime(at); T.unaskedTick(); for (let i = 0; i < 12; i++) await new Promise((ok) => setTimeout(ok, 10)); };

  for (const h of [0, 0.1, 1.1, 2.2, 3.3, 4.4, 5.5]) await tickAt(h);
  assert.deepEqual([asked, told()], [1, 1], "the first debrief was asked for, and the others didn't go to be told the same");
  // Days of it: asked again a few times a day, and there's nothing new to say.
  for (let h = 7; h <= 48; h++) await tickAt(h);
  assert.ok(asked >= 4 && asked <= 9, `${asked} asks in two days`);
  assert.equal(told(), 1, "still the one error");
  // The limit is lifted: they're all debriefed at the next try, with no wait of their own on top.
  broke = false;
  await tickAt(55); await tickAt(55.1);
  for (const key of tickets) assert.ok(existsSync(`camp/debriefs/${key}.json`), `${key} is debriefed`);
  assert.equal(told(), 1);
});

// ---------- A job that's due and isn't started says why, once (U16) ----------
const { loadJobs, saveJobs } = await import("./jobs.service.ts");
const { SCHEDULER_LOCK, releaseScheduler } = await import("./scheduler.service.ts");
const { markCampClosing } = await import("../run/oplog.service.ts");
const { enqueue, queuedWork, stopWork } = await import("../run/queue.service.ts");
const { processStart } = await import("../../utils/procstart.ts");
const dueJob = (name: string) => ({ name, schedule: "every 1h", task: "Read it.", created: "2026-01-01T00:00:00.000Z", enabled: true, lastRun: "2026-03-01T09:00:00.000Z" });
// What the feed gets while `fn` runs: a job's own lines (how a run ended, or a notice under its name), and the other notices.
function fedBy(fn: () => void): { jobs: { name: string; outcome: string; text: string }[]; notices: string[] } {
  const jobs: { name: string; outcome: string; text: string }[] = [], notices: string[] = [];
  const names = () => loadJobs().map((j) => j.name);
  const off = onEvent((e) => {
    if (e.type === "job" && e.outcome !== "running") jobs.push({ name: e.name, outcome: e.outcome, text: e.text ?? "" });
    if (e.type === "notice" && names().includes(e.who)) jobs.push({ name: e.who, outcome: "notice", text: e.text });
    else if (e.type === "notice") notices.push(e.text);
  });
  try { fn(); } finally { off(); }
  return { jobs, notices };
}
const jobsOnly = () => { resume(); resetLimitsForTests(); setDrive({ night: false, brief: false, retro: false, debrief: false }); };

test("U16: a job that comes due while the outpost is closing says it wasn't started, once", () => {
  jobsOnly();
  saveJobs([dueJob("at-closing"), dueJob("cut-off")]);
  cutOffHere.add("cut-off"); // its run was under way when the close came, and has said it was cut off (runJob): it isn't one that "wasn't started"
  markCampClosing(true);
  try {
    const fed = fedBy(() => { for (let i = 0; i < 4; i++) T.jobTick(); });
    assert.deepEqual(fed.jobs.map((j) => [j.name, j.outcome]), [["at-closing", "notice"]], "one line for four ticks");
    assert.match(fed.jobs[0].text, /^Scheduled job "at-closing" came due while the outpost was closing, so it wasn't started\. It's still due/);
    assert.equal(loadJobs()[0].lastRun, "2026-03-01T09:00:00.000Z", "its slot isn't used: it's still due at the next start");
  } finally { markCampClosing(false); saveJobs([]); cutOffHere.clear(); }
});

test("a job that reaches the front of the queue once its own model is at its weekly limit waits for the reset, instead of failing", async (t) => {
  jobsOnly();
  const limit = parallelLimit();
  const { CAMP_RUNTIME } = process.env;
  t.after(() => {
    if (CAMP_RUNTIME === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = CAMP_RUNTIME;
    for (const w of [...queuedWork()]) stopWork(w.id);
    setParallelLimit(limit); resetLimitsForTests(); saveJobs([]); releaseScheduler();
  });
  process.env.CAMP_RUNTIME = "claude-code";
  setParallelLimit(1);
  let done = () => {};
  enqueue({ label: "ahead", run: () => new Promise<void>((ok) => { done = ok; }) });
  saveJobs([{ ...dueJob("on-opus"), model: "claude-opus-5-5" }]);
  const waiting = () => queuedWork().map((w) => w.label);
  T.jobTick();
  assert.deepEqual(waiting(), ["job:on-opus"], "handed out while its model had room");
  const notices: string[] = [];
  const off = onEvent((e) => { if (e.type === "notice" && e.who === "Queue") notices.push(e.text); });
  noteRateLimit({ status: "rejected", rateLimitType: "seven_day_opus", resetsAt: Math.floor(Date.now() / 1000) + 24 * 3600 });
  done();
  await new Promise((ok) => setImmediate(() => setImmediate(ok)));
  off();
  assert.deepEqual(waiting(), ["job:on-opus"], "its turn has come, and it's waiting");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /weekly Opus limit/);
});

test("U16: while another process holds the scheduler's lock, the feed says who runs the jobs, once per holder", () => {
  jobsOnly();
  releaseScheduler();
  saveJobs([dueJob("elsewhere")]);
  // The process that started this one is alive, and isn't this one: a watcher, as far as the lock says.
  writeFileSync(SCHEDULER_LOCK, JSON.stringify({ pid: process.ppid, owner: "watch", since: "2026-12-10T09:00:00.000Z", started: processStart(process.ppid) }) + "\n");
  try {
    const fed = fedBy(() => { for (let i = 0; i < 4; i++) T.jobTick(); });
    assert.equal(fed.notices.length, 1, fed.notices.join("\n"));
    assert.match(fed.notices[0], new RegExp(`^Scheduled jobs are being run by a watcher \\(pid ${process.ppid}, since 12/10/2026, .*not from here`));
    assert.deepEqual(fed.jobs, [], "nothing is started here");
  } finally { rmSync(SCHEDULER_LOCK, { force: true }); saveJobs([]); }
});

test("U16: a job that comes due again while its last run is still going says so once for that run", async () => {
  jobsOnly();
  saveJobs([dueJob("slow")]);
  let end = () => {};
  const going = new Promise<void>((ok) => { end = ok; });
  enqueue({ label: "job:slow", run: () => going }); // its last run, still going
  try {
    const fed = fedBy(() => { for (let i = 0; i < 4; i++) T.jobTick(); });
    assert.deepEqual(fed.jobs.map((j) => [j.name, j.outcome]), [["slow", "notice"]], "one line for four ticks");
    assert.equal(fed.jobs[0].text, 'Scheduled job "slow" came due again before its last run had ended. It runs once more when that has.');
    assert.equal(loadJobs()[0].lastRun, "2026-03-01T09:00:00.000Z", "the slot is still to be run");
    // A job that always outlasts its interval: its next run is still going at the slot after, and that isn't a line a run.
    end(); await going; await new Promise((ok) => setImmediate(ok));
    let endNext = () => {};
    const next = new Promise<void>((ok) => { endNext = ok; });
    enqueue({ label: "job:slow", run: () => next });
    try { assert.deepEqual(fedBy(() => { for (let i = 0; i < 4; i++) T.jobTick(); }).jobs, [], "said once today already"); }
    finally { endNext(); await next; await new Promise((ok) => setImmediate(ok)); }
  } finally { saveJobs([]); end(); await going; await new Promise((ok) => setImmediate(ok)); releaseScheduler(); }
});

test("U16: one that comes due again while its run is still waiting its turn says that, and not again when the run starts", async () => {
  jobsOnly();
  saveJobs([dueJob("queued")]);
  const { parallelLimit } = await import("../outposts/settings.service.ts");
  const ends: (() => void)[] = [], all: Promise<void>[] = [];
  const held = () => { const p = new Promise<void>((ok) => ends.push(ok)); all.push(p); return p; };
  for (let i = 0; i < parallelLimit(); i++) enqueue({ label: `busy-${i}`, run: held }); // everything that may run at once is running
  let started = false;
  enqueue({ label: "job:queued", run: () => { started = true; return held(); } });         // so its last run waits its turn
  try {
    assert.equal(started, false);
    const waiting = fedBy(() => { for (let i = 0; i < 3; i++) T.jobTick(); });
    assert.deepEqual(waiting.jobs.map((j) => j.text), ['Scheduled job "queued" came due again while its last run was still waiting its turn. It runs once more when that one has ended.']);
    ends[0](); await all[0]; await new Promise((ok) => setImmediate(ok));                  // room is made, and it starts
    assert.equal(started, true);
    assert.deepEqual(fedBy(() => { for (let i = 0; i < 3; i++) T.jobTick(); }).jobs, [], "the same run: it was said already");
  } finally { saveJobs([]); for (const end of ends) end(); await Promise.all(all); await new Promise((ok) => setImmediate(ok)); releaseScheduler(); }
});

// ---------- A night that never started (N-1125-a) ----------
test("N-1125-a: a night whose hours passed with the shift on and nothing started leaves a line, once", (t) => {
  jobsOnly();
  rmSync(N.NIGHT_DIR, { recursive: true, force: true });
  setDrive({ night: true, nightFrom: "01:00", nightTo: "05:00" });
  try {
    // Switched on the evening before; the outpost is next looked at the morning after, with no record of the night.
    t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 10, 12, 20, 0).getTime() });
    assert.deepEqual(fedBy(() => T.unaskedTick()).notices, [], "its hours haven't come yet");
    t.mock.timers.setTime(new Date(2026, 10, 13, 6, 30).getTime());
    const fed = fedBy(() => { T.unaskedTick(); T.unaskedTick(); T.unaskedTick(); });
    assert.deepEqual(fed.notices, ["The night shift didn't run on the night of 11/13/2026: the outpost wasn't running, or this machine was asleep, during its hours."]);
    assert.equal(N.nightPage().lastNight?.line, "Didn't run: the outpost wasn't running, or this machine was asleep, during its hours.");
    assert.deepEqual(N.nightPage().night?.notes, fed.notices, "and the morning's card has the same line");
  } finally { t.mock.timers.reset(); setDrive({ night: false }); rmSync(N.NIGHT_DIR, { recursive: true, force: true }); }
});

test("the minute's sweeps start even if the first word on what was left can't be said", async (t) => {
  const P = await import("../run/procs.service.ts");
  mkdirSync("camp", { recursive: true });
  writeFileSync(P.PROCS_FILE, JSON.stringify({ next: 9, procs: [{ id: "p7", command: "npm run dev", owner: { agent: "artificer" }, by: { pid: 2 ** 30, start: "never", run: "another life" } }] }));
  await P.sweepOrphans(100);
  const off = onEvent((e) => { if (e.type === "notice" && e.who === "Left running") throw new Error("the feed is gone"); });
  const every: unknown[] = [];
  t.mock.method(globalThis, "setInterval", (_: unknown, ms: number) => { every.push(ms); return { unref() {} }; });
  try { T.startLeftoverSweeps(); } finally { off(); t.mock.restoreAll(); }
  assert.deepEqual(every, [60_000]);
  assert.match(readFileSync("camp/errors.jsonl", "utf8"), /the feed is gone/);
  assert.ok(P.dismissLeft("p7"));
});

test("a process a killed outpost left that isn't known to have gone is said in the feed, once", async () => {
  const P = await import("../run/procs.service.ts");
  mkdirSync("camp", { recursive: true });
  // The outpost went down between putting it on record and starting it: there's no number to look for.
  writeFileSync(P.PROCS_FILE, JSON.stringify({ next: 9, procs: [{ id: "p8", command: "npm run dev\n# more", cwd: process.cwd(), owner: { agent: "artificer", expedition: "e1" }, scope: "expedition", startedAt: Date.now(), log: "", seen: Date.now(), by: { pid: 2 ** 30, start: "never", run: "another life" } }] }));
  await P.sweepOrphans(100);
  const notices: { who: string; text: string }[] = [];
  const off = onEvent((e) => { if (e.type === "notice") notices.push({ who: e.who, text: e.text }); });
  try { T.sayLeftBehind(); T.sayLeftBehind(); } finally { off(); }
  assert.deepEqual(notices.map((e) => e.who), ["Left running"], "once, however often it's looked at");
  assert.match(notices[0]!.text, /^npm run dev: .+ The Terminal pane lists it until it's gone or you take it off\.$/);
  assert.ok(P.dismissLeft("p8"));
});

test("what a nightly restart would cut off is seen: a run, a side question, a process the crew left going, a pause, and an ask just now", async () => {
  const Q = await import("../run/queue.service.ts"), P = await import("../run/procs.service.ts");
  const later = new Date(Date.now() + HOUR); // (past the half hour since anything here was asked for)
  Q.reopenQueueForTests();
  assert.equal(T.goingNow(later), null);
  const held = () => { let end = () => {}; const done = new Promise<void>((ok) => { end = ok; }); return { done, end }; };
  const run = held(), side = held();
  Q.enqueue({ label: "you", run: () => run.done });
  assert.equal(T.goingNow(later), "runs");
  run.end(); await settled();
  Q.startBeside(() => side.done);
  assert.equal(T.goingNow(later), "runs");
  side.end(); await settled();
  const started = await P.startProc({ command: "sleep 30", cwd: process.cwd(), owner: { agent: "artificer" } });
  assert.ok("proc" in started);
  assert.equal(T.goingNow(later), "commands");
  await P.stopProc(started.proc.id, "stopped", 100);
  pause("a test"); assert.equal(T.goingNow(later), "paused"); resume();
  assert.equal(T.goingNow(later), null);
  N.noteAsked(later.getTime() - MIN);
  assert.equal(T.goingNow(later), "asked");
});
