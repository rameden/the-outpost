// One file read for a walkthrough: what each line belongs to, and the names it uses.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("walksource");
const { readUnits, readNames, followsImports } = await import("./source.service.ts");
const { resetCodeTags } = await import("../../stores/codetags.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { resetCodeTags(); rl.close(); });

const unitsOf = async (file: string, text: string, tests = false) => {
  const u = await readUnits(file, text, { tests });
  assert.ok(u, `${file}: not read (the grammar didn't load?)`);
  return u;
};
const namesOf = async (file: string, text: string) => {
  const n = await readNames(file, text);
  assert.ok(n, `${file}: not read`);
  return n;
};
const names = (us: { name: string }[]) => us.map((u) => u.name);

const SERVICE = [
  /*  1 */ "// What this file is for.",
  /*  2 */ "",
  /*  3 */ 'import { load } from "./store.js";',
  /*  4 */ "",
  /*  5 */ "// How many are kept.",
  /*  6 */ "const LIMIT = 3;",
  /*  7 */ "",
  /*  8 */ "// ---------- Reading ----------",
  /*  9 */ "",
  /* 10 */ "// Reads one,",
  /* 11 */ "// by its name.",
  /* 12 */ "export function read(name: string) {",
  /* 13 */ "  // (a note inside)",
  /* 14 */ "  return load(name).slice(0, LIMIT);",
  /* 15 */ "}",
  /* 16 */ "",
  /* 17 */ "start();",
  /* 18 */ "export type Row = { name: string };",
  /* 19 */ "",
].join("\n");

test("a line is the definition it's in, and the comment directly above a definition is that definition's", async () => {
  const u = await unitsOf("a.ts", SERVICE);
  assert.deepEqual(names(u.all), ["LIMIT", "read", "Row"]);
  assert.deepEqual(u.all.map((x) => [x.name, x.kind, x.from, x.line, x.endLine]), [["LIMIT", "constant", 5, 6, 6], ["read", "function", 10, 12, 15], ["Row", "type", 18, 18, 18]]);
  for (const line of [10, 11, 12, 13, 14, 15]) assert.deepEqual(names(u.at(line)), ["read"], `line ${line}`);
  assert.deepEqual(names(u.at(5)), ["LIMIT"]);
  assert.equal(u.top("read")?.line, 12);
  assert.equal(u.top("load"), undefined);
});

test("a comment in the middle of a file is a comment, not the top of the file; imports and other code are told apart", async () => {
  const u = await unitsOf("a.ts", SERVICE);
  assert.deepEqual(u.at(8), []);
  assert.equal(u.loose(8), "comment");
  assert.equal(u.loose(1), "comment");
  assert.equal(u.loose(3), "imports");
  assert.equal(u.loose(17), "code");
  assert.equal(u.loose(2), null);
  assert.equal(u.loose(9), null);
});

test("a const that declares several names gives each its own unit, and the column says which", async () => {
  const text = 'const BASE = d("a");\nconst BASE_ROWS = BASE.rows(), FRAME_ROWS = FRAME.rows();\nlet x = 1,\n  y = 2;\n';
  const u = await unitsOf("a.ts", text);
  assert.deepEqual(names(u.all), ["BASE", "BASE_ROWS", "FRAME_ROWS", "x", "y"]);
  assert.deepEqual(names(u.at(2)), ["BASE_ROWS", "FRAME_ROWS"]);
  const col = (word: string) => text.split("\n")[1].indexOf(word);
  assert.deepEqual(names(u.at(2, col("BASE.rows"))), ["BASE_ROWS"]);
  assert.deepEqual(names(u.at(2, col("FRAME.rows"))), ["FRAME_ROWS"]);
  assert.deepEqual(names(u.at(2, col("FRAME_ROWS"))), ["FRAME_ROWS"]);
  assert.deepEqual(names(u.at(3)), ["x"]);
  assert.deepEqual(names(u.at(4)), ["y"]);
});

const TESTS = [
  /*  1 */ 'import { test, describe, it } from "node:test";',
  /*  2 */ 'import { read } from "./a.ts";',
  /*  3 */ "",
  /*  4 */ "const rows = () => [1, 2];",
  /*  5 */ "function helper() { return rows(); }",
  /*  6 */ "",
  /*  7 */ "// The first one.",
  /*  8 */ 'test("it reads one", () => {',
  /*  9 */ "  read(helper());",
  /* 10 */ "});",
  /* 11 */ "",
  /* 12 */ 'describe("a suite", () => {',
  /* 13 */ "  const shared = 1;",
  /* 14 */ '  it("does this", () => {',
  /* 15 */ "    read(shared);",
  /* 16 */ "  });",
  /* 17 */ '  it("does that", () => { read(2); });',
  /* 18 */ "});",
  /* 19 */ "",
].join("\n");

test("a test file gives one unit per test, a test in a suite named by both, and what's outside every test is loose", async () => {
  const u = await unitsOf("a.test.ts", TESTS, true);
  assert.equal(u.testy, true);
  assert.deepEqual(names(u.all), ["it reads one", "a suite", "a suite › does this", "a suite › does that"]);
  assert.ok(u.all.every((x) => x.kind === "test"));
  assert.deepEqual(names(u.at(7)), ["it reads one"], "the comment above a test is the test's");
  assert.deepEqual(names(u.at(9)), ["it reads one"]);
  assert.deepEqual(names(u.at(13)), ["a suite"], "a line of the suite outside its tests is the suite's");
  assert.deepEqual(names(u.at(15)), ["a suite › does this"]);
  assert.deepEqual(names(u.at(17)), ["a suite › does that"]);
  assert.deepEqual(u.at(4), []);
  assert.deepEqual(u.at(5), []);
  assert.equal(u.loose(5), "code");
  assert.equal(u.loose(2), "imports");
});

test("the same file not read as tests keeps its helpers as units; a file with no test(...) in it is never test-shaped", async () => {
  const u = await unitsOf("a.ts", TESTS);
  assert.equal(u.testy, false);
  assert.deepEqual(names(u.at(5)), ["helper"]);
  assert.deepEqual(names(u.at(9)), ["it reads one"]);
  const py = await unitsOf("test_a.py", "def helper():\n    return 1\n\n# Checks it.\ndef test_reads():\n    assert helper() == 1\n", true);
  assert.equal(py.testy, false);
  assert.deepEqual(py.all.map((x) => [x.name, x.kind, x.from]), [["helper", "function", 1], ["test_reads", "function", 4]]);
});

test("inside a class a line is the member it's in, named with the class", async () => {
  const text = "export class Store {\n  size = 0;\n  // Adds one.\n  add(x: number) {\n    const inner = () => x;\n    return inner();\n  }\n  drop() { return 0; }\n}\n";
  const u = await unitsOf("a.ts", text);
  assert.deepEqual(names(u.at(1)), ["Store"]);
  assert.deepEqual(names(u.at(3)), ["Store.add"]);
  assert.deepEqual(names(u.at(5)), ["Store.add"], "a function inside a method is the method's");
  assert.deepEqual(names(u.at(8)), ["Store.drop"]);
  const add = u.at(4)[0];
  assert.deepEqual([add.own, add.kind, add.top], ["add", "method", false]);
  // (A function inside a function stays the outer one's.)
  const fn = await unitsOf("b.ts", "export function outer() {\n  function inner() { return 1; }\n  return inner();\n}\n");
  assert.deepEqual(names(fn.at(2)), ["outer"]);
});

test("the names a file uses: calls, values read, types and JSX; not a property, a key or a declaration", async () => {
  const text = [
    'import React, { useState, type ReactNode } from "react";',
    'import { depthAt as depth, PX } from "../winter/mounds.tsx";',
    'import * as bits from "./bits.tsx";',
    "const STEP = 80;",
    "export function Scene({ stage, at: go }: { stage: Stage; at: Place }): ReactNode {",
    "  const [t] = useState(0);",
    "  const base = stage.surface(go.x) - depth(stage, go.x) * PX;",
    "  const rows = bits.placed(STEP, { t });",
    "  return <Pixels rows={ROWS[t]} save={stage.save} />;",
    "}",
  ].join("\n");
  const n = await namesOf("a.tsx", text);
  assert.equal(n.followed, true);
  assert.deepEqual([...n.imports.values()], [
    { local: "React", name: "default", from: "react" }, { local: "useState", name: "useState", from: "react" }, { local: "ReactNode", name: "ReactNode", from: "react" },
    { local: "depth", name: "depthAt", from: "../winter/mounds.tsx" }, { local: "PX", name: "PX", from: "../winter/mounds.tsx" }, { local: "bits", name: "*", from: "./bits.tsx" },
  ]);
  // (`a.b` is kept apart, with what it's reached through: it's a use only when `a` is a namespace import.)
  const used = (name: string) => n.refs.filter((r) => r.name === name && !r.via).map((r) => r.line);
  assert.deepEqual(used("depth"), [7]);
  assert.deepEqual(used("PX"), [7], "a constant read in an expression is a use");
  assert.deepEqual(used("STEP"), [8]);
  assert.deepEqual(used("Pixels"), [9]);
  assert.deepEqual(used("ROWS"), [9]);
  assert.deepEqual(used("Stage"), [5]);
  assert.deepEqual(used("ReactNode"), [5]);
  assert.deepEqual(used("useState"), [6]);
  assert.deepEqual(n.refs.filter((r) => r.name === "placed"), [{ name: "placed", line: 8, col: text.split("\n")[7].indexOf("placed"), via: "bits" }]);
  assert.deepEqual(used("surface"), [], "a method called on something isn't the import of that name");
  assert.deepEqual(n.refs.filter((r) => r.name === "surface"), [{ name: "surface", line: 7, col: text.split("\n")[6].indexOf("surface"), via: "stage" }]);
  assert.deepEqual(used("save"), [], "nor is a JSX attribute or a property");
  assert.deepEqual(used("x"), []);
  // What's declared inside: the parameters and the locals, which hide an import of the same name.
  for (const local of ["stage", "go", "t", "base", "rows"]) assert.ok(n.bound.has(local), local);
  assert.deepEqual(n.bound.get("STEP"), [4]);
  assert.ok(!n.bound.has("at"), "a pattern's key isn't declared, its value is");
  assert.ok(used("stage").length >= 3 && used("t").length === 2);
});

test("what a file hands on: re-exports, exports under another name, and its default", async () => {
  const n = await namesOf("index.ts", [
    'export { Pixels, placed as put } from "../visitors/Visitors.tsx";',
    'export * from "./more.ts";',
    'export * as all from "./all.ts";',
    "const inner = 1;",
    "export { inner as outer };",
    "export default function Main() { return inner; }",
  ].join("\n"));
  assert.deepEqual(n.reexports, [{ orig: "Pixels", name: "Pixels", from: "../visitors/Visitors.tsx" }, { orig: "placed", name: "put", from: "../visitors/Visitors.tsx" }]);
  assert.deepEqual(n.stars, ["./more.ts"]);
  assert.deepEqual([...n.renamed], [["outer", "inner"]]);
  assert.equal(n.defaultName, "Main");
  assert.deepEqual(n.refs.map((r) => r.name), ["inner"], "an export list isn't a use");
  assert.equal((await namesOf("b.ts", "const x = 1;\nexport default x;\n")).defaultName, "x");
});

test("another language: its references from the code index, and its imports not followed", async () => {
  assert.equal(followsImports("a.ts"), true);
  assert.equal(followsImports("a.mjs"), true);
  assert.equal(followsImports("a.py"), false);
  const n = await namesOf("a.py", "from b import greet\n\ndef use():\n    return greet('x')\n");
  assert.equal(n.followed, false);
  assert.equal(n.imports.size, 0);
  assert.ok(n.refs.some((r) => r.name === "greet" && r.line === 4));
  assert.equal(await readNames("notes.md", "# hello"), null);
  assert.equal(await readUnits("notes.md", "# hello"), null);
});
