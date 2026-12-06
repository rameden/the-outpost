// symbols, find_references and the parsed outline: what they show, how much, and that every path
// still goes through the camp's read boundaries.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("codetools");
mkdirSync("src", { recursive: true });
writeFileSync("src/greet.ts", 'export function greet(name: string) {\n  return "hello " + name;\n}\n');
writeFileSync("src/use.ts", 'import { greet } from "./greet";\nexport const twice = () => greet("a") + greet("b");\n');
writeFileSync("src/other.py", "def greet():\n    pass\n");
// Many of one name, to reach the caps.
writeFileSync("src/many.ts", Array.from({ length: 300 }, (_, i) => `export function fn${i}() { ping(); }`).join("\n") + "\nexport function ping() {}\n");
// Another agent's private session history: not the Artificer's to read.
mkdirSync("camp/agents/scout/sessions", { recursive: true });
writeFileSync("camp/agents/scout/sessions/notes.ts", "export function scoutSecret() { greet(); }\n");

const { symbolsFor, findReferencesFor, outlineFor, treeOutlineOf, outlineOf } = await import("./codetools.tool.ts");
const { rl } = await import("./tools.tool.ts");
after(() => rl.close());

const symbols = symbolsFor("artificer").run!;
const refs = findReferencesFor("artificer").run!;
const outline = outlineFor("artificer").run!;
const hitCount = (out: string) => out.split("\n").filter((l) => /^\S+:\d+ \[/.test(l)).length;

test("symbols: finds a definition by name, across languages, with its line", async () => {
  const out = String(await symbols({ query: "greet" }));
  assert.match(out, /^src\/greet\.ts:1 \[function\] export function greet\(name: string\)/m);
  assert.match(out, /^src\/other\.py:1 \[function\] def greet\(\):/m);
  // A file with no query: everything it defines.
  assert.match(String(await symbols({ path: "src/use.ts" })), /src\/use\.ts:2 \[function\] export const twice/);
  assert.match(String(await symbols({ query: "nothing_like_this" })), /No definitions match/);
  assert.match(String(await symbols({})), /Give a query/);
});

test("find_references: definitions and uses, and it says they're by name, not by type", async () => {
  const out = String(await refs({ name: "greet", path: "src" }));
  assert.match(out, /found by name, not by type/);
  assert.match(out, /Defined \(2\):/);
  assert.match(out, /src\/use\.ts:1 \[import\]/);
  assert.match(out, /src\/use\.ts:2 \[call\]/);
  assert.match(String(await refs({ name: "Greeter.greet", path: "src" })), /"greet" \(the last part of Greeter\.greet\)/);
});

test("output is capped at 200 hits, and says how many more there are", async () => {
  const s = String(await symbols({ query: "fn", path: "src" }));
  assert.equal(hitCount(s), 200);
  assert.match(s, /…\(100 more; narrow it/);
  const r = String(await refs({ name: "ping", path: "src" }));
  assert.equal(hitCount(r), 200);
  assert.match(r, /Used \(300 in 1 file\):/);
  assert.match(r, /…\(101 more uses; narrow it with path\)/);
});

test("paths go through campPath: secrets, other agents' private files and places outside are refused or left out", async () => {
  await assert.rejects(async () => symbols({ query: "x", path: "../" }));
  await assert.rejects(async () => refs({ name: "greet", path: "camp/agents/scout/sessions" }));
  // The Scout may read its own sessions, so it indexes that file; the index is shared, but the
  // Artificer still doesn't see it.
  assert.match(String(await symbolsFor("scout").run!({ query: "scoutSecret" })), /scoutSecret/);
  assert.doesNotMatch(String(await symbols({ query: "scoutSecret" })), /scoutSecret\(/);
  assert.doesNotMatch(String(await refs({ name: "greet" })), /sessions/);
});

test("outline: parsed where there's a grammar, nested as the code is; patterns otherwise", async () => {
  const src = "export const api = {\n  get: () => 1,\n};\nclass K {\n  run() {}\n}\n";
  const parsed = await treeOutlineOf("a.ts", src);
  assert.ok(parsed);
  assert.match(parsed!, /^\s+2 {4}get: \(\) => 1,$/m); // a function in an object, one level in: patterns miss it
  assert.match(parsed!, /^\s+5 {4}run\(\)/m);
  assert.doesNotMatch(outlineOf("a.ts", src), /get:/);
  assert.equal(await treeOutlineOf("a.md", "# Title"), null);
  assert.match(String(await outline({ path: "src/greet.ts" })), /src\/greet\.ts \(4 lines\)\n\s+1 {2}export function greet/);
});

test("without tree-sitter, the outline falls back to patterns and the new tools say so", async () => {
  process.env.CAMP_TREESITTER = "off";
  try {
    assert.match(String(await outline({ path: "src/greet.ts" })), /export function greet/);
    assert.match(String(await symbols({ query: "greet" })), /Tree-sitter isn't available here/);
    assert.match(String(await refs({ name: "greet" })), /Use grep/);
  } finally {
    delete process.env.CAMP_TREESITTER;
  }
});
