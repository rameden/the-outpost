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
// (src/services/outposts/update.service.ts), to pull while the chart is down, and what tells it
// which outposts have work going (going.service.ts), with the few small files those read from src/.
//
// That updater reads src/config/paths.ts, which finds the checkout from import.meta.url as it loads,
// and CommonJS has none: esbuild leaves it undefined, and the panel would throw before it opened. So
// the panel is a build of its own, where import.meta.url is the bundle's own address. (Not the
// preloads: they run in a sandbox, without Node's modules.)
//
// And the script of the window you wait at while the chart starts (desktop/starting.ts):
// ui/src/starloop/page.ts → desktop/dist/starting.js, one plain script for a page that can load
// nothing, which main.ts reads and puts in that page.
//
// Last it writes down what the app's part of that was built from: every file read for main,
// preload, findbar and starting, and this one, each with what was in it
// (desktop/dist/built-from.json, desktop/built.ts). The app reads it as it starts and builds again
// when the checkout has moved on. The panel's files aren't in it: the panel is an app of its own,
// built again by whatever updates it.
//
// --to <folder> puts it all there instead of desktop/dist (tests/integration/desktop-bundles.test.ts).

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";
import { BUILT_FROM, recordOf } from "../desktop/built.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const to = process.argv.indexOf("--to");
if (to >= 0 && !process.argv[to + 1]) throw new Error("--to needs a folder.");
const OUT = to >= 0 ? resolve(process.argv[to + 1]) : join(ROOT, "desktop", "dist");

// What Electron runs: CommonJS, for its Node.
const forElectron = {
  absWorkingDir: ROOT,
  outdir: OUT,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  sourcemap: true,
  logLevel: "warning",
} satisfies BuildOptions;

// The builds name what they read from the checkout's root, wherever this is run from.
const shell = await build({
  ...forElectron,
  metafile: true,
  entryPoints: { main: join(ROOT, "desktop", "main.ts"), preload: join(ROOT, "desktop", "preload.ts"), findbar: join(ROOT, "desktop", "findbar.ts"),
    "panel-preload": join(ROOT, "desktop", "panel", "preload.ts") },
});

await build({
  ...forElectron,
  entryPoints: { panel: join(ROOT, "desktop", "panel", "main.ts") },
  define: { "import.meta.url": "__bundleUrl" },
  banner: { js: 'const __bundleUrl = require("node:url").pathToFileURL(__filename).href;' },
});

const starting = await build({
  absWorkingDir: ROOT,
  metafile: true,
  entryPoints: { starting: join(ROOT, "ui", "src", "starloop", "page.ts") },
  outdir: OUT,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome120",
  minify: true,
  logLevel: "warning",
});

// What the app runs of what the first build made, by the file each came out as.
const APP = ["main.cjs", "preload.cjs", "findbar.cjs"];
const readFor = Object.entries(shell.metafile.outputs)
  .filter(([out]) => APP.some((name) => out.endsWith(`/${name}`)))
  .flatMap(([, made]) => Object.keys(made.inputs));
const inputs = [...readFor, ...Object.keys(starting.metafile.inputs), relative(ROOT, fileURLToPath(import.meta.url))];
writeFileSync(join(OUT, BUILT_FROM), recordOf(inputs, (path) => {
  try { return readFileSync(join(ROOT, path)); } catch { return null; }
}));
