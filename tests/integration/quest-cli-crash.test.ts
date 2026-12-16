// A quest belongs to the run that sent it. Under the camp's own loop a run can't end while one of
// its quests is out (dispatch is awaited); a CLI run can, when the CLI crashes with a dispatch
// still under way. The quest is then stopped, as Stop would stop it, rather than working on for
// a run that is gone. (A fake `query` plays Claude Code for the Quartermaster and for the quest.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

enterSandbox("quest-cli-crash");
process.env.CAMP_RUNTIME = "claude-code";
process.env.CAMP_APPROVE_PLANS = "0";
process.env.ANTHROPIC_API_KEY = "sk-should-never-reach-claude-code";
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;

const { useQueryForTests } = await import("../../src/providers/claude-code.provider.ts");
const { runExpedition } = await import("../../src/services/run/quartermaster.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
after(() => { useQueryForTests(null); rl.close(); });

const events: any[] = [];
onEvent((e) => events.push(e));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean, ms = 5_000) => { for (let i = 0; i < ms / 10 && !what(); i++) await sleep(10); return what(); };

test("Claude Code crashes with a quest out: the quest is stopped with the run, not left working", async () => {
  let questStarted = false, questStopped = false;
  let sessions = 0;
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    if (++sessions > 1) {
      // The quest: it works until it's told to stop, or gives up waiting and finishes.
      questStarted = true;
      const stop: AbortSignal = options.abortController.signal;
      questStopped = await until(() => stop.aborted, 3_000);
      yield { type: "result", subtype: "success", result: "Scout: found it.", num_turns: 1, total_cost_usd: 0, is_error: false, usage: {} };
      return;
    }
    // The Quartermaster: sends Scout, and crashes while Scout is out.
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "tu_1", name: "mcp__camp__dispatch", input: { adventurer: "scout", brief: "look it up", size: "small" } }] } };
    void client.callTool({ name: "dispatch", arguments: { adventurer: "scout", brief: "look it up", size: "small" } }, undefined, { timeout: 60_000 }).catch(() => null);
    await until(() => questStarted);
    throw new Error("Claude Code process exited with code 1");
  }) as any);
  const r = await runExpedition("Look it up").catch((e: Error) => ({ status: "error", e }));
  assert.equal(r.status, "error");
  assert.ok(questStarted, "the quest set out");
  assert.ok(await until(() => events.some((e) => e.type === "return" && e.who === "Scout")), "the quest came back");
  assert.ok(questStopped, "the quest was told to stop when the run that sent it crashed");
  assert.equal(events.find((e) => e.type === "return" && e.who === "Scout").status, "stopped");
});
