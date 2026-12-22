// A view's stylesheet that failed is asked for again with the view (failedSheets, ui/vite.config.ts): tried on
// the helper Vite itself puts in a built page, out of a two-file page built here.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build, type Rolldown } from "vite";
import { failedSheets } from "../../ui/vite.config.ts";

type Once = (seen: Record<string, unknown>, href: string, ask: () => Promise<void> | undefined) => Promise<void> | undefined;

test("Vite's helper forgets a stylesheet that failed, and keeps one that came", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "failed-sheets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), '<script type="module" src="./main.js"></script>');
  writeFileSync(join(root, "main.js"), 'import("./view.js").then((m) => m.show());');
  writeFileSync(join(root, "view.js"), 'import "./view.css"; export const show = () => { document.title = "view"; };');
  writeFileSync(join(root, "view.css"), "body { color: red; }");
  const out = await build({ root, configFile: false, logLevel: "silent", plugins: [failedSheets()], build: { write: false, minify: false, modulePreload: { polyfill: false } } }) as Rolldown.RolldownOutput;
  const code = out.output.flatMap((f) => (f.type === "chunk" ? [f.code] : [])).join("\n");
  const text = /function preloadOnce\([\s\S]*?\n\}/.exec(code)?.[0] ?? /preloadOnce = (function[\s\S]*?\n\});?/.exec(code)?.[1];
  assert.ok(text, "the helper is in the build");
  const once = new Function(`return (${text})`)() as Once;

  const seen = {}; let asked = 0;
  const failing = () => { asked++; return Promise.reject(new Error("no sheet")); };
  const first = once(seen, "a.css", failing);
  assert.equal(once(seen, "a.css", failing), first); // two views at once wait for the one request
  await assert.rejects(first!);
  await assert.rejects(once(seen, "a.css", failing)!); // opened again: asked again, and waited for
  await once(seen, "a.css", async () => { asked++; });
  once(seen, "a.css", failing); // it's here now
  assert.equal(asked, 3);
});
