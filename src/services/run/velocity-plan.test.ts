// Velocity's turn on the Claude plan, against a stand-in Claude Code (a fake `query`, as in
// claude-code-asks.test.ts, that connects to the camp's in-process tools and calls one): how the
// call is sent (thinking off, the tool forced, your own memory left out), a Claude Code kept ready
// while Velocity is on and gone when it's off, a second ask when the first is slow with the call
// carried out once, and the plan's usage limit: said at once, nothing carried out, the next ask
// refused with no model, and the API used instead once the outpost has a key.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";

enterSandbox("velocity-plan");
process.env.CAMP_RUNTIME = "claude-code";
delete process.env.ANTHROPIC_API_KEY;
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;

const { useQueryForTests } = await import("../../providers/claude-code.provider.ts");
const v = await import("./velocity.service.ts");
const { askOnThePage } = await import("./ask.service.ts");
const { stopWork } = await import("./queue.service.ts");
const { allQuests } = await import("../../stores/questlog.store.ts");
const { keepVelocity } = await import("../../stores/velocity.store.ts");
const { planUsedUpUntil, resetLimitsForTests } = await import("../../stores/limits.store.ts");
const { VELOCITY_PHRASES } = await import("../../shared/velocity.fixtures.ts");
const { rl } = await import("./terminal.service.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
after(() => { v.coolVelocity(); useQueryForTests(null); stopWork(); rl.close(); });
askOnThePage();
const said = (n: number) => VELOCITY_PHRASES.find((p) => p.n === n)!.said;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => unknown) => { for (let i = 0; i < 200 && !what(); i++) await sleep(10); assert.ok(what()); };

// ---------- The stand-in Claude Code ----------
// Each session it's started for: what it was started with, what it was asked, and what it did.
// how: "call" (a reply that calls the tool the words point to), "limit" (Claude Code's rate-limit
// event says the plan is used up, then it would call anyway), "cli-limit" (no event: its own error
// message and an error result, as at a limit it doesn't report), "silent" (no reply until ended).
type How = "call" | "limit" | "cli-limit" | "silent";
type Session = { options: any; task: string; how: How; firstByteMs: number; called?: string; ended: boolean };
const sessions: Session[] = [];
let plan: { how: How; firstByteMs: number }[] = [];
const next = () => plan.shift() ?? { how: "call" as How, firstByteMs: 0 };
const toolFor = (task: string): [string, unknown] => {
  const words = /<said>([\s\S]*)<\/said>/.exec(task)?.[1] ?? "";
  if (/dashboard/i.test(words)) return ["app_say", { line: "There's no dashboard in Outpost." }];
  if (/review the open pull request/i.test(words)) return ["app_ask_crew", { action: "send", words: "review the open pull request" }];
  return ["app_say", { line: "Nothing is waiting on you." }];
};
useQueryForTests((async function* ({ prompt, options }: any) {
  const it = prompt[Symbol.asyncIterator]();
  const first = (await it.next()).value;
  const s: Session = { options, task: String(first.message.content), ...next(), ended: false };
  sessions.push(s);
  const closed = new Promise<void>((ok) => { void it.next().then(() => { s.ended = true; ok(); }); });
  try {
    if (s.how === "silent") { await closed; return; }
    if (s.firstByteMs) await Promise.race([sleep(s.firstByteMs), closed]);
    if (s.ended) return;
    if (s.how === "limit") {
      yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: "five_hour", isUsingOverage: false } };
    }
    if (s.how === "cli-limit") {
      yield { type: "assistant", parent_tool_use_id: null, error: "rate_limit", message: { id: "m-limit", content: [{ type: "text", text: "You've hit your limit · resets 3pm" }] } };
      yield { type: "result", subtype: "success", is_error: true, result: "You've hit your limit · resets 3pm", num_turns: 1, total_cost_usd: 0, usage: {} };
      return;
    }
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start" } };
    const [name, input] = toolFor(s.task);
    yield { type: "assistant", parent_tool_use_id: null, message: { id: `m-${sessions.length}`, content: [{ type: "tool_use", id: "tu_1", name: `mcp__camp__${name}`, input }], usage: { input_tokens: 12, output_tokens: 20, cache_read_input_tokens: 4300, cache_creation_input_tokens: 0 } } };
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    const out: any = await client.callTool({ name, arguments: input as any });
    s.called = `${name}: ${out.content?.[0]?.text}`;
    yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: out.content }] } };
    await closed; // with one turn it would end here; the turn ends it first
  } finally { s.ended = true; }
}) as any);

