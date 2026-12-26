// scripts/forecast-backtest.ts, run as you'd run it from an outpost's folder: it prints the numbers,
// says nothing of what was asked, planned or said in the feed or in a conversation's turns, and leaves
// every file of the outpost as it found it, the plan boards, the feed and the turns it reads included. (The code it loads counts a camp's own clock,
// camp/ops/.kept-clock.json, from any process that loads it in a camp that keeps one: the script
// must not be one of those.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "..", "..");
const TSX = join(REPO, "node_modules", "tsx", "dist", "cli.mjs");
const outpost = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-forecast-backtest-")));
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-forecast-backtest-tmp-")));
after(() => { rmSync(outpost, { recursive: true, force: true }); rmSync(scratch, { recursive: true, force: true }); });

const T0 = Date.parse("2026-11-01T09:00:00.000Z");
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const line = (i: number, more: Record<string, unknown> = {}) => JSON.stringify({
  time: new Date(T0 + i * 3_600_000).toISOString(), kind: "quest", character: "Scout", task: "SECRET-TASK about the parser", result: "SECRET-RESULT",
  status: "done", model: "claude-opus-5-5", turns: 1, seconds: 60, usage, costUsd: 0.5, ...more,
});
mkdirSync(join(outpost, "camp", "ops"), { recursive: true });
writeFileSync(join(outpost, "camp", "quest-log.jsonl"), [
  ...Array.from({ length: 6 }, (_, i) => line(i)),
  ...Array.from({ length: 6 }, (_, i) => line(6 + i, { character: "Navigator" })),                          // the Scout, under another pack
  ...Array.from({ length: 9 }, (_, i) => line(12 + i, { character: "Bard", run: `e${i}:q1:bard:1` })),       // someone you added, by handle
  line(21, { character: "Bard" }),                                                                          // …and by name alone, on a line with no handle
  line(22, { character: "Stranger" }),
].join("\n") + "\n");
writeFileSync(join(outpost, "camp", "ops", ".kept-clock.json"), JSON.stringify({ up: 1000, at: 1_700_000_000_000, seen: {} }));
// Plan boards left by runs that broke off, beside the log as an outpost keeps them: one in a
// conversation's main file, one moved aside under its run, one that can't be read, and a file that isn't a board.
const runs = join(outpost, "camp", "runs"), elsewhere = join(outpost, "boards-elsewhere");
mkdirSync(runs); mkdirSync(elsewhere);
const board = (run: string, steps: { n: number; text: string }[], done: { n: number; who: string }[]) => JSON.stringify({ v: 1, run, savedAt: 1, steps, done: done.map((d) => ({ ...d, report: "SECRET-REPORT" })) });
writeFileSync(join(runs, "c1_plan-board.json"), board("e1", [
  { n: 1, text: "Navigator maps the SECRET-PLAN parser" }, { n: 2, text: "Bard sings of it" }, { n: 3, text: "For the Scribe to tidy: Bard writes the SECRET-PLAN verses" },
], [{ n: 1, who: "Navigator" }, { n: 2, who: "Bard" }, { n: 3, who: "Bard" }]));
writeFileSync(join(runs, "c2_plan-board_e5.json"), board("e5", [{ n: 1, text: "Scout looks at the SECRET-PLAN" }], []));
writeFileSync(join(runs, "c3_plan-board.json"), "{ not a board");
writeFileSync(join(runs, "c1_scout.json"), JSON.stringify({ v: 1, run: "e1", steps: [{ n: 1, text: "Scout: a transcript, not a board" }], done: [{ n: 1, who: "Scribe", report: "r" }] }));
writeFileSync(join(elsewhere, "c9_plan-board.json"), board("e9", [{ n: 1, text: "Scribe writes" }], [{ n: 1, who: "Scout" }]));
// The feed beside the log, as an outpost keeps it: a run's plan and who was sent for each step,
// among lines of what was asked and said, and one cut short. (That run's quests aren't on the log.)
const event = (body: Record<string, unknown>, i: number) => JSON.stringify({ ...body, time: new Date(T0 + i * 1000).toISOString(), seq: i + 1 });
const feedOf = (...events: Record<string, unknown>[]) => events.map(event).join("\n") + '\n{"type":"dispatch","who":"Scribe","step":1,"expeditionId":"f1","brief":"SECRET-FEED cut sho';
writeFileSync(join(outpost, "camp", "feed.jsonl"), feedOf(
  { type: "expedition_start", id: "f1", task: "SECRET-FEED task about the parser", source: "user" },
  { type: "plan", steps: [{ n: 1, text: "Navigator maps the SECRET-FEED parser" }, { n: 2, text: "For the Scribe to tidy: Bard writes the SECRET-FEED verses", after: [1] }], expeditionId: "f1" },
  { type: "dispatch", who: "Scout", emoji: "x", questId: "q1", brief: "SECRET-FEED brief", step: 1, expeditionId: "f1" },
  { type: "text", who: "Scout", emoji: "x", depth: 1, questId: "q1", text: "SECRET-FEED words about the parser", expeditionId: "f1" },
  { type: "dispatch", who: "Bard", emoji: "x", questId: "q2", brief: "SECRET-FEED brief", step: 2, expeditionId: "f1" },
));
writeFileSync(join(elsewhere, "other-feed.jsonl"), feedOf(
  { type: "plan", steps: [{ n: 1, text: "Scribe writes the SECRET-FEED verses" }, { n: 2, text: "Scout looks" }], expeditionId: "f2" },
  { type: "dispatch", who: "Scout", emoji: "x", questId: "q1", brief: "SECRET-FEED brief", step: 1, expeditionId: "f2" },
));
writeFileSync(join(elsewhere, "quest-log.jsonl"), readFileSync(join(outpost, "camp", "quest-log.jsonl"), "utf8")); // a log with no feed and no runs beside it

