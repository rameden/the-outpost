// The tags engine: what tree-sitter finds in each language, and an index that only reads and
// parses what changed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = enterSandbox("codetags");
const { extractTags, readTags, codeIndex, refresh, definitions, references, gitBlobSha } = await import("./tags.service.ts");
const { langOf, LANGS, parseWith, setParseClock, TOO_SLOW } = await import("./treesitter.service.ts");
const { resetCodeTags } = await import("../../stores/codetags.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { resetCodeTags(); rl.close(); });

type T = { name: string; kind: string; def: boolean; line: number; depth: number };
const tagsOf = async (file: string, src: string) => {
  const tags = await extractTags(file, src);
  assert.ok(tags, `${file}: no tags (the grammar didn't load?)`);
  return tags as T[];
};
const has = (tags: T[], name: string, kind: string, def: boolean) =>
  assert.ok(tags.some((t) => t.name === name && t.kind === kind && t.def === def),
    `expected ${def ? "definition" : "reference"} ${kind} ${name}; got ${tags.map((t) => `${t.def ? "d" : "r"}:${t.kind}:${t.name}`).join(" ")}`);
const def = (tags: T[], name: string, kind: string) => has(tags, name, kind, true);
const ref = (tags: T[], name: string, kind: string) => has(tags, name, kind, false);

test("every language has a grammar and its extensions map to it", () => {
  assert.equal(Object.keys(LANGS).length, 12);
  assert.equal(langOf("a/b.tsx"), "tsx");
  assert.equal(langOf("x.H"), "c");
  assert.equal(langOf("README.md"), null);
});

test("TypeScript: interfaces, types, enums, classes, methods, arrow functions; calls, types and imports", async () => {
  const t = await tagsOf("a.ts", [
    'import { helper } from "./util";',
    "export interface Shape { area(): number }",
    "export type Id = string;",
    "export enum Color { Red }",
    "export class Circle implements Shape {",
    "  area(): number { return helper(1); }",
    "}",
    "export const make = (r: number): Shape => new Circle();",
    "export function main(id: Id) { make(2); }",
  ].join("\n"));
  def(t, "Shape", "interface"); def(t, "Id", "type"); def(t, "Color", "enum"); def(t, "Circle", "class");
  def(t, "area", "method"); def(t, "make", "function"); def(t, "main", "function");
  ref(t, "helper", "import"); ref(t, "helper", "call"); ref(t, "Shape", "type"); ref(t, "Id", "type"); ref(t, "make", "call");
  // A definition's own name isn't a use of it, and a method sits inside its class.
  assert.ok(!t.some((x) => !x.def && x.name === "Circle" && x.line === 5));
  assert.equal(t.find((x) => x.def && x.name === "area" && x.line === 6)?.depth, 1);
});

test("TSX and JavaScript: components used in JSX, classes and methods, tests by name", async () => {
  const tsx = await tagsOf("App.tsx", "export function App() { return <Button onClick={go} />; }");
  def(tsx, "App", "function"); ref(tsx, "Button", "call");
  const js = await tagsOf("a.js", 'class A { run() {} }\nfunction b() { new A().run(); }\ndescribe("the cart", () => { it("adds", () => b()); });');
  def(js, "A", "class"); def(js, "run", "method"); def(js, "b", "function"); def(js, "the cart", "test"); def(js, "adds", "test");
  ref(js, "A", "class"); ref(js, "run", "call"); ref(js, "b", "call");
});

test("Python: classes, methods, functions, constants; calls, bases and imports", async () => {
  const t = await tagsOf("a.py", [
    "from os.path import join",
    "class Base: pass",
    "class Thing(Base):",
    "    @property",
    "    def go(self):",
    "        return helper(1)",
    "def helper(x):",
    '    return join("a", x)',
    "LIMIT = 3",
  ].join("\n"));
  def(t, "Base", "class"); def(t, "Thing", "class"); def(t, "go", "method"); def(t, "helper", "function"); def(t, "LIMIT", "constant");
  ref(t, "Base", "class"); ref(t, "helper", "call"); ref(t, "join", "call"); ref(t, "join", "import");
});

test("Go: structs, interfaces, methods, functions, constants; calls", async () => {
  const t = await tagsOf("main.go", [
    "package main",
    "type Store struct{}",
    "type Reader interface{ Read() }",
    "func (s *Store) Save() {}",
    'func main() { s := Store{}; s.Save(); fmt.Println("x") }',
    "const Max = 3",
  ].join("\n"));
  def(t, "Store", "class"); def(t, "Reader", "interface"); def(t, "Save", "method"); def(t, "main", "function"); def(t, "Max", "constant");
  ref(t, "Save", "call"); ref(t, "Println", "call"); ref(t, "Store", "type");
});

test("Rust: structs, traits, methods, functions; calls, macros and impls", async () => {
  const t = await tagsOf("main.rs", [
    "struct Point { x: i32 }",
    "trait Shape { fn area(&self) -> f64; }",
    "impl Point { fn new() -> Point { Point { x: 0 } } }",
    'fn main() { let p = Point::new(); println!("{}", p.x); helper(); }',
    "fn helper() {}",
  ].join("\n"));
  def(t, "Point", "class"); def(t, "Shape", "interface"); def(t, "new", "method"); def(t, "main", "function"); def(t, "helper", "function");
  ref(t, "new", "call"); ref(t, "helper", "call"); ref(t, "println", "call"); ref(t, "Point", "implementation");
});

test("Java: classes, methods, interfaces, enums; calls, superclasses, implementations", async () => {
  const t = await tagsOf("Greeter.java", [
    "public class Greeter extends Base implements Speaker {",
    "  @Override",
    "  public String greet(String name) { return helper(name); }",
    "}",
    "interface Speaker {}",
    "enum Mood { HAPPY }",
  ].join("\n"));
  def(t, "Greeter", "class"); def(t, "greet", "method"); def(t, "Speaker", "interface"); def(t, "Mood", "enum");
  ref(t, "Base", "class"); ref(t, "Speaker", "implementation"); ref(t, "helper", "call");
  // The method is at its name's line, not its annotation's.
  assert.equal(t.find((x) => x.def && x.name === "greet")?.line, 3);
});

test("C#: namespaces, classes, properties, methods, interfaces, enums; calls", async () => {
  const t = await tagsOf("Greeter.cs", [
    "namespace App {",
    "  public class Greeter : IGreeter {",
    "    public string Name { get; set; }",
    "    public void Greet() { Console.WriteLine(Name); Helper(); }",
    "  }",
    "  public interface IGreeter {}",
    "  public enum Mood { Happy }",
    "}",
  ].join("\n"));
  def(t, "App", "module"); def(t, "Greeter", "class"); def(t, "Name", "property"); def(t, "Greet", "method");
  def(t, "IGreeter", "interface"); def(t, "Mood", "enum");
  ref(t, "IGreeter", "class"); ref(t, "WriteLine", "send"); ref(t, "Helper", "call");
});

test("Ruby: modules, classes, methods; calls and constants", async () => {
  const t = await tagsOf("cart.rb", [
    "module Shop",
    "  class Cart < Base",
    "    def add(item)",
    "      items.push(item)",
    "      Helper.call(item)",
    "    end",
    "  end",
    "end",
  ].join("\n"));
  def(t, "Shop", "module"); def(t, "Cart", "class"); def(t, "add", "method");
  ref(t, "Base", "class"); ref(t, "push", "call"); ref(t, "Helper", "class");
  // A bare local isn't taken for a call (upstream's query did, without local-variable tracking).
  assert.ok(!t.some((x) => x.name === "item"));
});

test("PHP: namespaces, classes, properties, functions; calls and new", async () => {
  const t = await tagsOf("cart.php", [
    "<?php",
    "namespace App;",
    "class Cart implements Countable {",
    "  public $items;",
    "  public function add($x) { $this->save(); helper($x); return new Item(); }",
    "}",
    "function helper($x) {}",
  ].join("\n"));
  def(t, "App", "module"); def(t, "Cart", "class"); def(t, "items", "field"); def(t, "add", "function"); def(t, "helper", "function");
  ref(t, "Countable", "implementation"); ref(t, "save", "call"); ref(t, "helper", "call"); ref(t, "Item", "class");
});

test("C and C++: macros, structs, typedefs, functions, classes, namespaces; calls", async () => {
  const c = await tagsOf("a.c", [
    "#define MAX 3",
    "typedef struct point { int x; } Point;",
    "int add(int a, int b) { return a + b; }",
    "int main(void) { Point p; return add(p.x, MAX); }",
  ].join("\n"));
  def(c, "MAX", "macro"); def(c, "point", "class"); def(c, "Point", "type"); def(c, "add", "function"); def(c, "main", "function");
  ref(c, "add", "call"); ref(c, "Point", "type");
  const cpp = await tagsOf("a.cpp", [
    "namespace geo {",
    "class Shape { public: virtual double area() const; };",
    "double Shape::area() const { return compute(1); }",
    "}",
    "int main() { geo::Shape s; s.area(); return 0; }",
  ].join("\n"));
  def(cpp, "geo", "module"); def(cpp, "Shape", "class"); def(cpp, "area", "method"); def(cpp, "main", "function");
  ref(cpp, "compute", "call"); ref(cpp, "area", "call"); ref(cpp, "Shape", "type");
});

test("files with no grammar, binary files and minified files", async () => {
  assert.equal(await extractTags("notes.md", "# hi"), null);
  assert.deepEqual(await extractTags("a.js", "x\u0000y"), []);
  assert.deepEqual(await extractTags("app.min.js", "var a=1;".repeat(20_000)), []);
});

test("a blob's SHA is git's", () => {
  const file = join(camp, "blob.txt");
  writeFileSync(file, "hello\n");
  const git = execFileSync("git", ["hash-object", file], { encoding: "utf8" }).trim();
  assert.equal(gitBlobSha(Buffer.from("hello\n")), git);
});

// Files whose time is well in the past, so a refresh trusts their stamps (one just written is
// looked at again, in case it changes within the same tick).
function put(file: string, text: string, secondsAgo = 60) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
  const t = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(file, t, t);
}
const everything = { accept: () => true };

