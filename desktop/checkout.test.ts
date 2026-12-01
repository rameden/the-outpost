import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutIn, mainFor, noteFor, seenFrom, type Seen } from "./checkout.ts";

const AT = "/Users/someone/code/outpost";
const MAIN = `${AT}/desktop/dist/main.cjs`;
const there = (...paths: string[]) => (p: string): Seen => (paths.includes(p) ? "there" : "missing");
const keptOut = (from: string, ...paths: string[]) => (p: string): Seen => (p === from ? "refused" : there(...paths)(p));

test("the note: the checkout's path goes in and comes out", () => {
  assert.equal(checkoutIn(noteFor(AT)), AT);
  assert.equal(checkoutIn(noteFor("/a folder/with \"quotes\"")), "/a folder/with \"quotes\"");
});

test("the note: anything that isn't one names no checkout", () => {
  for (const note of [null, "", "not json", "null", "[]", "{}", JSON.stringify({ checkout: 4 }), JSON.stringify({ checkout: "relative/path" })]) {
    assert.equal(checkoutIn(note), null, String(note));
  }
});

test("mainFor: the checkout's built main file when it's all there", () => {
  assert.deepEqual(mainFor(noteFor(AT), there(AT, MAIN)), { main: MAIN, checkout: AT });
});

test("mainFor: says what's wrong, and what to run, when it can't", () => {
  const none = mainFor(null, there(AT, MAIN));
  assert.ok("message" in none && /incomplete/.test(none.message) && /npm run app:build/.test(none.detail));

  const moved = mainFor(noteFor(AT), there());
  assert.ok("message" in moved && /isn't where it was/.test(moved.message));
  assert.ok("detail" in moved && moved.detail.includes(AT) && /npm run app:build/.test(moved.detail));

  const unbuilt = mainFor(noteFor(AT), there(AT));
  assert.ok("message" in unbuilt && /hasn't been built/.test(unbuilt.message));
  assert.ok("detail" in unbuilt && unbuilt.detail.includes(MAIN) && /npm run app:build/.test(unbuilt.detail));
});

test("seenFrom: not permitted is the system keeping the app out, anything else is not there", () => {
  assert.equal(seenFrom(), "there");
  assert.equal(seenFrom("EPERM"), "refused");
  assert.equal(seenFrom("EACCES"), "refused");
  assert.equal(seenFrom("ENOENT"), "missing");
  assert.equal(seenFrom("ENOTDIR"), "missing");
});

test("mainFor: a checkout macOS keeps the app out of is said to be that, not missing", () => {
  for (const from of [AT, MAIN]) {
    const kept = mainFor(noteFor(AT), keptOut(from, AT, MAIN));
    assert.ok("message" in kept && /isn't allowed/.test(kept.message), from);
    assert.ok("detail" in kept && kept.detail.includes(from) && /Files and Folders/.test(kept.detail) && !/app:build/.test(kept.detail), from);
  }
});
