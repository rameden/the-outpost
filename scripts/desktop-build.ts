// Build the desktop app's main process: desktop/main.ts → desktop/dist/main.cjs, the file Electron
// runs (npm run app builds it, then starts Electron on it), and the preload every window runs:
// desktop/preload.ts → desktop/dist/preload.cjs.
//
// CommonJS, and named .cjs, because this package is "type": "module" and Electron's main is
// simplest as a plain script; electron itself is left out of the bundle, as Electron provides it.
// Each is one file with what it imports from desktop/ in it, and nothing from src/: the shell runs
// no server code.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: { main: join(ROOT, "desktop", "main.ts"), preload: join(ROOT, "desktop", "preload.ts") },
  outdir: join(ROOT, "desktop", "dist"),
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
});
