// The memory recall eval, as a check, from the vectors kept in evals/recall-vectors.json (no model
// is loaded): words and meaning together may not fall below the committed floor
// (evals/recall-floor.json), nor do worse than words alone on any measure.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("recall-evals");
const { RECALL_CASES, RECALL_LINES } = await import("../../evals/recall-cases.ts");
const { belowFloor, formatScore, readFloor, readKept, scoreRecall, textsNeeded } = await import("../../evals/recall.ts");
const { MODEL_KEY } = await import("../../src/services/memory/embedder.service.ts");
const { closeIndex } = await import("../../src/services/memory/searchindex.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => { closeIndex(); rl.close(); });

test("the labelled questions are well formed, and the kept vectors are this model's and cover them", () => {
  const ids = RECALL_CASES.map((c) => c.id), lines = RECALL_LINES.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length, "question ids are unique");
  assert.equal(new Set(lines).size, lines.length, "line ids are unique");
  for (const c of RECALL_CASES) for (const id of c.expect) assert.ok(lines.includes(id), `${c.id} expects ${id}, a line in the set`);
  for (const kind of ["paraphrase", "partial", "words"] as const) assert.ok(RECALL_CASES.filter((c) => c.kind === kind).length >= 8, `enough questions of the kind ${kind}`);
  const kept = readKept();
  assert.equal(kept.model, MODEL_KEY, "kept from the model in use: after a change of model, run npm run eval:recall -- --save");
  for (const t of textsNeeded()) assert.ok(kept.vectors.has(t), `a vector for "${t}": after a change of cases, run npm run eval:recall -- --save`);
});

test("recall by words and meaning is at or above the committed floor, and nowhere below words alone", async () => {
  const { model, vectors } = readKept();
  const score = await scoreRecall(vectors, model);
  assert.deepEqual(belowFloor(score, readFloor()), [], formatScore(score));
  assert.ok(score.hybrid.paraphrase.at3 > score.words.paraphrase.at3, "meaning finds what words can't");
});
