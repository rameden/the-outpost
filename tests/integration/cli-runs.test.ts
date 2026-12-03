// A crew member run through a CLI, whichever it is: Claude Code on your subscription, or a runner
// over the Agent Client Protocol. One branch of agent.service.ts takes both, and each is driven
// through it here with its own stand-in, the same three ways: a run that finishes, one that uses
// its turns, and one that breaks off part-way. What each leaves is the same in kind (the feed's
// events, the result's usage and cost, the journal of what its tools changed, what the failure
// carries) and is written out in full, so a change to either path's numbers or wording shows.
import { test as nodeTest, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO, NEEDS_SH } from "../helpers/sandbox.ts";

const test = (name: string, fn: () => void | Promise<void>) => nodeTest(name, { skip: NEEDS_SH }, fn);

enterSandbox("cli-runs");
process.env.CAMP_RUNTIME = "claude-code";
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;

const { useQueryForTests } = await import("../../src/providers/claude-code.provider.ts");
const { useRunnerForTests, setRunnerTimingForTests, forgetRunnerProbes, forgetSelfTestsForTests } = await import("../../src/providers/acp.provider.ts");
const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { withExpedition, currentLedger } = await import("../../src/services/run/context.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
const { setAgentSettings, setRunnerSettings } = await import("../../src/services/outposts/settings.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");

setRunnerTimingForTests({ toolsWaitMs: 400 });
after(() => { useQueryForTests(null); useRunnerForTests(null); setRunnerTimingForTests(null); rl.close(); });

const events: any[] = [];
onEvent((e) => events.push(e));
const ran: string[] = [];
beforeEach(() => { events.length = 0; ran.length = 0; });

// The one tool the crew member has: a shell, so its call is one the journal keeps.
const shell = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } }, run: async (input: any) => { ran.push(input.command); return `did ${input.command}`; } };
const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [shell], skillDirs: [] };
const CALL = { name: "bash", args: { command: "gh pr create" } };
type How = "finishes" | "uses its turns" | "breaks off";

// ---------- The two stand-ins ----------
// Claude Code: a `query` that says a word, calls the tool over MCP, and ends the way it's told.
function onClaudeCode(how: How) {
  setAgentSettings("scribe", { model: null });
  const usage = { input_tokens: 600, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _first of prompt) break;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: "On it." } } };
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", model: "claude-test", stop_reason: "tool_use", usage,
      content: [{ type: "text", text: "On it." }, { type: "tool_use", id: "tu_1", name: `mcp__camp__${CALL.name}`, input: CALL.args }] } };
    const res: any = await client.callTool({ name: CALL.name, arguments: CALL.args });
    yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: res.content.map((x: any) => x.text).join("") }] } };
    await client.close();
    if (how === "breaks off") throw new Error("Claude Code process exited with code 1");
    const total = { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    if (how === "uses its turns") { yield { type: "result", subtype: "error_max_turns", num_turns: 2, total_cost_usd: 0.01, is_error: true, usage: total }; return; }
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", delta: { type: "text_delta", text: " Opened." } } };
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_2", model: "claude-test", stop_reason: "end_turn", usage, content: [{ type: "text", text: "Opened." }] } };
    yield { type: "result", subtype: "success", result: "Opened.", num_turns: 2, total_cost_usd: 0.01, is_error: false, usage: total };
  }) as any);
}
// A runner: the stand-in CLI (tests/fixtures/fake-acp.mjs), doing the same.
function onRunner(how: How) {
  useRunnerForTests(() => ({ file: process.execPath, args: [join(REPO, "tests/fixtures/fake-acp.mjs")] }));
  forgetSelfTestsForTests();
  setRunnerSettings("copilot", { on: true, connect: "signin", auto: [], inFull: { signin: false, openai: false, anthropic: false } });
  setAgentSettings("scribe", { model: "copilot:default" });
  const steps = [{ say: "On it." }, { tool: CALL }, ...(how === "breaks off" ? [{ crash: true }] : how === "finishes" ? [{ say: " Opened." }] : [])];
  process.env.FAKE_ACP = JSON.stringify({ steps, usage: { inputTokens: 1200, outputTokens: 80 }, ...(how === "uses its turns" ? { stop: "max_turn_requests" } : {}) });
  forgetRunnerProbes();
}

