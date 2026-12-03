// The vector cache (camp/vectors.bin): kept by a hash of the text, added to and never rewritten
// for a new text, read back as it was, and started again when it isn't this model's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("vectors");
const v = await import("./vectors.store.ts");

const DIMS = 4;
const vec = (...n: number[]) => Float32Array.from(n);
const size = () => statSync(v.VECTORS_PATH).size;

test("a vector is kept under its text's hash, however the text is spaced, and read back from the file", () => {
  v.putVectors("m1", DIMS, [{ text: "sign every commit", vector: vec(1, 0, 0, 0) }, { text: "never push to main", vector: vec(0, 0.5, 0.5, 0) }]);
  assert.equal(v.vectorKey("sign  every\ncommit "), v.vectorKey("sign every commit"));
  v.closeVectors(); // as another start of the camp would find it
  const have = v.vectors("m1", DIMS);
  assert.equal(have.count, 2);
  assert.deepEqual([...have.of("sign every   commit")!], [1, 0, 0, 0]);
  assert.deepEqual([...have.of("never push to main")!], [0, 0.5, 0.5, 0]);
  assert.equal(have.of("something never embedded"), undefined);
  assert.equal(have.has("Sign every commit"), false, "another text, another hash: a changed line is embedded again");
});

test("a new text is added to the end; one that's already there writes nothing", () => {
  const before = size(), head = readFileSync(v.VECTORS_PATH).subarray(0, before);
  v.putVectors("m1", DIMS, [{ text: "sign every commit", vector: vec(9, 9, 9, 9) }]);
  assert.equal(size(), before, "nothing written for a text that has its vector");
  assert.deepEqual([...v.vectors("m1", DIMS).of("sign every commit")!], [1, 0, 0, 0], "and the one kept is the first");
  v.putVectors("m1", DIMS, [{ text: "a third line", vector: vec(0, 0, 0, 1) }]);
  assert.equal(size(), before + 20 + DIMS * 4, "one record more");
  assert.ok(readFileSync(v.VECTORS_PATH).subarray(0, before).equals(head), "what was there is untouched");
});

test("what another process added is seen, and a record cut short is left out and then written over", () => {
  // Another process of the same camp adds a record, then is cut off halfway through the next.
  const rec = Buffer.alloc(20 + DIMS * 4);
  rec.write(v.vectorKey("added elsewhere"), 0, 20, "hex");
  rec.writeFloatLE(0.25, 20);
  appendFileSync(v.VECTORS_PATH, Buffer.concat([rec, Buffer.alloc(7, 1)]));
  assert.equal(v.vectors("m1", DIMS).of("added elsewhere")![0], 0.25);
  assert.equal(v.vectors("m1", DIMS).count, 4);
  v.putVectors("m1", DIMS, [{ text: "after the tear", vector: vec(0, 1, 0, 0) }]);
  v.closeVectors();
  const have = v.vectors("m1", DIMS);
  assert.equal(have.count, 5);
  assert.deepEqual([...have.of("after the tear")!], [0, 1, 0, 0]);
});

test("texts that have gone are dropped as soon as one has, and the file is written again without them", () => {
  const before = statSync(v.VECTORS_PATH).size;
  assert.equal(v.keepOnly("m1", DIMS, ["sign every commit", "never push to main", "a third line", "added elsewhere", "after the tear"]), 0, "nothing gone: nothing written");
  assert.equal(statSync(v.VECTORS_PATH).size, before);
  assert.equal(v.keepOnly("m1", DIMS, ["sign every commit", "never push to main", "added elsewhere", "after the tear"]), 1, "one line forgotten: its vector goes");
  assert.ok(statSync(v.VECTORS_PATH).size < before, "and the file is smaller for it");
  v.closeVectors();
  assert.equal(v.vectors("m1", DIMS).count, 4, "read back from the file");
  assert.equal(v.vectors("m1", DIMS).has("a third line"), false);
  assert.equal(v.keepOnly("m1", DIMS, []), 0, "an empty list drops nothing: that's dropVectors' job");
  assert.equal(v.keepOnly("m1", DIMS, ["sign every commit"]), 3);
  v.closeVectors();
  assert.equal(v.vectors("m1", DIMS).count, 1);
  assert.ok(v.vectors("m1", DIMS).has("sign every commit"));
});

test("another model's file, or one that isn't a vector file, counts as empty and is replaced by the next write", () => {
  assert.equal(v.vectors("m2", DIMS).count, 0, "a different model's vectors aren't this one's");
  assert.equal(v.vectors("m1", 8).count, 0, "nor are vectors of another length");
  v.putVectors("m2", DIMS, [{ text: "sign every commit", vector: vec(0, 0, 1, 0) }]);
  v.closeVectors();
  assert.deepEqual([...v.vectors("m2", DIMS).of("sign every commit")!], [0, 0, 1, 0]);
  assert.equal(v.vectors("m1", DIMS).count, 0, "the file is the newer model's now");
  writeFileSync(v.VECTORS_PATH, "not a vector file at all");
  v.closeVectors();
  assert.equal(v.vectors("m2", DIMS).count, 0);
  v.putVectors("m2", DIMS, [{ text: "back again", vector: vec(1, 1, 0, 0) }]);
  v.closeVectors();
  assert.equal(v.vectors("m2", DIMS).count, 1);
  v.dropVectors();
  assert.equal(v.vectorStats("m2", DIMS).count, 0);
  assert.equal(v.vectorStats("m2", DIMS).bytes, 0);
});
