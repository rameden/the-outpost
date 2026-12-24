// later() keeps a module once it's loaded, so a checkout that moves under the process can't change it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { later, loadLater } from "./later.ts";

// (A .ts file asked for as .js, as src/ asks for its own.)
const file = (text: string) => {
  const path = join(mkdtempSync(join(tmpdir(), "later-")), "mod.ts");
  writeFileSync(path, text);
  return { path, load: () => import(pathToFileURL(path).href.replace(/ts$/, "js")) as Promise<{ v: string }> };
};

test("once held, a module is the one there was, though its file has changed or gone since", async () => {
  const changed = file(`export const v = "old";`), gone = file(`export const v = "old";`);
  const a = later(changed.load), b = later(gone.load);
  await loadLater();
  writeFileSync(changed.path, `export const v = "new";`);
  rmSync(gone.path);
  assert.equal((await a()).v, "old");
  assert.equal((await b()).v, "old");
  // What a bare import() of it does by then: why the module is kept, and not just loaded once.
  await assert.rejects(gone.load(), /ERR_MODULE_NOT_FOUND|Cannot find module/);
});

test("one that can't be loaded doesn't stop the rest, and is tried again when it's asked for", async () => {
  let there = false, loads = 0;
  const shaky = later(async () => { if (!there) throw new Error("not there"); return "in"; });
  const next = later(async () => ++loads);
  await loadLater();
  assert.equal(loads, 1);
  await assert.rejects(shaky(), /not there/);
  there = true;
  assert.equal(await shaky(), "in");
  assert.equal(await next(), 1, "and one that did load is loaded once");
});
