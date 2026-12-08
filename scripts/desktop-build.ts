// Build the desktop app's main process: desktop/main.ts → desktop/dist/main.cjs, the file Electron
// runs (npm run app builds it, then starts Electron on it), and the preload every window runs:
// desktop/preload.ts → desktop/dist/preload.cjs; and the find bar's (desktop/findbar.ts → findbar.cjs).
// And the panel, the indicator on the Linux box that runs Outpost under systemd, which is an Electron
// app of its own: desktop/panel/main.ts → panel.cjs, with its page's preload → panel-preload.cjs.
//
// CommonJS, and named .cjs, because this package is "type": "module" and Electron's main is
// simplest as a plain script; electron itself is left out of the bundle, as Electron provides it.
// Each is one file with what it imports from desktop/ in it, and nothing from src/: the shell runs
// no server code. The panel is the one exception: it takes the updater the chart uses
// (src/services/outposts/update.service.ts, which imports nothing of the camp's), to pull while
// the chart is down.
//
// And the script of the window you wait at while the chart starts (desktop/starting.ts):
// ui/src/starloop/page.ts → desktop/dist/starting.js, one plain script for a page that can load
// nothing, which main.ts reads and puts in that page.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: { main: join(ROOT, "desktop", "main.ts"), preload: join(ROOT, "desktop", "preload.ts"), findbar: join(ROOT, "desktop", "findbar.ts"),
    panel: join(ROOT, "desktop", "panel", "main.ts"), "panel-preload": join(ROOT, "desktop", "panel", "preload.ts") },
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

await build({
  entryPoints: { starting: join(ROOT, "ui", "src", "starloop", "page.ts") },
  outdir: join(ROOT, "desktop", "dist"),
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome120",
  minify: true,
  logLevel: "warning",
});
