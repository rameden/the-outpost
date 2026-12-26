// A regular expression somebody else wrote is tested with a time limit: a slow one is stopped
// and said to be slow, and an ordinary one answers as it always did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TooSlow, matcher } from "./slowregex.ts";

const SLOW = "(?<=^|x)(a+)+$"; // twice as long for every a more: hours on forty of them

test("a pattern that would take hours is stopped in a moment and says it's too slow", () => {
  const began = performance.now();
  assert.throws(() => matcher(new RegExp(SLOW))(["fine", `${"a".repeat(29)}!`]), TooSlow);
  assert.ok(performance.now() - began < 1500, `stopped after ${Math.round(performance.now() - began)} ms`);
  assert.match(new TooSlow().message, /^it takes too long to run/);
});

test("an ordinary pattern finds its lines, with a look-behind too, and through a lot of text", () => {
  assert.deepEqual(matcher(/(?<=use)NEEDLE/)(["function useNEEDLE() {}", "NEEDLE alone", "", "reuseNEEDLE"]), [true, false, false, true]);
  assert.deepEqual(matcher(/needle/i)(["A NEEDLE"]), [true]);
  assert.deepEqual(matcher(/x/)([]), []);
  const lines = Array.from({ length: 200_000 }, (_, i) => `  export const id${i} = useThing("${i}"); // a comment about item ${i}`);
  const match = matcher(/(?<=use)Thing\("\d*7"\)/);
  for (let round = 0; round < 3; round++) assert.equal(match(lines).filter(Boolean).length, 20_000);
  // (nor is it called slow for being asked often: a long wait looks at a line or two thousands of times)
  const often = matcher(/ready/);
  for (let i = 0; i < 5_000; i++) assert.deepEqual(often([i % 1000 ? "x" : "ready on 5173"]), [i % 1000 === 0]);
});

test("every line is tested from its start, whatever flags the pattern has", () => {
  const lines = ["ab ab", "ab", "xx ab", "nothing"];
  for (const flags of ["", "g", "y", "gi"]) {
    const re = new RegExp("ab", flags);
    const plain = lines.map((l) => { re.lastIndex = 0; return re.test(l); });
    re.lastIndex = 3;
    assert.deepEqual(matcher(re)(lines), plain, `/ab/${flags}`);
  }
});

test("the limit is on everything one matcher is asked, not on each line", () => {
  // Each of these lines is slow by a few milliseconds: a second or more for all, a line at a time.
  const lines = Array.from({ length: 400 }, () => `${"a".repeat(20)}!`);
  const match = matcher(new RegExp(SLOW));
  const began = performance.now();
  assert.throws(() => { for (const l of lines) match([l]); }, TooSlow);
  const took = performance.now() - began;
  assert.ok(took < 900, `stopped after ${Math.round(took)} ms`);
  // (and once it has run out it stays that way)
  assert.throws(() => match([lines[0]]), TooSlow);
});
