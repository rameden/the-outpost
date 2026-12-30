// The walkthrough's two rules: which pieces fold on the map, and which change is a card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD_LIMITS, editsOf, foldOf, hasName, knownNames, namesMarked, piecesOf, says, sizeOf, walkSize, type Facts, type Piece, type PieceKind } from "./walkthrough.ts";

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

// ---------- The stops' helpers ----------

const edit = (id: string, line = 1) => ({ id, line, was: 0, added: ["x"], removed: [] });
const facts = (pieces: Piece[], more: Partial<Facts> = {}): Facts =>
  ({ base: "b", head: "h", files: new Set(pieces.map((p) => p.file)).size, added: 0, removed: 0, moved: [], pieces, uses: [], callers: [], hubs: [], repeats: [], unfollowed: [], callersCut: [], ...more });

test("a stop shows every piece one of its edits is in, so a function with edits in two stops is in both", () => {
  const scene = piece("function", { id: "a.ts#Scene", name: "Scene", edits: [edit("a.ts#Scene@1"), edit("a.ts#Scene@2", 9)] });
  const arm = piece("function", { id: "a.ts#arm", name: "arm", edits: [edit("a.ts#arm@1", 20)] });
  const f = facts([scene, arm]);
  assert.deepEqual([...editsOf(f).keys()], ["a.ts#Scene@1", "a.ts#Scene@2", "a.ts#arm@1"]);
  assert.equal(editsOf(f).get("a.ts#Scene@2")!.piece, scene);
  assert.deepEqual(piecesOf({ edits: ["a.ts#arm@1", "a.ts#Scene@1"] }, f).map((p) => p.name), ["Scene", "arm"]);
  assert.deepEqual(piecesOf({ edits: ["a.ts#Scene@2"] }, f).map((p) => p.name), ["Scene"]);
  assert.deepEqual(piecesOf({ edits: ["nowhere@1"] }, f), []);
});

test("the names the words may use: definitions, hubs and callers, a member by both its names, never a test or a file's loose lines", () => {
  const f = facts([
    piece("function", { name: "saidAt" }), piece("method", { name: "Store.read" }), piece("constant", { name: "FADE" }), piece("type", { name: "Show" }),
    piece("test", { name: "a crumb lasts until it lands" }), piece("imports", { name: "imports" }), piece("file", { name: "party.css" }),
  ], {
    hubs: [{ id: "hub:d.ts#depthAt", name: "depthAt", file: "d.ts", line: 1, kind: "function", users: [], by: "imports" }],
    callers: [{ name: "startCamp", file: "s.ts", line: 1, kind: "function", test: false, uses: [], by: "imports" }, { name: "it holds", file: "s.test.ts", line: 1, kind: "test", test: true, uses: [], by: "imports" }],
  });
  assert.deepEqual([...knownNames(f)].sort(), ["FADE", "Show", "Store.read", "depthAt", "read", "saidAt", "startCamp"]);
  assert.equal(hasName(piece("test", { name: "saidAt" })), false);
  assert.equal(hasName(piece("constant", { name: "CRUMB_MS" })), true);
});

test("the names a text marks as code: name() and one name between backticks, and nothing written as a plain word", () => {
  assert.deepEqual(namesMarked("saidAt() shows the last line begun, and Store.read() reads it. `FADE` has to match spk-fade. Call `planOf()`."), ["saidAt", "Store.read", "planOf", "FADE"]);
  assert.deepEqual(namesMarked("The tower waits 5300 ms (not 6800). FADE and CatapultScene are plain words here; `a + b` and `party.css file` aren't names."), []);
  assert.deepEqual(namesMarked("It calls queue(3), not queue(0)."), [], "a call with something in it isn't the way a name is written");
});

test("a text says a name when it stands as a word of its own", () => {
  assert.equal(says("saidAt shows the last line begun.", "saidAt"), true);
  assert.equal(says("Then Store.read is asked.", "Store.read"), true, "a member by its own name");
  assert.equal(says("Then read is asked.", "Store.read"), true);
  assert.equal(says("unsaidAtAll", "saidAt"), false);
  assert.equal(says("The price is in $total now.", "$total"), true);
  assert.equal(says("Nothing is named.", "saidAt"), false);
});
