import { test } from "node:test";
import assert from "node:assert/strict";
import { MARK_SHAPES, markFrom } from "./crewmark.ts";

test("a mark keeps the shapes that are shapes", () => {
  assert.deepEqual(markFrom([
    { circle: [10.5, 10.5, 6] },
    { line: [15, 15, 20.5, 20.5] },
    { rect: [4, 4, 16, 10] },
    { ellipse: [12, 12, 5, 3.333] },
    { path: "M5 19  L12 5\nL19 19 Z" },
  ]), [
    { circle: [10.5, 10.5, 6] },
    { line: [15, 15, 20.5, 20.5] },
    { rect: [4, 4, 16, 10, 0] },
    { ellipse: [12, 12, 5, 3.33] },
    { path: "M5 19 L12 5 L19 19 Z" },
  ]);
});

test("a path is nothing but path commands", () => {
  for (const path of ['M0 0"/><script>alert(1)</script>', "M0 0 url(#x)", "L5 5", "", "M" + " 1".repeat(400)]) {
    assert.equal(markFrom([{ path }]), undefined, path.slice(0, 30));
  }
});

test("numbers have to be numbers in or near the box", () => {
  assert.equal(markFrom([{ circle: [12, 12, 0] }, { circle: [12, 12, "x"] }, { circle: [12, 400, 3] }, { line: [1, 2, 3] }, { rect: [1, 1, -4, 4] }, { circle: [12, NaN, 3] }]), undefined);
  assert.deepEqual(markFrom([{ circle: ["12", 12, 3] }]), [{ circle: [12, 12, 3] }]);
});

test("what isn't a list of shapes is no mark, and a long list is cut", () => {
  for (const v of [undefined, null, "", "<svg/>", {}, [], [null, 3, "circle", {}]]) assert.equal(markFrom(v), undefined);
  assert.equal(markFrom(Array.from({ length: 40 }, () => ({ line: [1, 1, 2, 2] })))?.length, MARK_SHAPES);
});