// ---------- What a run leaves ----------
let n = 0;
async function drive(set: (how: How) => void, how: How) {
  set(how);
  const thread = `t-cli-${++n}`;
  let result: any, failure: any, spent = -1;
  // (As a job's run, so one that uses its turns ends there on both: only Claude Code can carry on in its session.)
  await withExpedition({ id: `e${n}`, thread }, async () => {
    const ledger = currentLedger()!;
    try { result = await runAgent(spec as any, "Open the pull request", { plain: true, source: "job" }); } catch (err: any) { failure = err; }
    spent = ledger.spent;
  });
  const r = result ?? failure?.partial;
  const journal = readFileSync(join(OPS_DIR, `${thread}_scribe.jsonl`), "utf8").trim().split("\n").map((l) => { const rec = JSON.parse(l); return [rec.kind, rec.tool, rec.result].filter(Boolean).join(" "); });
  return {
    feed: events.filter((e) => e.who === "Scribe").map((e) => (e.type === "text_delta" ? `delta: ${e.delta}` : e.type === "text" ? `text: ${e.text}` : e.type === "tool" ? `tool: ${e.tool} ${e.input}` : e.type === "notice" ? `notice: ${e.text}` : e.type)),
    failed: failure ? String(failure.message) : null,
    result: { status: r.status, runtime: r.runtime, turns: r.turns, usage: r.usage, costUsd: r.costUsd, text: r.text },
    spent, journal, ran: [...ran],
  };
}

const tokens = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 });
const OUT_OF_TURNS = "\n\n[Stopped: used all 20 turns before finishing. Send Scribe back to continue, or raise the turn limit in Scribe's model picker.]";
const HANDOFF = "\n\n[Handoff for whoever continues. Files this run changed: none. Its last steps:\n- bash {\"command\":\"gh pr create\"}\nBrief the next run with this so it doesn't repeat finished work.]";
// A run that ended on its own terms closes its journal, and what it did goes with it; one that
// broke off leaves the call it made, for the run that picks the task up.
const CLOSED = ["run_start", "run_end"], LEFT_OPEN = ["run_start", "started bash", "done bash did gh pr create"];
const ONE_CALL = ["gh pr create"];

test("Claude Code: a run that finishes", async () => {
  assert.deepEqual(await drive(onClaudeCode, "finishes"), {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create", "delta:  Opened.", "text: Opened."], failed: null,
    result: { status: "done", runtime: "claude-code", turns: 2, usage: tokens(1200, 80), costUsd: 0.01, text: "Opened." },
    spent: 0.01, journal: CLOSED, ran: ONE_CALL,
  });
});
test("Claude Code: a run that uses its turns", async () => {
  assert.deepEqual(await drive(onClaudeCode, "uses its turns"), {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create"], failed: null,
    result: { status: "out_of_turns", runtime: "claude-code", turns: 2, usage: tokens(1200, 80), costUsd: 0.01, text: `On it.${OUT_OF_TURNS}${HANDOFF}` },
    spent: 0.01, journal: CLOSED, ran: ONE_CALL,
  });
});
test("Claude Code: a run that breaks off", async () => {
  // (What it had used is the one reply it got through, at the model's API price: there was no total from Claude Code.)
  assert.deepEqual(await drive(onClaudeCode, "breaks off"), {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create"], failed: "Claude Code process exited with code 1",
    result: { status: "error", runtime: "claude-code", turns: 1, usage: tokens(600, 40), costUsd: 0.0016, text: "On it.\n\n[Failed: Claude Code process exited with code 1]" },
    spent: 0.0016, journal: LEFT_OPEN, ran: ONE_CALL,
  });
});

test("a runner: a run that finishes", async () => {
  assert.deepEqual(await drive(onRunner, "finishes"), {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create", "delta: [bash said: did gh pr create]", "delta:  Opened.", "text: [bash said: did gh pr create] Opened."], failed: null,
    result: { status: "done", runtime: "copilot", turns: 2, usage: tokens(1200, 80), costUsd: 0, text: "[bash said: did gh pr create] Opened." },
    spent: 0, journal: CLOSED, ran: ONE_CALL,
  });
});
test("a runner: a run that uses its turns", async () => {
  assert.deepEqual(await drive(onRunner, "uses its turns"), {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create", "delta: [bash said: did gh pr create]", "text: [bash said: did gh pr create]"], failed: null,
    result: { status: "out_of_turns", runtime: "copilot", turns: 2, usage: tokens(1200, 80), costUsd: 0, text: `[bash said: did gh pr create]${OUT_OF_TURNS}${HANDOFF}` },
    spent: 0, journal: CLOSED, ran: ONE_CALL,
  });
});
test("a runner: a run that breaks off", async () => {
  const left = await drive(onRunner, "breaks off");
  // (It never reported its tokens, so they're worked out from the text that went each way: more than none, and not pinned here.)
  const { input, output } = left.result.usage;
  assert.ok(input > 0 && output > 0);
  assert.deepEqual(left, {
    feed: ["delta: On it.", "text: On it.", "tool: bash gh pr create", "delta: [bash said: did gh pr create]"], failed: "The GitHub Copilot CLI ended with exit code 3 before it answered.",
    result: { status: "error", runtime: "copilot", turns: 2, usage: tokens(input, output), costUsd: 0, text: "On it.\n\n[Failed: The GitHub Copilot CLI ended with exit code 3 before it answered.]" },
    spent: 0, journal: LEFT_OPEN, ran: ONE_CALL,
  });
});

