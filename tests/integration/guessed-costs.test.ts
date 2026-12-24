// A total with a model in it whose price isn't known says how much of it is a guess, in every place a
// cost is added up; and a question asked on the side is on the outpost's record, not on the run's beside it.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("guessed-costs");
let answer: () => Reply = () => ({ text: "It's reading the schema." });
const api = await startFakeApi(() => answer());
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.CAMP_RUNTIME = "api";

const { questTally } = await import("../../src/services/outposts/questtally.service.ts");
const { allQuests, formatQuests, isSmall, isWork, questCost, questsSpendOf } = await import("../../src/stores/questlog.store.ts");
const { threadStats } = await import("../../src/services/reports/threadstats.service.ts");
const { capturedCase, promoteRun } = await import("../../src/services/reports/promote.service.ts");
const { weeklyReview, renderWeeklyReview } = await import("../../src/services/reports/weekly.service.ts");
const { projectPayoff } = await import("../../src/services/reports/reports.service.ts");
const { gatherBrief } = await import("../../src/services/reports/brief.service.ts");
const { projectPage } = await import("../../src/services/projects/projects.service.ts");
const { addProject, fileConversation } = await import("../../src/services/projects/conversations.service.ts");
const { setModelPrice } = await import("../../src/services/outposts/settings.service.ts");
const { askSide, sideThread, stopSide } = await import("../../src/services/run/side.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });
beforeEach(() => { answer = () => ({ text: "It's reading the schema." }); });

const near = (a: number | undefined, b: number, what: string) => assert.ok(Math.abs((a ?? NaN) - b) < 1e-9, `${what}: ${a}, not ${b}`);
const project = addProject({ name: "web" });
const now = Date.now();
const time = new Date(now - 60_000).toISOString();
const usage = { input: 100_000, output: 10_000, cacheRead: 0, cacheWrite: 0 };
const line = (o: object) => ({ time, project: project.id, result: "", status: "done", model: "claude-sonnet-5-5", turns: 2, seconds: 60, usage, ...o });
const log = [
  line({ kind: "small", character: "Small jobs", expedition: "r1", task: "Naming the conversation", costUsd: 0.5, guessedUsd: 0.5, turns: 1, model: "groq:llama-fast" }),
  line({ kind: "quest", character: "Scout", expedition: "r1", task: "look", costUsd: 1.5, guessedUsd: 1.5, model: "groq:llama-fast" }),
  line({ kind: "expedition", character: "Quartermaster", expedition: "r1", task: "fix the login", costUsd: 4 }),
  // Logged before a line kept its cost: a model with no known price was shown at nothing then.
  line({ kind: "quest", character: "Scout", expedition: "r1", task: "an old look", model: "groq:llama-fast" }),
];
mkdirSync("camp", { recursive: true });
writeFileSync("camp/quest-log.jsonl", log.map((l) => JSON.stringify(l)).join("\n") + "\n");
writeFileSync("camp/threads.jsonl", JSON.stringify({ thread: "r1", expedition: "r1", agent: "quartermaster", direct: false, time, task: "fix the login", reply: "Done.", status: "done" }) + "\n");
fileConversation("r1", project.id);

test("a line logged before costs were kept is worth what it showed then, whatever's known since", () => {
  const old = allQuests().at(-1)!;
  assert.equal(questCost(old), 0);
  setModelPrice("groq:llama-fast", { input: 3, output: 4 });
  assert.equal(questCost(old), 0, "a price set later doesn't charge it after the fact");
  near(questTally(allQuests()).guessed.total, 2, "and what was a guess when it was counted stays one");
  setModelPrice("groq:llama-fast", null);
});

test("every total says how much of it is a guess", async () => {
  const t = questTally(allQuests());
  near(t.total, 6, "the outpost's total"); near(t.guessed.total, 2, "of it a guess"); near(t.guessed.byAgent.Scout, 1.5, "Scout's"); near(t.small.jobs[0].guessed, 0.5, "the small job's");
  assert.deepEqual(questsSpendOf("r1"), { usd: 2, guessed: 2 });
  const stats = threadStats("r1")!;
  near(stats.total.guessed, 2, "a conversation's"); near(stats.runs[0].guessed, 2, "its run's");
  near(projectPage(project.id)!.usage.guessed, 2, "a project's page");
  const p = projectPayoff(project.id, 30, now)!;
  near(p.guessed, 2, "a project's payoff"); near(p.usage.small.guessed, 0.5, "its small jobs");
  const w = weeklyReview(now);
  near(w.totals.guessed, 2, "the week");
  const said = /includes a guess: \$2\.00 on a model whose price wasn't known/;
  assert.match(renderWeeklyReview(w).split("\n").find((l) => l.startsWith("- Cost:"))!, said);
  near(gatherBrief({ now: new Date(now), pulls: { fetched: time, login: "me", pulls: [] }, tickets: null }).done.guessed, 2, "the morning brief");
  const kept = capturedCase((await promoteRun("r1")).id)!;
  near(kept.original.costUsd, 6, "a promoted run's");
  assert.ok(kept.warnings.some((x) => said.test(x)), JSON.stringify(kept.warnings));
});

test("the terminal's log marks a guess on its line, and a small job as the outpost's own", () => {
  const text = formatQuests(allQuests());
  const small = text.split("\n").find((l) => l.includes("small job"))!;
  assert.ok(small, text);
  assert.match(small, /\$0\.50 \(includes a guess: \$0\.50/);
  assert.match(text, /'s own: Naming the conversation/);
  assert.ok(!text.includes("asked: Naming the conversation"), "nobody asked for it");
  assert.match(text.split("\n").find((l) => l.includes("Scout"))!, /includes a guess: \$1\.50/);
  assert.doesNotMatch(text.split("\n").find((l) => l.includes("Quartermaster"))!, /guess/);
});

// ---------- A question asked on the side ----------
const settled = async () => { for (let i = 0; i < 1000 && sideThread("r1").some((s) => s.status === "running"); i++) await new Promise((ok) => setTimeout(ok, 5)); };
const asides = () => allQuests().filter((q) => /\/btw/.test(q.task));

test("a question on the side is counted in the outpost's day, and not in the run beside it", async () => {
  const run = questsSpendOf("r1"), before = questTally(allQuests()).today;
  answer = () => ({ text: "It's reading the schema.", usage: { input_tokens: 100_000, output_tokens: 1_000 } });
  askSide("r1", "what is it doing?");
  await settled();
  assert.equal(sideThread("r1").at(-1)!.status, "done", JSON.stringify(sideThread("r1").at(-1)));
  const [row] = asides();
  assert.ok(row, "it's on the record");
  assert.ok(isSmall(row) && !isWork(row) && row.expedition === undefined && row.status === "done");
  assert.ok(questCost(row) > 0);
  near(questTally(allQuests()).today, before + questCost(row), "the day's total");
  assert.deepEqual(questsSpendOf("r1"), run, "the run it was asked beside");
  assert.equal(threadStats("r1")!.runs.length, 1, "nor is it one of the conversation's runs");
});

test("one that's stopped or fails after it has used something is counted too", async () => {
  // It asks for a file first, which is what it has used by the time the next request is stopped or fails.
  const readsFirst = (next: () => Reply) => { let n = 0; answer = () => (n++ ? next() : { tools: [{ name: "read_file", input: { path: "none.txt" } }], usage: { input_tokens: 50_000, output_tokens: 100 } }); return () => n; };
  let had = asides().length;
  readsFirst(() => ({ status: 400, message: "that request was no good" }));
  askSide("r1", "and now?");
  await settled();
  assert.equal(sideThread("r1").at(-1)!.status, "error");
  assert.equal(asides().length, had + 1);
  assert.ok(asides().at(-1)!.status === "error" && questCost(asides().at(-1)!) > 0);

  had = asides().length;
  const calls = readsFirst(() => ({ text: "too late", delayMs: 30_000 }));
  const turn = askSide("r1", "still going?");
  for (let i = 0; i < 1000 && calls() < 2; i++) await new Promise((ok) => setTimeout(ok, 5));
  stopSide(turn.id);
  await settled();
  assert.equal(asides().length, had + 1);
  assert.ok(asides().at(-1)!.status === "stopped" && questCost(asides().at(-1)!) > 0, asides().at(-1)!.status);
});
