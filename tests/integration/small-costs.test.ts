// What the camp's small jobs cost, in every place a cost is added up: the day's and the week's totals, a
// run's own, a project's, the reports. They count as money, and as nobody's run, turn or experience.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("small-costs");
let answer: Reply = { whole: true, text: "Fix the login" };
const api = await startFakeApi(() => answer);
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.CAMP_RUNTIME = "api";

const { questTally } = await import("../../src/services/outposts/questtally.service.ts");
const { allQuests, isWork, questsSpendOf, questsOf, questCost } = await import("../../src/stores/questlog.store.ts");
const { threadStats } = await import("../../src/services/reports/threadstats.service.ts");
const { capturedCase, promoteRun } = await import("../../src/services/reports/promote.service.ts");
const { weeklyReview, renderWeeklyReview } = await import("../../src/services/reports/weekly.service.ts");
const { projectPayoff, scoreboard } = await import("../../src/services/reports/reports.service.ts");
const { projectPage } = await import("../../src/services/projects/projects.service.ts");
const { addProject, fileConversation } = await import("../../src/services/projects/conversations.service.ts");
const { askSmall } = await import("../../src/providers/small.provider.ts");
const { withExpedition, currentLedger } = await import("../../src/services/run/context.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, not ${b}`);
const project = addProject({ name: "web" });
const now = Date.now();
const time = new Date(now - 20 * 60_000).toISOString();
const usage = { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 };
const line = (o: object) => ({ time, project: project.id, result: "", status: "done", model: "claude-sonnet-5-5", turns: 2, seconds: 60, usage, ...o });
const log = [
  // The title was logged before the lead's own line, as it is in a real run.
  line({ kind: "small", character: "Small jobs", expedition: "r1", task: "Naming the conversation", costUsd: 0.25, turns: 1, seconds: 900, model: "claude-haiku-5-5" }),
  line({ kind: "quest", character: "Scout", expedition: "r1", task: "look", costUsd: 2 }),
  line({ kind: "expedition", character: "Quartermaster", expedition: "r1", task: "fix the login", costUsd: 4 }),
  line({ kind: "small", character: "Small jobs", expedition: "r1", task: "What to keep from a run", costUsd: 0.5, turns: 1, status: "refused", model: "claude-haiku-5-5" }),
  line({ kind: "small", character: "Small jobs", task: "Suggesting ideas", costUsd: 8, turns: 1, model: "claude-haiku-5-5" }),
];
mkdirSync("camp", { recursive: true });
writeFileSync("camp/quest-log.jsonl", log.map((l) => JSON.stringify(l)).join("\n") + "\n");
writeFileSync("camp/threads.jsonl", JSON.stringify({ thread: "r1", expedition: "r1", agent: "quartermaster", direct: false, time, task: "fix the login", reply: "Done.", status: "done" }) + "\n");
fileConversation("r1", project.id);

test("the outpost's totals count them, and say how much of the total they were", () => {
  const t = questTally(allQuests(), now);
  near(t.week, 14.75, "the week"); near(t.total, 14.75, "all time");
  near(t.small.week, 8.75, "small jobs this week"); near(t.small.total, 8.75, "small jobs in all");
  assert.equal(t.small.count, 3);
  assert.deepEqual(t.small.jobs.map((j) => [j.what, j.count, j.cost]), [["Suggesting ideas", 1, 8], ["What to keep from a run", 1, 0.5], ["Naming the conversation", 1, 0.25]]);
  assert.ok(!("Small jobs" in t.xp) && !("Small jobs" in t.byAgent), "a small job is no crew member's work");
  assert.equal(Object.values(t.xp).reduce((a, b) => a + b, 0), 20);
});

test("a run's own total has the small jobs done for it, and its quests are the crew's alone", () => {
  near(questsSpendOf("r1").usd, 2.75, "the run");
  assert.deepEqual(questsOf("r1").map((q) => q.character), ["Scout"]);
});

test("a conversation's figures: who led it is who led it, and the small jobs have a line of their own", () => {
  const s = threadStats("r1");
  near(s.total.cost, 6.75, "the conversation"); near(s.runs[0].cost, 6.75, "the run");
  assert.equal(s.runs[0].by, "Quartermaster");
  assert.deepEqual([s.total.turns, s.total.quests, s.total.seconds, s.runs[0].status], [4, 1, 60, "done"]);
  const small = s.crew.find((c) => c.name === "Small jobs")!;
  near(small.cost, 0.75, "the small jobs' line");
  near(s.crew.reduce((a, c) => a + c.cost, 0), 6.75, "the crew's lines"); near(s.models.reduce((a, c) => a + c.cost, 0), 6.75, "the models' lines");
});

test("an eval made from the run has its whole cost and none of the small jobs' parts", async () => {
  const o = capturedCase((await promoteRun("r1")).id)!.original;
  near(o.costUsd, 6.75, "the run");
  assert.deepEqual([o.status, o.turns, o.seconds, o.runs.map((r) => r.who)], ["done", 4, 60, ["Scout", "Quartermaster"]]);
  assert.deepEqual(o.models, ["claude-sonnet-5-5"]);
});

test("the week's review counts one run, all of the cost, and what was for no run", () => {
  const r = weeklyReview(now);
  assert.deepEqual([r.totals.runs, r.totals.turns, r.totals.byStatus], [1, 4, { done: 1 }]);
  near(r.totals.cost, 14.75, "the week"); near(r.totals.small, 8, "for no run"); near(r.costliest[0].cost, 6.75, "the run");
  assert.match(renderWeeklyReview(r), /Cost: \$14\.75, with \$8\.00 for the camp's own small jobs/);
});

test("a project's page, its payoff and its scoreboard count the cost and not a run", () => {
  const u = projectPage(project.id)!.usage;
  near(u.cost, 14.75, "the page"); assert.equal(u.runs, 2);
  const p = projectPayoff(project.id, 30, now)!;
  near(p.total, 14.75, "the payoff");
  assert.deepEqual([p.usage.work.runs, p.usage.small.runs], [2, 3]);
  near(p.usage.small.cost, 8.75, "the payoff's small jobs");
  const text = JSON.stringify(scoreboard({ project: project.id, weeks: 1, now: new Date(now) }));
  assert.ok(!text.includes("Small jobs"), "the scoreboard's crew has no such member");
});

for (const [name, reply] of Object.entries({ "finished": { whole: true, text: "A title" }, "declined": { whole: true, text: "No.", stop: "refusal" }, "cut off": { whole: true, text: "A tit", stop: "max_tokens" } } as Record<string, any>)) {
  test(`a small job that ${name} moves the budget of the run it was asked in, and lands on the log once`, async () => {
    answer = reply;
    const before = allQuests().length;
    const spent = await withExpedition({ id: `led-${name}`, thread: `led-${name}`, budgetUsd: 1 } as any, async () => {
      await askSmall("Name it.", "The words", 60, { what: "Naming the conversation", run: `led-${name}` }).catch(() => "");
      return currentLedger()!.spent;
    });
    const rows = allQuests().slice(before);
    assert.equal(rows.length, 1);
    assert.equal(isWork(rows[0]), false);
    assert.ok(questCost(rows[0]) > 0, "it cost something");
    near(spent, questCost(rows[0]), "the budget moved by what the log says");
    near(questsSpendOf(`led-${name}`).usd, spent, "the run's total");
  });
}
