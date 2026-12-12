import { test } from "node:test";
import assert from "node:assert/strict";
import { byteRange } from "./http.js";

test("a Range header names the bytes to send, or says there are none such", () => {
  assert.equal(byteRange(undefined, 10), null);
  assert.equal(byteRange("bytes=0-1,4-5", 10), null, "several ranges: the whole file");
  assert.equal(byteRange("items=0-1", 10), null);
  assert.deepEqual(byteRange("bytes=0-", 10), { start: 0, end: 9 });
  assert.deepEqual(byteRange("bytes=2-5", 10), { start: 2, end: 5 });
  assert.deepEqual(byteRange("bytes=2-99", 10), { start: 2, end: 9 }, "cut off at the file's end");
  assert.deepEqual(byteRange("bytes=-3", 10), { start: 7, end: 9 }, "the last three");
  assert.deepEqual(byteRange("bytes=-99", 10), { start: 0, end: 9 });
  assert.equal(byteRange("bytes=10-", 10), "unsatisfiable");
  assert.equal(byteRange("bytes=5-2", 10), "unsatisfiable");
  assert.equal(byteRange("bytes=0-", 0), "unsatisfiable");
});
