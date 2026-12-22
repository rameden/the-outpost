// Build headless for a benchmark's container: src/ → dist/headless.mjs, then the bundle a task's
// container unpacks, dist/outpost-headless.tar.gz. `npm run headless:build` runs this.
//
// Unlike dist/server.js (scripts/server-build.ts), this file brings its packages with it: a task's
// container has a Node and nothing else of ours, no node_modules and often no npm. So everything is
// bundled into the one file but what a bench run never loads or can't be bundled:
//   - the Agent SDK (the subscription runtime; a bench run uses the API runtime);
//   - node-pty and @xterm/headless (the page's terminal), onnxruntime-node and the tokenizers
//     (the embedder: a bench run turns it off), sherpa-onnx-node (dictation on the machine: no
//     bench run dictates, and its helper process isn't in the bundle, so it says it isn't there).
//     Each is loaded only when needed, and its absence is handled where it's loaded;
//   - web-tree-sitter and its grammars, which load .wasm files by their own paths: they're copied
//     into the bundle's node_modules/, only the files they read.
//
// The tarball holds one folder, outpost/, meant to be unpacked into /opt (bench/Dockerfile.smoke):
//   outpost/package.json     how the code finds its own folder (src/config/paths.ts)
//   outpost/headless.mjs     the run
//   outpost/queries/         the tree-sitter tags queries (treesitter.service.ts reads them from beside the code)
//   outpost/skills/          the skills that come with Outpost: the camp gets them (bench.service.ts)
//   outpost/node_modules/    web-tree-sitter and the grammars' WASMs
// No Node: whoever installs it brings their own (the Harbor adapter puts one in /opt/outpost/bin).

import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { LANGS } from "../src/services/code/treesitter.service.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const STAGE = join(DIST, "bench", "outpost");
const TARBALL = join(DIST, "outpost-headless.tar.gz");
const EXTERNAL = ["@anthropic-ai/claude-agent-sdk", "node-pty", "@xterm/headless", "onnxruntime-node", "@huggingface/tokenizers", "sherpa-onnx-node", "web-tree-sitter"];

console.log("🔨 Building headless for a benchmark's container (src/ → dist/headless.mjs)…");
await build({
  entryPoints: [join(ROOT, "src", "headless.ts")],
  outfile: join(DIST, "headless.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: EXTERNAL,
  // Packages written as CommonJS call require(), which an ES module doesn't have.
  banner: { js: 'import { createRequire as __outpostRequire } from "node:module"; const require = __outpostRequire(import.meta.url);' },
  sourcemap: true,
  logLevel: "warning",
});
cpSync(join(ROOT, "src", "services", "code", "queries"), join(DIST, "queries"), { recursive: true });

// The folder the tarball holds, made fresh.
rmSync(join(DIST, "bench"), { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
writeFileSync(join(STAGE, "package.json"), JSON.stringify({ name: "outpost-headless", version, private: true, type: "module" }, null, 2) + "\n");
copyFileSync(join(DIST, "headless.mjs"), join(STAGE, "headless.mjs"));
cpSync(join(DIST, "queries"), join(STAGE, "queries"), { recursive: true });
// The skills git tracks, as the bench copies from a checkout: not ones imported or proposed here since.
const skills = execFileSync("git", ["ls-files", "-z", "skills"], { cwd: ROOT, encoding: "utf8", env: gitSafe(process.env), timeout: 30_000 }).split("\0").filter(Boolean);
for (const file of skills) { mkdirSync(dirname(join(STAGE, file)), { recursive: true }); copyFileSync(join(ROOT, file), join(STAGE, file)); }
mkdirSync(join(STAGE, "skills"), { recursive: true });

// Only the files the packages left outside read.
const copyFrom = (pkg: string, files: string[]) => {
  for (const f of ["package.json", ...files]) {
    const to = join(STAGE, "node_modules", pkg, f);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(ROOT, "node_modules", pkg, f), to);
  }
};
copyFrom("web-tree-sitter", ["web-tree-sitter.js", "web-tree-sitter.cjs", "web-tree-sitter.wasm", "LICENSE"]);
copyFrom("@repomix/tree-sitter-wasms", [...new Set(Object.values(LANGS).map((l) => `out/tree-sitter-${l.wasm}.wasm`))]);

// (COPYFILE_DISABLE: macOS's tar would add ._ files for extended attributes.)
execFileSync("tar", ["-czf", TARBALL, "-C", join(DIST, "bench"), "outpost"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
const mb = (statSync(TARBALL).size / 1024 / 1024).toFixed(1);
console.log(`📦 ${TARBALL.slice(ROOT.length + 1)} (${mb} MB, ${skills.length} skill files): unpack into /opt, run with node /opt/outpost/headless.mjs --bench …`);
