// The weekly review: what it counts from the camp's records and in what order, what it says
// when there's nothing to say, what its file is called, and when it's written by itself.
//
// Every time here is made in local time (new Date(year, month, day…)), as the review reads
// them, so nothing depends on the time zone of the machine running the tests.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("weekly");
// The branches' worktrees are this machine's, kept beside its other outposts: a folder of the test's own stands in for that.
process.env.OUTPOSTS_DIR = join(process.cwd(), "outposts");

const { weeklyReview, renderWeeklyReview, writeWeeklyReview, weekReport, weekName, reviewPath, isoWeek, maybeWriteWeeklyReview, forgetWeeklyForTests, REVIEWS_DIR } =
  await import("./weekly.service.ts");
const { currentName } = await import("../crew/crew.service.ts");
const { dueJobs } = await import("../jobs/scheduler.service.ts");
const { pause, resume } = await import("../../stores/pause.store.ts");
// The scheduler brings the tools with it, and their prompt for approvals would keep the test from ending.
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

// The crew by whatever they're called today (a theme pack can rename them).
const QM = currentName("Quartermaster"), ARTIFICER = currentName("Artificer"), SCOUT = currentName("Scout");

// The week under review: Monday 16 to Sunday 22 November 2026, which is ISO week 47.
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 10, day, hour, minute);
const END = new Date(2026, 10, 23).getTime() - 1; // the last millisecond of that Sunday

