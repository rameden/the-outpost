// A process whose reader has gone carries on quietly, instead of failing to print that it failed to print.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WATCHED_MS = 1500;

/** A stand-in for the server: it logs stray errors and carries on (src/server.ts), and prints a line every 20 ms. Its reader goes once it's ready; what it counted from then on. */
async function orphaned(guarded: boolean): Promise<{ errors: number; cpuMs: number; lines: number }> {
  const dir = mkdtempSync(join(tmpdir(), "outpost-prints-"));
  const code = `
    import { writeFileSync } from "node:fs";
    import { letPrintsGo } from ${JSON.stringify(new URL("./prints.ts", import.meta.url).href)};
    let errors = 0, lines = 0;
    process.on("uncaughtException", (err) => { errors++; console.error("💥 Unexpected error (the camp keeps running):", err); });
    process.on("unhandledRejection", (err) => { errors++; console.error("💥 Unhandled rejection (the camp keeps running):", err); });
    if (${guarded}) letPrintsGo();
    setInterval(() => { lines++; console.log("a line nobody reads"); }, 20);
    process.stdin.once("data", () => {
      const from = process.cpuUsage();
      lines = 0;
      setTimeout(() => {
        const used = process.cpuUsage(from);
        writeFileSync(${JSON.stringify(join(dir, "counted.json"))}, JSON.stringify({ errors, lines, cpuMs: Math.round((used.user + used.system) / 1000) }));
        process.exit(0);
      }, ${WATCHED_MS});
    });
    console.log("ready");`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { stdio: ["pipe", "pipe", "pipe"] });
  try {
    const ended = once(child, "exit");
    await Promise.race([once(child.stdout, "data"), ended.then(() => { throw new Error("the stand-in ended before it was ready"); })]);
    // Its reader goes, as a star chart killed outright does: the reading ends of both pipes close.
    child.stdout.destroy(); child.stderr.destroy();
    child.stdin.write("gone\n");
    await ended;
    return JSON.parse(readFileSync(join(dir, "counted.json"), "utf8"));
  } finally { child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
}

test("with its reader gone, a process that logs stray errors carries on without a storm of them", async () => {
  const { errors, cpuMs, lines } = await orphaned(true);
  assert.equal(errors, 0, "a line that can't be printed is no error to log");
  assert.ok(lines >= 10, `it went on with its work (${lines} lines tried)`);
  assert.ok(cpuMs < WATCHED_MS / 3, `it's idle between lines (${cpuMs} ms of processor in ${WATCHED_MS} ms)`);
});

// What the test above would be worth if closing the pipes didn't fail the prints: this is the same stand-in, unprotected.
test("the same process without it logs the failed print, which fails, and so on", async () => {
  const { errors } = await orphaned(false);
  assert.ok(errors > 100, `${errors} errors in ${WATCHED_MS} ms`);
});