// A second log with the conversations' turns beside it, as an outpost keeps them (a line as a turn
// starts and another as it ends): the Artificer's history, then a run a ticket's Start step began,
// which opened its conversation, and a later turn of the same conversation.
const ticketed = join(outpost, "ticketed");
mkdirSync(ticketed);
const built = (i: number, more: Record<string, unknown> = {}) => line(i, { character: "Artificer", ...more });
writeFileSync(join(ticketed, "quest-log.jsonl"), [
  ...Array.from({ length: 8 }, (_, i) => built(i)),
  built(8, { expedition: "t1", quest: "q1", run: "t1:q1:artificer:1" }),
  built(9, { expedition: "t2", quest: "q1", run: "t2:q1:artificer:1", seconds: 600 }),
].join("\n") + "\n");
const BRIEF = "@artificer Work on OP-3: SECRET-THREAD title\n\nThe ticket is attached: read it first.\n\nSECRET-THREAD criteria";
const turn = (expedition: string, task: string, status: string) => JSON.stringify({ thread: "c1", expedition, agent: "artificer", task, reply: "SECRET-THREAD reply", status, time: new Date(T0).toISOString() });
writeFileSync(join(ticketed, "threads.jsonl"), [turn("t1", BRIEF, "running"), turn("t1", BRIEF, "done"), turn("t2", "SECRET-THREAD follow-up", "done"), '{"thread":"c1","expedition":"t3","task":"SECRET-THREAD cut sho'].join("\n"));
writeFileSync(join(elsewhere, "other-threads.jsonl"), turn("t2", BRIEF, "done") + "\n");

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const state = () => files(outpost).sort().map((f) => [f.slice(outpost.length), readFileSync(f, "utf8"), statSync(f).mtimeMs]);
const run = (...args: string[]) => spawnSync(process.execPath, [TSX, join(REPO, "scripts", "forecast-backtest.ts"), ...args], { cwd: outpost, encoding: "utf8", timeout: 60_000, env: { ...process.env, TMPDIR: scratch } });

