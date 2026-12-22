import assert from "node:assert/strict";
import { test } from "node:test";
import { comparableLoad, compareReport, compareRuns, failuresOf, formatCompare, median, pastSpread, quantile, routeOf, summarize, unusedCssBytes, unusedJsBytes, type Metric, type Run } from "./stats.ts";

const m = (samples: number[], better: "lower" | "higher" = "lower"): Metric => summarize(samples, "ms", better);

test("median and quartiles read between neighbours", () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(quantile([1, 2, 3, 4, 5], 0.25), 2);
  assert.equal(quantile([10, 20], 0.95), 19.5);
  assert.ok(Number.isNaN(median([])));
});

test("summarize keeps the median and the spread, and leaves out what wasn't taken", () => {
  const s = summarize([12, null, 10, 30, undefined, 11, NaN, 13], "ms");
  assert.deepEqual(s.samples, [12, 10, 30, 11, 13]);
  assert.equal(s.median, 12);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
  assert.equal(s.q1, 11);
  assert.equal(s.q3, 13);
  assert.equal(summarize([], "ms").samples.length, 0);
});

test("a change is past the spread only when it's bigger than either run's spread, and over 0.1%", () => {
  assert.equal(pastSpread(m([100, 105, 110]), m([90, 95, 100])), false); // 10 apart, spread 10: not past it
  assert.equal(pastSpread(m([100, 105, 110]), m([80, 82, 84])), true);   // 23 apart, spreads 10 and 4
  assert.equal(pastSpread(m([100, 101, 102]), m([80, 120, 160])), false); // the after run varies by 80
  // A number that never varies (a file's size) moves past its spread with any change.
  assert.equal(pastSpread(m([500]), m([499])), true);
  assert.equal(pastSpread(m([500]), m([500])), false);
  // Under 0.1% is rounding, not a change.
  assert.equal(pastSpread(m([4]), m([4.003])), false);
  assert.equal(pastSpread(m([4]), m([4.01])), true);
});

test("compareRuns says better or worse by which way the number should go", () => {
  const a = { metrics: { t: m([100, 102, 104]), fps: m([30, 31, 32], "higher"), same: m([5, 6, 7]), old: m([1]) } };
  const b = { metrics: { t: m([50, 51, 52]), fps: m([20, 21, 22], "higher"), same: m([6, 6, 6]), fresh: m([3]) } };
  const rows = Object.fromEntries(compareRuns(a, b).map((r) => [r.key, r]));
  assert.equal(rows.t.verdict, "better");
  assert.equal(rows.t.change, -51);
  assert.equal(rows.t.pct, -50);
  assert.equal(rows.fps.verdict, "worse");
  assert.equal(rows.same.verdict, "same");
  assert.equal(rows.old.verdict, "gone");
  assert.equal(rows.fresh.verdict, "new");
  const table = formatCompare(compareRuns(a, b));
  assert.match(table, /^metric\s+unit\s+before\s+after\s+change\s+%\s+past spread/);
  assert.match(table, /\bt\s+ms\s+102\s+51\.0\s+-51\.0\s+-50%\s+better/);
  assert.doesNotMatch(formatCompare(compareRuns(a, b), { onlyMoved: true }), /^same /m);
});

const aRun = (o: Partial<Run> = {}): { file: string; run: Run } => ({ file: "r.json", run: {
  version: 1, date: "2026-12-22", commit: "abc", scriptCommit: "s1", dirty: false, passes: 2, machine: {}, load: { before: [], passes: [], max: 1 },
  comparable: true, notes: [], failures: [], metrics: { "load.t": m([5, 6]), "soak.replies": m([9]) }, ...o,
} });

