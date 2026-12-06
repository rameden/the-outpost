// The light rules check: a run's rules, checked by the small model on a correction, a thumbs-down
// or a sample, once, and never when a learning review answered for them.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("rulecheck-service");

const s = await import("./rulecheck.service.ts");
const { noteRuleVerdicts, toolSummary } = await import("./rulehealth.service.ts");
const { HEALTH_PATH } = await import("../../stores/rulehealth.store.ts");

const lines = () => (existsSync(HEALTH_PATH) ? readFileSync(HEALTH_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const RULES = [
  { id: "r_sign", text: "Sign every commit with the GPG key" },
  { id: "r_main", text: "Never push to main; open a pull request instead" },
];
const call = (id: string, name: string, input: object) => ({ type: "tool_use" as const, id, name, input });
const RUN: any[] = [
  { role: "user", content: "Fix the login bug and commit it" },
  { role: "assistant", content: [{ type: "text", text: "On it." }, call("1", "mcp__camp__bash", { command: "git commit -S -m fix" })] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "ok" }] },
];
const { REVIEW_LOG } = await import("./learning.service.ts");
const { noteFollowup } = await import("../../stores/signals.store.ts");
const RULE_SET = RULES;
const asker = (reply = "<rules_check>\nr_sign: held\nr_main: broke\nr_other: held\n</rules_check>") => {
  const calls: { system: string; prompt: string; max: number }[] = [];
  const ask = async (system: string, prompt: string, max: number) => { calls.push({ system, prompt, max }); return reply; };
  return { calls, ask };
};
let n = 0;
const aRun = (more: Partial<import("./rulecheck.service.ts").CheckRun> = {}) => ({ run: `c${++n}`, agent: "artificer", project: "app", task: "Fix the login bug and commit it", summary: toolSummary(RUN), reply: "Fixed and committed.", ...more });
const reviewLines = () => lines().filter((l) => l.by === "review");
const always = () => 0;
const withSample = async <T>(rate: string, fn: () => Promise<T>) => {
  const was = process.env.OUTPOST_RULE_SAMPLE;
  process.env.OUTPOST_RULE_SAMPLE = rate;
  try { return await fn(); } finally { if (was === undefined) delete process.env.OUTPOST_RULE_SAMPLE; else process.env.OUTPOST_RULE_SAMPLE = was; }
};
beforeEach(() => { s.forgetChecksForTests(); rmSync(REVIEW_LOG, { force: true }); rmSync(HEALTH_PATH, { force: true }); });

test("a run with no rules is never checked", async () => {
  const { calls, ask } = asker();
  assert.equal(await s.maybeCheckRules(aRun(), [], ask, { why: "down" }), null);
  s.checkRulesAtEnd(aRun(), [], ask);
  await s.checksSettled();
  assert.equal(calls.length, 0);
  assert.equal(existsSync(HEALTH_PATH), false);
});

test("a run a learning review answered for isn't checked again; one it didn't answer for is", async () => {
  const { calls, ask } = asker();
  // The review under way writes verdicts for this run: the check waits for it, then stands down.
  const answered = aRun({ id: "c-ans:-:artificer:1" });
  const reviewing = (async () => { noteRuleVerdicts(new Map([["r_sign", "held" as const]]), answered); })();
  assert.equal(await s.maybeCheckRules({ ...answered, reviewing }, RULE_SET, ask, { why: "down" }), null);
  // A review that failed, or wrote no rules_check, doesn't count: the run is checked.
  const failed = aRun({ id: "c-fail:-:artificer:1", reviewing: Promise.reject(new Error("overloaded")) });
  assert.ok(await s.maybeCheckRules(failed, RULE_SET, ask, { why: "down" }));
  const silent = aRun({ id: "c-quiet:-:artificer:1", reviewing: Promise.resolve(null) });
  assert.ok(await s.maybeCheckRules(silent, RULE_SET, ask, { why: "down" }));
  assert.equal(calls.length, 2);
  // A review line already on file for the run (a review, or a check before a restart): no second.
  const run = aRun();
  noteRuleVerdicts(new Map([["r_sign", "held" as const]]), run);
  assert.equal(await s.maybeCheckRules(run, RULE_SET, ask, { why: "correction" }), null);
  assert.equal(calls.length, 2);
});

