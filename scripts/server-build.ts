// Build the camp server for production: src/ → dist/server.js, one plain-JS file that `node`
// runs directly, with no TypeScript loader in the way (about half the startup time of tsx, and
// less memory). `npm run prod` runs this, then the file.
//
// Packages stay outside the bundle and load from node_modules as usual: node-pty is native, and
// the Agent SDK finds its own files by its own path. The code finds the repo (and ui/dist, docs/
// under it) by walking up to the nearest package.json (src/config/paths.ts), so that holds from
// dist/server.js as it does from src/, whatever depth the output sits at. It isn't minified, so a
// stack trace names real functions; dist/server.js.map is there for `node --enable-source-maps`
// when you want src/ line numbers too.

import { copyFileSync, cpSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

console.log("🔨 Building the camp server (src/ → dist/server.js)…");
await build({
  entryPoints: [join(ROOT, "src", "server.ts")],
  outfile: join(ROOT, "dist", "server.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  sourcemap: true,
  logLevel: "warning",
});
// The embedding model's thread runs from a file of its own, found beside the code that starts it
// (src/services/memory/embedder.service.ts): beside the bundle, a copy from the same checkout.
copyFileSync(join(ROOT, "src", "services", "memory", "embedder.worker.mjs"), join(ROOT, "dist", "embedder.worker.mjs"));
// So does dictation's on-machine model's process (src/services/integrations/listenmachine.service.ts).
copyFileSync(join(ROOT, "src", "services", "integrations", "listenmachine.helper.mjs"), join(ROOT, "dist", "listenmachine.helper.mjs"));
// The tree-sitter tags queries are read from a folder beside the code that loads them
// (src/services/code/treesitter.service.ts): beside the bundle, dist/queries. The grammars' WASMs
// aren't copied: like every package, they load from node_modules, found from the bundle as from src/.
cpSync(join(ROOT, "src", "services", "code", "queries"), join(ROOT, "dist", "queries"), { recursive: true });
