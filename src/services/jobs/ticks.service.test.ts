// The night part of the clock: a night shift that couldn't finish says so on the page, and after its
// last try for the night in the inbox too, not only in errors.jsonl.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("ticks");
const T = await import("./ticks.service.ts");
const N = await import("./nightshift.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { INBOX_PATH } = await import("./scheduler.service.ts");
const { setDrive } = await import("../outposts/settings.service.ts");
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
