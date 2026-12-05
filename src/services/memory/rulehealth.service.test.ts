// After a run: the rules in its prompt that bore on it are logged, by their words, with no model.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("rulehealth-service");

const s = await import("./rulehealth.service.ts");
const { HEALTH_PATH } = await import("../../stores/rulehealth.store.ts");

const lines = () => (existsSync(HEALTH_PATH) ? readFileSync(HEALTH_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
beforeEach(() => rmSync(HEALTH_PATH, { force: true }));

const RULES = [
  { id: "r_sign", text: "Sign every commit with the GPG key" },
  { id: "r_main", text: "Never push to main; open a pull request instead" },
  { id: "r_cite", text: "Cite a primary source for every claim in research" },
];
const call = (id: string, name: string, input: object) => ({ type: "tool_use" as const, id, name, input });
const RUN: any[] = [
  { role: "user", content: "Fix the login bug and commit it" },
  { role: "assistant", content: [{ type: "text", text: "On it." }, call("1", "mcp__camp__bash", { command: "git commit -S -m fix" })] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "ok" }] },
];

test("the summary is each tool call and the start of its input, the camp's prefix dropped", () => {
  assert.equal(s.toolSummary(RUN), 'bash {"command":"git commit -S -m fix"}');
  const many = [{ role: "assistant", content: Array.from({ length: 200 }, (_, i) => call(String(i), "read_file", { path: `src/${"x".repeat(150)}${i}.ts` })) }] as any;
  assert.ok(s.toolSummary(many).length <= 4000, "kept short");
});

test("a rule that bears on the request or the tool calls gets a line; the others don't", () => {
  const at = Date.parse("2026-12-05T10:00:00Z");
  const written = s.noteRuleBearing(RULES, "Fix the login bug and commit it", RUN, { run: "e1", agent: "artificer", project: "app" }, at);
  assert.deepEqual(lines(), written);
  assert.deepEqual(lines().map((l) => [l.rule, l.run, l.agent, l.project, l.by, typeof l.score]), [["r_sign", "e1", "artificer", "app", "bearing", "number"]]);
  assert.equal(lines()[0].time, "2026-12-05T10:00:00.000Z");
});

test("a run given no rules, or none that bore on it, writes nothing", () => {
  assert.deepEqual(s.noteRuleBearing([], "Fix the login bug and commit it", RUN, { run: "e2" }), []);
  assert.deepEqual(s.noteRuleBearing(RULES, "What's the weather like today", [], { run: "e3" }), []);
  assert.equal(existsSync(HEALTH_PATH), false);
});

test("the review's verdicts are one line each", () => {
  s.noteRuleVerdicts(new Map([["r_sign", "held"], ["r_main", "broke"]]), { run: "e4", agent: "artificer" });
  assert.deepEqual(lines().map((l) => [l.rule, l.by, l.verdict, l.run]), [["r_sign", "review", "held", "e4"], ["r_main", "review", "broke", "e4"]]);
});
