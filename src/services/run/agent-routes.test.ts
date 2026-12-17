// The run loop where a transcript changes hands (agent.service.ts): a pinned provider's tool-call
// ids as they're kept, and, on a Claude subscription, an Auto run that leaves another provider for
// a Claude model part-way. Stand-ins play the provider, the Messages API and Claude Code.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("agent-routes");
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;
const claude = await startFakeApi(() => ({ text: "the API answered" }));
process.env.ANTHROPIC_BASE_URL = claude.url;

// The provider: an OpenAI-compatible stream of words and tool calls, or one that breaks part-way
// with an error, the way OpenRouter sends one.
type Said = { text?: string; calls?: { name: string; args: string; id: string }[]; broke?: { code: number; message: string } };
let say: (body: any) => Said = () => ({ text: "ok" });
const seen: any[] = [];
const provider = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "llama-fast", name: "Llama Fast" }] })); }
    const body = JSON.parse(raw);
    seen.push(body);
    const r = say(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (j: object) => res.write(`data: ${JSON.stringify(j)}\n\n`);
    if (r.text) send({ choices: [{ delta: { content: r.text } }] });
    (r.calls ?? []).forEach((c, index) => send({ choices: [{ delta: { tool_calls: [{ index, id: c.id, type: "function", function: { name: c.name, arguments: c.args } }] } }] }));
    if (r.broke) { send({ error: r.broke, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] }); return res.end(); }
    send({ choices: [{ delta: {}, finish_reason: r.calls?.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 300, completion_tokens: 40 } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(provider);
delete process.env.GROQ_API_KEY;

const p = await import("../../providers/providers.provider.ts");
const { runAgent } = await import("./agent.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { onEvent } = await import("./events.service.ts");
const { setRetryWaitsForTests } = await import("./retry.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const { useQueryForTests } = await import("../../providers/claude-code.provider.ts");
const autoroute = await import("../routing/autoroute.service.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
await p.connectProvider("groq", "good-key-123456");
setRetryWaitsForTests([]);
after(async () => { useQueryForTests(null); rl.close(); await claude.close(); provider.closeAllConnections(); provider.close(); });
const events: any[] = [];
onEvent((e) => events.push(e));
const ran: string[] = [];
beforeEach(() => { seen.length = 0; events.length = 0; ran.length = 0; claude.seen.length = 0; say = () => ({ text: "ok" }); });

const list = { def: { name: "list_dir", description: "list", input_schema: { type: "object" as const, properties: { path: { type: "string" } } } }, run: async ({ path }: any) => { ran.push(path); return `a.md in ${path}`; } };
const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [list], skillDirs: [] };
const callIds = (messages: any[]) => messages.flatMap((m) => (Array.isArray(m.content) ? m.content.flatMap((b: any) => (b.type === "tool_use" ? [`use:${b.id}`] : b.type === "tool_result" ? [`result:${b.tool_use_id}`] : [])) : []));

// ---------- Tool-call ids ----------
test("a pinned provider's ids that another provider wouldn't take, or that repeat, are kept in a form every one takes", async () => {
  // Three turns of one call each: an id with a dot and a colon in it, the same again, then a plain one.
  const sent = ["functions.list_dir:0", "functions.list_dir:0", "call_2"];
  let n = 0;
  say = () => (n < sent.length ? { calls: [{ name: "list_dir", args: `{"path":"d${n}"}`, id: sent[n++]! }] } : { text: "Three folders." });
  const carried: any = {};
  const first = await withExpedition({ id: "ids-1", thread: "ids", model: "groq:llama-fast" }, () => runAgent(spec as any, "List the folders", { plain: true, carried }));
  assert.equal(first.status, "done");
  assert.deepEqual(ran, ["d0", "d1", "d2"]);
  const kept = callIds(carried.messages);
  const uses = kept.filter((k) => k.startsWith("use:")).map((k) => k.slice(4));
  assert.equal(new Set(uses).size, 3, "each call has an id of its own");
  for (const id of uses) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(uses[2], "call_2", "an id that will do is the provider's own");
  assert.deepEqual(kept, uses.flatMap((id) => [`use:${id}`, `result:${id}`]), "and each result answers its call");
  // The provider itself was sent them back the same way: every result names a call made before it.
  const last = seen.at(-1)!.messages;
  assert.deepEqual(last.filter((m: any) => m.role === "tool").map((m: any) => m.tool_call_id), uses);
  assert.deepEqual(last.flatMap((m: any) => (m.tool_calls ?? []).map((c: any) => c.id)), uses);

  // Sent back to the work on Claude, with no Auto: Claude gets ids it takes.
  const back = await withExpedition({ id: "ids-2", thread: "ids", model: "claude-sonnet-5-5" }, () => runAgent(spec as any, "And how many is that?", { plain: true, carried }));
  assert.equal(back.status, "done");
  assert.deepEqual(callIds(claude.seen.at(-1)!.body.messages), kept);
});

test("work a provider did before its ids were fitted, sent back to Claude, is put right on the way in", async () => {
  // A carried transcript as an earlier build left it: the provider's ids raw, one of them twice.
  const carried: any = { messages: [
    { role: "user", content: "List the folders" },
    { role: "assistant", content: [{ type: "tool_use", id: "functions.list_dir:0", name: "list_dir", input: { path: "a" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "functions.list_dir:0", content: "a.md" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_auto_1_0", name: "list_dir", input: { path: "b" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_auto_1_0", content: "b.md" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_auto_1_0", name: "list_dir", input: { path: "c" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_auto_1_0", content: "c.md" }] },
    { role: "assistant", content: [{ type: "text", text: "Three folders." }] },
  ] };
  const back = await withExpedition({ id: "ids-3", thread: "ids-old", model: "claude-sonnet-5-5" }, () => runAgent(spec as any, "And how many is that?", { plain: true, carried }));
  assert.equal(back.status, "done");
  const got = callIds(claude.seen.at(-1)!.body.messages);
  const uses = got.filter((k) => k.startsWith("use:")).map((k) => k.slice(4));
  assert.equal(new Set(uses).size, 3);
  for (const id of uses) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.deepEqual(got, uses.flatMap((id) => [`use:${id}`, `result:${id}`]));
});

// ---------- On a Claude subscription, Auto leaves another provider for a Claude model part-way ----------
// Claude Code: told the task, it lists one more folder over MCP and reports. What it was told is kept.
const toldClaudeCode: string[] = [];
const ccUsage = { input_tokens: 500, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
function claudeCodeCarriesOn() {
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const first of prompt) { const c = first.message.content; toldClaudeCode.push(typeof c === "string" ? c : c.map((b: any) => b.text ?? `[${b.type}]`).join("")); break; }
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_1", model: options.model, stop_reason: "tool_use", usage: ccUsage,
      content: [{ type: "tool_use", id: "tu_1", name: "mcp__camp__list_dir", input: { path: "from-claude-code" } }] } };
    const res: any = await client.callTool({ name: "list_dir", arguments: { path: "from-claude-code" } });
    yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: res.content.map((x: any) => x.text).join("") }] } };
    await client.close();
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_2", model: options.model, stop_reason: "end_turn", usage: ccUsage, content: [{ type: "text", text: "Claude Code finished it." }] } };
    yield { type: "result", subtype: "success", result: "Claude Code finished it.", num_turns: 2, total_cost_usd: 0.02, is_error: false, usage: { ...ccUsage, input_tokens: 1000, output_tokens: 60 } };
  }) as any);
}
// Auto's estimates favour the provider, so a run starts there; every Claude route is the weaker choice.
const strong = { attemptSuccess: 0.99, attemptUsd: 0.0001, attemptSeconds: 2 };
const weak = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200, fallbackProbability: 0.7, recoverySuccess: 0.2, recoveryUsd: 0.5 };
const providerFirst = () => autoroute.setRoutingForTests({ estimates: new Proxy({}, { get: (_t, id) => (id === "groq:llama-fast@default" ? strong : weak) }) as any });
const refused = { broke: { code: 403, message: "Your input was flagged" } };
async function onSubscription<T>(fn: () => Promise<T>, o: { key?: false } = {}): Promise<T> {
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.CAMP_RUNTIME = "claude-code";
  if (o.key === false) delete process.env.ANTHROPIC_API_KEY;
  toldClaudeCode.length = 0;
  providerFirst();
  claudeCodeCarriesOn();
  try { return await fn(); }
  finally { process.env.CAMP_RUNTIME = "api"; if (key) process.env.ANTHROPIC_API_KEY = key; autoroute.setRoutingForTests(null); useQueryForTests(null); }
}
const toApi = () => claude.seen.filter((s: any) => s.body?.messages);
const steps = (r: any) => r.route.steps.map((s: any) => `${s.model.replace(/^claude-.*/, "claude")}:${s.trigger}`);

