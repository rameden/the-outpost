// Each crew member's first turn in a plain camp, held to the budgets in tests/helpers/prompt-sizes.ts:
// the system prompt's fixed, steady and moving parts and the tool definitions, in characters,
// against the fake API (no model is called). `npm run prompt:sizes` prints the same sizes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUDGETS, CREW_IDS, PARTS, largest, measureCrew } from "../helpers/prompt-sizes.ts";

const { sizes, unsteady } = await measureCrew();
const n = (x: number) => x.toLocaleString("en-US");

test("what's counted is the same on every machine and every day", () => {
  assert.deepEqual(unsteady, [], "a block now varies by machine or date: measure it with a fixed stand-in in tests/helpers/prompt-sizes.ts");
});

for (const id of CREW_IDS) {
  test(`${id}: its prompt and tools stay within budget`, () => {
    const over = PARTS.filter((p) => sizes[id][p].chars > BUDGETS[id][p]).map((p) => {
      const { chars, pieces } = sizes[id][p];
      const top = largest(pieces, 5).map((b) => `${b.name} ${n(b.chars)}`).join(", ");
      return `${id} ${p}: ${n(chars)} characters, over its budget of ${n(BUDGETS[id][p])} by ${n(chars - BUDGETS[id][p])}. Largest ${p === "tools" ? "tools" : "blocks"}: ${top}.`;
    });
    assert.deepEqual(over, [], over.join("\n") +
      "\nIf the growth is meant, raise the budget in tests/helpers/prompt-sizes.ts (npm run prompt:sizes prints every size) and say so in the PR.");
  });
}
