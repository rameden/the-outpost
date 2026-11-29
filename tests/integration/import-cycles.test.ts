// src/ has no runtime import cycle, and can't grow one back: with a cycle, which module is
// ready when another starts depends on who was imported first, and moving a file can break it.
// The graph comes from scripts/import-cycles.ts (run it to see the cycles and their edges).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildImportGraph, edgesInside, findCycles, scanImports, withDynamicEdges, type ImportGraph } from "../../scripts/import-cycles.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");

// Cycles that are known and left for now, each as the list of files in it (paths from src/).
// A cycle passes only when every file in it is on one of these lists, so a listed cycle may
// shrink but never take in another file. Empty: there are none, and it should stay that way.
const ALLOWED: string[][] = [];

const describeCycles = (graph: ImportGraph, cycles: string[][]) =>
  cycles.map((c) => `${c.join(", ")}\n${edgesInside(graph, c).map((e) => `    ${e.from} -> ${e.to}`).join("\n")}`).join("\n\n");
const notAllowed = (cycles: string[][]) => cycles.filter((c) => !ALLOWED.some((ok) => c.every((file) => ok.includes(file))));

test("src/ has no runtime import cycle", () => {
  const graph = buildImportGraph(SRC);
  // A scanner that found nothing would pass for the wrong reason.
  assert.ok(graph.files.length > 100, `only ${graph.files.length} files found under src/`);
  assert.ok([...graph.edges.values()].flat().length > 500, "too few imports found: the scanner is missing them");
  const cycles = notAllowed(findCycles(graph));
  assert.equal(cycles.length, 0, `src/ has a runtime import cycle:\n\n${describeCycles(graph, cycles)}\n\nMove what both sides share into a module neither imports, or pass it in from where things are wired together.`);
});

test("a dynamic import() doesn't hide a cycle either", () => {
  const graph = withDynamicEdges(buildImportGraph(SRC));
  const cycles = notAllowed(findCycles(graph));
  assert.equal(cycles.length, 0, `Counting each import() as an import, src/ has a cycle:\n\n${describeCycles(graph, cycles)}`);
});

test("imports are read as runtime, type-only or dynamic", () => {
  const refs = scanImports(`
    import a from "./a.js";
    import * as b from "./b.js";
    import { c, type C } from "./c.js";
    import "./d.js";
    import type { E } from "./e.js";
    import type F from "./f.js";
    import { type G, type H as I } from "./g.js";
    import {
      type J,
      type K,
    } from "./j.js";
    import type, { l } from "./l.js";
    import { type } from "./m.js";
    import { from } from "./n.js";
    export { o } from "./o.js";
    export * from "./p.js";
    export * as q from "./q.js";
    export type { R } from "./r.js";
    export { type S } from "./s.js";
    export { local };
    export const from = "./not-an-import.js";
    const t = await import("./t.js");
    const meta = import.meta.url;
  `);
  const of = (kind: string) => refs.filter((r) => r.kind === kind).map((r) => r.specifier.slice(2, -3)).join(" ");
  assert.equal(of("runtime"), "a b c d l m n o p q");
  assert.equal(of("type"), "e f g j r s");
  assert.equal(of("dynamic"), "t");
});

test("an import written inside a comment, a string, a template or a regular expression is not one", () => {
  const refs = scanImports([
    '// import x from "./comment.js";',
    '/* import x from "./block.js"; */',
    'const s = \'import x from "./string.js";\';',
    'const t = `',
    'import x from "./template.js";',
    '${ [1].map((n) => `${n} import("./nested.js")`).join("") }',
    'import y from "./template-after.js";',
    '`;',
    'const r = /import x from ".\\/regex.js"; ["\'`]/.test(s) ? 4 / 2 : 1 / 3;',
    'import real from "./real.js";',
  ].join("\n"));
  assert.deepEqual(refs, [{ specifier: "./real.js", kind: "runtime" }]);
});

test("the graph follows files into subfolders and finds the cycle in them", () => {
  const root = mkdtempSync(join(tmpdir(), "import-cycles-"));
  try {
    const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
    put("main.ts", 'import { a } from "./services/a.service.js";\nimport type { T } from "./stores/types.js";\nexport const main = a;');
    put("services/a.service.ts", 'import { b } from "../stores/b.store.js";\nimport "./index.js";\nexport const a = b;');
    put("services/index.ts", 'export const lazy = () => import("../main.js");');
    put("stores/b.store.ts", 'import { c } from "./deep/c.js";\nexport const b = c;');
    put("stores/deep/c.ts", 'import { a } from "../../services/a.service.js";\nimport type { M } from "../../main.js";\nexport const c = () => a;');
    put("stores/types.ts", 'import { main } from "../main.js";\nexport type T = typeof main;');
    put("solo.ts", 'import { solo } from "./solo.js";\nimport fs from "node:fs";\nexport { solo, fs };');

    const graph = buildImportGraph(root);
    assert.deepEqual(graph.files, ["main.ts", "services/a.service.ts", "services/index.ts", "solo.ts", "stores/b.store.ts", "stores/deep/c.ts", "stores/types.ts"]);
    assert.deepEqual(graph.edges.get("main.ts"), ["services/a.service.ts"]); // the type import is no edge
    assert.deepEqual(graph.edges.get("services/a.service.ts"), ["services/index.ts", "stores/b.store.ts"]);
    assert.deepEqual(graph.dynamic, [{ from: "services/index.ts", to: "main.ts" }]);
    // Three files import each other in a ring; one imports itself; main.ts is in no cycle.
    assert.deepEqual(findCycles(graph), [["services/a.service.ts", "stores/b.store.ts", "stores/deep/c.ts"], ["solo.ts"]]);
    assert.deepEqual(edgesInside(graph, findCycles(graph)[0]), [
      { from: "services/a.service.ts", to: "stores/b.store.ts" },
      { from: "stores/b.store.ts", to: "stores/deep/c.ts" },
      { from: "stores/deep/c.ts", to: "services/a.service.ts" },
    ]);
    // Counting the import() pulls main.ts and the file that lazily loads it into the ring.
    assert.deepEqual(findCycles(withDynamicEdges(graph))[0], ["main.ts", "services/a.service.ts", "services/index.ts", "stores/b.store.ts", "stores/deep/c.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
