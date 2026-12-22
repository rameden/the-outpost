import { test } from "node:test";
import assert from "node:assert/strict";
import { Backoffs } from "./backoff.ts";

test("each key has a wait of its own, which doubles up to the most and goes when it works", () => {
  let clock = 0;
  const b = new Backoffs(10, 35, () => clock);
  assert.equal(b.waiting("a"), 0);
  const waits = [1, 2, 3, 4].map(() => { b.failed("a"); const w = b.waiting("a"); clock += w; return w; });
  assert.deepEqual(waits, [10, 20, 35, 35]);
  assert.equal(b.waiting("a"), 0, "and once it's over it's tried again");
  b.failed("a");
  assert.equal(b.waiting("b"), 0, "another isn't held up by it");
  b.succeeded("a");
  assert.equal(b.waiting("a"), 0);
  b.failed("a");
  assert.equal(b.waiting("a"), 10, "and it starts from the first wait again");
});
