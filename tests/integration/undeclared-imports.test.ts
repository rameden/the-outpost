// Every package the code imports is declared in a package.json that covers it. One that only comes
// along with another package goes missing, or changes version, when that other one is updated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { importedPackages, packageOf, specifiersOf } from "../../scripts/undeclared-imports.ts";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("every package imported is declared", () => {
  const { files, packages } = importedPackages(REPO);
  // A scanner that found nothing would pass for the wrong reason.
  assert.ok(files > 500, `only ${files} files read`);
  for (const known of ["react", "electron", "tsx", "node-pty", "sherpa-onnx-node", "@anthropic-ai/sdk", "vitest"]) {
    assert.ok(packages.some((p) => p.name === known), `${known} is imported and wasn't found: the scanner is missing imports`);
  }
  const undeclared = packages.filter((p) => !p.declared).map((p) => `${p.name}: ${p.files.join(", ")}`);
  assert.deepEqual(undeclared, [], "Declare these in package.json, at the version package-lock.json already has");
});

test("a specifier is read down to its package", () => {
  assert.equal(packageOf("react-dom/client"), "react-dom");
  assert.equal(packageOf("@scope/name/deep/file.js"), "@scope/name");
  for (const none of ["./a.js", "../b.ts", "/abs.js", "#inner", "node:fs", "fs", "fs/promises", "https://example.com/x.js", "data:text/javascript,1", ""]) {
    assert.equal(packageOf(none), null, none);
  }
});

test("every way of loading a package by name is read, and code in a string or a comment isn't", () => {
  const found = specifiersOf(`
    import a from "a";
    import type { B } from "b";
    export { c } from "c";
    const d = await import("d");
    type E = import("e").E;
    const f = require("f");
    require.resolve("g/package.json");
    const url = import.meta.resolve("h");
    const req = createRequire(import.meta.url);
    req("i"); req.resolve("j");
    createRequire(import.meta.url)("k").Terminal;
    createRequire(join(root(), "x")).resolve("l");
    // import "no1";
    const s = 'require("no2")', t = \`import "no3"\`;
    other.require("no4"); path.resolve("no5");
  `);
  assert.deepEqual(found.sort(), ["a", "b", "c", "d", "e", "f", "g/package.json", "h", "i", "j", "k", "l"]);
});

test("a require made under a type, off the module or by another name is read, and so is a name in backticks", () => {
  const found = specifiersOf(`
    const one: NodeRequire = createRequire(import.meta.url); one("a");
    let two: ReturnType<typeof module.createRequire> | undefined = module.createRequire(here); two.resolve("b");
    const three = nodeModule.createRequire(here); three("c");
    module.createRequire(here)("d");
    import { createRequire as make } from "node:module";
    const four = make(here); four("e");
    const f = await import(\`f\`); require(\`g/deep\`); import.meta.resolve(\`h\`);
    five ??= createRequire(here); five("i");
    const no = \`import("no1")\`; import(\`no2-\${x}\`); tag\`no3\`; other.require(\`no4\`);
    const NodeRequire = 1, six = four; NodeOther("no5");
  `).filter((s) => s !== "node:module");
  assert.deepEqual(found.sort(), ["a", "b", "c", "d", "e", "f", "g/deep", "h", "i"]);
});

test("an apostrophe in JSX text doesn't hide what's loaded after it on the line", () => {
  const found = specifiersOf(`
    const a = <p>It doesn't {require("a")}</p>;
    const b = <p>{name}'s and the crews' {import("b")}</p>;
    switch (x) { case'no1': require('c'); }
    import'd'; export * from'e';
  `);
  assert.deepEqual(found.sort(), ["a", "b", "c", "d", "e"]);
});

test("the bench's code is read, and the docs' that's built", () => {
  const root = mkdtempSync(join(tmpdir(), "undeclared-"));
  try {
    for (const dir of ["bench/smoke", "docs/brand"]) {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, "a.ts"), `import "missing";`);
    }
    assert.deepEqual(importedPackages(root).packages, [{ name: "missing", declared: null, files: ["bench/smoke/a.ts", "docs/brand/a.ts"] }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a package.json covers its own folder and what's under it, and nothing beside it", () => {
  const root = mkdtempSync(join(tmpdir(), "undeclared-"));
  try {
    const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
    put("package.json", JSON.stringify({ dependencies: { one: "1" }, devDependencies: { two: "1" }, optionalDependencies: { three: "1" }, peerDependencies: { four: "1" } }));
    put("evals/inner/package.json", JSON.stringify({ dependencies: { five: "1" } }));
    put("evals/inner/a.ts", `import "one"; import "five";`);
    put("src/b.ts", `import "one"; import "two"; import "three"; import "four"; import "five";`);
    put("src/node_modules/x/index.js", `import "not-ours";`);
    const { packages } = importedPackages(root);
    assert.deepEqual(packages.filter((p) => !p.declared), [
      { name: "five", declared: null, files: ["src/b.ts"] },
      { name: "four", declared: null, files: ["src/b.ts"] },
    ]);
    assert.equal(packages.find((p) => p.name === "five" && p.declared)?.declared, "evals/inner/package.json");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