test("each agent run is checked on its own, even the same crew member's second run in an expedition", async () => {
  const { calls, ask } = asker();
  const first = aRun({ run: "e-back", id: "e-back:q1:artificer:1" });
  const again = aRun({ run: "e-back", id: "e-back:q2:artificer:2", reply: "Fixed what the Warden found." });
  s.checkRulesAtEnd(first, RULE_SET, ask);
  s.checkRulesAtEnd(again, RULE_SET, ask);
  s.checkRulesAfter("e-back", "down");
  await s.checksSettled();
  assert.equal(calls.length, 2, "both runs were kept in mind and both checked");
  assert.deepEqual([...new Set(reviewLines().map((l) => l.id))].sort(), [first.id, again.id]);
  // The first run's verdicts on file don't stand in for the second's.
  const third = aRun({ run: "e-back", id: "e-back:q3:artificer:3" });
  assert.ok(await s.maybeCheckRules(third, RULE_SET, ask, { why: "down" }));
});

test("the verdicts are written as health lines, by review, for the rules it was given", async () => {
  const { calls, ask } = asker();
  const run = aRun();
  const at = Date.parse("2026-12-05T11:00:00Z");
  const written = await s.maybeCheckRules(run, RULE_SET, ask, { why: "down", now: at });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].max, s.CHECK_REPLY_TOKENS);
  assert.match(calls[0].prompt, /r_sign: Sign every commit/);
  assert.match(calls[0].prompt, /git commit -S/, "the tool calls are shown");
  assert.deepEqual(reviewLines(), written);
  assert.deepEqual(reviewLines().map((l) => [l.rule, l.verdict, l.run, l.agent, l.project, l.time]),
    [["r_sign", "held", run.run, "artificer", "app", "2026-12-05T11:00:00.000Z"], ["r_main", "broke", run.run, "artificer", "app", "2026-12-05T11:00:00.000Z"]],
    "r_other wasn't given, so it's dropped");
  // Once per run: a second trigger makes no second call.
  assert.equal(await s.maybeCheckRules(run, RULE_SET, ask, { why: "correction" }), null);
  assert.equal(calls.length, 1);
  // Its cost is logged with the learning reviews.
  const log = readFileSync(REVIEW_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(log.map((e) => [e.kind, e.why, e.run, e.agent, e.verdicts, e.turns]), [["rules", "down", run.run, "artificer", 2, 1]]);
  assert.ok(log[0].costUsd > 0 && log[0].usage.input > 0);
});

test("a bare list without the block is read the same; a failed call writes nothing and can be tried again", async () => {
  const run = aRun();
  const failing = async () => { throw new Error("overloaded"); };
  assert.equal(await s.maybeCheckRules(run, RULE_SET, failing, { why: "down" }), null);
  assert.equal(reviewLines().length, 0);
  const { calls, ask } = asker("r_main: held");
  await s.maybeCheckRules(run, RULE_SET, ask, { why: "down" });
  assert.equal(calls.length, 1);
  assert.deepEqual(reviewLines().map((l) => [l.rule, l.verdict]), [["r_main", "held"]]);
});

test("the inputs are capped", async () => {
  const { calls, ask } = asker();
  await s.maybeCheckRules(aRun({ task: "T".repeat(5000), summary: "S".repeat(9000), reply: "R".repeat(5000) }), RULE_SET, ask, { why: "down" });
  const p = calls[0].prompt;
  // Every run of the letter, added up: a cut that keeps the start and the end leaves two.
  const count = (ch: string) => (p.match(new RegExp(`${ch}{10,}`, "g")) ?? []).reduce((n, m) => n + m.length, 0);
  assert.ok(count("T") < s.CHECK_CAPS.task && count("T") > 1000);
  assert.ok(count("S") < s.CHECK_CAPS.summary && count("S") > 2000);
  assert.ok(count("R") < s.CHECK_CAPS.reply && count("R") > 500);
});

