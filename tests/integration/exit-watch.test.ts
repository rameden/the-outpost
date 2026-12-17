// tests/helpers/exit-watch.ts, loaded into each backend test file's process: a file runs every test
// it registers, and one whose process won't end once they're done fails by name instead of hanging.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { REPO } from "../helpers/sandbox.ts";

const FILE = join(REPO, "tests/fixtures/exit-watch/late-tests.mjs");

// The file under a test runner of its own, as npm test runs one: its exit code, how many of its
// tests ran, and everything it printed.
function runFile(flags: string[], env: Record<string, string> = {}) {
  const { NODE_TEST_CONTEXT: _, ...outer } = process.env;   // or the inner runner takes itself for a test file
  const r = spawnSync(process.execPath, ["--import", "tsx", "--import", "./tests/helpers/exit-watch.ts", "--test", "--test-reporter=tap", ...flags, FILE],
    { cwd: REPO, encoding: "utf8", timeout: 60_000, env: { ...outer, TEST_EXIT_WATCH_MS: "1500", ...env } });
  const out = r.stdout + r.stderr;
  return { code: r.status, ran: Number(/^# tests (\d+)/m.exec(out)?.[1]), passed: Number(/^# pass (\d+)/m.exec(out)?.[1]), out };
}

test("a file that ends by itself runs every test, those after a top-level await too", () => {
  const r = runFile([]);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.passed, 3);
});

test("a file still running once its tests are done fails, with what it left open", () => {
  const r = runFile([], { HOLD_OPEN: "1" });
  assert.equal(r.code, 1, r.out);
  assert.equal(r.passed, 3, "its tests ran");
  assert.match(r.out, /late-tests\.mjs: its tests finished 2s ago, but its process is still running/);
  assert.match(r.out, /Timeout/, "the interval it left running is named");
});

test("--test-force-exit is refused: it would drop the tests after the await without failing", () => {
  const r = runFile(["--test-force-exit"]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /--test-force-exit is on/);
});
