// Crew badges are counted from a log's lines alone: what counts as finished, what a streak is, and
// which step of which badge each count comes to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addLines, countBadges, counted, countReport, formatCountReport, handleIn, newTally, stepsOf, type CountedLine, type CountedThumb, type Who } from "./badgecount.service.ts";
import { fill } from "./wordfill.service.ts";
import { PACKS, packById } from "../../shared/packs.ts";
import { COMPANY, CREW_BADGES, LONG_SECONDS, crewBadge, nextStep, stepMark, stepReached } from "../../shared/crewbadges.ts";
import { BADGE_HOW } from "../../shared/crewshelf.ts";

const NAMES: Record<string, string> = { Quartermaster: "quartermaster", Scout: "scout", Scribe: "scribe", Artificer: "artificer", Warden: "warden", Wizard: "wizard" };
const who: Who = (q) => handleIn(q.run) ?? NAMES[q.character] ?? (Object.values(NAMES).includes(q.character) ? q.character : undefined);
const T0 = Date.parse("2026-11-01T09:00:00.000Z");
let clock = 0;
// A line a minute after the last one, a quest of the Scout's that finished unless it says otherwise.
const line = (more: Partial<CountedLine> = {}): CountedLine => ({ time: new Date(T0 + clock++ * 60_000).toISOString(), kind: "quest", character: "Scout", status: "done", seconds: 30, ...more });
const many = (n: number, more: Partial<CountedLine> = {}) => Array.from({ length: n }, () => line(more));
const count = (lines: CountedLine[], thumbs: CountedThumb[] = []) => countBadges(lines, thumbs, { who });
const has = (earned: { badge: string; step: number }[], badge: string, step: number) => earned.some((e) => e.badge === badge && e.step === step);

test("the steps of a badge are reached at its numbers, and say when", () => {
  const veteran = crewBadge("veteran");
  assert.deepEqual([0, 24, 25, 99, 100, 500, 9000].map((n) => stepReached(veteran, n)), [0, 0, 1, 1, 2, 3, 3]);
  assert.deepEqual([0, 25, 100, 500].map((n) => nextStep(veteran, n)), [25, 100, 500, undefined]);
  assert.deepEqual([1, 2, 3].map((s) => stepMark(veteran, s)), ["I", "II", "III"]);
  assert.equal(stepMark(crewBadge("first"), 1), "", "a badge with one step has no mark");

  const lines = many(26);
  const scout = count(lines).get("scout")!;
  assert.equal(scout.counts.finished, 26);
  assert.ok(has(scout.earned, "first", 1) && has(scout.earned, "veteran", 1) && !has(scout.earned, "veteran", 2));
  const end = (q: CountedLine) => new Date(Date.parse(q.time) + 30_000).toISOString();
  assert.equal(scout.earned.find((e) => e.badge === "first")!.at, end(lines[0]), "earned when the run that did it ended");
  assert.equal(scout.earned.find((e) => e.badge === "veteran")!.at, end(lines[24]));
  assert.deepEqual([...stepsOf(scout.earned)].sort(), [["first", 1], ["roll", 3], ["veteran", 1]]);
});

test("every badge counts something that is counted", () => {
  const ids = CREW_BADGES.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const b of CREW_BADGES) {
    assert.ok(b.steps.length >= 1 && b.steps.length <= 3, b.id);
    assert.deepEqual([...b.steps], [...b.steps].sort((x, y) => x - y), `${b.id}'s steps go up`);
    assert.ok(b.name.length <= 24 && /\{n\}|\{a quest\}/.test(BADGE_HOW[b.id]), b.id);
  }
});

test("a streak is finished quests in a row: a failure ends it, a stop does neither", () => {
  const lines = [
    ...many(4), line({ status: "stopped" }), line(),          // five in a row, the stop between them not counted
    line({ status: "error" }),                                // ends it
    ...many(3), line({ status: "cut_off" }), ...many(2),
  ];
  const scout = count(lines).get("scout")!;
  assert.equal(scout.counts.best, 5);
  assert.equal(scout.streak, 2);
  assert.equal(scout.counts.finished, 10);
  assert.ok(has(scout.earned, "roll", 1) && !has(scout.earned, "roll", 2));
  for (const status of ["error", "cut_off", "out_of_turns", "over_budget", "refused"]) {
    assert.equal(count([...many(3), line({ status })]).get("scout")!.streak, 0, status);
  }
  assert.equal(count([...many(3), line({ status: "stopped" })]).get("scout")!.streak, 3);
});