const FILES = ["camp/quest-log.jsonl", "camp/feedback.jsonl", "camp/signals.jsonl", "camp/errors.jsonl", "camp/evals", "camp/archive", "camp/traces", "outposts", REVIEWS_DIR];
const emptyCamp = () => { for (const f of FILES) rmSync(f, { recursive: true, force: true }); forgetWeeklyForTests(); };
const jsonl = (path: string, lines: unknown[]) => writeFileSync(path, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");

type Line = { id?: string; kind?: string; who?: string; when: Date; cost: number; turns: number; seconds?: number; status?: string; task?: string; job?: string; commit?: string; runtime?: string };
const quest = (l: Line) => ({
  time: l.when.toISOString(), kind: l.kind ?? "expedition", character: l.who ?? "Quartermaster",
  ...(l.job ? { job: l.job } : {}), ...(l.id ? { expedition: l.id } : {}),
  task: l.task ?? `Task of ${l.id}`, result: "Done.", status: l.status ?? "done", model: "claude-test",
  turns: l.turns, seconds: l.seconds ?? 60, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: l.cost, ...(l.runtime ? { runtime: l.runtime } : {}), ...(l.commit ? { commit: l.commit } : {}),
});

const A = "aaaaaaaaaaaa", B = "bbbbbbbbbbbb";
const QUESTS: Line[] = [
  // Last week: not in the totals, but rated down this week.
  { id: "exp-old", when: at(10), cost: 9, turns: 99, task: "Speed up the nightly import", commit: A },
  // exp-a: the lead and one crew member, rated down with a note, and undone.
  { id: "exp-a", when: at(16, 10), cost: 1, turns: 10, seconds: 600, task: "Fix the login redirect", commit: A },
  { id: "exp-a", kind: "quest", who: "Artificer", when: at(16, 10, 1), cost: 2, turns: 30, seconds: 300, task: "Change the redirect in auth.ts", commit: A },
  // A line from before runs had ids: a run by itself.
  { kind: "quest", who: "Scribe", when: at(17, 9), cost: 0.05, turns: 1, task: "Tidy the notes" },
  // exp-b: a chat with one crew member (no lead line), steered twice and corrected.
  { id: "exp-b", kind: "quest", who: "Scout", when: at(17, 11), cost: 0.5, turns: 60, status: "out_of_turns", task: "Find where sessions are stored", commit: `${A}+d1d1d1` },
  // exp-c: the dearest, rated up.
  { id: "exp-c", when: at(18), cost: 5, turns: 20, task: "Write the release notes", commit: B },
  // The same job failing two nights running.
  { id: "exp-d", kind: "job", job: "digest", when: at(19, 3), cost: 0.1, turns: 5, status: "error", task: "Summarise yesterday's pull requests", commit: B },
  { id: "exp-e", kind: "job", job: "digest", when: at(20, 3), cost: 0.1, turns: 5, status: "error", task: "Summarise yesterday's pull requests", commit: B },
  // exp-f: on the subscription, no build on record, rated down without a note.
  { id: "exp-f", when: at(20, 15), cost: 0.2, turns: 3, task: "Rename the settings page", runtime: "claude-code" },
  // exp-g: stopped, and already captured as a case.
  { id: "exp-g", when: at(21, 16), cost: 4, turns: 50, status: "stopped", task: "Rework the scheduler lock", commit: B },
  // Started on Sunday night, ended after midnight: it belongs to next week.
  { id: "exp-late", when: at(22, 23, 50), cost: 7, turns: 70, seconds: 1200, task: "Late on Sunday", commit: B },
  { id: "exp-next", when: at(23, 10), cost: 8, turns: 80, task: "Next week's work", commit: B },
];
const feedback = (id: string, rating: "up" | "down", when: Date, note?: string) =>
  ({ time: when.toISOString(), expedition: id, thread: "t1", agent: "artificer", rating, ...(note ? { note } : {}), task: `Task of ${id} as rated` });
const signal = (kind: string, when: Date, id?: string, detail?: Record<string, unknown>, agent?: string) =>
  ({ time: when.toISOString(), kind, ...(id ? { expedition: id } : {}), ...(agent ? { agent } : {}), ...(detail ? { detail } : {}) });

function fixture() {
  emptyCamp();
  jsonl("camp/quest-log.jsonl", QUESTS.map(quest));
  jsonl("camp/feedback.jsonl", [
    feedback("exp-a", "up", at(16, 11)),                                   // changed your mind: the later one counts
    feedback("exp-a", "down", at(16, 12), "It changed the wrong file"),
    feedback("exp-c", "up", at(18, 13)),
    feedback("exp-f", "down", at(20, 16)),
    feedback("exp-old", "down", at(17, 8), "Too slow"),
  ]);
  jsonl("camp/signals.jsonl", [
    signal("stopped", at(10), "exp-old"),                                  // last week
    signal("undone", at(16, 13), "exp-a"),
    signal("followup", at(16, 14), "exp-a", { correction: false, text: "and the logout too" }),
    signal("steered", at(17, 11, 5), "exp-b"),
    signal("steered", at(17, 11, 9), "exp-b"),
    signal("followup", at(17, 12), "exp-b", { correction: true, text: "no, the other page" }),
    signal("steered", at(18, 12, 1), "exp-c"),
    signal("stopped", at(21, 16, 30), "exp-g"),
    signal("plan_edited", at(19)),                                         // names no run
    signal("sent_back", at(19, 9), "exp-ghost", { why: "check" }, "artificer"), // a run the log doesn't have
    signal("mystery", at(19, 10), "exp-a"),                                // a kind from some later version
    "{ torn",
    { kind: "stopped" },                                                   // no time: skipped
  ]);
  jsonl("camp/errors.jsonl", [
    { time: at(10).toISOString(), source: "server", message: "From last week" },
    { time: at(17, 1).toISOString(), source: "server", message: "ECONNRESET reading feed 1234", stack: "at x", commit: B },
    { time: at(17, 2).toISOString(), source: "server", message: "ECONNRESET reading feed 5678", repeats: 4, commit: B },
    { time: at(17, 11, 20).toISOString(), source: "run:scout", message: "Tool timed out after 3000 ms", commit: `${A}+d1d1d1`, expedition: "exp-b" },
    { time: at(17, 11, 40).toISOString(), source: "run:scout", message: "Tool timed out after 4500 ms", commit: `${A}+d1d1d1`, expedition: "exp-b" },
    { time: at(18, 9).toISOString(), source: "page:render", message: "Cannot read properties of undefined\n    at Feed" },
    { source: "server", message: "no time on this one" },
    "not json",
  ]);
  mkdirSync("camp/evals/case-1", { recursive: true });
  writeFileSync("camp/evals/case-1/case.json", JSON.stringify({ id: "case-1", expedition: "exp-g" }));
  mkdirSync("camp/evals/case-2", { recursive: true });
  writeFileSync("camp/evals/case-2/case.json", JSON.stringify({ id: "case-2", expedition: "exp-long-ago" }));
  mkdirSync("camp/evals/half-made", { recursive: true });                  // no case.json: not a case
  mkdirSync("camp/archive/signals", { recursive: true });
  writeFileSync("camp/archive/signals/older.jsonl.gz", Buffer.alloc(2048));
}

const ids = (list: { expedition?: string }[]) => list.map((x) => x.expedition);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("an empty camp gets a short, honest review, and no error", () => {
  emptyCamp();
  const r = weeklyReview(END);
  assert.equal(r.week, "2026-W47");
  assert.equal(r.wholeWeek, true);
  assert.equal(r.totals.runs, 0);
  assert.deepEqual([r.ratedDown, r.costliest, r.mostTurns, r.signals.runs, r.errors.top, r.builds, r.candidates], [[], [], [], [], [], [], []]);
  assert.deepEqual(r.captured, { total: 0, thisWeek: 0 });

  const path = writeWeeklyReview(END);
  assert.equal(path, "camp/reviews/2026-W47.md");
  const text = readFileSync(path, "utf8");
  assert.match(text, /^# Outpost weekly review: 2026-W47\n\nMon Nov 16 to Sun Nov 22, 2026\.\n/);
  assert.match(text, /\nNothing ran this week\.\n/);
  assert.doesNotMatch(text, /^## /m, "no sections with nothing in them");
  assert.ok(text.split("\n").length < 12, "short");
});

test("a week's records become totals and lists, each in its order", () => {
  fixture();
  const r = weeklyReview(END);

  // Totals: the eight runs that ended in the week (not last week's, not the one that ran past midnight).
  assert.equal(r.totals.runs, 8);
  assert.equal(r.totals.jobs, 2);
  assert.deepEqual(r.totals.byStatus, { done: 4, out_of_turns: 1, error: 2, stopped: 1 });
  near(r.totals.cost, 12.95);
  near(r.totals.estimated, 0.2);
  assert.equal(r.totals.turns, 184);
  assert.deepEqual([r.totals.up, r.totals.down, r.totals.unrated], [1, 2, 3]);

  // A run is everything under its id: the lead's line and the crew's, added up.
  const a = r.costliest.find((x) => x.expedition === "exp-a")!;
  assert.equal(a.who, `${QM} with ${ARTIFICER}`);
  assert.equal(a.task, "Fix the login redirect");
  near(a.cost, 3);
  assert.equal(a.turns, 40);
  assert.equal(a.seconds, 600, "the lead's time: the crew's is inside it");
  assert.deepEqual([a.rating, a.note], ["down", "It changed the wrong file"]);
  // A chat with one crew member has no lead line: it's still a run, ending as its own line did.
  const b = r.mostTurns[0];
  assert.deepEqual([b.expedition, b.who, b.status, b.commit], ["exp-b", SCOUT, "out_of_turns", `${A}+d1d1d1`]);

  // Rated down: notes first, then the dearest. One of them ran last week and was rated in this one.
  assert.deepEqual(ids(r.ratedDown), ["exp-old", "exp-a", "exp-f"]);
  assert.deepEqual(r.ratedDown.map((d) => d.earlier), [true, false, false]);
  assert.deepEqual(r.ratedDown.map((d) => d.note), ["Too slow", "It changed the wrong file", undefined]);

  assert.deepEqual(ids(r.costliest), ["exp-c", "exp-g", "exp-a", "exp-b", "exp-f"]);
  assert.deepEqual(ids(r.mostTurns), ["exp-b", "exp-g", "exp-a", "exp-c", "exp-e"]);

  // Signals: this week's only, a follow-up counted as trouble only when it corrected the run.
  assert.deepEqual(r.signals.counts, { undone: 1, steered: 3, corrected: 1, stopped: 1, plan_edited: 1, sent_back: 1 });
  assert.equal(r.signals.followups, 2);
  assert.deepEqual(ids(r.signals.runs), ["exp-b", "exp-c", "exp-g", "exp-a", "exp-ghost"]);
  assert.deepEqual(r.signals.runs[0].trouble, { steered: 2, corrected: 1 });
  assert.equal(r.signals.runs[0].said, "no, the other page");
  const ghost = r.signals.runs[4];
  assert.deepEqual([ghost.run, ghost.who], [undefined, ARTIFICER], "a run the log doesn't have is still named");

  // Errors: the same error with different numbers in it is one kind; a repeats line counts for that many.
  assert.equal(r.errors.total, 8);
  assert.deepEqual(r.errors.sources, [{ source: "server", count: 5 }, { source: "run:scout", count: 2 }, { source: "page:render", count: 1 }]);
  assert.deepEqual(r.errors.top.map((e) => [e.source, e.count, e.message]), [
    ["server", 5, "ECONNRESET reading feed 1234"],
    ["run:scout", 2, "Tool timed out after 3000 ms"],
    ["page:render", 1, "Cannot read properties of undefined"],
  ]);
  assert.equal(r.errors.kinds, 3);

  // By build: in the order each first ran, uncommitted edits folded into the build they were made on.
  assert.deepEqual(r.builds.map((x) => [x.commit, x.runs, x.done, x.turns, x.down, x.edited, x.errors]), [
    [A, 2, 1, 100, 1, 1, 2],
    ["", 2, 2, 4, 1, 0, 0],
    [B, 4, 1, 80, 0, 0, 5],
  ]);
  near(r.builds[2].cost, 9.2);

  // Candidates: what you noticed, weighed. Not the captured one (exp-g), not the one rated up
  // (exp-c), and the job that failed twice is there once.
  assert.deepEqual(ids(r.candidates), ["exp-a", "exp-old", "exp-b", "exp-f", "exp-e"]);
  assert.match(r.candidates[0].why, /^you rated it down and said why \("It changed the wrong file"\); you undid its changes; one of the week's most expensive \(\$3\.00\)$/);
  assert.equal(r.candidates[2].why, "your next message corrected it; it ran out of turns; you steered it while it ran");
  assert.equal(r.candidates[3].why, "you rated it down");
  assert.equal(r.candidates[4].why, "it failed with an error");
  assert.deepEqual(r.captured, { total: 2, thisWeek: 1 });
  assert.deepEqual(r.archive, { files: 1, bytes: 2048 });
});

test("the page has its sections in order, in plain words", () => {
  fixture();
  const text = renderWeeklyReview(weeklyReview(END));
  assert.deepEqual(text.split("\n").filter((l) => /^#+ /.test(l)), [
    "# Outpost weekly review: 2026-W47",
    "## The week in numbers",
    "## Rated down",
    "## Most expensive",
    "## Most turns",
    "## Stopped, steered or corrected",
    "## Errors",
    "## By build",
    "## Worth making into evals",
  ]);
  for (const line of [
    "Mon Nov 16 to Sun Nov 22, 2026.",
    "- Runs: 8 (2 scheduled jobs, 6 you asked for)",
    "- How they ended: 4 finished, 1 stopped, 1 ran out of turns, 2 failed with an error",
    "- Cost: $12.95 ($0.20 of it is an estimate for work done on your Claude subscription, not a bill)",
    "- Turns: 184",
    "- Time working: 17m",
    "- Rated: 1 up, 2 down, 3 not rated (scheduled jobs can't be rated)",
    "1. Speed up the nightly import (ran before this week, rated in it)",
    "   - Your note: Too slow",
    "2. Fix the login redirect",
    "   - Your note: It changed the wrong file",
    `   - ${QM} with ${ARTIFICER}: $3.00, 40 turns, 10m, finished`,
    "   - Run: `exp-a`",
    "   - No note",
    "1. $5.00: Write the release notes",
    "1. 60 turns: Find where sessions are stored",
    `   - ${QM}, scheduled job "digest": $0.10, 5 turns, 1m, failed with an error`,
    "In all: 1 stopped, 1 corrected, 1 undone, 1 plan changed, 1 sent back by a check or a review, 3 steered.",
    "You wrote again after a run 2 times; 1 of those read as a correction.",
    "1. Find where sessions are stored: corrected, steered 2 times",
    '   - You wrote: "no, the other page"',
    `   - ${ARTIFICER}: not in the log, so there are no numbers for it`,
    "8 errors: 5 from server, 2 from run:scout, 1 from page:render.",
    "1. 5 times, server: ECONNRESET reading feed 1234",
    `- ${A}: 2 runs, 1 finished, $3.50 ($1.75 a run), 1 rated down, 2 errors (1 ran with uncommitted edits)`,
    "- Build not recorded: 2 runs, 2 finished, $0.25 ($0.13 a run), 1 rated down",
    "2 cases captured so far (1 from this week's runs). These aren't among them:",
    "   - Why: you rated it down",
    "Kept on disk: the archive holds 1 file, 2 KB.",
  ]) assert.ok(text.split("\n").includes(line), `missing line: ${line}\n\n${text}`);
  assert.ok(text.split("\n").every((l) => l.length <= 200), "short lines");
  assert.doesNotMatch(text, /exp-next|exp-late|From last week/, "nothing from outside the week");
  assert.equal(renderWeeklyReview(weeklyReview(END)), text, "the same records give the same page");
});

test("part of a week says so, and counts only the days it covers", () => {
  fixture();
  const r = weeklyReview(at(18, 9).getTime(), 2); // Monday 09:00 to Wednesday 09:00
  assert.equal(r.wholeWeek, false);
  assert.deepEqual(ids(r.costliest), ["exp-a", "exp-b", undefined], "the last is the line with no id");
  assert.match(renderWeeklyReview(r), /\nThe 2 days up to Wed Nov 18, 2026, 09:00\. The week isn't over, so this is how it looks so far\.\n/);
});

test("lines without a build are counted all the same, and there's no By build section", () => {
  emptyCamp();
  jsonl("camp/quest-log.jsonl", [
    { id: "exp-1", when: at(16), cost: 1, turns: 4 },
    { id: "exp-2", when: at(17), cost: 2, turns: 8 },
  ].map(quest));
  let r = weeklyReview(END);
  assert.equal(r.totals.runs, 2);
  assert.equal(r.costliest[0].commit, undefined);
  assert.deepEqual(r.builds, []);
  assert.doesNotMatch(renderWeeklyReview(r), /By build/);

  // One build all week is nothing to compare either, whether or not some lines lack it.
  jsonl("camp/quest-log.jsonl", [
    { id: "exp-1", when: at(16), cost: 1, turns: 4 },
    { id: "exp-2", when: at(17), cost: 2, turns: 8, commit: A },
    { id: "exp-3", when: at(18), cost: 3, turns: 12, commit: `${A}+ffffff` },
  ].map(quest));
  r = weeklyReview(END);
  assert.equal(r.totals.runs, 3);
  assert.deepEqual(r.builds, []);
  assert.doesNotMatch(renderWeeklyReview(r), /By build/);
});

// The archive was the only thing counted: run traces, and the worktrees feature branches are run from, grow as well.
test("Kept on disk counts run traces and the branches' worktrees beside the archive, and says nothing of either while there are none", () => {
  fixture();
  assert.deepEqual([weeklyReview(END).traces, weeklyReview(END).worktrees], [{ files: 0, bytes: 0 }, { count: 0, bytes: 0 }]);
  assert.match(renderWeeklyReview(weeklyReview(END)), /Kept on disk: the archive holds 1 file, 2 KB\.\n$/);
  mkdirSync("camp/traces/2026-10", { recursive: true });
  mkdirSync("camp/traces/2026-11", { recursive: true });
  writeFileSync("camp/traces/2026-10/a.jsonl.gz", Buffer.alloc(1024));
  writeFileSync("camp/traces/2026-11/b.jsonl.gz", Buffer.alloc(2048));
  writeFileSync("camp/traces/2026-11/c.jsonl", Buffer.alloc(1024));
  // Two worktrees: one with packages of its own, one whose node_modules is a link to the checkout's (not counted twice).
  mkdirSync("outposts/.branches/claude-one/node_modules/pkg", { recursive: true });
  writeFileSync("outposts/.branches/claude-one/node_modules/pkg/index.js", Buffer.alloc(3 * 1024 * 1024));
  writeFileSync("outposts/.branches/claude-one/package.json", Buffer.alloc(1024));
  mkdirSync("outposts/.branches/claude-two", { recursive: true });
  writeFileSync("outposts/.branches/claude-two/package.json", Buffer.alloc(1024));
  symlinkSync(join(process.cwd(), "outposts/.branches/claude-one/node_modules"), "outposts/.branches/claude-two/node_modules");
  writeFileSync("outposts/.branches/claude-two.unfinished", ""); // a marker beside them, not a worktree
  const r = weeklyReview(END);
  assert.deepEqual(r.traces, { files: 3, bytes: 4096 });
  assert.deepEqual(r.worktrees, { count: 2, bytes: 3 * 1024 * 1024 + 2048 });
  const lines = renderWeeklyReview(r).trimEnd().split("\n").slice(-3);
  assert.deepEqual(lines, [
    "Kept on disk: the archive holds 1 file, 2 KB.",
    "Run traces (camp/traces) hold 3 files, 4 KB.",
    "2 worktrees for running feature branches take 3.0 MB (npm run outpost -- branches lists them).",
  ]);
});

test("no signals file and no errors file is a quiet week, not a failure", () => {
  fixture();
  rmSync("camp/signals.jsonl");
  rmSync("camp/errors.jsonl");
  rmSync("camp/evals", { recursive: true });
  rmSync("camp/archive", { recursive: true });
  const r = weeklyReview(END);
  assert.equal(r.totals.runs, 8);
  assert.deepEqual(r.signals, { counts: {}, followups: 0, runs: [] });
  assert.deepEqual(r.errors, { total: 0, sources: [], top: [], kinds: 0 });
  assert.deepEqual(r.captured, { total: 0, thisWeek: 0 });
  assert.deepEqual(ids(r.candidates), ["exp-a", "exp-old", "exp-f", "exp-g", "exp-b"], "ratings and how runs ended still pick candidates");
  const text = renderWeeklyReview(r);
  assert.match(text, /## Stopped, steered or corrected\n\nNothing on record/);
  assert.match(text, /## Errors\n\nNo errors on file\.\n/);
  assert.match(text, /No cases captured yet\. These would be a start:/);
  assert.match(text, /Kept on disk: nothing in the archive yet\.\n$/);
});

test("the file is named for the ISO week, across a year's end too", () => {
  const name = (y: number, m: number, d: number, h = 12) => weekName(new Date(y, m - 1, d, h));
  assert.equal(name(2026, 11, 28), "2026-W48");
  assert.equal(name(2026, 1, 1), "2026-W01");
  assert.equal(name(2025, 12, 28), "2025-W52", "the Sunday before");
  assert.equal(name(2025, 12, 29), "2026-W01", "a Monday in December that starts next year's first week");
  assert.equal(name(2024, 12, 30), "2025-W01");
  assert.equal(name(2021, 1, 3), "2020-W53", "a Sunday in January that ends last year's last week");
  assert.equal(name(2027, 1, 1), "2026-W53");
  assert.equal(name(2027, 1, 3, 23), "2026-W53");
  assert.equal(name(2027, 1, 4, 0), "2027-W01");
  assert.deepEqual(isoWeek(new Date(2026, 5, 15)), { year: 2026, week: 25 });
  // A week with a clock change in it (late March and late October in much of the world) is still one week.
  assert.equal(name(2026, 3, 29), "2026-W13");
  assert.equal(name(2026, 3, 30), "2026-W14");
  assert.equal(name(2026, 10, 25), "2026-W43");
  assert.equal(name(2026, 10, 26), "2026-W44");

  emptyCamp();
  assert.equal(reviewPath(new Date(2027, 0, 1)), "camp/reviews/2026-W53.md");
  assert.equal(writeWeeklyReview(new Date(2027, 0, 1, 12).getTime()), "camp/reviews/2026-W53.md");
  assert.match(readFileSync("camp/reviews/2026-W53.md", "utf8"), /^# Outpost weekly review: 2026-W53\n/);
  // The week that ends on Sunday 3 January 2027 is written whole under the old year's name.
  const whole = writeWeeklyReview(new Date(2027, 0, 4).getTime() - 1);
  assert.equal(whole, "camp/reviews/2026-W53.md");
  assert.match(readFileSync(whole, "utf8"), /\nMon Dec 28 to Sun Jan 3, 2027\.\n/);
});

test("/week writes the days up to now; /week last writes last week whole", () => {
  fixture();
  const now = at(25, 10).getTime(); // the Wednesday after
  const so = weekReport("", now);
  assert.equal(so.path, "camp/reviews/2026-W48.md");
  assert.equal(so.text, readFileSync(so.path, "utf8"));
  assert.match(so.text, /The 7 days up to Wed Nov 25, 2026, 10:00\./);
  assert.match(so.text, /- Runs: 7 \(/, "Wednesday 10:00 to Wednesday 10:00: five from last week, and the two that ended on Monday");

  const last = weekReport(" Last ", now);
  assert.equal(last.path, "camp/reviews/2026-W47.md");
  assert.match(last.text, /Mon Nov 16 to Sun Nov 22, 2026\./);
  assert.match(last.text, /- Runs: 8 /);
});

// The times here are in 2024 on purpose: a file written by the test has today's date on it,
// which has to be after the end of the week in question for the file to count as final.
test("by itself: last week's review is written once the week is over, and only once", () => {
  fixture();
  const wednesday = new Date(2024, 10, 20, 10).getTime();
  const end = new Date(2024, 10, 18).getTime() - 1;
  const path = "camp/reviews/2024-W46.md";
  assert.equal(reviewPath(end), path);

  assert.equal(maybeWriteWeeklyReview(wednesday), path);
  assert.match(readFileSync(path, "utf8"), /\nMon Nov 11 to Sun Nov 17, 2024\.\n/);
  assert.match(readFileSync(path, "utf8"), /\nNothing ran this week\.\n/, "a quiet week still gets its page");

  // Again in the same process: nothing to do. Again after a restart: the file says it's done.
  writeFileSync(path, "as it was left");
  assert.equal(maybeWriteWeeklyReview(wednesday + 60_000), null);
  forgetWeeklyForTests();
  assert.equal(maybeWriteWeeklyReview(wednesday + 120_000), null);
  assert.equal(readFileSync(path, "utf8"), "as it was left");

  // The next Monday, the week after's review is due, and that one only.
  const nextMonday = new Date(2024, 10, 25, 0, 0, 30).getTime();
  assert.equal(maybeWriteWeeklyReview(nextMonday), "camp/reviews/2024-W47.md");
  assert.equal(readFileSync(path, "utf8"), "as it was left");
  assert.deepEqual(readdirSync(REVIEWS_DIR).sort(), ["2024-W46.md", "2024-W47.md"]);
});

test("by itself: a look written before the week ended is replaced; one written after is left", () => {
  fixture();
  const wednesday = new Date(2024, 10, 20, 10).getTime();
  const end = new Date(2024, 10, 18).getTime() - 1;
  const path = reviewPath(end);
  mkdirSync(REVIEWS_DIR, { recursive: true });

  writeFileSync(path, "how it looked on Thursday");
  utimesSync(path, new Date(end - 3 * 86_400_000), new Date(end - 3 * 86_400_000));
  assert.equal(maybeWriteWeeklyReview(wednesday), path);
  assert.match(readFileSync(path, "utf8"), /^# Outpost weekly review: 2024-W46\n/);

  forgetWeeklyForTests();
  writeFileSync(path, "written again by hand on Monday");
  utimesSync(path, new Date(end + 3_600_000), new Date(end + 3_600_000));
  assert.equal(maybeWriteWeeklyReview(wednesday), null);
  assert.equal(readFileSync(path, "utf8"), "written again by hand on Monday");
});

test("by itself: a camp that has never run anything gets no review", () => {
  emptyCamp();
  assert.equal(maybeWriteWeeklyReview(new Date(2024, 10, 20, 10).getTime()), null);
  assert.equal(existsSync(REVIEWS_DIR), false);
});

test("by itself: if it can't be written it says so once, never throws, and tries again later", () => {
  fixture();
  writeFileSync(REVIEWS_DIR, "a file where the folder should be");
  const said: string[] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try {
    const wednesday = new Date(2024, 10, 20, 10).getTime();
    assert.equal(maybeWriteWeeklyReview(wednesday), null);
    assert.equal(maybeWriteWeeklyReview(wednesday + 60_000), null);
    assert.equal(said.length, 1);
    assert.match(said[0], /The weekly review couldn't be written/);
    // Once the way is clear and the hour is up, it's written.
    rmSync(REVIEWS_DIR);
    assert.equal(maybeWriteWeeklyReview(wednesday + 120_000), null, "not yet: it waits an hour");
    assert.equal(maybeWriteWeeklyReview(wednesday + 3_600_000), "camp/reviews/2024-W46.md");
  } finally { console.error = error; }
});

test("the scheduler's check for due jobs is what writes it, paused or not", () => {
  fixture();
  pause("hold still");
  try {
    assert.deepEqual(dueJobs(), []);
    const today = new Date();
    const thisMonday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7)).getTime();
    assert.deepEqual(readdirSync(REVIEWS_DIR).map((name) => `${REVIEWS_DIR}/${name}`), [reviewPath(thisMonday - 1)], "last week's, by the real clock");
    assert.deepEqual(dueJobs(), []);
    assert.equal(readdirSync(REVIEWS_DIR).length, 1);
  } finally { resume(); }
});

test("badges earned in the week are a short list near the top, in the pack's words; a week without one says nothing of them", async () => {
  emptyCamp();
  const { CREW_BADGES_PATH } = await import("../../stores/crewbadges.store.ts");
  const { setCrewBadgesShown } = await import("../outposts/settings.service.ts");
  jsonl("camp/quest-log.jsonl", [quest({ id: "A", when: at(17), cost: 1, turns: 3 })]);
  rmSync(CREW_BADGES_PATH, { force: true });
  assert.deepEqual(weeklyReview(END).badges.earned, []);
  assert.doesNotMatch(renderWeeklyReview(weeklyReview(END)), /earned this week/);

  writeFileSync(CREW_BADGES_PATH, JSON.stringify({ version: 1, past: [], members: {
    scout: { earned: [{ badge: "first", step: 1, at: at(10).toISOString() }, { badge: "veteran", step: 2, at: at(18, 9).toISOString() }, { badge: "retired", step: 1, at: at(18).toISOString() }] },
    artificer: { earned: [{ badge: "first", step: 1, at: at(17, 8).toISOString() }] },
    goneaway: { earned: [{ badge: "first", step: 1, at: at(19).toISOString() }] },
  } }));
  const r = weeklyReview(END);
  assert.deepEqual(r.badges.earned.map((b) => [b.id, b.who, b.badge]), [["artificer", ARTIFICER, "First Steps"], ["scout", SCOUT, "Veteran II"]]);
  const page = renderWeeklyReview(r);
  assert.match(page, new RegExp(`## Badges earned this week\\n\\n- The ${ARTIFICER}: First Steps \\(Tue Nov 17\\)\\n- The ${SCOUT}: Veteran II \\(Wed Nov 18\\)\\n`));
  assert.ok(page.indexOf("## The week in numbers") < page.indexOf("## Badges earned") && page.indexOf("## Badges earned") < page.indexOf("## Rated down"));
  assert.match(renderWeeklyReview(weeklyReview(at(18, 12).getTime(), 2)), /## Badges earned in these days/);

  setCrewBadgesShown("off");
  assert.deepEqual(weeklyReview(END).badges.earned, [], "with badges off the review leaves them out");
  setCrewBadgesShown("on");
  rmSync(CREW_BADGES_PATH, { force: true });
});
