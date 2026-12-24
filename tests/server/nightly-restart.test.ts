// The nightly restart on a real server (nightrestart.service.ts), its clock run fast from a little
// before the time: it closes as it does on Ctrl+C, and ends with the code that asks the star chart to
// start it again (tests/integration/chart-launch.test.ts has the chart's side).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
after(() => { if (child && child.exitCode === null) child.kill("SIGKILL"); });

test("with nothing going at its time, the outpost puts itself away and ends with the code that brings it back", async () => {
  const from = new Date(2026, 11, 21, 3, 50).getTime();
  ({ child } = await startServerOnHeldPort(camp, { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${FAST}`, FAST_CLOCK_FROM: String(from),
    CAMP_COMES_BACK: "yes", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }));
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