// ---------- What only one of them does ----------
// Two things the one branch keeps apart, each of which the runs above would pass without.

// A runner on a key costs money, and what it cost is only known from its own token counts when it
// answers: the estimates the tally moved by as the run went are settled up with that.
test("a runner on a key: the expedition's tally ends at what the run cost by its own token counts", async () => {
  process.env.OPENAI_API_KEY = "sk-attached-openai";
  try {
    const left = await drive(() => {
      onRunner("finishes");
      setRunnerSettings("copilot", { connect: "openai" });
      setAgentSettings("scribe", { model: "copilot:openai:gpt-4o" });
      process.env.FAKE_ACP = JSON.stringify({ steps: [{ say: "Hi." }], usage: { inputTokens: 2_000_000, outputTokens: 10_000 } });
      forgetRunnerProbes();
    }, "finishes");
    assert.deepEqual([left.failed, left.result.status, left.result.runtime, left.result.usage], [null, "done", "api", tokens(2_000_000, 10_000)]);
    assert.ok(left.result.costUsd > 1, "priced at the key's API rate, from the tokens it reported");
    assert.ok(Math.abs(left.spent - left.result.costUsd) < 1e-9, `the tally (${left.spent}) is what the run cost (${left.result.costUsd}), not what was estimated as it went`);
  } finally { delete process.env.OPENAI_API_KEY; }
});

// Under Auto a runner that couldn't be given the task is set aside and another route chosen.
// Claude Code isn't: there the failure is the run's, and nothing else is tried.
test("Claude Code under Auto: when it can't be given the task the run fails there, and no other route is tried", async () => {
  let started = 0;
  const left = await drive(() => {
    setAgentSettings("scribe", { model: "auto" });
    // (It fails the first time it's started. Started again, it would answer, so a run sent round to another route shows as one that finished.)
    useQueryForTests((async function* ({ prompt }: any) {
      for await (const _first of prompt) break;
      if (++started === 1) throw new Error("Claude Code process exited with code 1");
      yield { type: "result", subtype: "success", result: "Opened.", num_turns: 1, total_cost_usd: 0.01, is_error: false, usage: { input_tokens: 600, output_tokens: 40 } };
    }) as any);
  }, "breaks off");
  assert.deepEqual(left, {
    feed: ["route"], failed: "Claude Code process exited with code 1",
    result: { status: "error", runtime: "claude-code", turns: 0, usage: tokens(0, 0), costUsd: 0, text: "\n\n[Failed: Claude Code process exited with code 1]" },
    spent: 0, journal: ["run_start"], ran: [],
  });
  assert.equal(started, 1, "Claude Code was started once, and not again on another route");
  assert.deepEqual(events.filter((e) => e.type === "route").map((e) => e.trigger), ["new_task"], "the one choice Auto made was the first");
});

// What a failure is put down to. A runner's is the runner's, noted when the run went to it. Claude
// Code's is the subscription's by the outpost's runtime as it's read when the run fails, so with
// the runtime switched to the API while the run was going, the failure carries no runtime and no
// cost of its own. (Kept as it has been; whether it's meant is another matter.)
test("Claude Code: a failure is put down to the subscription by the outpost's runtime as it stands when the run fails", async () => {
  try {
    const left = await drive(() => {
      setAgentSettings("scribe", { model: null });
      useQueryForTests((async function* ({ prompt }: any) {
        for await (const _first of prompt) break;
        yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", model: "claude-test", stop_reason: "end_turn", content: [{ type: "text", text: "On it." }],
          usage: { input_tokens: 600, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } };
        process.env.CAMP_RUNTIME = "api"; // switched in Settings while it ran
        throw new Error("Claude Code process exited with code 1");
      }) as any);
    }, "breaks off");
    assert.deepEqual(left, {
      feed: ["text: On it."], failed: "Claude Code process exited with code 1",
      result: { status: "error", runtime: undefined, turns: 1, usage: tokens(600, 40), costUsd: undefined, text: "On it.\n\n[Failed: Claude Code process exited with code 1]" },
      spent: 0.0016, journal: ["run_start"], ran: [],
    });
  } finally { process.env.CAMP_RUNTIME = "claude-code"; }
});
