// The shared error helpers: an error the person can fix, and what went wrong in one short line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorLine, fixable } from "../src/utils/errors.ts";

test("fixable is an Error with its message, marked fixable", () => {
  const e = fixable("Pick two different lines.");
  assert.ok(e instanceof Error);
  assert.equal(e.message, "Pick two different lines.");
  assert.equal(e.fixable, true);
  assert.notEqual(fixable("a"), fixable("a")); // a new error every time
});

test("errorLine reads a message, or the thing thrown, on one line of at most 200 characters", () => {
  assert.equal(errorLine(new Error("disk\n  full")), "disk full");
  assert.equal(errorLine({ message: "from the page" }), "from the page");
  assert.equal(errorLine("plain string"), "plain string");
  assert.equal(errorLine(undefined), "undefined");
  assert.equal(errorLine(null), "null");
  assert.equal(errorLine(42), "42");
  assert.equal(errorLine({ message: null }), "[object Object]"); // a null message falls back to the thing itself
  assert.equal(errorLine(" padded "), " padded "); // closed up, not trimmed
  assert.equal(errorLine("x".repeat(250)).length, 200);
});
