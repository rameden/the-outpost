// The shared text helpers: one line, one word, a count with its noun, & < > escaped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeMarkup, headTail, oneLine, oneWord, plural } from "./text.ts";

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

test("headTail keeps the start and the end of long text, says how much went, and stays within n", () => {
  const steps = Array.from({ length: 200 }, (_, i) => `step ${i + 1}: read_file src/file${i}.ts`).join("\n") + "\nstep 201: edit_file fixed the off-by-one in pager.ts";
  const out = headTail(steps, 2500);
  assert.ok(out.length <= 2500, `${out.length}`);
  assert.ok(out.startsWith("step 1: read_file src/file0.ts"), "the start is kept");
  assert.ok(out.endsWith("step 201: edit_file fixed the off-by-one in pager.ts"), "the end is kept");
  const m = /\n… (\d+) characters left out …\n/.exec(out);
  assert.ok(m, "the cut is marked");
  const [front, back] = out.split(m![0]);
  assert.ok(back.length > front.length, "more of the end than the start");
  assert.equal(front.length + back.length + Number(m![1]) <= steps.length, true);
});

test("headTail gives back what fits, trimmed; cuts the front only when n can't hold the marker", () => {
  assert.equal(headTail("  short run  ", 100), "short run");
  assert.equal(headTail(null, 10), "");
  assert.equal(headTail("x".repeat(100), 20), `${"x".repeat(20)}…`);
});

test("headTail never cuts an emoji in half", () => {
  for (let pad = 0; pad < 4; pad++) {
    const text = "a".repeat(pad) + "😀".repeat(200);
    const out = headTail(text, 120);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out), `pad ${pad}: ${JSON.stringify(out.slice(0, 20))}`);
  }
});