test("re-indexing reads only what changed, and parses only content it hasn't seen", async () => {
  const root = join(camp, "proj");
  put(join(root, "src/a.ts"), "export function alpha() { beta(); }\n");
  put(join(root, "src/b.ts"), "export function beta() {}\n");
  put(join(root, "src/c.py"), "def gamma():\n    beta()\n");
  put(join(root, "README.md"), "# not code\n");
  put(join(root, ".hidden/d.ts"), "export function hidden() {}\n");
  const ix = codeIndex("proj", root);
  const scope = { abs: root, isFile: false };

  let s = await refresh(ix, scope, everything);
  assert.deepEqual({ files: s.files, parsed: s.parsed, reused: s.reused }, { files: 3, parsed: 3, reused: 0 });
  assert.ok(existsSync(ix.store.file) && ix.store.file.startsWith(join(camp, "camp", "cache", "code", "proj-")), ix.store.file);
  assert.equal(references(ix, scope, "beta", 10).total, 2);
  assert.equal(definitions(ix, scope, { name: "hidden", limit: 10 }).total, 0);

  s = await refresh(ix, scope, everything);
  assert.deepEqual({ reused: s.reused, hashed: s.hashed, parsed: s.parsed }, { reused: 3, hashed: 0, parsed: 0 });

  // One file changes: it alone is read and parsed.
  put(join(root, "src/a.ts"), "export function alpha() { delta(); }\n", 30);
  s = await refresh(ix, scope, everything);
  assert.deepEqual({ reused: s.reused, hashed: s.hashed, parsed: s.parsed }, { reused: 2, hashed: 1, parsed: 1 });
  assert.equal(references(ix, scope, "beta", 10).total, 1);
  assert.equal(references(ix, scope, "delta", 10).total, 1);

  // A copy is read (it's a new path) but not parsed: the same content was parsed already.
  cpSync(join(root, "src/b.ts"), join(root, "src/b2.ts"));
  utimesSync(join(root, "src/b2.ts"), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  s = await refresh(ix, scope, everything);
  assert.deepEqual({ hashed: s.hashed, parsed: s.parsed }, { hashed: 1, parsed: 0 });
  assert.equal(definitions(ix, scope, { name: "beta", limit: 10 }).total, 2);

  // A file that's gone is dropped.
  unlinkSync(join(root, "src/b2.ts"));
  s = await refresh(ix, scope, everything);
  assert.equal(s.removed, 1);
  assert.equal(definitions(ix, scope, { name: "beta", limit: 10 }).total, 1);

  // A file just written is hashed again next time (its time may not move), but not parsed again.
  put(join(root, "src/b.ts"), "export function beta() { /* now */ }\n", 0);
  await refresh(ix, scope, everything);
  s = await refresh(ix, scope, everything);
  assert.deepEqual({ hashed: s.hashed, parsed: s.parsed }, { hashed: 1, parsed: 0 });

  // A file the caller may not read isn't read.
  put(join(root, "src/private.ts"), "export function secret() {}\n");
  s = await refresh(ix, scope, { accept: (abs) => !abs.endsWith("private.ts") });
  assert.equal(definitions(ix, scope, { name: "secret", limit: 10 }).total, 0);

  // A refresh of one file looks only at it.
  s = await refresh(ix, { abs: join(root, "src/a.ts"), isFile: true }, everything);
  assert.equal(s.files, 1);
});

// A chain of calls long enough to be given up: its query is quadratic (2,000 links read the clock about 28,000 times).
const CHAIN = `export function chained() {}\nx${".then(a)".repeat(2000)};\n`;
/** A clock that moves on a millisecond each time it's read, and how often it was. */
const ticking = () => { const c = { reads: 0 }; setParseClock(() => c.reads++); return c; };

for (const kept of ["on disk", "in memory"]) test(`a file whose query takes too long is given up, named, and not tried again until it changes (${kept})`, async () => {
  if (kept === "in memory") { process.env.CAMP_CODE_INDEX = "memory"; resetCodeTags(); }
  try {
    const root = join(camp, `chain-${kept.replace(" ", "-")}`);
    const chain = join(root, "src/chain.ts");
    put(chain, CHAIN);
    put(join(root, "src/plain.ts"), "export function plain() {}\n");
    const ix = codeIndex(`chain-${kept}`, root), scope = { abs: root, isFile: false };
    let clock = ticking();
    let s = await refresh(ix, scope, everything);
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 2, slow: [chain] });
    assert.ok(clock.reads < 15_000, `stopped at its limit, not at the end (${clock.reads} reads)`);
    assert.equal(definitions(ix, scope, { name: "chained", limit: 5 }).total, 0); // no half of its tags
    assert.equal(definitions(ix, scope, { name: "plain", limit: 5 }).total, 1);

    // Not parsed again, by its time or by its content, but still named; to an agent that may not read it, it isn't.
    clock = ticking();
    s = await refresh(ix, scope, everything);
    assert.deepEqual({ reused: s.reused, parsed: s.parsed, slow: s.slow }, { reused: 2, parsed: 0, slow: [chain] });
    put(chain, CHAIN, 30);
    s = await refresh(ix, scope, everything);
    assert.deepEqual({ hashed: s.hashed, parsed: s.parsed, slow: s.slow }, { hashed: 1, parsed: 0, slow: [chain] });
    assert.equal(clock.reads, 0);
    assert.deepEqual((await refresh(ix, scope, { accept: (abs) => abs !== chain })).slow, []);
    if (kept === "on disk") { // a restart remembers too
      resetCodeTags();
      s = await refresh(codeIndex(`chain-${kept}`, root), scope, everything);
      assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 0, slow: [chain] });
    }

    put(chain, "export function chained() {}\n", 20);
    const again = codeIndex(`chain-${kept}`, root);
    s = await refresh(again, scope, everything);
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 1, slow: [] });
    assert.equal(definitions(again, scope, { name: "chained", limit: 5 }).total, 1);
  } finally { setParseClock(); delete process.env.CAMP_CODE_INDEX; resetCodeTags(); }
});

