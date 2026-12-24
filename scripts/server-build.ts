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
//
//   tsx scripts/server-build.ts [--if-stale] [--next]    as scripts/ui-build.ts takes them
//
// Like the page, it's built away from dist/, which an outpost may be running from, and then put in
// place (src/services/outposts/builds.service.ts).

import { copyFileSync, cpSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../src/services/outposts/builds.service.ts";
import { headNow } from "../src/services/outposts/update.service.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src", "services");
// The embedding model's thread runs from a file of its own, found beside the code that starts it
// (src/services/memory/embedder.service.ts): beside the bundle, a copy from the same checkout.
// So does dictation's on-machine model's process (src/services/integrations/listenmachine.service.ts).
const BESIDE = [join(SRC, "memory", "embedder.worker.mjs"), join(SRC, "integrations", "listenmachine.helper.mjs")];
// The tree-sitter tags queries are read from a folder beside the code that loads them
// (src/services/code/treesitter.service.ts): beside the bundle, dist/queries. The grammars' WASMs
// aren't copied: like every package, they load from node_modules, found from the bundle as from src/.
const QUERIES = join(SRC, "code", "queries");

// The server, built into `out`. Answers with every file it was built from.
export async function buildInto(out: string): Promise<string[]> {
  const { build: esbuild } = await import("esbuild");
  const { metafile } = await esbuild({
    absWorkingDir: ROOT, // what the metafile's paths are from
    entryPoints: [join(ROOT, "src", "server.ts")],
    outfile: join(out, "server.js"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    sourcemap: true,
    metafile: true,
    logLevel: "warning",
  });
  for (const f of BESIDE) copyFileSync(f, join(out, basename(f)));
  cpSync(QUERIES, join(out, "queries"), { recursive: true });
  return [
    fileURLToPath(import.meta.url), join(ROOT, "tsconfig.json"), ...Object.keys(metafile.inputs), ...BESIDE,
    ...readdirSync(QUERIES, { recursive: true, encoding: "utf8" }).map((f) => join(QUERIES, f)),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build(ROOT, "server", {
    next: process.argv.includes("--next"), ifStale: process.argv.includes("--if-stale"), commit: headNow(ROOT),
    make: (out) => { console.log("🔨 Building the camp server (src/ → dist/server.js)…"); return buildInto(out); },
  });
}
