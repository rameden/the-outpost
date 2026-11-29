// The shared SHA-256 helper: the full hex, or the start of it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sha256 } from "../src/utils/hash.ts";

const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // the standard test vector

test("sha256 gives the 64 hex characters of the hash", () => {
  assert.equal(sha256("abc"), ABC);
  assert.equal(sha256(Buffer.from("abc")), ABC); // bytes and their text hash the same
  assert.equal(sha256(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("sha256 with a length keeps only the start", () => {
  assert.equal(sha256("abc", 16), ABC.slice(0, 16));
  assert.equal(sha256("abc", 0), "");
  assert.equal(sha256("abc", 100), ABC);
});
