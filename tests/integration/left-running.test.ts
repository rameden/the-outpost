// What a run's commands leave running doesn't outlive the run: a server started with nohup in the
// background, whose command returned at once, is stopped when the run ends.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox, WINDOWS } from "../helpers/sandbox.ts";
import { startFakeApi, lastToolResults, type Reply } from "../helpers/fake-api.ts";

enterSandbox("left-running");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
setAsker(async () => "y"); // (the command is approved when it's asked)

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const started: number[] = [];
after(async () => {
  for (const pid of started) try { process.kill(pid, "SIGKILL"); } catch { /* stopped, as it should be */ }
  rl.close();
  await api.close();
});

test("a server started with nohup is running while the run goes on, and stopped when it ends", { skip: WINDOWS && "no process groups on Windows" }, async () => {
  const server = `require("http").createServer((q, s) => s.end("hi")).listen(0, "127.0.0.1"); setInterval(() => {}, 1000)`;
  let turn = 0;
  let runningMidRun: boolean | undefined;
  script = (body) => {
    turn++;
    if (turn === 1) return { tools: [{ name: "bash", input: { command: `nohup "${process.execPath}" -e '${server}' > server.log 2>&1 & echo "pid=$!"` } }] };
    if (turn === 2) {
      const pid = Number(lastToolResults(body).match(/pid=(\d+)/)?.[1]);
      if (pid) { started.push(pid); runningMidRun = alive(pid); }
      return { tools: [{ name: "bash", input: { command: "echo still here" } }] };
    }
    return { text: "The server is up." };
  };
  const t0 = Date.now();
  const r = await runDirect("artificer", "start the dev server");
  assert.equal(r?.status, "done");
  assert.equal(started.length, 1, "the command said which process it started");
  assert.equal(runningMidRun, true, "the server outlived its own command, while the run went on");
  assert.equal(alive(started[0]), false, "it was stopped when the run ended");
  assert.ok(Date.now() - t0 < 20_000, "the nohup command returned at once, and the run wasn't held up");
});
