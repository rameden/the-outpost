// Rule health: how each rule has fared in the runs it was given to, one line per run per rule
// that bore on it, in camp/rule-health.jsonl.
//
//   by "bearing"   after every run, each rule in its prompt that bears on the task and the run's
//                  tool calls (memfit's bearing(), no model: rulehealth.service.ts), with its score
//   by "review"    the learning review's answer, when a review ran: the rule bore on the run and
//                  was followed (held) or broken (broke)
//
// Health isn't stored on the rule: ruleHealth() works it out from these lines, for the Memory panel
// and for the engine that orders retirements by it.
//
// Recording never throws. No imports from the rest of the camp but the rules store and atomic.ts.

import { readFileSync, statSync } from "node:fs";
import { archiveText } from "./archive.store.js";
import { loadRules, type Rule, type RulePlace } from "./rules.store.js";
import { appendLine, readJsonl, writeAtomic } from "../utils/atomic.js";
import { cutTo, ownCount } from "../utils/carried.js";
import { campFile } from "../config/paths.js";

export const HEALTH_PATH = campFile("rule-health.jsonl");
export const HEALTH_DAYS = 30; // how far back "bore on", "held" and "broke" count
const MAX_FILE_BYTES = 5_000_000;
const DAY = 86_400_000;

export type Verdict = "held" | "broke";
export type HealthLine = {
  time: string; rule: string; run: string; agent?: string; project?: string;
  id?: string;         // the agent run within the expedition (run), when it was known
  by: "bearing" | "review";
  score?: number;      // by bearing: how strongly it bore on the run
  verdict?: Verdict;   // by review
  carried?: true;      // kept from before a cut, for its date (trimHealth)
};
export type RuleHealth = {
  id: string;
  boreOn: number;              // runs in the last 30 days it bore on
  held: number; broke: number; // of those, runs the learning review saw it followed or broken
  lastRelevant: string | null; // the last time it bore on a run, ever (ISO)
  evidence: number;            // pieces of evidence on the rule
};

export function recordHealth(lines: HealthLine[]): void {
  if (!lines.length) return;
  try {
    appendLine(HEALTH_PATH, lines.map((l) => JSON.stringify(l)).join("\n"));
    trimHealth();
  } catch { /* never throws: a run's health lost is no reason to fail the run */ }
}

// Once the file is large, keep its newer half and put the older half in the archive. Of the older half
// the first line stays (when the log began) and the last one about each rule the newer half doesn't name
// (carried.ts), so "the last time it bore on a run, ever" holds however busy the outpost is.
export function trimHealth(maxBytes = MAX_FILE_BYTES): boolean {
  try {
    if (statSync(HEALTH_PATH).size <= maxBytes) return false;
    const lines = readFileSync(HEALTH_PATH, "utf8").split("\n").filter(Boolean);
    const all = lines.flatMap((l) => { try { return [JSON.parse(l) as HealthLine]; } catch { return []; } }); // (a torn line says nothing)
    const { kept, dropped } = cutTo(all, Math.ceil(ownCount(all) / 2), (l) => l.rule);
    if (dropped.length) archiveText("rule-health", "rule-health", dropped.map((l) => JSON.stringify(l)).join("\n") + "\n");
    writeAtomic(HEALTH_PATH, kept.map((l) => JSON.stringify(l)).join("\n") + "\n");
    return true;
  } catch { return false; }
}

export function healthLines(): HealthLine[] {
  try { return readJsonl<HealthLine>(HEALTH_PATH).filter((l) => l && typeof l.rule === "string" && typeof l.time === "string" && typeof l.run === "string"); }
  catch { return []; }
}

// Pure: one rule's health from the lines about it. A run counts once however many lines it has;
// of two review answers for one run, the later one stands.
export function healthOf(rule: Pick<Rule, "id" | "evidence">, lines: HealthLine[], now = Date.now()): RuleHealth {
  const since = now - HEALTH_DAYS * DAY;
  const mine = lines.filter((l) => l.rule === rule.id);
  const runs = new Set<string>();
  const verdicts = new Map<string, Verdict>();
  let last = -Infinity;
  for (const l of mine) {
    const t = Date.parse(l.time);
    if (!Number.isFinite(t)) continue;
    if (t > last) last = t;
    if (t < since) continue;
    runs.add(l.run);
    if (l.by === "review" && (l.verdict === "held" || l.verdict === "broke")) verdicts.set(l.run, l.verdict);
  }
  const v = [...verdicts.values()];
  return { id: rule.id, boreOn: runs.size, held: v.filter((x) => x === "held").length, broke: v.filter((x) => x === "broke").length,
    lastRelevant: Number.isFinite(last) ? new Date(last).toISOString() : null, evidence: rule.evidence?.length ?? 0 };
}

// One rule's health, in force or archived; null for an id that isn't on file.
export function ruleHealth(id: string, now = Date.now()): RuleHealth | null {
  const file = loadRules();
  const rule = file.rules.find((r) => r.id === id) ?? file.archive.find((r) => r.id === id);
  return rule ? healthOf(rule, healthLines(), now) : null;
}

// The health of every rule in force in one place, in the place's order.
export function placeHealth(place: RulePlace, now = Date.now()): RuleHealth[] {
  const lines = healthLines();
  return loadRules().rules.filter((r) => r.place === place).map((r) => healthOf(r, lines, now));
}
