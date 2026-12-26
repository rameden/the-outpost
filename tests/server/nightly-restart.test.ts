// The nightly restart on a real server (nightrestart.service.ts), its clock run fast from a little
// before the time: it closes as it does on Ctrl+C, and ends with the code that asks the star chart to
// start it again (tests/integration/chart-launch.test.ts has the chart's side).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";
import { RESTART_EXIT } from "../../src/services/outposts/comesback.service.ts";

const camp = enterSandbox("nightly-restart");
mkdirSync(join(camp, "camp"), { recursive: true });
writeFileSync(join(camp, "camp", "settings.json"), JSON.stringify({ drive: { restart: true, restartAt: "04:00" } }));
const FAST = pathToFileURL(join(import.meta.dirname, "..", "helpers", "fast-clock.ts")).href;
let child: ChildProcess | undefined;
const all: ChildProcess[] = [];
after(() => { for (const c of all) if (c.exitCode === null) c.kill("SIGKILL"); });
const start = async (from: Date, more: Parameters<typeof startServerOnHeldPort>[2] = {}) => {
  const started = await startServerOnHeldPort(camp, { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${FAST}`, FAST_CLOCK_FROM: String(from.getTime()),
    CAMP_COMES_BACK: "yes", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }, more);
  all.push(started.child);
  return started;
};

test("with nothing going at its time, the outpost puts itself away and ends with the code that brings it back", async () => {
  ({ child } = await start(new Date(2026, 11, 21, 3, 50)));
  let printed = "";
  child.stdout!.on("data", (d) => (printed += d));
  child.stderr!.on("data", (d) => (printed += d));
  const code = await new Promise<number | null>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`it never restarted:\n${printed}`)), 60_000);
    child!.on("exit", (c) => { clearTimeout(giveUp); ok(c); });
  });
  assert.equal(code, RESTART_EXIT, printed);
  assert.match(printed, / is up: /);
  const { last } = JSON.parse(readFileSync(join(camp, "camp", "night", "restart.json"), "utf8")) as { last: string };
  const at = new Date(last);
  assert.deepEqual([at.getHours(), at.getMinutes() < 30], [4, true], last);
  assert.equal(existsSync(join(camp, "camp", ".server.json")), false, "its claim is let go of, for the next start");
});

// The star chart holds the other end of the input of an outpost it starts. Gone (closed, crashed,
// kill -9), that input ends and nothing is left to start the outpost again, so it stays up. (Without
// the helper that ends a test's server with its test, which goes by the same input.)
test("once the star chart that started it has gone, it doesn't restart: nothing would bring it back", async () => {
  rmSync(join(camp, "camp", "night"), { recursive: true, force: true });
  const { child: orphan, port } = await start(new Date(2026, 11, 22, 3, 55), { staysWithoutTheTest: true });
  let printed = "";
  orphan.stdout!.on("data", (d) => (printed += d));
  orphan.stderr!.on("data", (d) => (printed += d));
  const from = Date.now();
  while (!/ is up: /.test(printed)) {
    if (orphan.exitCode !== null || Date.now() - from > 60_000) assert.fail(`it never came up:\n${printed}`);
    await new Promise((ok) => setTimeout(ok, 100));
  }
  orphan.stdin!.end(); // the chart went
  // A quarter of an hour by its clock: past its time, and the quiet minutes it waits for.
  const ended = await new Promise<number | null | "up">((ok) => {
    const stillUp = setTimeout(() => ok("up"), 15_000);
    orphan.on("exit", (c) => { clearTimeout(stillUp); ok(c); });
  });
  assert.equal(ended, "up", printed);
  assert.equal(existsSync(join(camp, "camp", "night", "restart.json")), false, "no restart is on record");
  assert.equal(await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status > 0, () => false), true, "and it still answers");
});
