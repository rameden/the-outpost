// Search that stays complete on big projects: glob and grep on ripgrep and on the built-in
// fallback give the same answers, respect a project's .gitignore, keep the camp's boundaries,
// and say so when there's more. Plus outline: a file's shape without reading it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("search");
mkdirSync("camp/wiki/notes", { recursive: true });
mkdirSync("camp/agents/scout/sessions", { recursive: true });
writeFileSync("camp/wiki/notes/tents.md", "# Tents\nNEEDLE in the wiki\n");
writeFileSync("camp/wiki/notes/long.md", `# A long line\n${"a".repeat(29)}!\n`);
writeFileSync("camp/agents/scout/memory.md", "NEEDLE in a private memory\n");
writeFileSync(".env", "NEEDLE=secret\n");
writeFileSync(".gitignore", "camp/*\n"); // the camp's own state is ignored by git, but must stay searchable

// A project with more files than the old search could see, build output git ignores, and a secret.
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-big-")));
for (let d = 0; d < 30; d++) {
  mkdirSync(join(repo, "src", `mod${d}`), { recursive: true });
  for (let f = 0; f < 10; f++) writeFileSync(join(repo, "src", `mod${d}`, `file${f}.ts`), `export const id = "${d}-${f}";\n${d === 7 && f === 3 ? "function useNEEDLE() {}\n// after\n" : ""}`);
}
mkdirSync(join(repo, "dist"));
writeFileSync(join(repo, "dist", "bundle.js"), "NEEDLE in build output\n");
writeFileSync(join(repo, ".gitignore"), "dist/\n");
writeFileSync(join(repo, ".env.local"), "NEEDLE=secret\n");
const odd = "odd.txt", oddLine = "const SEPARATED = 'one\u2028two\u2029three\rtail';";
writeFileSync(join(repo, odd), `first\n${oddLine}\nlast\n`);
writeFileSync(join(repo, "odd\u2028name.md"), "");
execFileSync("git", ["init", "-q"], { cwd: repo });