test("comparing with a run that had a failed step says so first and ends with 1, unless told to go on", () => {
  const bad = aRun({ failures: [{ pass: 2, step: "view settings", why: "it didn't show" }], metrics: { "load.t": m([5]), "soak.replies": m([9]) } });
  for (const [x, y, when] of [[aRun(), bad, "after"], [bad, aRun(), "before"]] as const) {
    const r = compareReport(x, y);
    assert.equal(r.code, 1);
    assert.match(r.text, new RegExp(`^FAILED STEPS in the run ${when}:.*\\n  ${when}: pass 2: "view settings" failed: it didn't show`));
    const on = compareReport(x, y, { anyway: true });
    assert.equal(on.code, 0);
    assert.match(on.text, /^FAILED STEPS/);
  }
  const fine = compareReport(aRun(), aRun());
  assert.equal(fine.code, 0);
  assert.doesNotMatch(fine.text, /FAILED|weren't taken/);
});

test("a number some passes didn't take is marked; the soak, taken once, isn't", () => {
  const { text } = compareReport(aRun(), aRun({ metrics: { "load.t": m([5]), "soak.replies": m([9]) } }));
  assert.match(text, /^load\.t .* all → 1 of 2$/m);
  assert.match(text, /^soak\.replies .* no$/m);
  assert.match(text, /1 of the numbers weren't taken in every pass/);
  assert.match(compareReport(aRun(), aRun({ metrics: { "load.t": m([5, 6]) } })).text, /^soak\.replies .* gone +all → 0 of 1$/m);
});

test("a file from before failures were kept is read from its notes", () => {
  const old = aRun({ notes: ['pass 1: "view terminal" failed: section.term didn\'t show within 15s', "idle in front (60s): no requests"] });
  delete old.run.failures;
  assert.deepEqual(failuresOf(old.run), [{ pass: 1, step: "view terminal", why: "section.term didn't show within 15s" }]);
  assert.equal(compareReport(old, aRun()).code, 1);
  old.run.notes = ["the run stopped: no Chrome"];
  assert.equal(compareReport(old, aRun()).code, 1);
  old.run.notes = [];
  assert.equal(compareReport(old, aRun()).code, 0);
});

test("a run is comparable only when no pass started over the load limit", () => {
  assert.equal(comparableLoad([2.1, 4.99, 5]), true);
  assert.equal(comparableLoad([2.1, 5.01]), false);
});

test("routes group by path, with assets and the page's addresses as one each", () => {
  assert.equal(routeOf("GET", "/api/conversation?id=abc"), "GET /api/conversation");
  assert.equal(routeOf("GET", "/assets/index-abc.js"), "GET /assets/*");
  assert.equal(routeOf("GET", "/c/0000-1111"), "GET /c/:id");
  assert.equal(routeOf("POST", "/api/send"), "POST /api/send");
});

test("unused JS: inner ranges win over the function they're in", () => {
  // A 100-character script: the top level ran; a function at 10–60 never ran; inside it, 20–30 is a
  // block that (impossibly, but it shows the order) has a count; a function at 70–90 ran but its 80–90 block didn't.
  const fns = [
    { ranges: [{ startOffset: 0, endOffset: 100, count: 1 }] },
    { ranges: [{ startOffset: 10, endOffset: 60, count: 0 }, { startOffset: 20, endOffset: 30, count: 1 }] },
    { ranges: [{ startOffset: 70, endOffset: 90, count: 3 }, { startOffset: 80, endOffset: 90, count: 0 }] },
  ];
  assert.equal(unusedJsBytes(100, fns), 40 + 10);
});

test("unused CSS: the sheet less the union of the rules that matched", () => {
  const rules = [
    { startOffset: 0, endOffset: 10, used: true },
    { startOffset: 5, endOffset: 20, used: true }, // overlaps the first (a nested rule)
    { startOffset: 30, endOffset: 40, used: false },
    { startOffset: 50, endOffset: 60, used: true },
  ];
  assert.equal(unusedCssBytes(100, rules), 100 - 20 - 10);
  assert.equal(unusedCssBytes(10, []), 10);
});
