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
const aRun = (more: object = {}) => ({ run: `c${++n}`, agent: "artificer", project: "app", task: "Fix the login bug and commit it", summary: toolSummary(RUN), reply: "Fixed and committed.", ...more });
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

test("a run a learning review answered for isn't checked again", async () => {
  const { calls, ask } = asker();
  assert.equal(await s.maybeCheckRules(aRun({ reviewed: true }), RULE_SET, ask, { why: "down" }), null, "the review was given its rules");
  // A review line already on file for the run (a review, or a check before a restart): no second.
  const run = aRun();
  noteRuleVerdicts(new Map([["r_sign", "held" as const]]), run);
  assert.equal(await s.maybeCheckRules(run, RULE_SET, ask, { why: "correction" }), null);
  assert.equal(calls.length, 0);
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
  const longest = (ch: string) => Math.max(...(p.match(new RegExp(`${ch}+`, "g")) ?? [""]).map((m) => m.length));
  assert.ok(longest("T") < s.CHECK_CAPS.task && longest("T") > 1000);
  assert.ok(longest("S") < s.CHECK_CAPS.summary && longest("S") > 2000);
  assert.ok(longest("R") < s.CHECK_CAPS.reply && longest("R") > 500);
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

test("a thumbs-down on a run not in mind (a restart) is checked from what the caller rebuilds", async () => {
  const { calls, ask } = asker();
  const run = aRun();
  s.checkRulesAfter(run.run, "down", () => ({ run, rules: RULE_SET }), ask);
  await s.checksSettled();
  assert.equal(calls.length, 1);
  s.checkRulesAfter(aRun().run, "down", () => null, ask);
  await s.checksSettled();
  assert.equal(calls.length, 1, "nothing to go on, no call");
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
