// The memory recall eval, as a check, from the vectors kept in evals/recall-vectors.json (no model
// is loaded): words and meaning together may not fall below the committed floor
// (evals/recall-floor.json), nor do worse than words alone on any measure.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("recall-evals");
const { OTHER_AGENT_LINES, PROJECT_NOTES, RECALL_CASES, RECALL_LINES, WIKI_PAGES } = await import("../../evals/recall-cases.ts");
const { belowFloor, formatScore, readFloor, readKept, scoreRecall, textsNeeded } = await import("../../evals/recall.ts");
const { MODEL_KEY } = await import("../../src/services/memory/embedder.service.ts");
const { closeIndex } = await import("../../src/services/memory/searchindex.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => { closeIndex(); rl.close(); });

test("the labelled questions are well formed, and the kept vectors are this model's and cover them", () => {
  const ids = RECALL_CASES.map((c) => c.id);
  const targets = [
    ...RECALL_LINES.map((l) => l.id),
    ...OTHER_AGENT_LINES.flatMap((a) => a.lines.map((l) => l.id)),
    ...PROJECT_NOTES.flatMap((p) => p.lines.map((l) => l.id)),
    ...WIKI_PAGES.map((w) => w.id),
  ];
  assert.equal(new Set(ids).size, ids.length, "question ids are unique");
  assert.equal(new Set(targets).size, targets.length, "target ids are unique across memory, projects, and wiki");
  const targetSet = new Set(targets);
  for (const c of RECALL_CASES) {
    if (c.kind === "no-match" || c.kind === "isolation") {
      assert.equal(c.expect.length, 0, `${c.id} expects no matching targets`);
    } else {
      assert.ok(c.expect.length > 0, `${c.id} expects at least one target`);
    }
    for (const id of c.expect) assert.ok(targetSet.has(id), `${c.id} expects ${id}, a target in the set`);
    if (c.kind === "isolation") {
      assert.ok(c.control && c.control.expect.length > 0, `${c.id} defines a positive control in the owning scope`);
      for (const id of c.control.expect) assert.ok(targetSet.has(id), `${c.id} control expects ${id}, a target in the set`);
    }
  }
  for (const kind of ["paraphrase", "partial", "words", "no-match"] as const) {
    assert.ok(RECALL_CASES.filter((c) => c.kind === kind).length >= 8, `enough questions of the kind ${kind}`);
  }
  assert.ok(RECALL_CASES.filter((c) => c.kind === "isolation").length >= 6, "enough cross-agent and cross-project isolation cases");
  const kept = readKept();
  assert.equal(kept.model, MODEL_KEY, "kept from the model in use: after a change of model, run npm run eval:recall -- --save");
  for (const t of textsNeeded()) assert.ok(kept.vectors.has(t), `a vector for "${t}": after a change of cases, run npm run eval:recall -- --save`);
});

test("recall by words and meaning is at or above the committed floor, and nowhere below words alone", async () => {
  const { model, vectors } = readKept();
  const score = await scoreRecall(vectors, model);
  const floor = readFloor();
  assert.deepEqual(belowFloor(score, floor), [], formatScore(score));
  assert.ok(score.hybrid.paraphrase.at3 > score.words.paraphrase.at3, "meaning finds what words can't");
  assert.ok(score.bySource.project.hybrid.cases >= 6 && score.bySource.project.hybrid.at3 >= 0.8, "project notes recall is covered");
  assert.ok(score.bySource.wiki.hybrid.cases >= 6 && score.bySource.wiki.hybrid.at3 >= 0.6, "wiki pages recall is covered");
  assert.equal(score.noMatch.hybrid.pass, score.noMatch.hybrid.cases, "no-match queries return nothing relevant");
  assert.equal(score.isolation.hybrid.pass, score.isolation.hybrid.cases, "cross-agent and cross-project queries leak nothing");
  assert.equal(score.isolation.words.pass, score.isolation.words.cases, "word-only recall leaks nothing across scopes");
  for (const r of score.isolation.rows) {
    assert.equal(r.controlFound, true, `isolation case ${r.id} matches its target in the owning scope (non-vacuous control)`);
  }
  // The floor catches precision regressions on no-match and isolation queries too.
  const degradedNm = { ...score, noMatch: { ...score.noMatch, hybrid: { ...score.noMatch.hybrid, pass: score.noMatch.hybrid.cases - 1, rate: 0.95, falseHits: 1 } } };
  assert.ok(belowFloor(degradedNm, floor).some((p) => p.includes("noMatch")), "belowFloor flags a drop in no-match pass rate");
  const degradedIso = { ...score, isolation: { ...score.isolation, hybrid: { ...score.isolation.hybrid, pass: score.isolation.hybrid.cases - 1, rate: 0.86, falseHits: 1 } } };
  assert.ok(belowFloor(degradedIso, floor).some((p) => p.includes("isolation")), "belowFloor flags a drop in isolation pass rate");
});
