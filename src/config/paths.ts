// Where the code lives: the checkout (Mae's folder) holding package.json, src/, ui/ and docs/.
//
// It's found by walking up from this file to the nearest folder with package.json in it, so it
// doesn't matter how deep a file sits: src/config/ when run from source, dist/ once
// scripts/server-build.ts has bundled the server into dist/server.js.
//
// The code root is not the working folder. Every outpost runs this same code, but each runs in its
// own folder (src/config/outpost.ts), and that folder is process.cwd(): never use one for the other.

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The nearest folder at or above startDir that holds a package.json, or null when there's none.
export function findCodeRoot(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));

export const CODE_ROOT: string = findCodeRoot(HERE) ?? (() => {
  throw new Error(`Can't find the code's own folder: no package.json in ${HERE} or any folder above it.`);
})();
