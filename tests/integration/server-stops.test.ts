// A server a test starts goes when the test does, even when the test never gets to stop it: the
// run was stopped or killed, or the file failed while it was still setting up. Checked with a
// stand-in for a test file (helpers/test-stand-in.ts) that starts a real server and is then killed
// outright. Servers left like that used to keep listening until someone went looking for them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

const camp = enterSandbox("server-stops");

const port = await new Promise<number>((ok) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number, within: number) => {
  for (const until = Date.now() + within; Date.now() < until; ) {
    if (!running(pid)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !running(pid);
};

let standIn: ChildProcess | undefined;
let server = 0;
after(() => {
  if (standIn && standIn.exitCode === null) standIn.kill("SIGKILL");
  if (server && running(server)) process.kill(server, "SIGKILL");
});

test("a server stops when the test that started it is killed", async () => {
  standIn = spawn(process.execPath, ["--import", "tsx", join(REPO, "tests", "helpers", "test-stand-in.ts"), camp], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_PORT: String(port), CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" },
  });
  let printed = "";
  standIn.stderr!.on("data", (d) => (printed += d));
  server = await new Promise<number>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${printed}`)), 30_000);
    standIn!.stdout!.on("data", (d) => {
      printed += d;
      const m = printed.match(/^server (\d+)$/m);
      if (m) { clearTimeout(giveUp); ok(Number(m[1])); }
    });
    standIn!.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${printed}`)); });
  });
  assert.ok(running(server), "the server is up while its test is");
  assert.ok((await fetch(`http://127.0.0.1:${port}/`)).status, "and it answers"); // whatever it says: with no page built it's a 503

  standIn.kill("SIGKILL");
  assert.ok(await gone(server, 10_000), "the server went with its test");
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), "and nothing is listening where it was");
});