test("a long run's last steps and the end of its reply reach the check: the start and the end are kept, the middle marked", () => {
  const summary = Array.from({ length: 200 }, (_, i) => `read_file {"path":"src/part${i}.ts"}`).join("\n") + `\nedit_file {"path":"src/pager.ts","fix":"off-by-one in nextPage"}`;
  const reply = "I looked through the pager. ".repeat(60) + "In the end I committed the fix and opened a pull request without running the tests.";
  const p = s.checkPrompt({ task: "Fix the pager", summary, reply }, [{ id: "r_tests", text: "Run the tests before opening a pull request" }]);
  assert.match(p, /read_file \{"path":"src\/part0\.ts"\}/, "the first step");
  assert.match(p, /off-by-one in nextPage/, "the last step, which the head-only cut lost");
  assert.match(p, /## Its reply\n[\s\S]*without running the tests\./, "the end of the reply");
  assert.match(p, /… \d+ characters left out …/);
});

test("with no correction or thumbs-down, a run is checked only when the sample picks it", async () => {
  await withSample("0.15", async () => {
    const { calls, ask } = asker();
    assert.equal(await s.maybeCheckRules(aRun(), RULE_SET, ask, { random: () => 0.2 }), null);
    assert.equal(calls.length, 0);
    assert.ok(await s.maybeCheckRules(aRun(), RULE_SET, ask, { random: () => 0.1 }));
    assert.equal(calls.length, 1);
    const log = readFileSync(REVIEW_LOG, "utf8");
    assert.match(log, /"why":"sample"/);
  });
  const { calls, ask } = asker();
  assert.equal(await s.maybeCheckRules(aRun(), RULE_SET, ask, { random: always }), null, "tests sample nothing (OUTPOST_RULE_SAMPLE=0)");
  assert.equal(calls.length, 0);
});

test("a thumbs-down after the run has it checked; a second one doesn't", async () => {
  const { calls, ask } = asker();
  const run = aRun();
  s.checkRulesAtEnd(run, RULE_SET, ask);
  await s.checksSettled();
  assert.equal(calls.length, 0, "not sampled at the end");
  s.checkRulesAfter(run.run, "down");
  await s.checksSettled();
  assert.equal(calls.length, 1);
  assert.match(readFileSync(REVIEW_LOG, "utf8"), /"why":"down"/);
  s.checkRulesAfter(run.run, "down");
  await s.checksSettled();
  assert.equal(calls.length, 1);
});

test("after a restart, each crew member that ran is rebuilt from the records, with only the rules it was given", async () => {
  const { addRule, RULES_PATH } = await import("../../stores/rules.store.ts");
  const { QUEST_LOG_PATH } = await import("../../stores/questlog.store.ts");
  const { recordHealth } = await import("../../stores/rulehealth.store.ts");
  const { appendLine } = await import("../../utils/atomic.ts");
  rmSync(RULES_PATH, { force: true }); rmSync(QUEST_LOG_PATH, { force: true });
  const camp = addRule({ place: "camp", text: "Never push to main" });
  const cite = addRule({ place: "agent:scout", text: "Cite a primary source for every claim" });
  const started = new Date(Date.parse(cite.added) + 1).toISOString();
  await new Promise((ok) => setTimeout(ok, 5));
  const later = addRule({ place: "agent:scout", text: "Say which sources you couldn't reach" }); // made after the run, from its correction, say
  const quest = (run: string, character: string, task: string, result: string, kind = "quest", trace?: string) =>
    appendLine(QUEST_LOG_PATH, JSON.stringify({ time: started, kind, character, expedition: "x1", run, task, result, status: "done", model: "m", turns: 1, seconds: 1, usage: {}, ...(trace ? { trace } : {}) }));
  // The Scout's trace is still there: its tool calls come from it.
  const { startTrace } = await import("../../stores/trace.store.ts");
  const trace = startTrace({ run: "x1:q1:scout:1", agent: "scout", expedition: "x1", model: "m" });
  trace.sync([{ role: "user", content: "Look up who first measured it" }, { role: "assistant", content: [call("9", "mcp__camp__web_search", { query: "first measured 1998" })] }]);
  trace.end({ status: "done", turns: 1 });
  quest("x1:-:quartermaster:1", "Quartermaster", "Find who measured it first", "The Scout found it.", "expedition");
  quest("x1:q1:scout:1", "Scout", "Look up who first measured it", "It was measured in 1998 (no source).", "quest", trace.path);
  quest("x1:q2:scribe:1", "Scribe", "Write it up", "Written."); // no rule bore on the Scribe's run: not checked
  const bore = (id: string, agent: string, rule: string) => ({ time: started, rule, run: "x1", id, agent, by: "bearing" as const, score: 0.5 });
  recordHealth([bore("x1:-:quartermaster:1", "quartermaster", camp.id), bore("x1:q1:scout:1", "scout", cite.id), bore("x1:q1:scout:1", "scout", later.id)]);

  const rebuilt = s.runsFromRecords("x1");
  assert.deepEqual(rebuilt.map((r) => [r.run.id, r.run.agent, r.run.task, r.run.reply, r.rules.map((x) => x.id)]), [
    ["x1:-:quartermaster:1", "quartermaster", "Find who measured it first", "The Scout found it.", [camp.id]],
    ["x1:q1:scout:1", "scout", "Look up who first measured it", "It was measured in 1998 (no source).", [cite.id]],
  ], "each crew member with its own part and its own rules; never a rule added after it started");
  assert.equal(rebuilt[1].run.summary, 'web_search {"query":"first measured 1998"}', "the Scout's tool calls, from its trace");
  assert.equal(rebuilt[0].run.summary, "", "no trace, no tool calls");

  const { calls, ask } = asker();
  s.checkRulesAfter("x1", "down", ask);
  await s.checksSettled();
  assert.equal(calls.length, 2);
  assert.ok(calls.some((c) => c.prompt.includes(cite.id) && !c.prompt.includes(later.id) && c.prompt.includes("1998")));
  // Nothing on record for the expedition: no call, nothing guessed.
  s.checkRulesAfter("x-none", "down", ask);
  await s.checksSettled();
  assert.equal(calls.length, 2);
  rmSync(RULES_PATH, { force: true }); rmSync(QUEST_LOG_PATH, { force: true });
});

test("a correction, as the rule engine counts one, has the run checked: after it ended, or when it ends", async () => {
  const { calls, ask } = asker();
  // After: a follow-up that reads as a correction.
  const done = aRun();
  s.checkRulesAtEnd(done, RULE_SET, ask);
  noteFollowup("No, that's wrong: you pushed to main again.", { expedition: done.run, task: done.task, agent: "artificer" });
  await s.checksSettled();
  assert.equal(calls.length, 1);
  assert.match(readFileSync(REVIEW_LOG, "utf8"), /"why":"correction"/);
  // The same thing asked again isn't a correction of a rule (isCorrection): no check.
  const retried = aRun();
  s.checkRulesAtEnd(retried, RULE_SET, ask);
  noteFollowup("try again", { expedition: retried.run, task: retried.task, agent: "artificer" });
  await s.checksSettled();
  assert.equal(calls.length, 1);
  // While it went: a steer, then the run ends.
  const going = aRun();
  const { recordSignal } = await import("../../stores/signals.store.ts");
  recordSignal("steered", { text: "Stop, don't push to main" }, { expedition: going.run, agent: "artificer" });
  assert.equal(calls.length, 1, "nothing to check until it ends");
  s.checkRulesAtEnd(going, RULE_SET, ask);
  await s.checksSettled();
  assert.equal(calls.length, 2);
});