test("subscription + Auto: a provider that refuses the first request hands the task to Claude Code, never the API", async () => {
  await onSubscription(async () => {
    say = () => ({ text: "Sure", ...refused });
    const r = await withExpedition({ id: "sub-1", thread: "sub-1", model: "auto:balanced" }, () => runAgent(spec as any, "List the folders", { plain: true }));
    assert.deepEqual(steps(r), ["groq:llama-fast:new_task", "claude:provider_unavailable"]);
    assert.equal(toApi().length, 0, "nothing was sent to the Anthropic API");
    assert.equal(r.status, "done");
    assert.equal(r.runtime, "claude-code");
    assert.equal(r.text, "Claude Code finished it.");
    // Nothing had been done yet, so it's given the task as a run that starts there is.
    assert.deepEqual(toldClaudeCode, ["List the folders"]);
    assert.deepEqual(ran, ["from-claude-code"]);
    assert.equal(r.turns, 2);
  });
});

test("subscription + Auto, with no API key at all: the same switch still ends on Claude Code", async () => {
  await onSubscription(async () => {
    say = () => ({ text: "Sure", ...refused });
    const r = await withExpedition({ id: "sub-2", thread: "sub-2", model: "auto:balanced" }, () => runAgent(spec as any, "List the folders", { plain: true }));
    assert.equal(r.status, "done");
    assert.equal(r.runtime, "claude-code");
    assert.equal(toApi().length, 0);
  }, { key: false });
});

