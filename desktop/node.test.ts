import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { noNode, nodeRun } from "./node.ts";

const ROOT = resolve(import.meta.dirname, "..");

test("nodeRun: Node itself with the checkout's own tsx loader, never tsx's launcher", () => {
  const { command, args } = nodeRun(ROOT, "scripts/launch.ts", ["--no-open", "--in-app"]);
  assert.equal(command, "node");
  assert.equal(args[0], "--import");
  assert.match(args[1], /^file:\/\/\/.*\/tsx\/.*\.mjs$/);
  assert.deepEqual(args.slice(2), ["scripts/launch.ts", "--no-open", "--in-app"]);
});

test("nodeRun: TypeScript that needs a loader runs, from any folder, and its process is the one that was started", () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost node "));
  try {
    // (An enum: Node's own type stripping refuses one, so this only runs with tsx in it.)
    writeFileSync(join(dir, "one.ts"), "enum E { A = 7 }\nconsole.log(E.A, process.pid, process.argv[2]);\n");
    const { command, args } = nodeRun(ROOT, join(dir, "one.ts"), ["said"]);
    const ran = spawnSync(command, args, { cwd: dir, encoding: "utf8", timeout: 60_000 });
    assert.equal(ran.stdout.trim(), `7 ${ran.pid} said`, ran.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("nodeRun: with no tsx in the checkout it says what to do", () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-node-"));
  try {
    mkdirSync(join(dir, "node_modules"));
    assert.throws(() => nodeRun(dir, "scripts/launch.ts"), /npm install/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("noNode: no Node on the PATH is said plainly, and anything else as it came", async () => {
  const { command, args } = nodeRun(ROOT, "scripts/launch.ts");
  const e = await new Promise<NodeJS.ErrnoException>((failed) => { spawn(command, args, { env: { PATH: "/nowhere" } }).once("error", failed); });
  assert.match(noNode(e, "/nowhere").message, /no node on the PATH: \/nowhere$/);
  const other = Object.assign(new Error("spawn EACCES"), { code: "EACCES" });
  assert.equal(noNode(other, "/nowhere"), other);
});
