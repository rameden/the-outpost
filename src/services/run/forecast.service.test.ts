// A plan's forecast is worked out from a log's lines alone: which quests count, what "usual" is,
// how a plan's total is made, and how the backtest sets a forecast beside what happened.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("forecast");
const { AT_API_PRICES, HOLDS, LAST_QUESTS, MIN_QUESTS, RANGE, WHO_HOLDS, backtest, boardOf, feedRuns, forecast, forecastLine, formatBacktest, holds, memberForecast, memberUsual, namedIn, pastQuests, planForecast, SHOWN_FOR, stepEstimates, stepMember, usual, verdict, whoVerdict } = await import("./forecast.service.ts");
const { planSteps } = await import("./plans.service.ts");
const { handleIn } = await import("../crew/badgecount.service.ts");
const { setPack } = await import("../crew/crew.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

type PastLine = import("./forecast.service.ts").PastLine;
type Score = import("./forecast.service.ts").Score;
type Share = import("./forecast.service.ts").Share;
type PlanForecast = import("./forecast.service.ts").PlanForecast;
type Who = import("../crew/badgecount.service.ts").Who;

const NAMES: Record<string, string> = { Scout: "scout", Navigator: "scout", Scribe: "scribe", Artificer: "artificer", Warden: "warden" };
const who: Who = (q) => handleIn(q.run) ?? NAMES[q.character];
const HOUR = 3_600_000, T0 = Date.parse("2026-11-01T09:00:00.000Z");
let hour = 0;
// A line an hour after the last one: a quest of the Scout's that finished in a minute for a dollar, unless it says otherwise.
type Row = PastLine & { usd?: number; task?: string };
const row = (more: Partial<Row> = {}): Row => ({ time: new Date(T0 + hour++ * HOUR).toISOString(), kind: "quest", character: "Scout", status: "done", seconds: 60, usd: 1, ...more });
const rows = (n: number, more: Partial<Row> = {}) => Array.from({ length: n }, () => row(more));
const o = { who, cost: (q: Row) => q.usd ?? 0 };
const read = (lines: Row[]) => pastQuests(lines, o);
const flat = { mid: 60, low: 60, high: 60 };
// A time of its own for a line: so many seconds into hour h (the lines of one plan, set beside each other).
const when = (h: number, s = 0) => new Date(T0 + h * HOUR + s * 1000).toISOString();

// ---------- usual ----------
test("the usual is the median, with a range placed at (n + 1)p", () => {
  assert.equal(usual([]), undefined);
  assert.deepEqual(usual([1, 2, 3, 4, 5, 6, 7]), { mid: 4, low: 2, high: 6 });
  assert.deepEqual(usual([1, 2, 3, 4, 5, 6, 7, 8]), { mid: 4.5, low: 2.25, high: 6.75 });
  const mixed = [7, 3, 1, 6, 2, 5, 4];
  assert.deepEqual(usual(mixed), { mid: 4, low: 2, high: 6 }, "in any order");
  assert.deepEqual(mixed, [7, 3, 1, 6, 2, 5, 4], "and the list is left as it was");
  assert.deepEqual(usual([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.8), { mid: 5, low: 1, high: 9 }, "a wider range reaches further out");
  assert.deepEqual(usual([1, 2, 3], 1), { mid: 2, low: 1, high: 3 }, "and never past the ends");
  assert.deepEqual(usual([1, 2, 3], 0), { mid: 2, low: 2, high: 2 });
  assert.deepEqual(usual([5]), { mid: 5, low: 5, high: 5 });
  assert.deepEqual(usual([1, NaN, 3, Infinity]), { mid: 2, low: 1, high: 3 }, "what isn't a number isn't counted");
});

test("a new quest like the past ones lands inside the range half the time, even from eight", () => {
  // Skewed values, as costs and times are: e to a random power. A small generator with a seed, so
  // the test says the same every time.
  let seed = 20261224;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const draw = () => Math.exp(3 * random());
  // The range as it's usually cut (at (n - 1)p + 1), which for a short list holds well under half.
  const plain = (values: number[]) => {
    const s = [...values].sort((a, b) => a - b), at = (p: number) => { const h = (s.length - 1) * p, i = Math.floor(h); return s[i] + (h - i) * ((s[i + 1] ?? s[i]) - s[i]); };
    return { low: at(0.25), high: at(0.75) };
  };
  const trials = 20_000;
  let inside = 0, insidePlain = 0;
  for (let t = 0; t < trials; t++) {
    const pastValues = Array.from({ length: MIN_QUESTS }, draw), next = draw();
    const ours = usual(pastValues)!, theirs = plain(pastValues);
    if (next >= ours.low && next <= ours.high) inside++;
    if (next >= theirs.low && next <= theirs.high) insidePlain++;
  }
  assert.ok(Math.abs(inside / trials - RANGE) < 0.025, `inside ${inside / trials}`);
  assert.ok(insidePlain / trials < 0.43, `the plain cut would hold only ${insidePlain / trials}`);
});

// ---------- which quests count ----------
test("a quest sent back is one quest, its runs added up, and only the crew's dispatched quests count", () => {
  const sent = { expedition: "e1", quest: "q1" };
  const past = read([
    row({ ...sent, run: "e1:q1:scout:1", seconds: 100, usd: 1 }),
    row({ ...sent, run: "e1:q1:scout:2", seconds: 50, usd: 0.5 }),   // sent back to fix a check
    row({ ...sent, run: "e1:q1:scribe:1", character: "Scribe", seconds: 7 }), // the same ids, someone else's
    row({ kind: "expedition", character: "Scout" }), row({ kind: "job", character: "Scout" }),
    row({ kind: "small", character: "Scout" }), row({ kind: "velocity", character: "Scout" }),
    row({ character: "Stranger" }),
    row({ time: "not a time" }),
  ]);
  assert.equal(past.length, 2);
  const [scout, scribe] = past;
  assert.deepEqual({ who: scout.who, seconds: scout.seconds, usd: scout.usd, runs: scout.runs, project: scout.project, expedition: scout.expedition }, { who: "scout", seconds: 150, usd: 1.5, runs: 2, project: "general", expedition: "e1" });
  assert.equal(scout.end - scout.start, HOUR + 50_000, "from its first run's start to its last run's end");
  assert.deepEqual([scribe.who, scribe.seconds, scribe.runs], ["scribe", 7, 1]);
});

test("a quest you stopped or whose run broke is left out; one that ran out of turns is what the work took", () => {
  const past = read([
    row({ status: "stopped" }), row({ status: "error" }),
    row({ status: "out_of_turns", seconds: 11 }), row({ status: "over_budget", seconds: 12 }), row({ status: "cut_off", seconds: 13 }), row({ status: "refused", seconds: 14 }),
    row({ expedition: "e2", quest: "q1", seconds: 15 }), row({ expedition: "e2", quest: "q1", status: "stopped" }), // sent back, then stopped
    row({ expedition: "e3", quest: "q1", status: "error" }), row({ expedition: "e3", quest: "q1", seconds: 16 }),   // broke, then went again and finished
  ]);
  assert.deepEqual(past.map((q) => q.seconds), [11, 12, 13, 14, 60 + 16]);
});

test("lines with no quest id are each a quest of their own", () => {
  assert.equal(read([row({ expedition: "e1" }), row({ expedition: "e1" }), row(), row()]).length, 4);
});

test("a quest knows how many went out with it, and when the first of them started", () => {
  const a = row({ expedition: "e1", quest: "q1" }), stopped = row({ expedition: "e1", quest: "q2", status: "stopped" }), c = row({ expedition: "e1", quest: "q3", character: "Scribe" });
  const again = row({ expedition: "e1", quest: "q1" }), alone = row({ expedition: "e2", quest: "q1" }), loose = row();
  const past = read([a, stopped, c, again, alone, loose]);
  assert.deepEqual(past.map((q) => [q.who, q.sent, q.runs]), [["scout", 3, 2], ["scribe", 3, 1], ["scout", 1, 1], ["scout", 1, 1]], "one that was stopped still went out; one sent back went once");
  assert.deepEqual(past.map((q) => q.first), [a.time, a.time, alone.time, loose.time].map((t) => Date.parse(t)), "a quest that went alone was its own first");
});

test("a runner's quest has no dollar cost, and one on the Claude plan is an estimate", () => {
  const sent = { expedition: "e1", quest: "q1" };
  const [runner, plan, api, mixed] = read([
    row({ runtime: "copilot", usd: 5 }), row({ runtime: "claude-code", usd: 2 }), row({ runtime: "api", usd: 3 }),
    row({ ...sent, runtime: "api", usd: 3 }), row({ ...sent, runtime: "antigravity", usd: 9 }),
  ]);
  assert.deepEqual([runner.usd, runner.seconds, runner.estimate], [undefined, 60, false]);
  assert.deepEqual([plan.usd, plan.estimate], [2, true]);
  assert.deepEqual([api.usd, api.estimate], [3, false]);
  assert.deepEqual([mixed.usd, mixed.seconds], [undefined, 120], "a quest with one run on a runner has no whole cost");
});

// ---------- one crew member ----------
test(`under ${MIN_QUESTS} past quests there is no number, and it says how many there are`, () => {
  assert.deepEqual(memberForecast(read(rows(MIN_QUESTS - 1)), "scout"), { status: "short", have: MIN_QUESTS - 1, need: MIN_QUESTS });
  assert.deepEqual(memberForecast([], "scout"), { status: "short", have: 0, need: MIN_QUESTS });
  const past = read([...rows(MIN_QUESTS), ...rows(3, { character: "Scribe" })]);
  assert.deepEqual(memberForecast(past, "scout"), { status: "usual", from: "project", quests: MIN_QUESTS, seconds: flat, cost: { mid: 1, low: 1, high: 1, quests: MIN_QUESTS, estimate: false } });
  assert.deepEqual(memberForecast(past, "scribe"), { status: "short", have: 3, need: MIN_QUESTS }, "someone else's quests are no help");
  assert.equal(memberForecast(past, "scribe", { min: 3 }).status, "usual", "the number it takes can be set");
});

test("the same project's quests first, and all of theirs when it has too few", () => {
  const past = read([...rows(8, { project: "alpha" }), ...rows(5, { project: "beta", seconds: 600 }), ...rows(2)]);
  const alpha = memberForecast(past, "scout", { project: "alpha" });
  assert.deepEqual([alpha.status === "usual" && alpha.from, alpha.status === "usual" && alpha.quests, alpha.status === "usual" && alpha.seconds.high], ["project", 8, 60]);
  const beta = memberForecast(past, "scout", { project: "beta" });
  assert.deepEqual([beta.status === "usual" && beta.from, beta.status === "usual" && beta.quests, beta.status === "usual" && beta.seconds.high], ["all", 15, 600]);
  const filed = memberForecast(past, "scout", { project: "gamma" }), unfiled = memberForecast(past, "scout");
  assert.ok(filed.status === "usual" && filed.from === "all" && unfiled.status === "usual" && unfiled.from === "all", "a project with none, and no project at all (2 quests), fall back too");
});

test(`only the last ${LAST_QUESTS} count, and only what had ended by then`, () => {
  const old = rows(10, { seconds: 9000, usd: 90 }), recent = rows(LAST_QUESTS);
  const f = memberForecast(read([...old, ...recent]), "scout");
  assert.deepEqual(f, { status: "usual", from: "project", quests: LAST_QUESTS, seconds: flat, cost: { mid: 1, low: 1, high: 1, quests: LAST_QUESTS, estimate: false } });
  const few = memberForecast(read([...old, ...recent]), "scout", { last: 55 });
  assert.ok(few.status === "usual" && few.quests === 55 && few.seconds.high === 60 && few.seconds.mid === 60);

  const long = row({ seconds: 30 * 3600 }), after = rows(8), next = Date.parse(row().time); // `long` is still out when the others end
  const known = memberForecast(read([long, ...after]), "scout", { before: next });
  assert.deepEqual([known.status, known.status === "usual" && known.quests], ["usual", 8]);
  assert.deepEqual(memberForecast(read([long, ...after]), "scout", { before: Date.parse(after[7].time) }), { status: "short", have: 7, need: MIN_QUESTS }, "a quest isn't known before it ends");
});

test("history can be only the quests that went out with others", () => {
  const plans = Array.from({ length: 8 }, (_, i) => [row({ expedition: `e${i}`, quest: "q1", seconds: 500 }), row({ expedition: `e${i}`, quest: "q2", character: "Scribe" })]).flat();
  const past = read([...rows(8, { seconds: 10 }), ...plans]);
  const all = memberForecast(past, "scout"), together = memberForecast(past, "scout", { history: "together" });
  assert.deepEqual([all.status === "usual" && all.quests, all.status === "usual" && all.seconds.low], [16, 10], "all of theirs, unless said");
  assert.deepEqual([together.status === "usual" && together.quests, together.status === "usual" && together.seconds], [8, { mid: 500, low: 500, high: 500 }]);
  assert.deepEqual(memberForecast(read(rows(8)), "scout", { history: "together" }), { status: "short", have: 0, need: MIN_QUESTS }, "chats and plans of one step are no history then");
});

test("a member whose quests ran on a runner has a time and no cost", () => {
  const onRunner = rows(8, { runtime: "copilot" });
  const none = memberForecast(read(onRunner), "scout");
  assert.ok(none.status === "usual" && none.cost === undefined && none.seconds.mid === 60);
  const some = memberForecast(read([...onRunner, ...rows(7, { usd: 4 })]), "scout");
  assert.ok(some.status === "usual" && some.quests === 15 && some.cost === undefined, "seven with a cost is too few");
  const enough = memberForecast(read([...onRunner, ...rows(7, { usd: 4 }), row({ usd: 4, runtime: "claude-code" })]), "scout");
  assert.deepEqual(enough.status === "usual" && enough.cost, { mid: 4, low: 4, high: 4, quests: 8, estimate: true });
});

// ---------- a plan ----------
const CREW = [{ id: "scout", name: "Navigator" }, { id: "artificer", name: "Engineer" }, { id: "wizard", name: "Test Pilot" }, { id: "warden", name: "Security Chief" }];
test("a step is for the crew member it names, and of several the first it names plainly", () => {
  assert.equal(stepMember("Navigator maps the parser", CREW), "scout");
  assert.equal(stepMember("Have @scout map the parser", CREW), "scout");
  assert.equal(stepMember("The Test Pilot hunts the bug nobody can reproduce", CREW), "wizard");
  assert.equal(stepMember("testpilot: hunt it", CREW), "wizard");
  assert.equal(stepMember("Engineer builds the fix for the Security Chief to review", CREW), "artificer");
  assert.equal(stepMember("For the Security Chief to review: Engineer builds the fix", CREW), "artificer", "who it's for isn't who does it");
  assert.equal(stepMember("Engineer hands the patch to the Security Chief", CREW), "artificer");
  assert.equal(stepMember("From the Navigator's map, the Engineer builds the fix", CREW), "artificer", "nor is whose something is");
  assert.equal(stepMember("Hand the notes to the Navigator", CREW), "scout", "one named only aside is still the step's when nobody else is named");
  assert.equal(stepMember("For the Security Chief: the Navigator's findings", CREW), "warden", "and of several named only aside, the first");
  assert.equal(stepMember("Navigator to map the parser, then Engineer to build", CREW), "scout", "a name before 'to' is plainly named");
  assert.equal(stepMember("For the Security Chief to review: the Security Chief reads the diff", CREW), "warden", "named plainly once is named plainly");
  assert.deepEqual(namedIn("For the Security Chief to review: Engineer builds on the Navigator's map", CREW), [{ id: "warden", at: 8, aside: true }, { id: "artificer", at: 33, aside: false }, { id: "scout", at: 56, aside: true }]);
  assert.deepEqual(namedIn("Scout looks; the Navigator reports", [...CREW, { id: "scout", name: "Scout" }]).map((m) => m.id), ["scout"], "a crew member listed under two names is one");
  assert.equal(stepMember("Write the summary", CREW), undefined);
  assert.equal(stepMember("Review the engineering notes and pilot the test", CREW), undefined, "a word that only looks like a name isn't one");
});

const GUILD = [{ id: "scout", name: "Scout" }, { id: "scribe", name: "Scribe" }, { id: "artificer", name: "Artificer" }, { id: "warden", name: "Warden" }];
test("a plan's time follows its longest chain of waiting steps, and its cost is the sum", () => {
  const past = read([
    ...rows(8, { seconds: 100, usd: 1 }), ...rows(8, { character: "Artificer", seconds: 600, usd: 4 }),
    ...rows(8, { character: "Warden", seconds: 200, usd: 2 }), ...rows(3, { character: "Scribe" }),
  ]);
  const plan = planSteps("1. Scout maps the parser\n2. (after 1) Artificer builds the fix\n3. (after 2) Warden reviews it\n4. Scout checks the docs\n5. (after 3, 4) Scribe writes it up\n6. Then it's tidied");
  const f = planForecast(plan, past, { crew: GUILD });
  assert.deepEqual(f.steps.map((s) => [s.n, s.status, "who" in s ? s.who : null]), [[1, "usual", "scout"], [2, "usual", "artificer"], [3, "usual", "warden"], [4, "usual", "scout"], [5, "short", "scribe"], [6, "nobody", null]]);
  assert.deepEqual(f.steps[4], { n: 5, who: "scribe", status: "short", have: 3, need: MIN_QUESTS });
  assert.deepEqual(f.seconds, { mid: 900, low: 900, high: 900 }, "100 + 600 + 200 one after another, not the 1,000 of all four");
  assert.deepEqual(f.chain, [1, 2, 3]);
  assert.deepEqual(f.usd, { mid: 8, low: 8, high: 8, estimate: false });
  assert.deepEqual([f.timed, f.costed, f.steps.length], [4, 4, 6], "and it says how many steps the totals leave out");
});

test("a step with no number passes on what it waited for", () => {
  const past = read([...rows(8, { seconds: 100 }), ...rows(8, { character: "Warden", seconds: 200 })]);
  const f = planForecast(planSteps("1. Scout looks\n2. (after 1) Scribe writes\n3. (after 2) Warden reviews"), past, { crew: GUILD });
  assert.deepEqual([f.seconds?.mid, f.chain, f.timed], [300, [1, 2, 3], 2]);
});

test("the ends of a plan's range are whichever chain is longest at that end", () => {
  const quick = [10, 10, 10, 20, 20, 100, 100, 100], steady = [30, 30, 30, 40, 40, 50, 50, 50];
  const past = read([...quick.map((seconds) => row({ seconds })), ...steady.map((seconds) => row({ character: "Artificer", seconds }))]);
  const a = usual(quick)!, b = usual(steady)!;
  assert.ok(a.low < b.low && a.mid < b.mid && a.high > b.high, "(the two cross)");
  const f = planForecast(planSteps("1. Scout looks\n2. Artificer builds"), past, { crew: GUILD });
  assert.deepEqual(f.seconds, { mid: b.mid, low: b.low, high: a.high });
  assert.deepEqual(f.chain, [2]);
  const chained = planForecast(planSteps("1. Scout looks\n2. (after 1) Artificer builds"), past, { crew: GUILD });
  assert.deepEqual(chained.seconds, { mid: a.mid + b.mid, low: a.low + b.low, high: a.high + b.high });
});

test("a plan nobody has history for has no totals, and a runner's step is in the time alone", () => {
  const none = planForecast(planSteps("1. Scout looks\n2. Somebody builds"), [], { crew: GUILD });
  assert.deepEqual([none.seconds, none.usd, none.chain, none.timed, none.costed], [undefined, undefined, [], 0, 0]);
  const past = read([...rows(8, { runtime: "copilot", seconds: 500 }), ...rows(8, { character: "Warden", seconds: 200, usd: 2, runtime: "claude-code" })]);
  const f = planForecast(planSteps("1. Scout looks\n2. (after 1) Warden reviews"), past, { crew: GUILD });
  assert.deepEqual([f.seconds?.mid, f.timed, f.costed], [700, 2, 1]);
  assert.deepEqual(f.usd, { mid: 2, low: 2, high: 2, estimate: true }, "and a Claude plan figure is marked as an estimate");
});

test("a forecast in words leads with the time, and its cost is said to be at API prices", () => {
  const steps: PlanForecast["steps"] = [{ n: 1, status: "nobody" }, { n: 2, who: "scout", status: "short", have: 0, need: MIN_QUESTS }, { n: 3, who: "scout", status: "short", have: 0, need: MIN_QUESTS }];
  const f: PlanForecast = { steps, timed: 2, costed: 1, chain: [1, 2], seconds: { mid: 900, low: 600, high: 1260 }, usd: { mid: 1, low: 0.67, high: 1.4, estimate: true } };
  const line = forecastLine(f);
  assert.equal(line, "about 15.0 min (usually 10.0 min to 21.0 min) · about $1.00 (usually $0.670 to $1.40) at API prices, not a bill (a time for 2 of 3 steps, a cost for 1)");
  assert.ok(line.indexOf("min") < line.indexOf("$"), "the time first");
  assert.equal(AT_API_PRICES, "at API prices");
  const billed = forecastLine({ ...f, timed: 3, costed: 3, usd: { mid: 2, low: 2, high: 2, estimate: false } });
  assert.equal(billed, "about 15.0 min (usually 10.0 min to 21.0 min) · about $2.00 at API prices", "a bill is at API prices too, and a range with no width isn't said");
  assert.equal(forecastLine({ steps, timed: 3, costed: 0, chain: [1], seconds: flat }), "about 60 s (a time for 3 of 3 steps, a cost for 0)", "a runner's plan has a time alone");
  assert.equal(forecastLine({ steps, timed: 0, costed: 0, chain: [] }), "no estimate yet");
});

// ---------- the backtest ----------
const near = (s: Score, want: Partial<Score>, why?: string) => {
  const got = Object.fromEntries(Object.keys(want).map((k) => [k, s[k as keyof Score]]));
  if (why === undefined) assert.deepEqual(got, want); else assert.deepEqual(got, want, why);
};
test("the backtest forecasts each quest from the ones before it, and reports no text", () => {
  const lines = rows(20, { task: "SECRET-TASK about the parser" });
  const r = backtest(lines, o);
  assert.deepEqual([r.lines, r.questLines, r.quests, r.short, r.fromProject, r.fromAll, r.noCost], [20, 20, 20, MIN_QUESTS, 12, 0, 0]);
  near(r.time, { n: 12, inside: 1, below: 0, above: 0, over: 0, factor: 1, off: 0, wide: 1 });
  near(r.cost, { n: 12, inside: 1, factor: 1, off: 0 });
  assert.deepEqual(r.members.map((m) => [m.who, m.quests, m.time.n]), [["scout", 20, 12]]);
  const text = formatBacktest(r);
  assert.match(text, /@scout: 20 quests/);
  assert.match(text, /time\s+12 forecast\s+100% inside \(76%–100%; 0% under, 0% over\)/, "with what the share is good to");
  assert.match(text, /All quests:\n  time .*\n  cost at API prices .*\n/, "the time first, and the cost said to be at API prices");
  assert.equal(/^\s+(plan )?cost\s+\d/m.test(text), false, "never a cost with nothing said of what it is");
  assert.match(text, /Every cost is at API prices: 0 of the 12 set beside a forecast are Claude plan figures/);
  assert.equal(/SECRET|parser/.test(text) || /SECRET|parser/.test(JSON.stringify(r)), false);
});

test("a quest is never forecast from itself, or from one that was still out when it started", () => {
  const one = backtest(rows(5), { ...o, min: 1 });
  assert.deepEqual([one.short, one.time.n], [1, 4], "the first has nothing before it");
  const out = row({ seconds: 2 * 3600 }), during = row(), later = rows(2); // `during` starts an hour into `out`
  const r = backtest([out, during, ...later], { ...o, min: 1 });
  assert.deepEqual([r.short, r.time.n], [2, 2]);
  const jump = backtest([...rows(8), row({ seconds: 6000, usd: 30 }), row()], o);
  near(jump.time, { n: 2, inside: 0.5, above: 0.5, below: 0, over: 0.5, factor: 100 / 2 + 1 / 2, off: (6000 - 60) / 2 });
  near(jump.cost, { n: 2, above: 0.5 });
  const spread = backtest([...[10, 10, 20, 20, 30, 30, 40, 40].map((seconds) => row({ seconds })), row()], o);
  near(spread.time, { n: 1, wide: usual([10, 10, 20, 20, 30, 30, 40, 40])!.high / usual([10, 10, 20, 20, 30, 30, 40, 40])!.low });
  assert.ok(spread.time.wide > 2.5 && spread.time.wide < 4, "how wide the range was, as high over low");
});

test("one crew member under two names is one history; the handle in a run id comes first", () => {
  const r = backtest([...rows(5), ...rows(5, { character: "Navigator" }), ...rows(2, { character: "Anyone", run: "e1:q1:scout:1" }), row({ character: "Stranger" }), row({ kind: "expedition" })], o);
  assert.deepEqual([r.lines, r.questLines, r.byName, r.byHandle, r.nobody, r.renamed], [14, 13, 10, 2, 1, 1]);
  assert.deepEqual(r.members.map((m) => [m.who, m.quests, m.time.n]), [["scout", 12, 4]], "by name alone, neither five would ever have reached eight");
});

test("a plan's later step is forecast from what was known when the plan was approved, not from its own earlier steps", () => {
  // Two quick quests, then a plan of two whose first step takes ten times as long and is back before the second goes.
  const r = backtest([...rows(2), row({ expedition: "e1", quest: "q1", seconds: 600 }), row({ expedition: "e1", quest: "q2" })], { ...o, min: 1, last: 1 });
  near(r.together.time, { n: 2, inside: 0.5, above: 0.5, below: 0 });
  // (Forecast from the first step, the second would have come in under its range: 60 s beside 600.)
  const next = backtest([...rows(2), row({ expedition: "e1", quest: "q1", seconds: 600 }), row({ expedition: "e2", quest: "q1" })], { ...o, min: 1, last: 1 });
  near(next.alone.time, { n: 3, inside: 1 / 3, above: 1 / 3, below: 1 / 3 }, "the next plan does know it");
});

test("the quests that went with others are scored apart from those that went alone", () => {
  const r = backtest([
    ...rows(8),
    row({ expedition: "e1", quest: "q1" }), row({ expedition: "e1", quest: "q2", seconds: 600 }),
    row({ expedition: "e2", quest: "q1" }), row({ expedition: "e2", quest: "q2", character: "Scribe" }),
    row({ expedition: "e3", quest: "q1" }), row(),
  ], o);
  assert.deepEqual([r.quests, r.together.quests, r.alone.quests], [14, 4, 10]);
  near(r.together.time, { n: 3, inside: 2 / 3, above: 1 / 3 });
  near(r.together.cost, { n: 3, inside: 1 });
  near(r.alone.time, { n: 2, inside: 1 });
  near(r.time, { n: 5, inside: 0.8 });
  const scout = r.members.find((m) => m.who === "scout")!;
  assert.deepEqual([scout.time.n, scout.timeTogether.n, scout.timeTogether.inside], [5, 3, 2 / 3]);
  const text = formatBacktest(r);
  assert.match(text, /Quests that went with others \(.*\): 4\n  time\s+3 forecast\s+67% inside/);
  assert.match(text, /Quests that went alone \(.*\): 10\n  time\s+2 forecast\s+100% inside/);
  assert.match(text, /@scout: 13 quests\n  time .*\n  time, with others\s+3 forecast/);
});

test("whole plans: how long the crew were out, beside the steps' times all at once, one by one and as they went", () => {
  const history = [...rows(8, { seconds: 100 }), ...rows(8, { character: "Warden", seconds: 200, usd: 2 }), ...rows(8, { character: "Artificer", seconds: 300, usd: 3 })];
  // A step of a plan: who, when it went (seconds into the plan's hour) and what else. Each takes what its crew member always has.
  const TAKES: Record<string, { seconds: number; usd: number }> = { Scout: { seconds: 100, usd: 1 }, Warden: { seconds: 200, usd: 2 }, Artificer: { seconds: 300, usd: 3 }, Scribe: { seconds: 50, usd: 1 } };
  const plan = (expedition: string, ...steps: [character: string, at: number, more?: Partial<Row>][]) => {
    const h = hour;
    return steps.map(([character, at, more], i) => row({ expedition, quest: `q${i + 1}`, character, time: when(h, at), ...TAKES[character], ...more }));
  };
  const r = backtest([
    ...history,
    ...plan("e1", ["Scout", 0], ["Artificer", 0], ["Warden", 300]),         // two together, then one: out 500 s. At once 300, one by one 600, as they went 500.
    ...plan("e2", ["Scout", 0], ["Warden", 100]),                           // one after the other: 300. At once 200, one by one 300.
    ...plan("e3", ["Scout", 0], ["Warden", 0, { runtime: "copilot" }]),     // both at once: 200. One by one 300. (No cost: a runner.)
    ...plan("e4", ["Scout", 0], ["Warden", 100, { status: "stopped" }]),    // a quest stopped: what it took isn't what the plan takes
    ...plan("e5", ["Scout", 0], ["Scribe", 100]),                           // a quest nobody has a number for
    ...plan("e6", ["Scout", 0]),                                            // one quest: not a plan
    ...plan("e7", ["Scout", 0], ["Warden", 1000, { usd: 5 }]),              // a long wait between: 1,200, more than any order's 300. And 6 dollars beside 3.
    ...plan("e8", ["Scout", 0, { status: "stopped" }], ["Warden", 0, { status: "error" }]), // every quest stopped or broke: still a plan that went out
  ], o);
  const { atOnce, inTurn, asWent, bound, cost, ...counts } = r.plans;
  assert.deepEqual(counts, { expeditions: 7, broken: 2, short: 1, unpriced: 1 });
  near(atOnce, { n: 4, inside: 0.25, above: 0.75, below: 0 });
  near(inTurn, { n: 4, inside: 0.25, above: 0.25, below: 0.5 });
  near(asWent, { n: 4, inside: 0.75, above: 0.25, below: 0, off: 0 });
  assert.deepEqual(bound, { inside: 0.75, below: 0, above: 0.25 }, "no order's range could have held the long wait");
  near(cost, { n: 3, inside: 2 / 3, above: 1 / 3, off: 0 });
  const text = formatBacktest(r);
  assert.match(text, /Whole plans: 7 expeditions sent two or more quests\. Left out: 2 with a quest that was stopped or broke, 1 with a quest that had too little history\. 1 have a time and no cost\./);
  assert.match(text, /time, all at once\s+4 forecast\s+25% inside[^\n]*\n  time, one by one\s+4 forecast[^\n]*\n  time, as they went\s+4 forecast\s+75% inside/);
  assert.match(text, /holds at most 75% of them: 0% took less than the longest step's low, 25% more than every step's high added up\./);
  const costAt = text.search(/cost at API prices\s+3 forecast/);
  assert.ok(costAt > text.indexOf("time, as they went"), "a plan's time before its cost");
});

test("what a share is good to: less for few, and less again when an expedition's quests go the same way", () => {
  // Forty quests, half inside: the Scout's always take what they always have, the Warden's each longer than any before.
  const history = () => [...rows(8), ...rows(8, { character: "Warden" })];
  const quest = (i: number, expedition: string) => (i % 2 ? row({ expedition, quest: `q${i}` }) : row({ expedition, quest: `q${i}`, character: "Warden", seconds: 1000 * (i + 1), usd: 10 * (i + 1) }));
  const apart = backtest([...history(), ...Array.from({ length: 40 }, (_, i) => quest(i, `own${i}`))], o).time;
  // …and the same forty in four expeditions, each all one crew member's: all in, or all out.
  const sameWay = backtest([...history(), ...Array.from({ length: 40 }, (_, i) => quest(i % 2 + 2 * Math.floor(i / 2), `four${(i % 2) + 2 * Math.floor(i / 20)}`))], o).time;
  near(apart, { n: 40, inside: 0.5 });
  near(sameWay, { n: 40, inside: 0.5 });
  assert.ok(apart.lo > 0.3 && apart.lo < 0.4 && apart.hi > 0.6 && apart.hi < 0.7, `each on its own: ${apart.lo} to ${apart.hi}`);
  assert.ok(sameWay.lo < 0.15 && sameWay.hi > 0.85, `drawn again by expedition: ${sameWay.lo} to ${sameWay.hi}`);
  assert.deepEqual(backtest([...rows(8), ...rows(40)], o).time, backtest([...rows(8), ...rows(40)], o).time, "the same every time");
  const few = backtest([...rows(8), ...rows(4)], o).time;
  assert.ok(few.inside === 1 && few.hi === 1 && few.lo > 0.45 && few.lo < 0.55, `four of four is no proof of all: ${few.lo}`);
  assert.deepEqual([backtest([], o).time.lo, backtest([], o).time.hi], [0, 1], "and nothing is good to anything");
});

test("saved plan boards: whether a step's words say who did it, and a plan's time by its own markers", () => {
  const byName = (name: string) => NAMES[name];
  const broke = {
    v: 1, run: "e1", savedAt: 1,
    steps: [{ n: 1, text: "Scout maps the SECRET parser" }, { n: 2, text: "For the Warden to review: Artificer builds the fix", after: [1] }, { n: 3, text: "Then it's tidied", after: [2, "x"] }, { n: 4, text: "Scribe writes it up" }],
    done: [{ n: 1, who: "Scout", report: "SECRET-REPORT" }, { n: 2, who: "Artificer", report: "r" }, { n: 9, who: "Scout", report: "a step the plan no longer has" }, { n: 4, who: "Stranger", report: "r" }],
    unfinished: [{ n: 3, who: "Warden", report: "r", why: "a check still fails" }],
  };
  const board = boardOf(broke, byName);
  assert.deepEqual(board, {
    run: "e1", steps: [{ n: 1, text: "Scout maps the SECRET parser" }, { n: 2, text: "For the Warden to review: Artificer builds the fix", after: [1] }, { n: 3, text: "Then it's tidied", after: [2] }, { n: 4, text: "Scribe writes it up" }],
    back: [{ n: 1, who: "scout", finished: true }, { n: 2, who: "artificer", finished: true }, { n: 9, who: "scout", finished: true }, { n: 3, who: "warden", finished: false }],
  });
  for (const not of [null, "a board", [], { ...broke, v: 2 }, { ...broke, run: 5 }, { ...broke, done: undefined }, { ...broke, steps: [{ n: "1", text: "t" }] }, { ...broke, steps: [{ n: 1 }] }]) assert.equal(boardOf(not, byName), undefined);

  const history = [...rows(8, { seconds: 100 }), ...rows(8, { character: "Warden", seconds: 200 })];
  const h = hour;
  const went = [row({ expedition: "e2", quest: "q1", time: when(h, 0), seconds: 100 }), row({ expedition: "e2", quest: "q2", character: "Warden", time: when(h, 100), seconds: 200 })];
  const whole = boardOf({ v: 1, run: "e2", steps: [{ n: 1, text: "Scout looks" }, { n: 2, text: "Warden reviews", after: [1] }], done: [{ n: 1, who: "Scout", report: "r" }, { n: 2, who: "Warden", report: "r" }] }, byName)!;
  const notOnLog = { ...whole, run: "e9" };
  const r = backtest([...history, ...went], { ...o, boards: [board!, whole, notOnLog], crew: GUILD });
  const { time, ...counts } = r.boards;
  assert.deepEqual(counts, { read: 3, steps: 7, named: 6, right: 6, firstNamed: 5, whole: 1 }, "the step that leads with who it's for is right only by the rule as it is now");
  near(time, { n: 1, inside: 1, off: 0 });
  const unmarked = backtest([...history, ...went], { ...o, boards: [{ ...whole, steps: whole.steps.map(({ n, text }) => ({ n, text })) }], crew: GUILD });
  near(unmarked.boards.time, { n: 1, inside: 0, above: 1 }, "(without its marker the plan would be forecast as both at once: 200 s beside 300)");
  const text = formatBacktest(r);
  assert.match(text, /Saved plan boards: 3 read/);
  assert.match(text, /Who a step is for: 6 of 7 steps that came back are right by the step's words \(5 by the first named, the rule before\); 1 name nobody\./);
  assert.match(text, /time, by \(after\)\s+1 forecast\s+100% inside/);
  assert.equal(/SECRET|parser|tidied/.test(text) || /SECRET|parser|tidied/.test(JSON.stringify(r)), false, "nothing of a plan's words");
  assert.match(formatBacktest(backtest(history, o)), /Saved plan boards: 0 read[^\n]*\n  No step on them came back/);
});

// The feed's lines as the camp writes them (events.service.ts), with made-up words.
const planned = (expeditionId: string, steps: { n: number; text: string; after?: unknown[] }[], more: Record<string, unknown> = {}) => ({ type: "plan", steps, expeditionId, time: when(0), seq: 1, ...more });
const sends = (expeditionId: string, name: unknown, step?: unknown, more: Record<string, unknown> = {}) => ({ type: "dispatch", who: name, emoji: "x", questId: "q", brief: "SECRET-BRIEF", ...(step === undefined ? {} : { step }), expeditionId, ...more });
const byName = (name: string) => NAMES[name];

test("the feed's plans: each run's plan as it stood and who was sent for which step, and nothing else of the feed", () => {
  const runs = feedRuns([
    null, "a line of text", planned("", [{ n: 1, text: "Scout looks" }]),
    sends("lone", "Scout", 1),                                                             // a run with no plan: a chat, a plan of one step
    planned("e1", [{ n: 1, text: "Scout maps the SECRET parser" }, { n: 2, text: "Warden reviews", after: [1, "x"] }], { done: [1] }),
    planned("e1", [{ n: 1 } as never]), planned("e1", []),                                 // neither reads as a plan
    sends("e1", "Navigator", 1), sends("e1", "Stranger", 2), sends("e1", "Warden", undefined, { helperOf: "q0" }), sends("e1", "Warden", 2, { seat: 0 }), sends("e1", "Warden", "2"),
    sends("e1", 5, 1), { type: "text", who: "Scout", text: "SECRET-WORDS", expeditionId: "e1" },
  ], byName);
  assert.deepEqual(runs, [{
    run: "e1", plans: [{ at: 5, steps: [{ n: 1, text: "Scout maps the SECRET parser" }, { n: 2, text: "Warden reviews", after: [1] }], picked: true }],
    sent: [{ at: 8, step: 1, who: "scout", helper: false }, { at: 9, step: 2, helper: false }, { at: 10, who: "warden", helper: true }, { at: 11, step: 2, who: "warden", helper: true }, { at: 12, who: "warden", helper: false }],
  }]);
  assert.deepEqual(feedRuns([], byName), []);
});

test("the feed's plans: who a step's words say beside who was sent, and the plan's time by its markers beside how long they were out", () => {
  const TAKES: Record<string, number> = { Scout: 100, Warden: 200, Artificer: 300, Scribe: 50 };
  const history = [...rows(8, { seconds: 100 }), ...rows(8, { character: "Warden", seconds: 200 }), ...rows(8, { character: "Artificer", seconds: 300 })];
  const went = (expedition: string, ...quests: [character: string, at: number, more?: Partial<Row>][]) => {
    const h = hour;
    return quests.map(([character, at, more], i) => row({ expedition, quest: `q${i + 1}`, character, time: when(h, at), seconds: TAKES[character], ...more }));
  };
  const two = [{ n: 1, text: "Scout looks" }, { n: 2, text: "Warden reviews" }];
  const feed = feedRuns([
    // As written, the second step waiting for the first, and a last step that is the lead's own: out 400 s.
    planned("f1", [{ n: 1, text: "Scout maps the SECRET parser" }, { n: 2, text: "For the Warden to review: Artificer builds the fix", after: [1] }, { n: 3, text: "Then what was done is said" }]),
    sends("f1", "Scout", 1), sends("f1", "Artificer", 2),
    // The words say the Warden twice (400 s by the marker); the Scout went both times, and was out 200.
    planned("f2", [{ n: 1, text: "Warden reviews it" }, { n: 2, text: "Warden checks it again", after: [1] }]), sends("f2", "Scout", 1), sends("f2", "Navigator", 2),
    // Changed as it ran: each step is checked against the plan that stood when it went.
    planned("f3", two), sends("f3", "Scout", 1), planned("f3", [two[0], { n: 2, text: "Artificer builds" }]), sends("f3", "Artificer", 2),
    planned("f4", two), sends("f4", "Scout", 1), sends("f4", "Warden", 2),                 // nothing of it on the log
    planned("f5", two), sends("f5", "Scout", 1), sends("f5", "Warden", 2),                 // a quest of its was stopped
    planned("f6", two), sends("f6", "Scout", 1),                                           // the Warden's step never went
    planned("f7", [two[0], { n: 2, text: "Then it is tidied" }]), sends("f7", "Scout", 1), sends("f7", "Warden", 2), // a step that went names nobody
    planned("f8", [two[0], { n: 2, text: "Scribe writes it up" }]), sends("f8", "Scout", 1), sends("f8", "Scribe", 2), // …and one for someone with no history
    planned("f9", two, { done: [1] }), sends("f9", "Warden", 2),                           // picked up part-way
    // The same plan standing twice is one plan. A second crew member for a step, a send with no step, a helper's, a step the plan hasn't, a name nobody has.
    planned("f10", two), sends("f10", "Scout", 1), planned("f10", two), sends("f10", "Warden", 2), sends("f10", "Artificer", 2),
    sends("f10", "Scout"), sends("f10", "Scribe", 1, { helperOf: "q1" }), sends("f10", "Scout", 9), sends("f10", "Stranger", 1),
    sends("f0", "Scout", 1), planned("f0", two),                                           // sent before any plan stood
  ], byName);
  const lines = [
    ...history,
    ...went("f1", ["Scout", 0], ["Artificer", 100]),
    ...went("f2", ["Scout", 0], ["Scout", 100]),
    ...went("f3", ["Scout", 0], ["Artificer", 0]),
    ...went("f5", ["Scout", 0], ["Warden", 0, { status: "stopped" }]),
    ...went("f6", ["Scout", 0]),
    ...went("f7", ["Scout", 0], ["Warden", 0]),
    ...went("f8", ["Scout", 0], ["Scribe", 0]),
    ...went("f9", ["Warden", 0]),
    ...went("f10", ["Scout", 0], ["Warden", 0], ["Artificer", 200]),
  ];
  const r = backtest(lines, { ...o, plans: feed, crew: GUILD });
  const { who: now, firstNamed, whoRan, time, atOnce, inTurn, asSent, shown, ...counts } = r.feed;
  assert.deepEqual(counts, {
    read: 11, steps: 18, named: 17, twice: 1, loose: 4, unknown: 1, idle: 2, idleNamed: 1, marked: 2,
    left: { noLog: 2, changed: 1, picked: 1, broken: 1, unsent: 1, unnamed: 1, short: 1 },
  });
  assert.deepEqual([now.n, now.right, firstNamed.n, firstNamed.right], [18, 15, 18, 14], "the step that leads with who it's for is right only by the rule as it is now");
  assert.ok(now.share === 15 / 18 && now.lo > 0.4 && now.lo < 0.7 && now.hi > 0.94, `what the share is good to, drawn again by expedition (one run got both of its steps wrong): ${now.lo} to ${now.hi}`);
  assert.deepEqual([whoRan.n, whoRan.right], [12, 8], "in the six plans that ran whole: f2's two, f7's step that names nobody, and f6's step for the Warden that nobody did");
  near(time, { n: 3, inside: 1 / 3, below: 1 / 3, above: 1 / 3 });       // f1 as it went; f2 400 beside 200; f10 200 beside 500
  near(atOnce, { n: 3, inside: 1 / 3, below: 0, above: 2 / 3 }, "(without its marker f1 would be 300 beside 400)");
  near(inTurn, { n: 3, inside: 1 / 3, below: 1 / 3, above: 1 / 3 });
  near(asSent, { n: 3, inside: 2 / 3, below: 0, above: 1 / 3 }, "by who went, f2 is the Scout's 100 s twice");
  near(shown, { n: 6, inside: 2 / 6, below: 2 / 6, above: 2 / 6 }, "as a card would have said it: f6 forecast with a step that never went, f7 with no time for one that did");
  const text = formatBacktest(r);
  assert.match(text, /The feed's plans: 11 expeditions with a plan of two or more steps/);
  assert.match(text, /of the 18 steps someone was sent for/);
  assert.match(text, /by the step's words: 15 of 18 \(83%; \d+%–\d+%\)\s+→ too few to say/);
  assert.match(text, /by the first named, the rule before: 14 of 18 \(78%; /);
  assert.match(text, /1 name nobody; for 1 someone else went as well, later\. Sends left out: 4 that are no step's \(no step number, or a helper's\), 1 by a name nobody known has\./);
  assert.match(text, /Nobody was sent by its number for 2 steps of the plans that ran with nothing stopped or broken; 1 of those name a crew member,/, "f1's last step is the lead's own; f6's names the Warden");
  assert.match(text, /with those counted as wrong, in those plans: 8 of 12 \(67%; /);
  assert.match(text, /3 plans that went as written\. Left out: 2 with no quest on the log, 1 whose plan was changed as it ran, 1 picked up part-way, 1 with a quest that was stopped or broke, 1 with a step for a crew member that never went by its number, 1 with a step that went and names nobody, 1 with a step for someone with too little history\./);
  assert.match(text, /time, by \(after\)\s+3 forecast\s+33% inside[^\n]*\n  …all at once\s+3 forecast[^\n]*\n  …one by one\s+3 forecast[^\n]*\n  …by who went\s+3 forecast\s+67% inside/);
  assert.match(text, /\(2 of the 3 have an \(after\) marker/);
  assert.match(text, /time, as shown\s+6 forecast\s+33% inside/);
  assert.equal(/SECRET|parser|tidied|checks it again/.test(text) || /SECRET|parser|tidied|checks it again/.test(JSON.stringify(r)), false, "nothing of a plan's words, or of a brief's");
  assert.match(formatBacktest(backtest(history, o)), /The feed's plans: none read\./);
  // The log's own scores are what they were with no feed read.
  const { feed: _with, ...withFeed } = r, { feed: _without, ...without } = backtest(lines, { ...o, crew: GUILD });
  assert.deepEqual(withFeed, without);
});

test("who a step is for holds at four in five, going by what the share is good to", () => {
  const s = (lo: number, hi: number, n = 40): Share => ({ n, right: Math.round(n * (lo + hi) / 2), share: (lo + hi) / 2, lo, hi });
  assert.equal(whoVerdict(s(0.9, 1, 0)), "nothing to go by");
  assert.equal(whoVerdict(s(WHO_HOLDS, 0.95)), "holds");
  assert.equal(whoVerdict(s(WHO_HOLDS - 0.01, 0.95)), "too few to say", "88% of 40 can't be told from 80%");
  assert.equal(whoVerdict(s(0.5, WHO_HOLDS - 0.01)), "doesn't hold");
});

test("what a score comes to goes by what it's good to, not by the share alone", () => {
  const s = (lo: number, hi: number, n = 40): Score => ({ n, inside: (lo + hi) / 2, lo, hi, below: 0, above: 0, over: 0.5, factor: 1, off: 0, wide: 2 });
  assert.equal(verdict(s(0.4, 0.6, 0)), "nothing to go by");
  assert.match(verdict(s(0.1, HOLDS - 0.01)), /^too narrow/);
  assert.equal(verdict(s(HOLDS - 0.01, 0.6)), "too few to say", "45% of 40 can't be told from 35%");
  assert.equal(verdict(s(HOLDS, 0.48)), "holds, a little narrow");
  assert.equal(verdict(s(0.42, 0.55)), "holds, about right");
  assert.equal(verdict(s(0.6, 0.8)), "holds, wider than it needs to be");
  assert.match(verdict(s(0.4, 0.55), 0.8), /^too narrow/, "a range meant for more has to hold more");
  assert.deepEqual([holds(s(HOLDS, 0.5)), holds(s(HOLDS - 0.01, 0.9)), holds(s(0.5, 0.6, 0)), holds(s(0.5, 0.7), 0.8)], [true, false, false, false]);
});

// ---------- the outpost's own log ----------
test("the outpost's own log: history written under one theme pack reads under another", () => {
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  const entry = (more: Record<string, unknown> = {}) => ({ ...row(), task: "t", result: "r", model: "claude-opus-5-5", turns: 1, usage, costUsd: 0.5, usd: undefined, ...more });
  const add = (...entries: object[]) => appendFileSync("camp/quest-log.jsonl", entries.map((e) => JSON.stringify(e) + "\n").join(""));
  add(...Array.from({ length: 5 }, () => entry()));
  const plan = "1. Scout maps the parser\n2. (after 1) Artificer builds the fix";
  assert.deepEqual(forecast(plan).steps, [{ n: 1, who: "scout", status: "short", have: 5, need: MIN_QUESTS }, { n: 2, who: "artificer", status: "short", have: 0, need: MIN_QUESTS }]);

  setPack("starship");
  add(entry({ character: "Navigator" }), entry({ character: "Navigator" }), entry({ character: "Anyone", run: "e1:q1:scout:1" }), entry({ character: "Commander", kind: "expedition" }));
  const f = forecast("1. Navigator maps the parser\n2. (after 1) Engineer builds the fix\n3. Commander sums it up", { project: "alpha" });
  assert.deepEqual(f.steps[0], { n: 1, who: "scout", status: "usual", from: "all", quests: 8, seconds: flat, cost: { mid: 0.5, low: 0.5, high: 0.5, quests: 8, estimate: false } });
  assert.deepEqual(f.steps[2], { n: 3, status: "nobody" }, "the lead writes the plan and is no step's crew member");
  assert.deepEqual([f.seconds, f.chain, f.usd, f.timed, f.costed], [flat, [1], { mid: 0.5, low: 0.5, high: 0.5, estimate: false }, 1, 1]);
  setPack("guild");
  const back = forecast(planSteps(plan)).steps[0];
  assert.ok(back.status === "usual" && back.quests === 8, "and under the first pack again");
});

// ---------- A ticket's Start step ----------
test("a ticket's Start step: the Engineer's usual as each expedition began, beside their first quest of it", () => {
  const art = (more: Partial<Row> = {}) => row({ character: "Artificer", ...more });
  const lines: Row[] = [
    ...rows(8, { character: "Artificer" }), // history: a minute each
    // The lead ran it: its own line, then two of the Artificer's quests, the first as usual and the second ten times as long.
    row({ kind: "expedition", character: "Quartermaster", expedition: "led" }),
    art({ expedition: "led", quest: "q1" }), art({ expedition: "led", quest: "q2", seconds: 600 }),
    art({ expedition: "direct", quest: "q1", seconds: 600 }), // straight to them, and long
    row({ expedition: "scouting", quest: "q1" }),             // someone else's expedition is none of theirs
    art(),                                                    // a line that names no expedition is in none
  ];
  const starts = [{ run: "led", ticket: true, opening: true }, { run: "direct", ticket: false, opening: true }, { run: "scouting", ticket: true, opening: true }];
  const s = backtest(lines, { ...o, starts }).starts;
  assert.equal(s.who, "artificer");
  assert.deepEqual([s.expeditions, s.short, s.marked], [2, 0, 2]);
  assert.deepEqual([s.first.n, s.first.inside], [2, 0.5]);
  assert.deepEqual([s.led.n, s.led.inside, s.direct.n, s.direct.inside], [1, 1, 1, 0], "the lead's expeditions apart from those that went straight to them");
  assert.deepEqual([s.every.n, s.every.inside], [3, 1 / 3], "a later quest of the expedition is set beside the number its start showed");
  assert.deepEqual([s.tickets.n, s.tickets.inside, s.opening.n, s.opening.inside], [1, 1, 2, 0.5], "and by how each began, where the turns say");

  const bare = backtest(lines, o);
  assert.deepEqual([bare.starts.first.n, bare.starts.marked, bare.starts.tickets.n, bare.starts.opening.n], [2, 0, 0, 0], "with no turns given, nothing is told of how each began");
  assert.deepEqual([backtest(lines, { ...o, start: "scout" }).starts.who, backtest(lines, { ...o, start: "scout" }).starts.expeditions], ["scout", 1], "anyone's can be asked for");

  const said = formatBacktest(backtest(lines, { ...o, starts }));
  assert.match(said, /A ticket's Start step: @artificer's usual quest as it stood when each expedition began/);
  assert.match(said, /time, first\s+2 forecast\s+50% inside/);
  assert.match(said, /…from a ticket\s+1 forecast\s+100% inside/);
  assert.match(formatBacktest(bare), /How each began \(from a ticket, or opening a conversation\): no conversation's turns were read\./);
});

test("the Start step's number is from what had ended when the expedition began, not when its first quest went", () => {
  const h = 9000;
  const art = (time: string, more: Partial<Row> = {}): Row => ({ time, kind: "quest", character: "Artificer", status: "done", seconds: 60, usd: 1, ...more });
  const history = Array.from({ length: MIN_QUESTS - 1 }, (_, i) => art(when(h + i)));
  // One more of theirs ends after the lead's line of "late" and before its first quest goes.
  const between = art(when(h + 10, 60), { expedition: "other", quest: "q1" });
  const first = art(when(h + 10, 600), { expedition: "late", quest: "q1" });
  const lead: Row = { time: when(h + 10), kind: "expedition", character: "Quartermaster", status: "done", seconds: 900, expedition: "late" };
  const withLead = backtest([...history, lead, between, first], o).starts;
  assert.deepEqual([withLead.expeditions, withLead.short, withLead.first.n], [2, 2, 0], "one short of enough when the lead started: no number was shown");
  const without = backtest([...history, between, first], o).starts;
  assert.deepEqual([without.expeditions, without.short, without.first.n], [2, 1, 1], "sent straight to them, it began when the quest did");
});

// ---------- What's shown ----------
test("what's shown: the Engineer's usual quest, and a time on the Engineer's steps of a plan and no other", () => {
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  const entry = (more: Record<string, unknown> = {}) => ({ ...row(), task: "t", result: "r", model: "claude-opus-5-5", turns: 1, usage, costUsd: 0.5, usd: undefined, ...more });
  const all = [...Array.from({ length: 8 }, () => entry({ character: "Artificer", seconds: 120, project: "alpha" })), ...Array.from({ length: 8 }, () => entry())] as never[];
  const two = { mid: 120, low: 120, high: 120 };
  assert.equal(SHOWN_FOR, "artificer");
  assert.deepEqual(memberUsual("artificer", { project: "alpha", all }), { seconds: two, quests: 8, from: "project" }, "a time and what it's from: no cost");
  assert.deepEqual(memberUsual("artificer", { all }), { seconds: two, quests: 8, from: "all" }, "all of theirs when the project has too few");
  assert.equal(memberUsual("scout", { all }), undefined, "nobody else's is shown, history or not");
  assert.equal(memberUsual("quartermaster", { all }), undefined);
  assert.equal(memberUsual("artificer", { all: all.slice(0, 7) }), undefined, "and nothing from too little history");

  const plan = "1. Scout maps the parser\n2. (after 1) Artificer builds the fix\n3. (after 2) Warden reads it\n4. (after 3) Artificer fixes what the Warden found";
  assert.deepEqual(stepEstimates(plan, { project: "alpha", all }), [{ n: 2, seconds: two, quests: 8, from: "project" }, { n: 4, seconds: two, quests: 8, from: "project" }], "the Scout has history too, and no time");
  assert.deepEqual(stepEstimates(planSteps(plan), { all: all.slice(0, 7) }), [], "too little history: no step has one");
  assert.deepEqual(stepEstimates("1. Scout maps it\n2. Scribe writes it up", { all }), []);
  setPack("starship");
  assert.deepEqual(stepEstimates("1. Navigator maps it\n2. Engineer builds it", { all }).map((e) => e.n), [2], "by whatever the pack calls them");
  setPack("guild");
});
