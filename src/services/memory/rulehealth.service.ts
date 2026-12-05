// After each run: which of the rules in its prompt bore on it (rulehealth.store.ts keeps the lines).
//
// A rule bears on a run when memfit's bearing() picks it out against the request and a short
// summary of the run's tool calls: the same test that decides which notes are relevant, with no
// model call. The learning review, when one runs, adds whether each was followed or broken
// (learning.service.ts); the light check does the same for runs it doesn't see (rulecheck.service.ts).

import type Anthropic from "@anthropic-ai/sdk";
import { bearing } from "./memfit.service.js";
import { recordHealth, type HealthLine, type Verdict } from "../../stores/rulehealth.store.js";
import type { Rule } from "../../stores/rules.store.js";

const SUMMARY_MAX = 4000;
const CALL_MAX = 200;

// What a run did, in a few lines: each tool it called and the start of what it was given
// (paths, commands, queries). Text the run wrote is left out: the request already says what it's about.
export function toolSummary(messages: readonly Anthropic.MessageParam[]): string {
  const out: string[] = [];
  let size = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || typeof m.content === "string") continue;
    for (const b of m.content as any[]) {
      if (b?.type !== "tool_use") continue;
      const line = `${String(b.name).replace(/^mcp__camp__/, "")} ${JSON.stringify(b.input ?? {}).slice(0, CALL_MAX)}`;
      if (size + line.length > SUMMARY_MAX) return out.join("\n");
      out.push(line);
      size += line.length + 1;
    }
  }
  return out.join("\n");
}

// Pure: the rules that bore on a run, each with its score. task: what was asked.
export function rulesBearing(rules: readonly Pick<Rule, "id" | "text">[], task: string, summary: string): { id: string; score: number }[] {
  if (!rules.length) return [];
  const rows = rules.map((r) => r.text);
  const hits = bearing(rows, rows.map((_, i) => i), `${task}\n${summary}`);
  return [...hits].map(([i, score]) => ({ id: rules[i].id, score: Math.round(score * 100) / 100 }));
}

// run: the expedition (what feedback and signals name); id: the agent run's own id within it
// (<expedition>:<quest>:<agent>:<n>), since one crew member can run more than once in an expedition.
export type RunIds = { run: string; id?: string; agent?: string; project?: string };
const ids = (r: RunIds) => ({ run: r.run, ...(r.id ? { id: r.id } : {}), ...(r.agent ? { agent: r.agent } : {}), ...(r.project ? { project: r.project } : {}) });

// After a run: one line for each rule in its prompt that bore on it. A run given no rules writes nothing.
export function noteRuleBearing(rules: readonly Pick<Rule, "id" | "text">[], task: string, messages: readonly Anthropic.MessageParam[], run: RunIds, now = Date.now()): HealthLine[] {
  try {
    const time = new Date(now).toISOString();
    const lines: HealthLine[] = rulesBearing(rules, task, toolSummary(messages)).map(({ id, score }) => ({ time, rule: id, ...ids(run), by: "bearing", score }));
    recordHealth(lines);
    return lines;
  } catch { return []; }
}

// The learning review's answer: each rule it says bore on the run, and whether it held.
export function noteRuleVerdicts(verdicts: ReadonlyMap<string, Verdict>, run: RunIds, now = Date.now()): HealthLine[] {
  const time = new Date(now).toISOString();
  const lines: HealthLine[] = [...verdicts].map(([rule, verdict]) => ({ time, rule, ...ids(run), by: "review", verdict }));
  recordHealth(lines);
  return lines;
}