test("it prints the numbers for a log, by crew member, and none of the log's text", () => {
  const before = state();
  const ran = run("camp/quest-log.jsonl");
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /23 lines, 23 quest lines, 22 quests counted/);
  assert.match(ran.stdout, /9 by the handle in the run id, 13 by the name on the line, 1 nobody's\. 1 crew member went by more than one name\./);
  assert.match(ran.stdout, /@scout: 12 quests\n\s+time\s+4 forecast\s+100% inside/, "the Scout's two names are one history");
  assert.match(ran.stdout, /@bard: 10 quests\n\s+time\s+2 forecast/, "and a name the log itself ties to a handle is that handle's");
  assert.match(ran.stdout, /All quests:\n  time [^\n]*\n  cost at API prices /, "the time first, and the cost said to be at API prices");
  assert.match(ran.stdout, /Saved plan boards: 2 read/, "the boards beside the log, whichever file each is in");
  assert.match(ran.stdout, /Who a step is for: 3 of 3 steps that came back are right by the step's words \(2 by the first named, the rule before\); 0 name nobody\./, "by the names of any theme pack, and of someone you added");
  assert.match(ran.stdout, /The feed's plans: 1 expedition with a plan of two or more steps/, "the feed beside the log");
  assert.match(ran.stdout, /by the step's words: 2 of 2 \(100%; [^\n]*\n\s+by the first named, the rule before: 1 of 2 /, "who was sent, by the name of the day, beside who the step's words say");
  assert.match(ran.stdout, /0 plans that went as written\. Left out: 1 with no quest on the log, /);
  assert.equal(/SECRET|parser|verses|Stranger|cut sho/.test(ran.stdout + ran.stderr), false);
  assert.deepEqual(state(), before, "nothing in the outpost was written, its clock, its plan boards and its feed included");
  assert.deepEqual(readdirSync(scratch).filter((name) => name.startsWith("forecast-backtest-")), [], "and the folder it ran in is gone");
});

test("the numbers as JSON, and what a change to the rule would do", () => {
  const before = state();
  const ran = run("camp/quest-log.jsonl", "--json", "--min", "4", "--range", "0.8");
  assert.equal(ran.status, 0, ran.stderr);
  const r = JSON.parse(ran.stdout);
  assert.deepEqual(r.tuning, { min: 4, last: 50, range: 0.8, history: "all" });
  assert.deepEqual([r.quests, r.short, r.time.n, r.time.inside], [22, 8, 14, 1]);
  assert.deepEqual([r.boards.read, r.boards.steps, r.boards.right], [2, 3, 3]);
  assert.deepEqual([r.feed.read, r.feed.steps, r.feed.who.right, r.feed.firstNamed.right, r.feed.left.noLog, r.feed.time.n], [1, 2, 2, 1, 1, 0]);
  assert.equal(/SECRET|parser/.test(ran.stdout), false);
  const others = JSON.parse(run("camp/quest-log.jsonl", "--json", "--history", "together", "--boards", "boards-elsewhere").stdout);
  assert.deepEqual([others.tuning.history, others.time.n, others.short], ["together", 0, 22], "only quests that went with others as history: this log has none");
  assert.deepEqual([others.boards.read, others.boards.steps, others.boards.right], [1, 1, 0], "and the boards of a folder you name");
  assert.deepEqual([others.feed.read, others.feed.steps, others.feed.who.right], [1, 2, 2], "with the feed beside the log still");
  const fed = JSON.parse(run("camp/quest-log.jsonl", "--json", "--feed", "boards-elsewhere/other-feed.jsonl").stdout);
  assert.deepEqual([fed.feed.read, fed.feed.steps, fed.feed.who.right], [1, 1, 0], "and the feed you name");
  const bare = run("boards-elsewhere/quest-log.jsonl");
  assert.match(bare.stdout, /Saved plan boards: 0 read[^]*The feed's plans: none read\./, "a log with neither beside it is scored on its own");
  assert.deepEqual(state(), before);
});

test("a ticket's Start step: the Engineer's first quest of each run, and apart for the runs a ticket began, with none of a turn's words", () => {
  const before = state();
  const ran = run("ticketed/quest-log.jsonl");
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /A ticket's Start step: @artificer's usual quest as it stood when each expedition began/);
  assert.match(ran.stdout, /2 expeditions with a quest of theirs[^\n]*; 0 had too little history when they began\./);
  assert.match(ran.stdout, /time, first\s+2 forecast\s+50% inside/);
  assert.match(ran.stdout, /By how each began, where a conversation's turns say \(2 of the 2\):\n\s+…from a ticket\s+1 forecast\s+100% inside[^\n]*\n\s+…opening a chat\s+1 forecast\s+100% inside/, "a turn is on file twice, and its first line is its start");
  const r = JSON.parse(run("ticketed/quest-log.jsonl", "--json").stdout);
  assert.deepEqual([r.starts.who, r.starts.expeditions, r.starts.marked, r.starts.first.n, r.starts.direct.n, r.starts.led.n, r.starts.tickets.n, r.starts.opening.n], ["artificer", 2, 2, 2, 2, 0, 1, 1]);
  const named = JSON.parse(run("ticketed/quest-log.jsonl", "--json", "--threads", "boards-elsewhere/other-threads.jsonl").stdout);
  assert.deepEqual([named.starts.marked, named.starts.tickets.n, named.starts.tickets.inside], [1, 1, 0], "and the turns of a file you name");
  assert.match(run("camp/quest-log.jsonl").stdout, /0 expeditions with a quest of theirs[^]*no conversation's turns were read\./, "a log with no turns beside it");
  assert.equal(/SECRET|title|criteria|follow-up|cut sho/.test(ran.stdout + ran.stderr + JSON.stringify(r)), false);
  assert.deepEqual(state(), before, "and the turns are left as they were found");
});

test("no log, or a number that isn't one, is said plainly", () => {
  const none = run();
  assert.equal(none.status, 1);
  assert.match(none.stderr, /Which quest log\?/);
  const missing = run("camp/no-such-log.jsonl");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /No quest log at /);
  const bad = run("camp/quest-log.jsonl", "--min", "lots");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--min takes a number/);
  const sideways = run("camp/quest-log.jsonl", "--history", "sideways");
  assert.equal(sideways.status, 1);
  assert.match(sideways.stderr, /--history takes all or together/);
  const nowhere = run("camp/quest-log.jsonl", "--boards", "camp/no-such-folder");
  assert.equal(nowhere.status, 1);
  assert.match(nowhere.stderr, /No folder of plan boards at /);
  const unfed = run("camp/quest-log.jsonl", "--feed", "camp/no-such-feed.jsonl");
  assert.equal(unfed.status, 1);
  assert.match(unfed.stderr, /No feed at /);
  const unturned = run("camp/quest-log.jsonl", "--threads", "camp/no-such-threads.jsonl");
  assert.equal(unturned.status, 1);
  assert.match(unturned.stderr, /No conversations' turns at /);
});