/** A clock that stands still but for one jump of an hour, at its nth reading. */
const jumping = (at: number) => { const c = { reads: 0 }; setParseClock(() => (++c.reads >= at ? 3_600_000 : 0)); return c; };

test("a pause while an ordinary file is read doesn't get it given up, wherever it falls", async () => {
  const text = "export function a() { b(); }\n".repeat(2000);
  try {
    const still = jumping(Infinity);
    const tags = await readTags("a.ts", text);
    assert.ok(Array.isArray(tags) && tags.length > 1000);
    assert.ok(still.reads > 100, `long enough to pause in (${still.reads} reads)`);
    for (let at = 2; at <= still.reads; at += 25) {
      jumping(at);
      assert.deepEqual(await readTags("a.ts", text), tags, `a pause at reading ${at}`);
    }
    // And in the index: nothing is marked.
    const root = join(camp, "paused");
    put(join(root, "a.ts"), text);
    jumping(20);
    const s = await refresh(codeIndex("paused", root), { abs: root, isFile: false }, everything);
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 1, slow: [] });
  } finally { setParseClock(); }
});

test("a parse that takes too long is given up and remembered, and so is deep nesting that says little of how it's going", async () => {
  // Every reading of the clock is 200 ms on, so the parse goes on past its time and three times over.
  const root = join(camp, "slow-parse");
  put(join(root, "a.ts"), "export function a() { b(); }\n".repeat(2000));
  const ix = codeIndex("slow-parse", root), scope = { abs: root, isFile: false };
  let reads = 0;
  setParseClock(() => ++reads * 200);
  try {
    assert.deepEqual((await refresh(ix, scope, everything)).slow, [join(root, "a.ts")]);
    assert.ok(reads < 60, `stopped at its limit (${reads} reads)`);
    const s = await refresh(ix, scope, everything);
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 0, slow: [join(root, "a.ts")] });
    // Parsed in no time; each step of the query is slow.
    const nested = "(".repeat(20_000);
    let queries = false, now = 0;
    setParseClock(() => (queries ? (now += 200) : 0));
    assert.equal(await parseWith("typescript", nested, (_tree, matches) => { queries = true; return matches(); }), TOO_SLOW);
  } finally { setParseClock(); }
});

