// The weekly Rules report (reports.service.ts): what was added, changed and retired in the week, what
// was cleared from the archive, the places near their cap and the rules that keep breaking, from a
// hand-made rules file and health log; when it's due, and that an outpost with no rules gets none.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("rules-report");
const Rep = await import("./reports.service.ts");
const R = await import("../../stores/rules.store.ts");
const { HEALTH_PATH } = await import("../../stores/rulehealth.store.ts");
const { weekSpan } = await import("../../utils/helpers.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

type Rule = import("../../stores/rules.store.ts").Rule;
const week = Rep.weekOf(new Date(2026, 10, 18)); // the week of Monday 11/16/2026
const { from } = weekSpan(week);
const at = (days: number) => new Date(from + days * 86_400_000 + 3_600_000).toISOString();
let n = 0;
const rule = (place: string, text: string, added: string, more: Partial<Rule> = {}): Rule =>
  ({ id: `r_${n++}`, place: place as Rule["place"], text, evidence: [], added, approvedBy: "you", history: [{ time: added, change: "added" }], ...more });

test("the week's rules: added, changed, retired, cleared, near the cap, and breaking", () => {
  const before = at(-20);
  const added = rule("camp", "Sign every commit", at(1));
  const reworded = rule("agent:scout", "Cite a source for every claim", before, { history: [{ time: before, change: "added" }, { time: at(2), change: "reworded", before: "Cite sources" }] });
  const breaking = rule("camp", "Show the text before posting", before);
  const filler = Array.from({ length: 11 }, (_, i) => rule("camp", `Standing rule ${i}`, before));
  const gone = { ...rule("camp", "Use tabs for indentation", before), retired: at(3), reason: "It hasn't borne on a run in 9 weeks." };
  const lastWeek = { ...rule("camp", "Lint before every commit", before), retired: at(-5) };
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [added, reworded, breaking, ...filler], archive: [gone, lastWeek],
    tombstones: [{ id: "r_old", place: "camp", added: at(-60), retired: at(-10), removed: at(4), text: "Deploy only on Mondays" }] }));
  const review = (verdict: string, run: string) => JSON.stringify({ time: at(2), rule: breaking.id, run, by: "review", verdict });
  writeFileSync(HEALTH_PATH, [review("broke", "a"), review("broke", "b"), review("broke", "c"), review("held", "d")].join("\n") + "\n");

  const r = Rep.rulesReportFacts(week, from + 6 * 86_400_000);
  assert.deepEqual(r.added.map((x) => [x.name, x.text]), [["Everyone", "Sign every commit"]]);
  assert.deepEqual(r.changed.map((x) => [x.change, x.text]), [["reworded", "Cite a source for every claim"]]);
  assert.deepEqual(r.retired.map((x) => x.text), ["Use tabs for indentation"]);
  assert.deepEqual(r.cleared.map((x) => x.text), ["Deploy only on Mondays"]);
  assert.deepEqual(r.nearCap, [{ place: "camp", name: "Everyone", held: 13, cap: 15 }]);
  assert.deepEqual(r.breaking.map((x) => [x.text, x.held, x.broke]), [["Show the text before posting", 1, 3]]);

  const text = Rep.rulesReportText(r);
  for (const h of ["## Added", "## Changed", "## Retired", "## Cleared from the archive", "## Near the cap", "## Keep breaking"]) assert.ok(text.includes(h), h);
  assert.ok(text.includes("- (Everyone) Use tabs for indentation (It hasn't borne on a run in 9 weeks)"));
  assert.ok(text.includes("- Everyone: 13 of 15"));
  assert.ok(text.includes("held 1, broke 3 in the last 30 days"));

  // Due once Friday afternoon has come, written once.
  assert.deepEqual(Rep.rulesReportsDue(new Date(from + 4 * 86_400_000 + 10 * 3_600_000)).includes(week), false, "Friday morning: not yet");
  assert.ok(Rep.rulesReportsDue(new Date(from + 4 * 86_400_000 + 16 * 3_600_000)).includes(week));
  Rep.writeRulesReport(week);
  assert.ok(Rep.readRulesReport(week)?.startsWith("# Rules, "));
  assert.equal(Rep.rulesReportsDue(new Date(from + 5 * 86_400_000)).includes(week), false);
});

test("a quiet week says so, and an outpost with no rules gets no report", () => {
  rmSync(HEALTH_PATH, { force: true });
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [rule("camp", "Sign every commit", at(-30))], archive: [], tombstones: [] }));
  const quiet = Rep.rulesReportFacts(week);
  assert.ok(Rep.rulesReportText(quiet).includes("Nothing changed in the rules this week"));
  writeFileSync(R.RULES_PATH, JSON.stringify({ version: 1, rules: [], archive: [], tombstones: [] }));
  assert.deepEqual(Rep.rulesReportsDue(new Date(from + 5 * 86_400_000)), []);
});

test("a chronicle or a rules report written again is swapped in whole, never written over in place", () => {
  const twice = (path: string, first: () => void, second: () => void) => {
    first();
    const ino = statSync(path).ino;
    second();
    assert.notEqual(statSync(path).ino, ino, path);
    assert.deepEqual(readdirSync(dirname(path)).filter((f) => !f.endsWith(".md")), [], "nothing left beside it");
  };
  const chronicle = `camp/projects/p1/chronicle/${week}.md`;
  twice(chronicle, () => Rep.saveChronicle("p1", week, "First."), () => Rep.saveChronicle("p1", week, "Second."));
  assert.equal(readFileSync(chronicle, "utf8"), "Second.\n");
  const report = `${Rep.RULES_REPORTS}/${week}.md`;
  twice(report, () => Rep.writeRulesReport(week), () => Rep.writeRulesReport(week));
  assert.match(readFileSync(report, "utf8"), /^# Rules, /);
});
