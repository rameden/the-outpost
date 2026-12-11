// A card belongs to the call that raised it, on the Claude Code path: when Claude Code exits,
// gives up on the call, finishes, or is stopped while a camp tool waits on your answer, the card
// comes down, and a yes that comes after runs nothing. (A fake `query` plays Claude Code against
// the camp's in-process MCP server, as in claude-code.provider.test.ts.)
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../tests/helpers/sandbox.ts";

enterSandbox("claude-code-asks");
process.env.CAMP_RUNTIME = "claude-code";
process.env.ANTHROPIC_API_KEY = "sk-should-never-reach-claude-code";
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;

const { useQueryForTests, runClaudeCode } = await import("./claude-code.provider.ts");
const { ask, askOnThePage, openAsks, answerAsk, wasWithdrawn } = await import("../services/run/ask.service.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
after(() => { useQueryForTests(null); rl.close(); });

askOnThePage();
const events: any[] = [];
onEvent((e) => events.push(e));
const ran: string[] = [];
beforeEach(() => { ran.length = 0; events.length = 0; });
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean) => { for (let i = 0; i < 200 && !what(); i++) await sleep(10); assert.ok(what()); };

// A command that asks you first, as the camp's own bash does. (Named dispatch, it runs side by
// side, as a quest does, and stands for a question a quest asks.)
const asking = (name: string) => ({ def: { name, description: name, input_schema: { type: "object", properties: {} } },
  run: async ({ command }: any) => ((await ask({ kind: "shell", title: "Run it?", body: command })) === "y" ? (ran.push(command), `ran ${command}`) : "declined") }) as any;
const bash = asking("bash");

// Claude Code connects to the camp's tools and asks for `touch x`; what it does while the card
// waits is up to `then`. seen: whether the card had come down by the time the session ended.
type Session = { client: any; call: Promise<any>; giveUp: () => void; options: any };
function session(then: (s: Session) => AsyncGenerator<any>, tool = "bash") {
  const seen = { openAtEnd: -1 };
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    const stop = new AbortController();
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "tu_1", name: `mcp__camp__${tool}`, input: { command: "touch x" } }] } };
    const call = client.callTool({ name: tool, arguments: { command: "touch x" } }, undefined, { signal: stop.signal, timeout: 60_000 }).catch((e: any) => e);
    await until(() => openAsks().length === 1);
    try { yield* then({ client, call, giveUp: () => stop.abort(), options }); }
    finally { seen.openAtEnd = openAsks().length; }
  }) as any);
  return seen;
}
const done = (text: string) => ({ type: "result", subtype: "success", result: text, num_turns: 1, total_cost_usd: 0, is_error: false, usage: {} });
const run = (signal?: AbortSignal) => withExpedition({ id: `cc-${Math.random()}`, signal }, () => runClaudeCode({ model: "sonnet", system: "", task: "Make x", tools: [bash, asking("dispatch")], maxTurns: 3, messages: [], signal,
  onDelta: () => {}, onText: () => {}, onTool: () => {} }));
// The card that went up is down, said "no" on the page, and a yes for it now runs nothing.
async function withdrawn() {
  const card = events.find((e) => e.type === "ask");
  assert.ok(card, "a card went up");
  await until(() => events.some((e) => e.type === "answered" && e.id === card.id));
  assert.deepEqual(openAsks(), [], "no card is left on the page");
  assert.equal(events.find((e) => e.type === "answered" && e.id === card.id).answer, "n");
  assert.equal(answerAsk(card.id, "y"), false, "a yes after it finds nothing waiting");
  assert.equal(wasWithdrawn(card.id), true);
  await sleep(20);
  assert.deepEqual(ran, [], "and nothing ran");
}

test("Claude Code exits while its card waits: the run fails, and the card comes down", async () => {
  session(async function* () { throw new Error("Claude Code process exited with code 1"); });
  await assert.rejects(run(), /exited with code 1/);
  await withdrawn();
});

test("Claude Code gives up on the call while its card waits: the card comes down then and there, and the run carries on", async () => {
  const seen = session(async function* ({ giveUp, call }) {
    giveUp();
    assert.match(String(await call), /abort/i);
    await until(() => openAsks().length === 0); // before the session ends
    yield done("It timed out; moving on.");
  });
  assert.equal((await run()).status, "done");
  assert.equal(seen.openAtEnd, 0, "the card was down before the run ended");
  await withdrawn();
});

test("Claude Code gives up on a call that runs side by side (a quest): its question stays while the run goes on, and comes down as the run ends", async () => {
  const seen = session(async function* ({ giveUp, call }) {
    giveUp();
    await call;
    await sleep(50);
    assert.equal(openAsks().length, 1, "a quest goes on when it's given up on, and its question with it");
    yield done("Moving on.");
  }, "dispatch");
  assert.equal((await run()).status, "done");
  assert.equal(seen.openAtEnd, 1);
  await withdrawn();
});

test("Claude Code finishes while a call still waits on its card: the card comes down as the run ends", async () => {
  const seen = session(async function* () { yield done("Finished without waiting."); });
  assert.equal((await run()).status, "done");
  assert.equal(seen.openAtEnd, 1, "it was still up when the session ended");
  await withdrawn();
});

test("Stop while a card waits: the card comes down, the run is stopped, and nothing more is asked", async () => {
  const stop = new AbortController();
  session(async function* ({ options, client }) {
    stop.abort();
    await until(() => options.abortController.signal.aborted);
    // A call that reaches the camp after Stop isn't run, and puts up no card.
    const late: any = await client.callTool({ name: "bash", arguments: { command: "rm -rf build" } });
    assert.match(late.content[0].text, /Not run: the run was stopped/);
    throw new Error("aborted");
  });
  assert.equal((await run(stop.signal)).status, "stopped");
  assert.equal(events.filter((e) => e.type === "ask").length, 1, "only the first card went up");
  await withdrawn();
});
