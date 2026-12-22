// Rule health, worked out from the lines in camp/rule-health.jsonl.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, statSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("rulehealth");

const h = await import("./rulehealth.store.ts");
const { addRule, removeRule, RULES_PATH } = await import("./rules.store.ts");

const NOW = Date.parse("2026-12-05T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
beforeEach(() => { for (const p of [h.HEALTH_PATH, RULES_PATH]) rmSync(p, { force: true }); });

const FIXTURE: import("./rulehealth.store.ts").HealthLine[] = [
  { time: ago(40), rule: "r_a", run: "old", by: "bearing", score: 1.2 },                 // too long ago to count, but the last relevant date sees it
  { time: ago(10), rule: "r_a", run: "e1", by: "bearing", score: 1.5 },
  { time: ago(10), rule: "r_a", run: "e1", by: "review", verdict: "held" },              // the same run: counted once
  { time: ago(5), rule: "r_a", run: "e2", by: "review", verdict: "held" },
  { time: ago(5), rule: "r_a", run: "e2", by: "review", verdict: "broke" },              // a later answer for the same run stands
  { time: ago(2), rule: "r_a", run: "e3", by: "bearing", score: 1.1 },
  { time: ago(1), rule: "r_b", run: "e3", by: "bearing", score: 2 },
];

test("bore on counts runs in the last 30 days once each; held and broke come from the review", () => {
  assert.deepEqual(h.healthOf({ id: "r_a", evidence: [{ kind: "correction", time: ago(50) }] }, FIXTURE, NOW),
    { id: "r_a", boreOn: 3, held: 1, broke: 1, lastRelevant: ago(2), evidence: 1 });
});

test("a rule that never bore on a run has nothing to show", () => {
  assert.deepEqual(h.healthOf({ id: "r_none", evidence: [] }, FIXTURE, NOW), { id: "r_none", boreOn: 0, held: 0, broke: 0, lastRelevant: null, evidence: 0 });
});

test("a rule's health by its id, and every rule's in a place, read from the files", () => {
  const sign = addRule({ place: "camp", text: "Sign every commit" });
  const cite = addRule({ place: "camp", text: "Cite a primary source" });
  const mine = addRule({ place: "agent:scout", text: "Search before you guess" });
  writeFileSync(h.HEALTH_PATH, FIXTURE.map((l) => JSON.stringify({ ...l, rule: l.rule === "r_a" ? sign.id : cite.id })).join("\n") + "\n");
  assert.equal(h.ruleHealth(sign.id, NOW)!.boreOn, 3);
  assert.equal(h.ruleHealth("r_missing", NOW), null);
  assert.deepEqual(h.placeHealth("camp", NOW).map((r) => [r.id, r.boreOn]), [[sign.id, 3], [cite.id, 1]]);
  assert.deepEqual(h.placeHealth("agent:scout", NOW).map((r) => r.id), [mine.id]);
  // A retired rule's health can still be asked for, by its id.
  removeRule(cite.id);
  assert.equal(h.ruleHealth(cite.id, NOW)!.boreOn, 1);
});

test("with no health file, every rule has nothing yet", () => {
  const r = addRule({ place: "camp", text: "Keep answers short" });
  assert.deepEqual(h.ruleHealth(r.id, NOW), { id: r.id, boreOn: 0, held: 0, broke: 0, lastRelevant: null, evidence: 0 });
});

test("after a cut each rule's last date is still there, and through the cuts after it", () => {
  const line = (rule: string, days: number, i: number, more = {}) => ({ time: ago(days), rule, run: `${rule}-${days}-${i}`, by: "bearing", score: 1, ...more });
  const quiet = Array.from({ length: 30 }, (_, i) => `r_quiet${i}`);
  const put = (rows: object[]) => writeFileSync(h.HEALTH_PATH, rows.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const last = () => quiet.map((id) => h.healthOf({ id, evidence: [] }, h.healthLines(), NOW).lastRelevant);
  put([...quiet.map((r, i) => line(r, 300, i)), ...quiet.map((r, i) => line(r, 200, i)), ...quiet.map((r, i) => line(r, 200, i, { by: "review", score: undefined, verdict: "held" })),
    ...Array.from({ length: 600 }, (_, i) => line("r_busy", 20, i))]);
  const was = last();
  assert.ok(was.every((t) => t === ago(200)));
  for (const round of [1, 2, 3]) {
    const { size } = statSync(h.HEALTH_PATH);
    assert.ok(h.trimHealth(1000));
    assert.ok(statSync(h.HEALTH_PATH).size < size, `cut ${round}`);
    assert.deepEqual(last(), was, `cut ${round}`);
    put([...h.healthLines(), ...Array.from({ length: 600 }, (_, i) => line("r_busy", 10 - round, i))]);
  }
});
