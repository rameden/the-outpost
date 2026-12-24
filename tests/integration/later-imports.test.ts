// An update moves the checkout under processes that are running, so nothing under src/ may be loaded
// for the first time after that: every import() is declared with later(), and every process that stays
// up holds them once it's up (src/utils/later.ts says why). The star chart has only what it loads as it
// starts, so none of what it's made of, scripts/ included, may have one at all. (The other scripts are
// commands that do one thing and end.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildImportGraph, tokenise } from "../../scripts/import-cycles.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC = join(ROOT, "src");

// Files that may call import() bare: each loads what it needs as it starts, and nothing after.
const AT_START = [
  "headless.ts",                                    // sets its environment first, then loads the camp
  "services/run/bench.service.ts",                  // the eval runner's throwaway camps, the same way
  "services/memory/embedder.worker.mjs",            // a worker of its own: the model's packages, the first thing it does
  "services/integrations/listenmachine.helper.mjs", // a process of its own: the model's package, on the clip it was started for
];
const LONG_LIVED = ["server.ts", "camp.ts", "watch.ts", "headless.ts"];

type Tok = ReturnType<typeof tokenise>[number];
const OPENS = "([{", CLOSES = ")]}";

// How many import() calls in this text aren't held: every one but those inside a later(…) that is
// itself at the top of the file (one made inside a function isn't there to be held until that runs).
// Node's own modules (node:…) aren't files an update moves, so they don't count.
export function bareImports(text: string): number {
  const t = tokenise(text), open: boolean[] = []; // the brackets around here, and whether each is later's
  let bare = 0;
  t.forEach((tok, i) => {
    if (tok.kind !== "punct") return;
    if (OPENS.includes(tok.text)) {
      const call = tok.text === "(" && t[i - 1]?.kind === "word" ? t[i - 1].text : "";
      if (call === "import" && t[i - 2]?.text !== "." && !isType(t, i) && !isNodes(t[i + 1]) && !open[0]) bare++;
      open.push(call === "later" && t[i - 2]?.text === "="); // const x = later(…)
    } else if (CLOSES.includes(tok.text)) open.pop();
  });
  return bare;
}
const isNodes = (arg?: Tok) => arg?.kind === "string" && arg.text.startsWith("node:");
// A type's import("…") isn't a call: `typeof import("x")`, or `import("x").Name`, where a call's
// promise would have then, catch or finally. (at: its opening bracket.)
const isType = (t: Tok[], at: number) =>
  t[at - 2]?.text === "typeof" || (t[at + 2]?.text === ")" && t[at + 3]?.text === "." && !["then", "catch", "finally"].includes(t[at + 4]?.text ?? ""));

// Whether holdLater() is reached however the process was started: called straight in the body of a
// function (not in a branch of it), with no way out of that function ahead of it.
export function holdReached(text: string): boolean {
  const t = tokenise(text);
  const at = t.findIndex((tok, i) => tok.kind === "word" && tok.text === "holdLater" && t[i + 1]?.text === "(" && t[i + 2]?.text === ")");
  if (at < 0 || ![";", "{", "}"].includes(t[at - 1]?.text)) return false;
  let depth = 0, i = at - 1;
  for (; i >= 0; i--) {
    if (t[i].kind === "word" && t[i].text === "return") return false;
    if (t[i].kind !== "punct") continue;
    if (CLOSES.includes(t[i].text)) depth++;
    else if (OPENS.includes(t[i].text) && depth-- === 0) break;
  }
  if (i < 0) return true; // at the top of the file
  if (t[i - 1]?.text === ">" && t[i - 2]?.text === "=") return true; // () => { … }
  if (t[i - 1]?.text !== ")") return false; // else { … }, try { … }
  for (i--, depth = 0; i >= 0; i--) {
    if (t[i].text === ")") depth++;
    else if (t[i].text === "(" && --depth === 0) break;
  }
  return !["if", "for", "while", "switch", "catch", "await"].includes(t[i - 1]?.text ?? "");
}

