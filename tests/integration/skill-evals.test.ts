// The offline skill-matching eval, as a check: which skills the labelled briefs (evals/skills-cases.ts)
// are pointed to may not fall below the committed floor (evals/skills-floor.json). No model is called.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { SKILL_CASES, TRACKED } from "../../evals/skills-cases.ts";
import { belowFloor, formatScore, readFloor, scoreSkills } from "../../evals/skills.ts";

test("the labelled briefs are well formed and name only tracked skills", () => {
  const ids = SKILL_CASES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const key of TRACKED) assert.ok(existsSync(`skills/${key}/SKILL.md`), `${key} is in skills/`);
  for (const c of SKILL_CASES) for (const k of c.expect) assert.ok(TRACKED.includes(k), `${c.id} expects ${k}, a tracked skill`);
  assert.ok(SKILL_CASES.filter((c) => !c.expect.length).length >= 5, "at least five briefs no skill fits");
  for (const key of TRACKED) assert.ok(SKILL_CASES.some((c) => c.expect.includes(key)), `some brief expects ${key}`);
});

test("skill matching is at or above the committed floor", () => {
  const score = scoreSkills();
  assert.deepEqual(belowFloor(score, readFloor()), [], formatScore(score));
});