for (const kept of ["on disk", "in memory"]) test(`a file that was given up is tried again after a week (${kept})`, async (t) => {
  if (kept === "in memory") { process.env.CAMP_CODE_INDEX = "memory"; resetCodeTags(); }
  try {
    const root = join(camp, `week-${kept.replace(" ", "-")}`);
    const chain = join(root, "chain.ts");
    put(chain, CHAIN);
    const ix = codeIndex(`week-${kept}`, root), scope = { abs: root, isFile: false };
    ticking();
    assert.deepEqual((await refresh(ix, scope, everything)).slow, [chain]);
    const day = 24 * 3_600_000, start = Date.now();
    t.mock.timers.enable({ apis: ["Date"], now: start + 6 * day });
    assert.equal((await refresh(ix, scope, everything)).parsed, 0);
    t.mock.timers.setTime(start + 8 * day);
    let s = await refresh(ix, scope, everything); // slow again: left for another week
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 1, slow: [chain] });
    assert.equal((await refresh(ix, scope, everything)).parsed, 0);
    t.mock.timers.setTime(start + 16 * day);
    setParseClock(() => 0); // it was the machine
    s = await refresh(ix, scope, everything);
    assert.deepEqual({ parsed: s.parsed, slow: s.slow }, { parsed: 1, slow: [] });
    assert.equal(definitions(ix, scope, { name: "chained", limit: 5 }).total, 1);
  } finally { setParseClock(); delete process.env.CAMP_CODE_INDEX; resetCodeTags(); }
});

