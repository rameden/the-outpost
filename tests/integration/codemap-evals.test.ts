// The map eval (evals/codemap.ts), offline: its labels are real definitions, its scoring holds a
// map to the budget, the baseline ranking runs, and the repo map (C2) is held to a floor.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { MAP_TASKS } from "../../evals/codemap-tasks.ts";
import { BUDGET, byName, layOutRepo, repoMap, scoreRanker, shows, stems, type Ranker } from "../../evals/codemap.ts";

enterSandbox("codemap-eval");
// The tags service's imports open the tools' prompt on stdin, which would keep the test running.
after(async () => (await import("../../src/tools/tools.tool.ts")).rl.close());

test("thirty tasks, each target a definition in its file", async () => {
  const { extractTags } = await import("../../src/services/code/tags.service.ts");
  assert.equal(MAP_TASKS.length, 30);
  assert.equal(new Set(MAP_TASKS.map((t) => t.id)).size, 30);
  for (const kind of ["named", "described", "indirect"] as const) assert.ok(MAP_TASKS.some((t) => t.kind === kind), kind);
  const repo = layOutRepo();
  try {
    for (const t of MAP_TASKS) for (const target of t.targets) {
      const tags = await extractTags(target.file, readFileSync(join(repo.root, target.file), "utf8"));
      assert.ok(tags?.some((x) => x.def && x.name === target.name), `${t.id}: ${target.name} isn't defined in ${target.file}`);
    }
  } finally { repo.done(); }
});

test("a map that shows every target scores 1, an empty one 0, and one over the budget is cut to it", async () => {
  const all = MAP_TASKS.flatMap((t) => t.targets.map((x) => `${x.file}: ${x.name}`));
  const perfect: Ranker = async ({ task }) => MAP_TASKS.find((t) => t.task === task)!.targets.map((x) => `${x.file}: ${x.name}`).join("\n");
  const padded: Ranker = async (i) => " ".repeat(BUDGET) + (await perfect(i));
  assert.equal((await scoreRanker(perfect)).all.recall, 1);
  assert.equal((await scoreRanker(async () => "")).all.recall, 0);
  const cut = await scoreRanker(padded);
  assert.equal(cut.all.recall, 0);
  assert.ok(cut.longest > BUDGET);
  assert.ok(all.length >= 30);
});

test("a target is shown only with its file and its whole name", () => {
  const t = { file: "src/billing/rules.mjs", name: "applyBillingRules" };
  assert.ok(shows("src/billing/rules.mjs\n  applyBillingRules(input)", t));
  assert.ok(!shows("src/billing/rules.mjs: applyBillingRulesNow", t));
  assert.ok(!shows("src/billing/other.mjs: applyBillingRules", t));
  assert.deepEqual(stems("drainWarehouseQueue"), ["drain", "wareh", "queue"]);
});

test("the baseline ranking (C1's tags by name) runs within the budget and misses what's a step away", { timeout: 60_000 }, async () => {
  const s = await scoreRanker(byName);
  assert.ok(s.longest <= BUDGET, `a map of ${s.longest} characters`);
  assert.equal(s.byKind.named.recall, 1); // a task that names its function finds it
  assert.ok(s.byKind.indirect.recall < 1); // and nothing by name reaches a step past it
});

// The floor sits well under what the map reaches (94% of targets, every indirect task whole, at
// 6,000 characters when it was set), so a small change to the ranking doesn't fail it; a ranking
// that stops following references, or stops reading the task, does.
test("the repo map (C2) finds what the task names, describes, and what's a step past it", { timeout: 120_000 }, async () => {
  const s = await scoreRanker(repoMap);
  assert.ok(s.longest <= BUDGET, `a map of ${s.longest} characters`);
  assert.equal(s.byKind.named.recall, 1);
  assert.ok(s.all.recall >= 0.8, `all: ${s.all.recall}`);
  assert.ok(s.byKind.described.recall >= 0.7, `described: ${s.byKind.described.recall}`);
  assert.ok(s.byKind.indirect.recall >= 0.8, `indirect: ${s.byKind.indirect.recall}`);
  assert.ok(s.byKind.indirect.whole >= 4, `indirect tasks whole: ${s.byKind.indirect.whole}`);
});
