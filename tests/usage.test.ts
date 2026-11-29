// The shared token tally.
import { test } from "node:test";
import assert from "node:assert/strict";
import { zeroUsage } from "../src/utils/usage.ts";

test("zeroUsage is every kind of token at nothing, a new object each time", () => {
  assert.deepEqual(zeroUsage(), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const a = zeroUsage();
  a.input += 5;
  assert.equal(zeroUsage().input, 0); // adding to one doesn't touch the next
  assert.notEqual(zeroUsage(), zeroUsage());
});
