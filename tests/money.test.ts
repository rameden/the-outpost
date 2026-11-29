// The shared dollars-to-the-cent formatter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dollars } from "../src/utils/money.ts";

test("dollars always shows two places, rounding to the cent", () => {
  assert.equal(dollars(1.5), "$1.50");
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(0.004), "$0.00"); // no "<$0.01" here, unlike costs.ts usd
  assert.equal(dollars(12), "$12.00");
  assert.equal(dollars(1234.567), "$1234.57"); // no thousands separator
  assert.equal(dollars(-2.5), "$-2.50");
});
