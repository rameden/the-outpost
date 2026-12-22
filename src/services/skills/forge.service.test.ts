// How a skill's file is written: drafted again or installed over an earlier one, it's swapped in
// whole, so a crash part-way never leaves half a skill for the crew to follow.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("forge");
const { draftSkill, installSkill } = await import("./forge.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const draft = (instructions: string, name = "sign-off") => ({ owner: "shared", name, description: "How work is signed off.", instructions, reason: "Asked for twice." });

test("a skill drafted again is swapped in whole", () => {
  const path = "skills/_pending/shared/sign-off/SKILL.md";
  assert.ok(draftSkill(draft("Say who checked it.")).ok);
  const { ino } = statSync(path);
  assert.ok(draftSkill(draft("Say who checked it, and when.")).ok);
  assert.notEqual(statSync(path).ino, ino);
  assert.match(readFileSync(path, "utf8"), /and when\./);
  assert.deepEqual(readdirSync(dirname(path)), ["SKILL.md"], "nothing left beside it");
});

test("an installed skill is swapped in whole, and can be read by others as before", () => {
  const path = "skills/shared/hand-over/SKILL.md";
  const first = installSkill(draft("Say who checked it.", "hand-over"));
  assert.ok(first.ok);
  const { ino } = statSync(path);
  assert.ok(installSkill(draft("Say who checked it.", "hand-over")).ok); // the same steps again
  assert.notEqual(statSync(path).ino, ino);
  assert.equal(statSync(path).mode & 0o777, 0o644);
  assert.deepEqual(readdirSync(dirname(path)), ["SKILL.md"]);
});
