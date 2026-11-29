// Finding the code's own folder: the nearest folder with package.json, however deep the file
// that asks sits (src/, src/config/, a later src/services/…, or dist/ once the server is bundled).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CODE_ROOT, findCodeRoot } from "./paths.ts";
import { SPLASH_FILE, UI_DIST } from "../services/outposts/ui-files.service.ts";

// A stand-in checkout: package.json at the top, with src/services/x and dist/ below it.
function checkout(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "outpost-paths-")));
  writeFileSync(join(root, "package.json"), "{}");
  mkdirSync(join(root, "src", "services", "x"), { recursive: true });
  mkdirSync(join(root, "dist"));
  return root;
}

test("the code root is found from the bundle's depth (dist/) and from a nested source folder", () => {
  const root = checkout();
  assert.equal(findCodeRoot(join(root, "dist")), root);
  assert.equal(findCodeRoot(join(root, "src", "services", "x")), root);
  assert.equal(findCodeRoot(join(root, "src", "services")), root);
  assert.equal(findCodeRoot(join(root, "src")), root);
  assert.equal(findCodeRoot(root), root);
});

test("the nearest package.json wins", () => {
  const root = checkout();
  writeFileSync(join(root, "src", "services", "package.json"), "{}");
  assert.equal(findCodeRoot(join(root, "src", "services", "x")), join(root, "src", "services"));
  assert.equal(findCodeRoot(join(root, "dist")), root);
});

test("this checkout's code root is the repo the code is in, and ui/dist and the tour hang off it", () => {
  const repo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
  assert.equal(CODE_ROOT, repo);
  assert.equal(UI_DIST, join(repo, "ui", "dist"));
  assert.equal(SPLASH_FILE, join(repo, "docs", "index.html"));
});
