import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIdOf } from "./build.ts";

test("the build is the hash in the main script's name", () => {
  assert.equal(buildIdOf('<script type="module" crossorigin src="/assets/index-Ab12_c-9.js"></script>'), "Ab12_c-9");
  assert.equal(buildIdOf('<script src="/assets/react-xyz.js"></script>'), null);
  assert.equal(buildIdOf(null), null);
});