test("a quest a failed check sent back counts once, and the fix is a second wind", () => {
  const lines = [
    line({ expedition: "e1", quest: "q1" }), line({ expedition: "e1", quest: "q1" }),   // sent back, fixed
    line({ expedition: "e1", quest: "q2" }),
    line({ expedition: "e1", quest: "q3" }), line({ expedition: "e1", quest: "q3", status: "error" }), // sent back, and the fix failed
    line({ expedition: "e2", quest: "q1" }),                                              // another expedition's q1 is another quest
  ];
  const scout = count(lines).get("scout")!;
  assert.equal(scout.counts.finished, 4);
  assert.equal(scout.counts.second, 1);
  assert.ok(has(scout.earned, "secondwind", 1));
  assert.equal(scout.counts.best, 3, "a fix that finishes leaves the streak as it was");
  assert.equal(scout.streak, 1, "and one that fails ends it");
});

test("long quests, scheduled jobs, projects and skills each count only finished work", () => {
  const lines = [
    line({ seconds: LONG_SECONDS }), line({ seconds: LONG_SECONDS - 1 }), line({ seconds: LONG_SECONDS * 2, status: "error" }),
    ...many(5, { job: "morning-brief" }), line({ job: "morning-brief", status: "error" }),
    line({ project: "alpha" }), line({ project: "alpha" }), line({ project: "beta" }), line({ project: "general" }), line({ project: "gamma" }), line({ project: "delta", status: "error" }),
    ...many(10, { skillUse: { read: ["shared/tidy"] } }), line({ skillUse: { read: [] } }),
  ];
  const scout = count(lines).get("scout")!;
  assert.equal(scout.counts.long, 1);
  assert.equal(scout.counts.jobs, 5);
  assert.equal(scout.counts.projects, 3, "general is no project of its own, and a failed quest visits nowhere");
  assert.equal(scout.counts.skilled, 10);
  for (const badge of ["longmarch", "nightwatch", "travelled", "bythebook"]) assert.ok(has(scout.earned, badge, 1), badge);
});

test("a full company is a finished expedition that sent out four or more of the crew", () => {
  const sent = (exp: string, names: string[]) => names.map((character) => line({ expedition: exp, quest: `q-${character}`, character }));
  const four = ["Scout", "Scribe", "Artificer", "Warden"];
  assert.equal(four.length, COMPANY);
  const lines = [
    ...sent("e1", four), line({ kind: "expedition", character: "Quartermaster", expedition: "e1" }),
    ...sent("e2", four.slice(1)), line({ kind: "expedition", character: "Quartermaster", expedition: "e2" }),         // three is no company
    ...sent("e3", four), line({ kind: "expedition", character: "Quartermaster", expedition: "e3", status: "error" }), // nor one that didn't finish
    ...sent("e4", [...four, "Scout"]), line({ kind: "job", character: "Quartermaster", expedition: "e4", job: "nightly" }),
  ];
  const all = count(lines);
  assert.deepEqual(["quartermaster", ...four.map((n) => NAMES[n])].map((id) => all.get(id)!.counts.company), [2, 2, 2, 2, 2]);
  assert.ok(has(all.get("warden")!.earned, "company", 1));
  assert.equal(all.get("quartermaster")!.counts.finished, 3, "an expedition led is the lead's finished work");
  // A chat straight with one crew member is their own expedition, with nobody sent out.
  assert.equal(count([line({ kind: "expedition", expedition: "e9" })]).get("scout")!.counts.company, 0);
});

test("only the crew's work counts, and a line that names nobody counts for nobody", () => {
  const t = addLines(newTally(), [
    line({ kind: "velocity", character: "Outrider" }), line({ kind: "small", character: "Small jobs" }),
    line({ character: "Someone Gone" }), line({ character: "Someone Gone" }), line(),
  ], { who });
  assert.deepEqual([t.lines, t.work], [5, 3]);
  assert.deepEqual([...t.nobody], [["Someone Gone", 2]]);
  assert.deepEqual([...counted(t, [], { who }).keys()], ["scout"]);
});

test("a line's own handle says whose it is, whatever name is on it", () => {
  assert.equal(handleIn("exp-1:q-2:scribe:a"), "scribe");
  assert.equal(handleIn("a:b:c:q-2:scribe:1z"), "scribe", "an id with colons in it is read from its end");
  assert.equal(handleIn("solo:-:quartermaster:3"), "quartermaster");
  assert.equal(handleIn(undefined), undefined);
  assert.equal(handleIn("scribe"), undefined);
  assert.equal(handleIn("e:q:Not A Handle:1"), undefined);
  const all = count([line({ character: "Navigator", run: "e1:q1:scout:1" }), line({ character: "Scout" })]);
  assert.equal(all.get("scout")!.counts.finished, 2);
});

