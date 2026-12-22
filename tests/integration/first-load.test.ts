// The first load's budget (scripts/first-load.ts): which built files count, and when it fails. The
// real build is measured in CI, after it's made (npm run ui:budget).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { firstLoad, imported, named, over, total } from "../../scripts/first-load.ts";

const HTML = `<link rel="icon" href="data:image/svg+xml,x">
  <script type="module" crossorigin src="/assets/index-a.js"></script>
  <link rel="modulepreload" crossorigin href="/assets/react-b.js">
  <link rel="stylesheet" crossorigin href="/assets/styles-c.css">`;

function built(t: TestContext, files: Record<string, string>, html = HTML): string {
  const dist = mkdtempSync(join(tmpdir(), "first-load-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), html);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dist, "assets", name), body);
  return dist;
}

test("a page's html names its scripts, the scripts it preloads and its stylesheets", () => {
  assert.deepEqual(named(HTML), ["assets/index-a.js", "assets/react-b.js", "assets/styles-c.css"]);
});

test("a script's own imports count and what it asks for later doesn't", () => {
  assert.deepEqual(imported('import{a as b}from"./x-1.js";import"./y-2.js";export{c}from"./z-3.js";const l=()=>import("./later-4.js");'),
    ["assets/x-1.js", "assets/y-2.js", "assets/z-3.js"]);
});

test("the first load is each file once, with what the html left out followed from script to script", (t) => {
  const dist = built(t, {
    "index-a.js": 'import"./react-b.js";import{d}from"./deep-d.js";()=>import("./Settings-e.js")',
    "react-b.js": "react", "deep-d.js": 'import"./deeper-f.js"', "deeper-f.js": 'import"./index-a.js"',
    "Settings-e.js": "x".repeat(9000), "Settings-e.css": "x".repeat(9000), "styles-c.css": ".a{}",
  });
  const files = firstLoad(dist, "index.html");
  assert.deepEqual(files.map((f) => f.file).sort(), ["assets/deep-d.js", "assets/deeper-f.js", "assets/index-a.js", "assets/react-b.js", "assets/styles-c.css"]);
  assert.equal(total(files, "js").files, 4);
  assert.equal(total(files, "css").raw, 4);
});

test("a page that names no script or no stylesheet is an error, not a page of nothing within budget", (t) => {
  const dist = built(t, { "index-a.js": "", "react-b.js": "" }, HTML.replace(/<link rel="stylesheet"[^>]*>/, ""));
  assert.throws(() => firstLoad(dist, "index.html"), /nothing to measure/);
});

test("scripts and styles each have a budget: on it passes, a byte over is said with both numbers", () => {
  const files = [
    { file: "a.js", kind: "js" as const, raw: 9000, gzip: 600 }, { file: "b.js", kind: "js" as const, raw: 9000, gzip: 401 },
    { file: "c.css", kind: "css" as const, raw: 9000, gzip: 2000 },
  ];
  assert.deepEqual(over("index.html", files, { js: 1001, css: 2000 }), []);
  assert.deepEqual(over("index.html", files, { js: 1000, css: 1999 }), [
    "index.html: the first load's scripts are 1,001 bytes gzipped, 1 over the budget of 1,000.",
    "index.html: the first load's styles are 2,000 bytes gzipped, 1 over the budget of 1,999.",
  ]);
});
