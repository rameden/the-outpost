import { test } from "node:test";
import assert from "node:assert/strict";
import { retryAfterMs } from "./retryafter.ts";

const now = Date.UTC(2026, 11, 22, 10, 0, 0);
test("Retry-After as seconds or as a date; nothing said isn't the same as at once", () => {
  assert.equal(retryAfterMs("7", now), 7000);
  assert.equal(retryAfterMs(" 0.5 ", now), 500);
  assert.equal(retryAfterMs("0", now), 0);
  assert.equal(retryAfterMs("Tue, 22 Dec 2026 10:00:20 GMT", now), 20_000);
  assert.equal(retryAfterMs("Tue, 22 Dec 2026 09:00:00 GMT", now), 0, "already past: now");
  for (const v of [null, undefined, "", "-5", "soon"]) assert.equal(retryAfterMs(v, now), undefined, String(v));
});
