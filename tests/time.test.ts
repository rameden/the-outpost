// The shared lengths of time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_MS } from "../src/utils/time.ts";

test("DAY_MS is 24 hours in milliseconds", () => {
  assert.equal(DAY_MS, 24 * 60 * 60 * 1000);
  assert.equal(Date.parse("2026-11-30T00:00:00Z") - Date.parse("2026-11-29T00:00:00Z"), DAY_MS);
});
