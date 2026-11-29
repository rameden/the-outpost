// A POST's body read into named fields: what each reader makes of what was sent, and what isn't an object.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fields, flag, isTrue, optionalText, sent, strings, text, whole } from "./body.ts";
import { Refusal } from "./http.ts";

test("each reader is the coercion the handlers wrote by hand, and none refuses", () => {
  assert.deepEqual([undefined, null, "", "a", 5, false].map(text), ["", "", "", "a", "5", "false"]);
  assert.deepEqual([undefined, null, "", "a", 5].map(optionalText), [undefined, undefined, "", "a", undefined]);
  assert.deepEqual([undefined, null, 0, "", "no", 1, true].map(flag), [false, false, false, false, true, true, true]);
  assert.deepEqual([undefined, 1, "true", true].map(isTrue), [false, false, false, true]);
  assert.deepEqual([undefined, "a", ["a", 1, null]].map(strings), [undefined, undefined, ["a", "1", "null"]]);
  const thing = { a: 1 };
  assert.equal(sent(thing), thing);
  assert.equal(sent(undefined), undefined);
});

test("a body is read into the fields named, and no others", () => {
  const read = fields({ id: text, on: flag, member: sent });
  assert.deepEqual(read({ id: 7, on: 1, member: { name: "x" }, extra: "left out" }), { id: "7", on: true, member: { name: "x" } });
  assert.deepEqual(read({}), { id: "", on: false, member: undefined });
  assert.deepEqual(Object.keys(read({ extra: 1 })), ["id", "on", "member"]);
});

test("a body that isn't a JSON object is turned down with a 400", () => {
  for (const read of [fields({ id: text }), whole]) {
    for (const raw of [null, 5, "text", true, [], [{ id: "a" }]]) {
      assert.throws(() => read(raw), (e) => e instanceof Refusal && e.status === 400 && e.message === "The request has to be a JSON object.", JSON.stringify(raw));
    }
  }
});

test("a field no text can be made of is turned down with a 400 that names it", () => {
  const junk = { toString: 1 }; // what JSON can carry and String() can't take
  const read = fields({ id: text, tags: strings, member: sent, on: flag, note: optionalText });
  const turnedDown = (name: string) => (e: unknown) => e instanceof Refusal && e.status === 400 && e.message === `The request's "${name}" can't be read as text.`;
  assert.throws(() => read({ id: junk }), turnedDown("id"));
  assert.throws(() => read({ id: [junk] }), turnedDown("id"));
  assert.throws(() => read({ id: "a", tags: ["a", junk] }), turnedDown("tags"));
  // A reader that makes no string of it takes it as it takes anything else.
  assert.deepEqual(read({ member: junk, on: junk, note: junk }), { id: "", tags: undefined, member: junk, on: true, note: undefined });
});

test("the whole body is handed on as it was sent", () => {
  const raw = { a: 1, b: [2] };
  assert.equal(whole(raw), raw);
});
