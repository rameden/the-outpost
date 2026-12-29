// The walkthrough's two rules: which pieces fold on the map, and which change is a card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD_LIMITS, foldOf, sizeOf, walkSize, type Piece, type PieceKind } from "./walkthrough.ts";

const piece = (kind: PieceKind, more: Partial<Piece> = {}): Piece =>
  ({ id: `a.ts#${kind}`, file: "a.ts", name: kind, kind, state: "changed", test: false, line: 1, endLine: 1, added: 1, removed: 0, edits: [], ...more });

test("a function or a constant is a star of its own, however small", () => {
  for (const kind of ["function", "method", "class", "module", "constant"] as const) assert.equal(foldOf(piece(kind)), null, kind);
  // (The rule that folded short edits hid crewBadgesShown(), a one-line function half of #952 turns on.)
  assert.equal(foldOf(piece("function", { added: 1, line: 885, endLine: 885 })), null);
});

test("tests fold together, whatever they are", () => {
  assert.equal(foldOf(piece("test")), "tests");
  for (const kind of ["function", "constant", "code", "type", "imports", "file"] as const) assert.equal(foldOf(piece(kind, { test: true })), "tests", kind);
});

test("types fold with the imports and comments around them", () => {
  for (const kind of ["type", "imports", "comment"] as const) assert.equal(foldOf(piece(kind)), "types", kind);
});

test("loose code and a whole file stand alone; a generated file folds with the other generated ones", () => {
  assert.equal(foldOf(piece("code")), null);
  assert.equal(foldOf(piece("file")), null);
  assert.equal(foldOf(piece("generated")), "generated");
  assert.equal(foldOf(piece("generated", { test: true })), "generated");
});

test("a card is up to five files, 150 changed lines and one stop; anything more is the page", () => {
  assert.deepEqual(CARD_LIMITS, { files: 5, lines: 150, stops: 1 });
  assert.equal(walkSize({ files: 1, lines: 4, stops: 1 }), "card");
  assert.equal(walkSize({ files: 5, lines: 150, stops: 1 }), "card");
  assert.equal(walkSize({ files: 6, lines: 150, stops: 1 }), "page");
  assert.equal(walkSize({ files: 5, lines: 151, stops: 1 }), "page");
  assert.equal(walkSize({ files: 5, lines: 150, stops: 2 }), "page");
  assert.equal(walkSize({ files: 0, lines: 0, stops: 0 }), "card");
});

test("the size of a change leaves its generated files out", () => {
  const facts = {
    files: 3, added: 2012, removed: 1904,
    pieces: [piece("function", { added: 10, removed: 2 }), piece("imports", { added: 2, removed: 2 }), piece("generated", { file: "package-lock.json", added: 2000, removed: 1900 })],
  };
  assert.deepEqual(sizeOf(facts), { files: 2, lines: 16 });
  assert.equal(walkSize({ ...sizeOf(facts), stops: 1 }), "card");
  // (Counted from the change's own totals, so a line that's in two pieces isn't counted twice.)
  assert.deepEqual(sizeOf({ files: 1, added: 1, removed: 0, pieces: [piece("constant"), piece("constant", { id: "a.ts#b" })] }), { files: 1, lines: 1 });
});
