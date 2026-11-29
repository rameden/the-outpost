// What counts as a small change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("changereview");
const { smallChange } = await import("./changereview.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

test("a change is small when it is a few lines in a few files, and never when nothing could be counted", () => {
  const diff = "--- links/app/a.ts\n+++ links/app/a.ts\n@@ -1 +1 @@\n-old\n+new\n context";
  assert.deepEqual(smallChange(1, diff), { small: true, lines: 2 });
  assert.equal(smallChange(4, diff).small, false);
  assert.equal(smallChange(1, "+x\n".repeat(41)).small, false);
  assert.equal(smallChange(1, "").small, false);
});
