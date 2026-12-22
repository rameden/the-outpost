// A pull request's diff names files the way git prints them, quoted when they aren't plain ASCII:
// the files the crew is never shown are left out all the same.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("prtool-names");
const { withoutSecrets } = await import("./prtool.tool.ts");
const { rl } = await import("./tools.tool.ts");
after(() => rl.close());

test("a secret in a folder with an accented name is left out of the diff", () => {
  const part = (a: string, b: string, text: string) => `diff --git ${a} ${b}\n--- ${a}\n+++ ${b}\n@@ -0,0 +1 @@\n+${text}\n`;
  const out = withoutSecrets(part('"a/cl\\303\\251s/.env"', '"b/cl\\303\\251s/.env"', "TOKEN=1") + part("a/old.txt", '"b/caf\\303\\251.txt"', "kept") + part("a/.env", "b/.env", "TOKEN=2"));
  assert.doesNotMatch(out, /TOKEN/);
  assert.match(out, /\+kept/);
  assert.match(out, /2 files that look like a secret left out/);
});