const { globFor, grepFor, outlineFor, outlineOf } = await import("../../tools/codetools.tool.ts");
const { useRipgrepForTests, searchEngine } = await import("./search.service.ts");
const { addLink } = await import("./links.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { useRipgrepForTests(true); rl.close(); });
const L = `links/${addLink(repo, "read").name}`;
const glob = (pattern: string) => globFor("artificer").run!({ pattern }).then(String);
const grep = (args: object) => grepFor("artificer").run!(args).then(String);

useRipgrepForTests(true);
const engines = searchEngine() === "ripgrep" ? [true, false] : [false];

for (const withRg of engines) {
  const name = withRg ? "ripgrep" : "built-in";

  test(`${name}: glob sees every file, says when there are more, and skips what git ignores`, async () => {
    useRipgrepForTests(withRg);
    const all = await glob(`${L}/**/*.ts`);
    assert.equal(all.split("\n").filter((l) => l.startsWith(L)).length, 200);
    assert.match(all, /…\(100 more match; narrow the pattern\)$/);
    assert.equal((await glob(`${L}/src/mod7/*.ts`)).split("\n").length, 10);
    assert.match(await glob(`${L}/**/*.js`), /No files match/, "dist/ is ignored by the project");
    assert.match(await glob(`${L}/**/.env*`), /No files match/);
    assert.match(await glob("camp/wiki/**/*.md"), /camp\/wiki\/notes\/tents\.md/);
  });

  test(`${name}: grep finds it, in the project and in the camp, never in secrets or private memory`, async () => {
    useRipgrepForTests(withRg);
    assert.equal(await grep({ pattern: "NEEDLE", path: L }), `${L}/src/mod7/file3.ts:2: function useNEEDLE() {}`);
    const camp = await grep({ pattern: "NEEDLE" });
    assert.match(camp, /camp\/wiki\/notes\/tents\.md:2: NEEDLE in the wiki/, "camp/ is searched even though git ignores it");
    assert.doesNotMatch(camp, /\.env|memory\.md/);
    assert.equal(await grep({ pattern: "NEEDLE", path: "camp/wiki/notes/tents.md" }), "camp/wiki/notes/tents.md:2: NEEDLE in the wiki", "a single file");
    assert.match(await grep({ pattern: "needle", path: L, ignore_case: true }), /file3\.ts:2/);
    assert.match(await grep({ pattern: "nothing-like-this", path: L }), /^No matches/);
  });

  test(`${name}: grep narrows by glob, lists files, shows context, and stops at 200`, async () => {
    useRipgrepForTests(withRg);
    assert.match(await grep({ pattern: "export const", path: L, glob: "src/mod7/*.ts" }), new RegExp(`^${L}/src/mod7/file\\d\\.ts:1:`));
    assert.match(await grep({ pattern: "export const", path: L, glob: "*.md" }), /^No matches/);
    const files = (await grep({ pattern: 'id = "7-', path: L, files_only: true })).split("\n");
    assert.equal(files.length, 10);
    assert.ok(files.every((f) => f.startsWith(`${L}/src/mod7/`)));
    assert.equal(await grep({ pattern: "useNEEDLE", path: L, context: 1 }),
      `${L}/src/mod7/file3.ts-1- export const id = "7-3";\n${L}/src/mod7/file3.ts:2: function useNEEDLE() {}\n${L}/src/mod7/file3.ts-3- // after`);
    const many = await grep({ pattern: "export const", path: L });
    assert.equal(many.split("\n").length, 201);
    assert.match(many, /stopped at 200 matches/);
  });

  test(`${name}: a line holding U+2028, U+2029 or a lone \\r is one line`, async () => {
    useRipgrepForTests(withRg);
    assert.equal(await grep({ pattern: "SEPARATED", path: L }), `${L}/${odd}:2: ${oddLine}`);
    assert.equal(await grep({ pattern: "tail", path: L, glob: "*.txt" }), `${L}/${odd}:2: ${oddLine}`, "found by what comes after them");
    if (withRg) assert.ok((await glob(`${L}/*.md`)).includes(`${L}/odd\u2028name.md`), "and so is a file's name");
  });

  test(`${name}: a pattern only JavaScript's regex syntax takes still works, and a broken one says so`, async () => {
    useRipgrepForTests(withRg);
    assert.match(await grep({ pattern: "(?<=use)NEEDLE", path: L }), /file3\.ts:2/);
    assert.match(await grep({ pattern: "(unclosed", path: L }), /^Bad regular expression/);
  });

  test(`${name}: a pattern JavaScript's regex would take hours over is stopped in a moment, and says it's too slow`, async () => {
    useRipgrepForTests(withRg);
    const slow = "(?<=^|x)(a+)+$"; // ripgrep doesn't take the look-behind, and the long line's thirty characters take seconds
    for (const path of ["camp/wiki/notes/long.md", "camp/wiki"]) {
      const began = Date.now();
      assert.match(await grep({ pattern: slow, path }), /^Bad regular expression: it takes too long to run/, path);
      assert.ok(Date.now() - began < 1500, `${path}: answered after ${Date.now() - began} ms`);
    }
    assert.equal(await grep({ pattern: "(?<=^|x)a+!$", path: "camp/wiki" }), `camp/wiki/notes/long.md:2: ${"a".repeat(29)}!`, "an ordinary look-behind still finds the line");
  });
}

// ---------- Names that aren't plain ASCII ----------
// Git quotes and escapes these unless it's asked for NUL-ended names, and a quoted name is no file.
const named = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-names-")));
const NAMES = ["plain.md", "caf\u00e9.md", "\u65e5\u672c\u8a9e.md", "\u{1f3d5}.md", "two words.md", 'a "quoted" one.md', "back\\slash.md", "new\nline.md",
  "d\u00e9j\u00e0/vu.md", "re\u0301sume\u0301.md"]; // (the last with its accents apart, as a Mac often writes them)
mkdirSync(join(named, "d\u00e9j\u00e0"));
for (const [i, n] of NAMES.entries()) writeFileSync(join(named, n), `before\nTREASURE ${i}\nafter\n`);
execFileSync("git", ["init", "-q"], { cwd: named });
execFileSync("git", ["add", "--", ...NAMES.slice(0, 6)], { cwd: named }); // some it tracks, some it doesn't know yet
const N = `links/${addLink(named, "read").name}`;
const { listFiles, searchText } = await import("./search.service.ts");
const { globToRegex } = await import("../../tools/codetools.tool.ts");
const nfc = (names: string[]) => names.map((n) => n.normalize("NFC")).sort(); // git on a Mac gives names composed; ripgrep as they're on disk

for (const withRg of engines) {
  const name = withRg ? "ripgrep" : "built-in";

  test(`${name}: files are listed and searched whatever their names hold`, async () => {
    useRipgrepForTests(withRg);
    assert.deepEqual(nfc((await listFiles(named)).files), nfc(NAMES));
    for (const context of [0, 1]) {
      const r = await searchText(named, { pattern: "TREASURE", limit: 50, context, accept: () => true, globToRegex });
      const hits = r.matches.filter((m) => !m.context);
      assert.deepEqual(nfc(hits.map((m) => m.file)), nfc(NAMES));
      for (const m of hits) assert.equal(m.text, `TREASURE ${nfc(NAMES.map((n, i) => `${n}|${i}`)).find((x) => x.startsWith(`${m.file.normalize("NFC")}|`))!.split("|")[1]}`);
      if (context) assert.deepEqual(nfc([...new Set(r.matches.map((m) => m.file))]), nfc(NAMES), "lines of context name the same files");
    }
  });

  test(`${name}: a name is shown as it is, and found however its accents are typed`, async () => {
    useRipgrepForTests(withRg);
    const lines = (await grep({ pattern: "TREASURE", path: N })).normalize("NFC").split("\n");
    for (const [i, n] of NAMES.entries()) if (!n.includes("\n")) assert.ok(lines.includes(`${N}/${n.normalize("NFC")}:2: TREASURE ${i}`), n);
    for (const n of ["caf\u00e9.md", "re\u0301sume\u0301.md", "d\u00e9j\u00e0/vu.md"]) for (const form of ["NFC", "NFD"]) {
      const typed = n.normalize(form);
      assert.equal((await glob(`${N}/${typed}`)).normalize("NFC"), `${N}/${n.normalize("NFC")}`, `glob ${form} ${n}`);
      assert.match(await grep({ pattern: "TREASURE", path: N, glob: typed }), /:2: TREASURE \d$/, `grep ${form} ${n}`);
    }
    assert.match(await grep({ pattern: "TREASURE", path: `${N}/caf\u00e9.md` }), /:2: TREASURE 1$/);
  });
}

for (const withRg of engines) test(`${withRg ? "ripgrep" : "built-in"}: a file git lists under both forms of its name is found once on a Mac`, { skip: process.platform !== "darwin" }, async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-forms-")));
  writeFileSync(join(dir, "re\u0301.md"), "TREASURE\n");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["-c", "core.precomposeunicode=false", "add", "-A"], { cwd: dir });
  execFileSync("git", ["config", "core.precomposeunicode", "true"], { cwd: dir });
  assert.equal(execFileSync("git", ["ls-files", "-z", "-co"], { cwd: dir, encoding: "utf8" }).split("\0").filter(Boolean).length, 2, "git lists it twice");
  useRipgrepForTests(withRg);
  assert.equal((await listFiles(dir)).files.length, 1);
  assert.equal((await searchText(dir, { pattern: "TREASURE", limit: 50, accept: () => true, globToRegex })).matches.length, 1);
});