for (const kept of ["on disk", "in memory"]) test(`with two writers, tags outlive a mark that says the file was given up (${kept})`, () => {
  if (kept === "in memory") { process.env.CAMP_CODE_INDEX = "memory"; resetCodeTags(); }
  try {
    const store = codeIndex(`two-${kept}`, join(camp, `two-${kept.replace(" ", "-")}`)).store;
    const tag = { name: "a", kind: "function", def: true, line: 1, col: 0, endLine: 1, depth: 0 };
    const at = { size: 1, mtime: 1, sha: "s" }, range = { lo: "/x", hi: "/x" };
    store.setFile("/x", at);
    store.putBlob("s", "typescript", null);
    assert.deepEqual(store.slow(range), ["/x"]);
    store.putBlob("s", "typescript", [tag]);
    assert.deepEqual([store.slow(range), store.ofFile("/x")?.length], [[], 1]);
    store.putBlob("s", "typescript", null);
    assert.deepEqual([store.slow(range), store.ofFile("/x")?.length], [[], 1]);
  } finally { delete process.env.CAMP_CODE_INDEX; resetCodeTags(); }
});

test("a time budget: what's left is counted and done next time", async () => {
  const root = join(camp, "budget");
  for (let i = 0; i < 5; i++) put(join(root, `f${i}.ts`), `export function f${i}() {}\n`);
  const ix = codeIndex("budget", root);
  const scope = { abs: root, isFile: false };
  let s = await refresh(ix, scope, { accept: () => true, budgetMs: -1 });
  assert.deepEqual({ parsed: s.parsed, pending: s.pending }, { parsed: 0, pending: 5 });
  s = await refresh(ix, scope, everything);
  assert.deepEqual({ parsed: s.parsed, pending: s.pending }, { parsed: 5, pending: 0 });
});

