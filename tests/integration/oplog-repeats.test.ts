// The journal of what a task changed (oplog.service.ts) with the saved transcript (runstore.store.ts)
// through runAgent, against a fake API: a task broken off more than once, at the points where the
// two are out of step, must not make a change twice.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("oplog-repeats");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { markCampClosing } = await import("../../src/services/run/oplog.service.ts");
const { runsSettled } = await import("../../src/stores/runstore.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { markCampClosing(false); rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; setRetryWaitsForTests([]); });

const shellTool = (run: (input: any) => Promise<string> | string) => ({ def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } }, run: async (input: any) => run(input) });
const specWith = (tools: any[]) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [] });
const sent = (i: number) => JSON.stringify(api.seen[i]?.body.messages ?? []);

test("O2: a call held back as unknown, in a run that broke off before its transcript took that answer, is made again by the run after",
  { todo: "O2 in notes/hardening/run-loop/oplog.md" }, async () => {
    const opened: string[] = [];
    // gh pr create opens a pull request; "npm install" is long, and the outpost closes during it.
    const shell = shellTool(async ({ command }) => {
      if (command === "npm install") { markCampClosing(); return "Stopped by the user."; }
      opened.push(command);
      if (opened.length === 1) markCampClosing(); // the first one: the outpost closes as it comes back
      return `opened #${opened.length}`;
    });
    const brokeOff = async (id: string, replyTo?: string) => {
      await assert.rejects(withExpedition({ id, thread: "t-o2", ...(replyTo ? { replyTo } : {}) }, () => runAgent(specWith([shell]) as any, replyTo ? "carry on" : "Open the pull request", { plain: true })));
      await runsSettled();
      markCampClosing(false);
    };

    // Run 1: opens the pull request; the outpost closes as the call comes back, so it's on record as started only.
    let turn = 0;
    script = () => [{ tools: [{ name: "bash", input: { command: "gh pr create --fill" } }] }][turn++] ?? { status: 400 };
    await brokeOff("o1");
    assert.deepEqual(opened, ["gh pr create --fill"]);

    // Run 2: asks for it again with npm install beside it. It's held back ("check first"), and the
    // outpost closes during npm install, before the turn's answers are saved.
    turn = 0;
    script = () => [{ tools: [{ name: "bash", input: { command: "gh pr create --fill" } }, { name: "bash", input: { command: "npm install" } }] }][turn++] ?? { status: 400 };
    await brokeOff("o2", "o1");
    assert.equal(opened.length, 1, "held back");

    // Run 3: its transcript ends on run 2's calls, answered "Interrupted": it never saw "check first".
    turn = 0;
    script = () => [{ tools: [{ name: "bash", input: { command: "gh pr create --fill" } }] }, { text: "Opened." }][turn++] ?? { text: "done" };
    const r = await withExpedition({ id: "o3", thread: "t-o2", replyTo: "o2" }, () => runAgent(specWith([shell]) as any, "carry on", { plain: true }));
    assert.equal(r.status, "done");
    assert.doesNotMatch(sent(0), /outcome was never recorded/, "the warning isn't in what run 3 was sent");
    assert.equal(opened.length, 1, "the pull request was opened a second time");
  });