test("subscription + Auto: a provider that gives out part-way hands the rest to Claude Code, told what was done", async () => {
  await onSubscription(async () => {
    // Two turns on the provider, each a call; its third request is refused.
    let n = 0;
    say = () => (++n <= 2 ? { text: `Looking in d${n}.`, calls: [{ name: "list_dir", args: `{"path":"d${n}"}`, id: `call_${n}` }] } : { text: "Sure", ...refused });
    const carried: any = {};
    const r = await withExpedition({ id: "sub-3", thread: "sub-3", model: "auto:balanced" }, () => runAgent(spec as any, "List the folders", { plain: true, carried }));
    assert.deepEqual(steps(r), ["groq:llama-fast:new_task", "claude:provider_unavailable"]);
    assert.equal(toApi().length, 0, "nothing was sent to the Anthropic API");
    assert.equal(r.status, "done");
    assert.equal(r.runtime, "claude-code");
    assert.equal(r.text, "Claude Code finished it.");
    // What it's told: the work so far in words, then the task as it was given.
    assert.equal(toldClaudeCode.length, 1);
    assert.match(toldClaudeCode[0]!, /^\[Outpost note: this task was under way on another model[^\]]*taking it over from here[^\]]*\]\n\nUser: List the folders\nYou: Looking in d1\.\nYou called list_dir: \{"path":"d1"\}\nResult: a\.md in d1\nYou: Looking in d2\.\nYou called list_dir: \{"path":"d2"\}\nResult: a\.md in d2\n\n\[End of what was done so far\. The task as it was given follows\.\]\n\nList the folders$/);
    assert.deepEqual(ran, ["d1", "d2", "from-claude-code"], "what the provider did isn't done again");
    // One run: its turns, tokens and cost are both parts'.
    assert.equal(r.turns, 4);
    assert.equal(r.usage.input, 300 * 2 + 1000);
    assert.equal(r.usage.output, 40 * 2 + 60);
    assert.ok(r.costUsd! >= 0.02, "Claude Code's part is in the cost");
    // And one transcript: the provider's turns, then Claude Code's.
    assert.deepEqual(callIds(carried.messages), ["use:call_1", "result:call_1", "use:call_2", "result:call_2", "use:tu_1", "result:tu_1"]);
    assert.ok(events.some((e) => e.type === "notice" && /Claude Code/.test(e.text) && /from here/.test(e.text)), "the feed says who has the task now");
  });
});

test("subscription + Auto: the learning review of a run Claude Code took over is Claude Code's too, with the provider's steps counted", async () => {
  const { setLearning } = await import("../outposts/settings.service.ts");
  const { reviewsSettled } = await import("../memory/learning.service.ts");
  // Two tool calls make a run worth a review. The provider's part has two (so a review of it alone
  // would be due, and would be a request to the API); Claude Code's part has one (so its review is due only with the provider's counted).
  setLearning({ review: true, every: 2 });
  try {
    await onSubscription(async () => {
      let n = 0;
      say = () => (++n <= 2 ? { calls: [{ name: "list_dir", args: `{"path":"d${n}"}`, id: `call_${n}` }] } : { text: "Sure", ...refused });
      const r = await withExpedition({ id: "sub-4", thread: "sub-4", model: "auto:balanced" }, () => runAgent(spec as any, "List the folders"));
      assert.equal(r.status, "done");
      await reviewsSettled();
      assert.equal(toApi().length, 0, "no review of it was sent to the Anthropic API");
      assert.equal(toldClaudeCode.length, 2, "one review, on Claude Code");
      assert.match(toldClaudeCode[1]!, /list_dir[\s\S]*d1[\s\S]*d2[\s\S]*from-claude-code/, "of the whole run");
    });
  } finally { setLearning({ review: false, every: 10 }); }
});

test("on the API runtime the same switch goes to the API, as it did", async () => {
  providerFirst();
  try {
    say = () => ({ text: "Sure", ...refused });
    const r = await withExpedition({ id: "api-1", thread: "api-1", model: "auto:balanced" }, () => runAgent(spec as any, "List the folders", { plain: true }));
    assert.equal(r.status, "done");
    assert.equal(r.text, "the API answered");
    assert.equal(toApi().length, 1);
    assert.equal(r.runtime, undefined);
  } finally { autoroute.setRoutingForTests(null); }
});
