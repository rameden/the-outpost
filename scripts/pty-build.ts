// Build node-pty, the terminal pane's pseudo-terminal, for this machine: npm run pty:build
//
// node-pty ships ready-built for macOS and Windows only. Anywhere else (Linux) its native part has
// to be compiled, and package.json's allowScripts turns its install script off, which npm then
// skips without a word on every install and on `npm rebuild` too. So this compiles it with the
// node-gyp npm brings along, in node-pty's own folder, when it doesn't load as it is. It needs a
// C++ toolchain and Python (on Ubuntu: build-essential python3). Run it again after `npm ci` or a
// change of Node version. Nothing else needs it: without it everything but the terminal works.
//
//   npm run pty:build            build it if it doesn't load
//   npm run pty:build -- --force build it again either way

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const force = process.argv.includes("--force");

let root: string;
try { root = dirname(require.resolve("node-pty/package.json")); }
catch { console.error("node-pty isn't installed: run `npm ci` first."); process.exit(1); }

// Whether node-pty loads and starts a shell, tried in a process of its own so a build that
// doesn't load can't stay loaded in this one.
function works(): string | null {
  const r = spawnSync(process.execPath, ["-e", `
    const p = require(${JSON.stringify(root)}).spawn("/bin/sh", ["-c", "exit 7"], { cols: 20, rows: 5 });
    p.onExit((e) => process.exit(e.exitCode === 7 ? 0 : 3));`], { encoding: "utf8", timeout: 15_000 });
  return r.status === 0 ? null : (r.stderr.trim().split("\n").find((l) => l.includes("Error")) ?? r.stderr.trim()) || `exit ${r.status}`;
}

if (!force && works() === null) {
  console.log(`node-pty already works here (${process.platform}-${process.arch}, Node ${process.versions.node}); nothing to build.`);
  process.exit(0);
}

// npm hands its own node-gyp to the scripts it runs; run outside npm, find it beside npm.
const gyp = [process.env.npm_config_node_gyp, process.env.npm_execpath && join(dirname(process.env.npm_execpath), "..", "node_modules", "node-gyp", "bin", "node-gyp.js")]
  .find((p): p is string => !!p && existsSync(p));
if (!gyp) { console.error("Couldn't find npm's node-gyp: run this as `npm run pty:build`."); process.exit(1); }

console.log(`🔨 Building node-pty for ${process.platform}-${process.arch}, Node ${process.versions.node}…`);
try { execFileSync(process.execPath, [gyp, "rebuild"], { cwd: root, stdio: "inherit" }); }
catch {
  console.error("\nnode-pty didn't build. It needs a C++ toolchain and Python: on Ubuntu or Debian, sudo apt install build-essential python3; then run this again.");
  process.exit(1);
}

const problem = works();
if (problem) { console.error(`node-pty built but still doesn't start a shell: ${problem}`); process.exit(1); }
console.log("✅ node-pty works: the terminal pane can start shells.");
