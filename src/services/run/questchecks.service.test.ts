// What tells a failed check from a passed one, and the fix brief.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("questchecks");
const { checksFailed, fixBrief } = await import("./questchecks.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

test("what tells a failed check from a passed one, and what the fix brief asks for", () => {
  assert.equal(checksFailed("Automatic checks in links/x:\n✓ npm test"), false);
  assert.equal(checksFailed("Automatic checks in links/x:\n✓ lint\n✗ npm test\nExit code 1"), true);
  assert.equal(checksFailed(""), false);
  assert.match(fixBrief("✗ npm test"), /Fix what your changes broke, and nothing else\.[\s\S]*✗ npm test$/);
});