const asked = (text: string) => v.askVelocity({ text, view: { name: "conversation" }, panes: {}, heard: false });
beforeEach(async () => {
  sessions.length = 0; plan = [];
  resetLimitsForTests();
  keepVelocity({ readBack: true });
  await v.setVelocity({ on: true });
  await until(() => v.velocitySpares().every((s) => s.ready())); // the spares are up
});

test("on the plan: one call, with thinking off and the tool forced, from a Claude Code started before the ask", async () => {
  assert.equal(v.velocityRuntime().runtime, "claude-code");
  assert.equal(v.velocitySpares().length, 2, "two kept ready while it's on");
  await until(() => v.velocitySpares().every((s) => s.ready()));
  const r = await asked(said(30));
  assert.equal(r.status, "said");
  assert.equal(r.line, "There's no dashboard in Outpost.");
  assert.equal(r.runtime, "claude-code");
  assert.equal(sessions.length, 1, "one session for one ask");
  const { options, task } = sessions[0];
  assert.equal(options.maxTurns, 1);
  assert.deepEqual(options.tools, [], "none of Claude Code's own tools");
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.persistSession, false);
  const env = options.env;
  assert.deepEqual(JSON.parse(env.CLAUDE_CODE_EXTRA_BODY), { thinking: { type: "disabled" }, tool_choice: { type: "any", disable_parallel_tool_use: true } });
  assert.equal(env.CLAUDE_CODE_DISABLE_THINKING, "1");
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1", "your own Claude Code memory isn't sent");
  assert.equal(env.ENABLE_TOOL_SEARCH, "false");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  // The system prompt is the steady part, so it could be started before the ask; the state comes with the words.
  assert.match(options.systemPrompt, /You are the Outrider/);
  assert.doesNotMatch(options.systemPrompt, /<app_now>\n\{/, "no app state in it");
  assert.match(task, /^<app_places>[\s\S]*<app_now>[\s\S]*<said>Open the dashboard<\/said>$/);
  // The turn is on the log, with what it used.
  const q = allQuests().filter((x) => x.kind === "velocity").at(-1)!;
  assert.equal(q.runtime, "claude-code");
  assert.equal(q.usage.cacheRead, 4300);
  await sleep(20);
  assert.equal(v.velocitySpares().length, 2, "and two are ready for the next ask");
});

test("on the plan, a model that always thinks isn't told not to, nor is a tool call forced on it", async () => {
  try {
    await v.setVelocity({ on: false });
    keepVelocity({ model: "claude-opus-5-6" });
    await v.setVelocity({ on: true });
    await until(() => v.velocitySpares().length > 0 && v.velocitySpares().every((s) => s.ready()));
    assert.equal((await asked(said(30))).status, "said");
    const { options } = sessions.at(-1)!;
    assert.equal(options.model, "claude-opus-5-6");
    assert.deepEqual(JSON.parse(options.env.CLAUDE_CODE_EXTRA_BODY), { tool_choice: { type: "auto", disable_parallel_tool_use: true } });
    assert.equal(options.env.CLAUDE_CODE_DISABLE_THINKING, undefined);
    assert.equal(options.effort, "low");
  } finally { await v.setVelocity({ on: false }); keepVelocity({ model: "" }); }
});

test("a read-back on the plan: the call is carried out in the turn, and nothing is sent before the yes", async () => {
  const r = await asked(said(25));
  assert.equal(r.status, "confirm");
  assert.equal(r.readBack?.words, "review the open pull request");
  await until(() => sessions[0].called); // (the call's answer reaches Claude Code after the turn is over)
  assert.match(sessions[0].called ?? "", /^app_ask_crew: /);
  const c = await v.confirmVelocity({ id: r.id, action: "cancel" });
  assert.equal(c.line, "Not sent.");
});

