import assert from "node:assert/strict";
import { test } from "node:test";
import { DELTAS, REPLY, deltasOf } from "./model.ts";
import { LAST_ROW, SIZES, replyFor, threadOf, turnsOf } from "./seed.ts";

test("each conversation has its rows, the same every time, and only its last row carries the mark", () => {
  for (const size of SIZES) {
    const a = turnsOf(size, 1_000_000_000_000), b = turnsOf(size, 1_000_000_000_000);
    assert.equal(a.length, size);
    assert.deepEqual(a, b);
    assert.ok(a.every((t) => t.thread === threadOf(size)));
    assert.equal(new Set(a.map((t) => t.expedition)).size, size);
    assert.equal(a.filter((t) => t.reply.includes(LAST_ROW)).length, 1);
    assert.ok(a.at(-1)!.reply.includes(`\`${LAST_ROW}\``));
  }
  assert.notEqual(threadOf(50), threadOf(500));
  assert.equal(replyFor(500, 7), replyFor(500, 7));
});

test("the stand-in's reply is cut the same way every time and loses nothing", () => {
  assert.deepEqual(deltasOf(REPLY), DELTAS);
  assert.equal(DELTAS.join(""), REPLY);
  assert.ok(DELTAS.length > 100 && DELTAS.every((d) => d.length > 0 && d.length <= 12));
});
