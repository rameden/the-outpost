// An outpost's server leaves a note of the port it's on (doors.service.ts) for as long as it runs,
// so another outpost's crew is kept out of it whatever the port and wherever its folder is. Checked
// on a real server, on a port of its own choosing, in a throwaway camp.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { WINDOWS, enterSandbox } from "../helpers/sandbox.ts";
import { startServer } from "../helpers/server.ts";
import { openDoors } from "../../src/services/outposts/doors.service.ts";

const camp = enterSandbox("door-note");
const home = join(camp, "the-outposts");
const port = await new Promise<number>((ok) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
let child: ChildProcess | undefined;
after(() => { if (child && child.exitCode === null) child.kill("SIGKILL"); });

test("a running server's port is a door the other outposts' crews are kept out of, until it stops", { timeout: 60_000 }, async () => {
  const note = join(home, ".doors", `${port}.json`);
  child = startServer(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_PORT: String(port), OUTPOSTS_DIR: home, CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" });
  let printed = "";
  child.stderr!.on("data", (d) => (printed += d));
  await new Promise<void>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${printed}`)), 30_000);
    child!.stdout!.on("data", (d) => { printed += d; if (/\/#k=[0-9a-f]+/.test(printed)) { clearTimeout(giveUp); ok(); } });
    child!.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${printed}`)); });
  });
  assert.equal(JSON.parse(readFileSync(note, "utf8")).what, "outpost");
  assert.deepEqual(openDoors(home).map((d) => [d.port, d.what]), [[port, "outpost"]]);

  // Another outpost on this machine (this process, with a port of its own): its crew is kept out of that one.
  const was = process.env.OUTPOSTS_DIR;
  process.env.OUTPOSTS_DIR = home;
  try {
    const { crewRefusal, offLimits } = await import("../../src/services/browser/address.service.ts");
    const off = offLimits({ CAMP_PORT: "4790" });
    assert.match(crewRefusal(`http://localhost:${port}/`, off) ?? "", /is Outpost [^.]+\. Your browser is kept out of it/);
    assert.equal(crewRefusal(`http://localhost:${port + 1}/`, off), null);
  } finally { if (was === undefined) delete process.env.OUTPOSTS_DIR; else process.env.OUTPOSTS_DIR = was; }

  const exited = new Promise((ok) => child!.once("exit", ok));
  child.kill("SIGTERM");
  await exited;
  // The door is shut. Where the server gets to end by itself it takes its note with it; on Windows
  // kill() ends it on the spot, and the note it left counts for nothing now its process is gone.
  assert.deepEqual(openDoors(home), [], "the door shuts with the server");
  if (!WINDOWS) assert.equal(existsSync(note), false, "and the note goes with it");
});