test("a slow first reply: the same ask goes to the second Claude Code, and the call is carried out once", async () => {
  plan = [{ how: "silent", firstByteMs: 0 }, { how: "call", firstByteMs: 0 }];
  const t0 = Date.now();
  const r = await asked(said(30));
  const took = Date.now() - t0;
  assert.equal(r.status, "said");
  assert.equal(r.line, "There's no dashboard in Outpost.");
  assert.equal(sessions.length, 2);
  assert.ok(took >= v.HEDGE_MS && took < v.HEDGE_MS + 1500, `answered after the second ask (${took} ms)`);
  await until(() => sessions.some((s) => s.called));
  await sleep(50);
  assert.equal(sessions.filter((s) => s.called).length, 1, "carried out once");
  assert.ok(sessions.every((s) => s.ended), "both sessions ended with the turn");
});

test("a reply that has begun isn't asked twice", async () => {
  plan = [{ how: "call", firstByteMs: 50 }];
  await asked(said(30));
  await sleep(v.HEDGE_MS + 100);
  assert.equal(sessions.length, 1);
});

test("the plan used up mid-ask: said at once, nothing carried out, the next ask refused with no model", async () => {
  plan = [{ how: "limit", firstByteMs: 0 }];
  const r = await asked(said(25));
  assert.equal(r.status, "failed");
  assert.match(r.line, /^Your Claude plan's 5-hour limit is used up\. It resets .+\. Until then Velocity runs the commands it knows by name, and nothing else\.$/);
  assert.deepEqual(r.actions, []);
  assert.equal(sessions[0].called, undefined, "the call that would have come is never carried out");
  assert.equal(sessions.length, 1, "no second ask at a limit");
  assert.ok(planUsedUpUntil());
  const seen = sessions.length;
  await assert.rejects(asked(said(30)), (e: any) => e.status === 409 && /5-hour limit is used up[\s\S]*commands it knows by name/.test(e.message));
  assert.equal(sessions.length, seen, "no Claude Code was asked");
});

test("Claude Code's own limit message with no event: still said as the plan's limit", async () => {
  plan = [{ how: "cli-limit", firstByteMs: 0 }];
  const r = await asked(said(30));
  assert.equal(r.status, "failed");
  assert.match(r.line, /usage limit is used up \(Claude Code said: You've hit your limit · resets 3pm\)\. Until then Velocity runs the commands it knows by name/);
});

test("at the limit with a key: the API takes the ask instead", async () => {
  plan = [{ how: "limit", firstByteMs: 0 }];
  await asked(said(30));
  assert.ok(planUsedUpUntil());
  const api = await startFakeApi(() => ({ tools: [{ name: "app_say", input: { line: "From the API." } }], usage: { input_tokens: 10, output_tokens: 5 } }));
  process.env.ANTHROPIC_BASE_URL = api.url;
  process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
  try {
    assert.equal(v.velocityRuntime().runtime, "api");
    const before = sessions.length;
    const r = await asked(said(30));
    assert.equal(r.runtime, "api");
    assert.equal(r.line, "From the API.");
    assert.equal(sessions.length, before, "Claude Code wasn't asked");
    v.warmVelocity();
    assert.equal(v.velocitySpares().length, 0, "and none is kept for it");
  } finally {
    delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_BASE_URL;
    await api.close();
  }
});

test("off, the Claude Codes kept for it end; on again, they're back; idle, they end", async () => {
  const kept = [...v.velocitySpares()];
  await v.setVelocity({ on: false });
  assert.equal(v.velocitySpares().length, 0);
  assert.ok(kept.every((s) => !s.ready()), "closed");
  await v.setVelocity({ on: true });
  assert.equal(v.velocitySpares().length, 2);
  v.coolVelocity(); // what the idle timer and the outpost closing call
  assert.equal(v.velocitySpares().length, 0);
  assert.equal(sessions.length, 0, "none of it asked the model anything");
});
