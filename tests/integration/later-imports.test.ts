// An update moves the checkout under processes that are running, so nothing under src/ may be loaded
// for the first time after that: every import() is declared with later(), and every process that stays
// up holds them once it's up (src/utils/later.ts says why).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tokenise } from "../../scripts/import-cycles.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");

// Files that may call import() bare: each loads what it needs as it starts, before anything can move.
const AT_START = [
  "headless.ts",                      // sets its environment first, then loads the camp
  "services/run/bench.service.ts",    // the eval runner's throwaway camps, the same way
];
const LONG_LIVED = ["server.ts", "camp.ts", "watch.ts", "headless.ts"];

// How many import() calls in this text aren't inside a later(…). A type's import("…") isn't a call:
// `typeof import("x")`, `import("x").Y` after a colon and the like are told by what's before them.
export function bareImports(text: string): number {
  const t = tokenise(text), open: boolean[] = [];
  let bare = 0;
  t.forEach((tok, i) => {
    if (tok.kind === "punct" && tok.text === "(") {
      const before = t[i - 1]?.text;
      if (before === "import" && t[i - 2]?.text !== "." && !isType(t, i - 1) && !open.includes(true)) bare++;
      open.push(before === "later");
    } else if (tok.kind === "punct" && tok.text === ")") open.pop();
  });
  return bare;
}
const isType = (t: { text: string }[], i: number) => ["typeof", ":", "|", "&", "<", "as"].includes(t[i - 1]?.text ?? "");

const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !/\.(test|fixtures)\.ts$/.test(f));

test("no module under src/ is loaded with a bare import() while the outpost is running", () => {
  const found = files.filter((f) => !AT_START.includes(f)).map((f) => [f, bareImports(readFileSync(join(SRC, f), "utf8"))] as const).filter(([, n]) => n);
  assert.deepEqual(found, [], "declare it at the top of the file with later(() => import(…)), from src/utils/later.ts");
  const declared = files.filter((f) => /\blater\((async )?\(\) =>/.test(readFileSync(join(SRC, f), "utf8")));
  assert.ok(declared.length > 5, "the scan found none that are declared: it's reading the wrong thing");
});

test("every process that stays up holds what was declared", () => {
  for (const f of LONG_LIVED) assert.match(readFileSync(join(SRC, f), "utf8"), /^\s*holdLater\(\);/m, f);
});

test("the scan tells a bare import() from a held one and from a type", () => {
  assert.equal(bareImports(`const { a } = await import("./a.js");`), 1);
  assert.equal(bareImports(`const f = async () => (await import(where)).a;`), 1);
  assert.equal(bareImports(`const a = later(() => import("./a.js"));`), 0);
  assert.equal(bareImports(`const a = later(async () => { const m = await import("a"); await m.init(); return m; });`), 0);
  assert.equal(bareImports(`const a = later(() => import("./a.js")); const b = await import("./b.js");`), 1);
  assert.equal(bareImports(`type A = typeof import("a"); let b: import("b").B; const u = import.meta.resolve("c"); // import("d")`), 0);
});
