// symbols, find_references and the parsed outline: what they show, how much, and that every path
// still goes through the camp's read boundaries.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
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

const { symbolsFor, findReferencesFor, outlineFor, treeOutlineOf, outlineOf, diagnosticsFor, changedUnder, forkPoint } = await import("./codetools.tool.ts");
const { setParseClock } = await import("../services/code/treesitter.service.ts");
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
  assert.ok(typeof parsed === "string");
  assert.match(parsed, /^\s+2 {4}get: \(\) => 1,$/m); // a function in an object, one level in: patterns miss it
  assert.match(parsed, /^\s+5 {4}run\(\)/m);
  assert.doesNotMatch(outlineOf("a.ts", src), /get:/);
  assert.equal(await treeOutlineOf("a.md", "# Title"), null);
  assert.match(String(await outline({ path: "src/greet.ts" })), /src\/greet\.ts \(4 lines\)\n\s+1 {2}export function greet/);
});

test("a file that takes too long to parse is named in every answer it's missing from, and grep is the way to it", async () => {
  const dir = resolve("src/slow");
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, "chain.ts"), `export function chained() {}\nx${".then(a)".repeat(2000)};\n`);
  writeFileSync(resolve(dir, "near.ts"), "export function nearby() {}\n");
  let now = 0;
  setParseClock(() => now++); // a tick each time it's read: the chain's query reads it about 28,000 times
  try {
    for (const out of [String(await symbols({ query: "nearby", path: "src/slow" })), String(await symbols({ query: "chained", path: "src/slow" })), String(await refs({ name: "nearby", path: "src/slow" }))])
      assert.match(out, /not searched, since parsing took too long: src\/slow\/chain\.ts; grep works on it, and it's tried again when it changes, or in a week/);
    assert.match(String(await symbols({ query: "nearby", path: "src/slow" })), /near\.ts/);
    // The outline still answers, from patterns, and says that's what it did.
    assert.match(String(await outline({ path: "src/slow/chain.ts" })), /1 {2}export function chained[\s\S]*parsing this file took too long/);
    // Asked again, it isn't parsed again.
    now = 0;
    assert.match(String(await outline({ path: "src/slow/chain.ts" })), /parsing this file took too long/);
    assert.equal(now, 0);
  } finally { setParseClock(); rmSync(dir, { recursive: true, force: true }); }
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

test("diagnostics' changed files: uncommitted only by default; with base, the whole branch since it left base", async () => {
  // A repository on a feature branch: one change committed, one not, one new file, one deleted.
  mkdirSync("brepo", { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: "brepo", encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (const f of ["a.ts", "b.ts", "c.ts", "gone.ts"]) writeFileSync(`brepo/${f}`, `export const ${f[0]} = 1;\n`);
  git("add", "-A"); git("commit", "-qm", "start");
  git("switch", "-q", "-c", "feature");
  writeFileSync("brepo/a.ts", "export const a = 2;\n");
  git("rm", "-q", "gone.ts");
  git("commit", "-qam", "change a, drop gone");
  git("switch", "-q", "main"); writeFileSync("brepo/c.ts", "export const c = 3;\n"); git("commit", "-qam", "main moves on"); git("switch", "-q", "feature");
  const names = (files: string[]) => files.map((f) => basename(f)).sort();

  // Committed and nothing else: the old way sees nothing.
  assert.deepEqual(await changedUnder("brepo"), []);
  const at = forkPoint("brepo", "main");
  assert.equal(at, git("rev-parse", "HEAD~1"));
  assert.deepEqual(names(await changedUnder("brepo", at!)), ["a.ts"]); // not c.ts, which only main changed; not the deleted file

  writeFileSync("brepo/b.ts", "export const b = 2;\n");
  writeFileSync("brepo/new.ts", "export const n = 1;\n");
  assert.deepEqual(names(await changedUnder("brepo")), ["b.ts", "new.ts"]);
  assert.deepEqual(names(await changedUnder("brepo", at!)), ["a.ts", "b.ts", "new.ts"]);
  // Nor a new symlink into an outpost's camp/, this one's here: the errors in a file quote it.
  mkdirSync("camp", { recursive: true }); writeFileSync("camp/kept.ts", "x\n");
  symlinkSync(resolve("camp/kept.ts"), "brepo/link.ts");
  assert.deepEqual(names(await changedUnder("brepo")), ["b.ts", "new.ts"]);
  assert.equal(forkPoint("brepo", git("rev-parse", "main")), at); // a sha works too

  // A base git doesn't know, or one that would be read as an option, never gets that far.
  assert.equal(forkPoint("brepo", "no-such-branch"), null);
  assert.equal(forkPoint("brepo", "--output=/tmp/x"), null);
  assert.equal(forkPoint("brepo", "-p"), null);
  const diagnostics = diagnosticsFor("warden").run!;
  assert.match(String(await diagnostics({ path: "brepo", base: "no-such-branch" })), /base: "no-such-branch" isn't a branch, tag or commit/);
  assert.match(String(await diagnostics({ path: "brepo", base: "--output=/tmp/x" })), /base: "--output=\/tmp\/x" isn't a branch/);
});

// The working-tree diff runs a file's clean filter, a program the repository's own config names: the camp
// runs git outside the sandbox, so that filter is switched off (as in repomap's changedFiles).
test("diagnostics' changed files: the repository's clean filter doesn't run", async () => {
  mkdirSync("frepo", { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: "frepo", encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync("frepo/a.ts", "export const a = 1;\n");
  git("add", "-A"); git("commit", "-qm", "start");
  const marker = resolve("frepo-ran");
  const script = resolve("frepo-filter.sh");
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat\n`, { mode: 0o755 });
  writeFileSync("frepo/.gitattributes", "*.ts filter=evil\n");
  git("config", "filter.evil.clean", script);
  writeFileSync("frepo/a.ts", "export const a = 2;\n");
  // Proof the filter is live: git run as the user would run it.
  git("diff", "--name-only", "HEAD");
  assert.ok(existsSync(marker), "control: the filter runs for a plain git diff");
  rmSync(marker);
  assert.deepEqual((await changedUnder("frepo")).map((f) => basename(f)).sort(), [".gitattributes", "a.ts"]);
  assert.deepEqual((await changedUnder("frepo", git("rev-parse", "HEAD"))).map((f) => basename(f)).sort(), [".gitattributes", "a.ts"]);
  assert.ok(!existsSync(marker), "the repository's clean filter ran");
});