test("your ratings count by hand and by run, the latest standing", () => {
  const up = (n: number, more: Partial<CountedThumb> = {}): CountedThumb => ({ time: new Date(T0 + n * 3_600_000).toISOString(), agent: "scribe", rating: "up", ...more });
  const thumbs = [up(1), up(2), up(3, { auto: true }), up(4, { rating: "down" }), up(5), up(6), up(7), up(8, { agent: "Someone Gone" })];
  const scribe = count([], thumbs).get("scribe")!;
  assert.equal(scribe.counts.ups, 5);
  assert.deepEqual(scribe.earned, [{ badge: "favourite", step: 1, at: up(7).time }], "earned at the fifth one's time");
  assert.equal(count([], thumbs.slice(0, 6)).get("scribe")!.earned.length, 0);
});

test("lines from before a handle was theirs aren't theirs", () => {
  const lines = [...many(3), ...many(2, { character: "Scribe" })];
  const cut = Date.parse(lines[2].time);
  const all = countBadges(lines, [], { who, since: (id) => (id === "scout" ? cut : undefined) });
  assert.equal(all.get("scout")!.counts.finished, 1);
  assert.equal(all.get("scribe")!.counts.finished, 2);
});

test("lines added later come to what counting them all at once does", () => {
  clock = 0;
  let seed = 11;
  const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const names = ["Scout", "Scribe", "Artificer", "Warden", "Wizard", "Someone Gone"];
  const lines: CountedLine[] = [];
  for (let e = 0; e < 60; e++) {
    const exp = `e${e}`;
    for (let q = 0; q < 1 + rand(6); q++) {
      const character = names[rand(names.length)];
      const one = line({ expedition: exp, quest: `q${q}`, character, status: rand(6) ? "done" : (["error", "stopped", "cut_off"] as const)[rand(3)], seconds: rand(4000), ...(rand(3) ? {} : { project: `p${rand(5)}` }), ...(rand(4) ? {} : { skillUse: { read: ["x"] } }) });
      lines.push(one);
      if (one.status === "done" && !rand(5)) lines.push(line({ expedition: exp, quest: `q${q}`, character, status: rand(4) ? "done" : "error" }));
    }
    lines.push(line({ kind: rand(5) ? "expedition" : "job", character: "Quartermaster", expedition: exp, status: rand(8) ? "done" : "error", ...(rand(5) ? {} : { job: "nightly" }) }));
  }
  const whole = count(lines);
  const t = newTally();
  for (let at = 0; at < lines.length; at += 7) addLines(t, lines.slice(at, at + 7), { who });
  assert.deepEqual(counted(t, [], { who }), whole);
  assert.ok(whole.get("scout")!.counts.finished > 10 && whole.get("quartermaster")!.counts.company >= 1, "the made-up log has something in it");
});

test("the count written out has names, numbers and dates, and what each number reaches", () => {
  const lines = [...many(30), ...many(3, { character: "Scribe" }), line({ character: "Someone Gone" })];
  const options = { who, name: (id: string) => id[0].toUpperCase() + id.slice(1) };
  const report = countReport(addLines(newTally(), lines, options), [], options);
  assert.deepEqual(report.members.map((m) => m.id), ["scout", "scribe"], "most finished first");
  assert.deepEqual(report.reach.find((b) => b.id === "veteran")!.steps, [{ count: 25, members: 1 }, { count: 100, members: 0 }, { count: 500, members: 0 }]);
  assert.deepEqual(report.reach.find((b) => b.id === "first")!.steps, [{ count: 1, members: 2 }]);
  assert.match(formatCountReport(report), /^\{Crew\} badges, counted from 34 lines of the \{log\}/, "the words are the pack's to fill");
  const text = formatCountReport(report, (t) => fill(PACKS[0].words, t));
  assert.match(text, /^Crew badges, counted from 34 lines of the quest log \(34 lines of the crew's work\) and 0 ratings\./);
  const starship = formatCountReport(report, (t) => fill(packById("starship").words, t));
  assert.match(starship, /of the ship's log/);
  assert.match(starship, /30 finished missions/);
  assert.match(text, /Scout \(@scout\): 30 finished quests, 30 in a row now, best 30/);
  assert.match(text, /Veteran I\s+since 2026-11-\d\d\s+\(30 of 100 for the next step\)/);
  assert.match(text, /On a Roll III\s+since 2026-11-\d\d\n/);
  assert.match(text, /Someone Gone\s+1 line/);
  assert.match(text, /Nothing is written\./);
});