const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.(ts|mts|js|mjs)$/.test(f) && !/\.(test|fixtures)\.ts$/.test(f));

test("no module under src/ is loaded with a bare import() while the outpost is running", () => {
  const found = files.filter((f) => !AT_START.includes(f)).map((f) => [f, bareImports(readFileSync(join(SRC, f), "utf8"))] as const).filter(([, n]) => n);
  assert.deepEqual(found, [], "declare it at the top of the file with later(() => import(…)), from src/utils/later.ts");
  const declared = files.filter((f) => /\blater\((async )?\(\) =>/.test(readFileSync(join(SRC, f), "utf8")));
  assert.ok(declared.length > 5, "the scan found none that are declared: it's reading the wrong thing");
  for (const f of AT_START) assert.ok(bareImports(readFileSync(join(SRC, f), "utf8")), `${f} has none any more: take it off the list`);
});

test("nor is any that the star chart is made of", () => {
  const { edges } = buildImportGraph(ROOT), chart = new Set(["scripts/launch.ts"]);
  for (const f of chart) for (const to of edges.get(f) ?? []) chart.add(to);
  assert.ok(chart.has("scripts/outpost.ts") && chart.has("src/services/outposts/update.service.ts"), "the scan didn't follow what the chart imports");
  assert.deepEqual([...chart].filter((f) => bareImports(readFileSync(join(ROOT, f), "utf8"))), []);
});

test("every process that stays up holds what was declared, however it was started", () => {
  for (const f of LONG_LIVED) assert.ok(holdReached(readFileSync(join(SRC, f), "utf8")), `${f} has a way to run without reaching holdLater()`);
});

test("the scan tells a bare import() from a held one and from a type", () => {
  const bare = (text: string, n: number) => assert.equal(bareImports(text), n, text);
  bare(`const { a } = await import("./a.js");`, 1);
  bare(`const f = async () => (await import(where)).a;`, 1);
  bare(`const a = x ? b : import("./a.js");`, 1);
  bare(`const a = { load: import("./a.js") };`, 1);
  bare(`const a = b || import("./a.js"); import("./c.js").then(go);`, 2);
  bare(`const a = later(() => import("./a.js"));`, 0);
  bare(`export const a = later(async () => { const m = await import("a"); await m.init(); return m; });`, 0);
  bare(`const a = later(() => import("./a.js")); const b = await import("./b.js");`, 1);
  bare(`async function f() { const a = later(() => import("./a.js")); return a(); }`, 1);
  bare(`const f = () => later(() => import("./a.js"))();`, 1);
  bare(`this.later(() => import("./a.js"));`, 1);
  bare(`type A = typeof import("a"); let b: import("b").B; const u = import.meta.resolve("c"); // import("d")`, 0);
  bare(`const { createInterface } = await import("node:readline/promises");`, 0);
});

test("the scan tells a hold that's reached from one that can be passed by", () => {
  const reached = (text: string, is: boolean) => assert.equal(holdReached(text), is, text);
  reached(`async function main() { holdLater(); if (once) return go(); }`, true);
  reached(`async function main() { if (!task) { exit(1); } const f = () => 1; holdLater(); }`, true);
  reached(`server.listen(PORT, () => { up = true; holdLater(); });`, true);
  reached(`go(); holdLater();`, true);
  reached(`async function main() { if (once) return go(); holdLater(); }`, false);
  reached(`async function main() { if (once) { await go(); return; } holdLater(); }`, false);
  reached(`async function main() { if (!once) { holdLater(); } }`, false);
  reached(`async function main() { if (!once) holdLater(); }`, false);
  reached(`async function main() { if (once) go(); else { holdLater(); } }`, false);
  reached(`import { holdLater } from "./utils/later.js"; main();`, false);
});
