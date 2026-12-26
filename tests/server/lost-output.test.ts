// An outpost the star chart started prints into pipes the chart holds. Should the chart be killed
// outright, nothing reads them again: what the real server prints from then on is lost, and that's
// all. (Left as an error, each lost line went to the handler that logs stray errors and carries on,
// which printed it, and lost that too, without end.)
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

const camp = enterSandbox("lost-output");
let child: ChildProcess | undefined;
after(() => { if (child && child.exitCode === null) child.kill("SIGKILL"); });

test("a server whose output nobody reads any more loses its lines quietly and stays up", async () => {
  const started = await startServerOnHeldPort(camp, { ...process.env, CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" });
  child = started.child;
  let printed = "";
  child.stdout!.on("data", (d) => (printed += d));
  child.stderr!.on("data", (d) => (printed += d));
  const from = Date.now();
  while (!/Ctrl\+C to /.test(printed)) { // the last line of its start
    if (child.exitCode !== null || Date.now() - from > 60_000) assert.fail(`it never came up:\n${printed}`);
    await wait(100);
  }
  // The reading ends close, as they do when the chart dies. (Its input stays, held by this test: a
  // line on it is something for the server to print, and its ending would end a test's server.)
  child.stdout!.destroy(); child.stderr!.destroy();
  child.stdin!.write("\n");
  await wait(1500);
  const errors = join(camp, "camp", "errors.jsonl");
  assert.doesNotMatch(existsSync(errors) ? readFileSync(errors, "utf8") : "", /EPIPE/, "a line that can't be printed is no error to put on file");
  assert.equal(child.exitCode, null, "it's still up");
  assert.equal(await fetch(`http://127.0.0.1:${started.port}/`).then((r) => r.status > 0, () => false), true, "and it still answers");
});