test("worktrees of one repository share one index, and parse nothing the other already did", async () => {
  const main = join(camp, "repo");
  put(join(main, "lib/x.go"), "package lib\nfunc Shared() {}\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: main, stdio: "ignore" });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "one");
  const tree = join(camp, "repo-wt");
  git("worktree", "add", "-q", tree);
  const a = codeIndex("repo", main), b = codeIndex("repo", tree);
  assert.equal(a.store.file, b.store.file);
  assert.equal((await refresh(a, { abs: main, isFile: false }, everything)).parsed, 1);
  const s = await refresh(b, { abs: tree, isFile: false }, everything);
  assert.deepEqual({ hashed: s.hashed, parsed: s.parsed }, { hashed: 1, parsed: 0 });
  assert.equal(definitions(b, { abs: tree, isFile: false }, { name: "Shared", limit: 5 }).rows[0].path, join(tree, "lib", "x.go"));
});

test("symbol search: exact first, then by prefix, then anywhere in the name", async () => {
  const root = join(camp, "rank");
  put(join(root, "a.ts"), "export function saveAll() {}\nexport function autosave() {}\nexport function save() {}\nexport class SaveQueue {}\n");
  const ix = codeIndex("rank", root);
  const scope = { abs: root, isFile: false };
  await refresh(ix, scope, everything);
  assert.deepEqual(definitions(ix, scope, { like: "save", limit: 10 }).rows.map((r) => r.name), ["save", "saveAll", "SaveQueue", "autosave"]);
  assert.deepEqual(definitions(ix, scope, { like: "save", kind: "class", limit: 10 }).rows.map((r) => r.name), ["SaveQueue"]);
  assert.equal(definitions(ix, scope, { like: "save", limit: 2 }).total, 4);
});

test("the index is a cache: deleted or damaged, it's made again", async () => {
  const root = join(camp, "cache");
  put(join(root, "a.rs"), "fn one() {}\n");
  const ix = codeIndex("cache", root);
  const scope = { abs: root, isFile: false };
  await refresh(ix, scope, everything);
  ix.store.close(); // deleted, it's made again all the same
  rmSync(ix.store.file);
  assert.equal(definitions(ix, scope, { name: "one", limit: 5 }).total, 0);
  await refresh(ix, scope, everything);
  assert.equal(definitions(ix, scope, { name: "one", limit: 5 }).total, 1);
  resetCodeTags();
  writeFileSync(ix.store.file, "not a database at all");
  const again = codeIndex("cache", root);
  await refresh(again, scope, everything);
  assert.equal(definitions(again, scope, { name: "one", limit: 5 }).total, 1);
});

test("without node:sqlite the index is kept in memory and works the same", async () => {
  process.env.CAMP_CODE_INDEX = "memory";
  resetCodeTags();
  try {
    const root = join(camp, "mem");
    put(join(root, "a.ts"), "export function one() { two(); }\nexport function two() {}\n");
    const ix = codeIndex("mem", root);
    const scope = { abs: root, isFile: false };
    assert.equal(ix.store.file, "");
    assert.equal((await refresh(ix, scope, everything)).parsed, 1);
    assert.equal((await refresh(ix, scope, everything)).reused, 1);
    assert.equal(references(ix, scope, "two", 5).total, 1);
    assert.deepEqual(definitions(ix, scope, { like: "o", limit: 5 }).rows.map((r) => r.name), ["one", "two"]);
  } finally {
    delete process.env.CAMP_CODE_INDEX;
    resetCodeTags();
  }
});

// Which repository a folder belongs to is asked of git with the camp's safe environment: a GIT_DIR
// left in the camp's own environment mustn't make two repositories share one index.
test("a stray GIT_DIR doesn't make two repositories share an index", () => {
  const mk = (name: string) => {
    const root = join(camp, `gitdir-${name}`);
    mkdirSync(root, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: root });
    return root;
  };
  const a = mk("a"), b = mk("b"), decoy = mk("decoy");
  const was = process.env.GIT_DIR;
  process.env.GIT_DIR = join(decoy, ".git");
  try {
    assert.notEqual(codeIndex("gitdir", a).store, codeIndex("gitdir", b).store);
  } finally {
    if (was === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = was;
    for (const d of [a, b, decoy]) rmSync(d, { recursive: true, force: true });
  }
});
