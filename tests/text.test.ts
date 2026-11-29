// The shared text helpers: one line, one word, a count with its noun, & < > escaped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeMarkup, oneLine, oneWord, plural } from "../src/utils/text.ts";

test("oneLine closes up whitespace, trims, and reads null and undefined as nothing", () => {
  assert.equal(oneLine("  a\n\tb   c \r\n"), "a b c");
  assert.equal(oneLine(null), "");
  assert.equal(oneLine(undefined), "");
  assert.equal(oneLine(42), "42");
  assert.equal(oneLine(false), "false");
  assert.equal(oneLine({}), "[object Object]");
});

test("oneLine with a max cuts after closing up, with no ellipsis", () => {
  assert.equal(oneLine("  one   two  three ", 7), "one two");
  assert.equal(oneLine("short", 60), "short");
  assert.equal(oneLine("abc", 0), "");
  assert.equal(oneLine(null, 5), "");
  // The trim comes before the cut, so a cut can end on a space.
  assert.equal(oneLine("ab cd", 3), "ab ");
});

test("oneWord keeps lowercase letters and digits only", () => {
  assert.equal(oneWord("Test Pilot"), "testpilot");
  assert.equal(oneWord("R2-D2"), "r2d2");
  assert.equal(oneWord("Zoë"), "zo"); // only a to z
  assert.equal(oneWord(""), "");
});

test("plural says the count and the noun, singular only for exactly one", () => {
  assert.equal(plural(1, "run"), "1 run");
  assert.equal(plural(0, "run"), "0 runs");
  assert.equal(plural(2, "pull request"), "2 pull requests");
  assert.equal(plural(1.5, "day"), "1.5 days");
  assert.equal(plural(-1, "error"), "-1 errors");
  assert.equal(plural(3, "child", "children"), "3 children");
  assert.equal(plural(1, "child", "children"), "1 child");
});

test("escapeMarkup escapes & < > and leaves quotes alone", () => {
  assert.equal(escapeMarkup(`a & b <c> "d" 'e'`), `a &amp; b &lt;c&gt; "d" 'e'`);
  assert.equal(escapeMarkup("&amp;"), "&amp;amp;"); // escaped again, not left as it was
  assert.equal(escapeMarkup(""), "");
});