test("outline: a file's declarations with line numbers, without reading it all", async () => {
  const source = [
    'import React from "react";',
    "",
    "export const LIMIT = 5;",
    "type Props = { name: string };",
    "export function Greeting({ name }: Props) {",
    "  const shout = (s: string) => s.toUpperCase();",
    "  if (name) {",
    "    return <b>{shout(name)}</b>;",
    "  }",
    "  useEffect(() => {",
    "  }, []);",
    "}",
    "export class Store {",
    "  private items: string[] = [];",
    "  async load(id: string): Promise<void> {",
    "    for (const x of this.items) {",
    "    }",
    "  }",
    "}",
    'describe("Greeting", () => {',
    '  it("renders the name", () => {',
    "  });",
    "});",
    "export default Greeting;",
  ].join("\n");
  const out = outlineOf("src/greeting.tsx", source);
  assert.equal(out, [
    "src/greeting.tsx (24 lines)",
    "    3  export const LIMIT = 5;",
    "    4  type Props = { name: string };",
    "    5  export function Greeting({ name }: Props)",
    "    6    const shout = (s: string) => s.toUpperCase();",
    "   13  export class Store",
    "   15    async load(id: string): Promise<void>",
    '   20  describe("Greeting", () =>',
    '   21    it("renders the name", () =>',
    "   24  export default Greeting;",
  ].join("\n"));
  assert.match(outlineOf("notes.md", "# Title\n```\n# not a heading\n```\n## Part two\n"), /1  # Title\n\s+5  ## Part two$/);
  assert.match(outlineOf("x.py", "class A:\n    def run(self):\n        pass\n"), /1  class A:\n\s+2\s+def run\(self\):/);
  assert.match(outlineOf("data.bin", "x"), /no outline for this kind of file/);
  assert.match(String(await outlineFor("artificer").run!({ path: `${L}/src/mod7/file3.ts` })), new RegExp(`^${L}/src/mod7/file3\\.ts \\(4 lines\\)\\n\\s+1  export const id = "7-3";\\n\\s+2  function useNEEDLE\\(\\)`));
  await assert.rejects(() => outlineFor("artificer").run!({ path: ".env" }) as Promise<unknown>, /off limits/);
});
