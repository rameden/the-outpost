// The run loop where a transcript changes hands (agent.service.ts): a pinned provider's tool-call
// ids as they're kept, and, on a Claude subscription, an Auto run that leaves another provider for
// a Claude model part-way. Stand-ins play the provider, the Messages API and Claude Code.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("agent-routes");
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
await p.connectProvider("groq", "good-key-123456");
setRetryWaitsForTests([]);
after(async () => { rl.close(); await claude.close(); provider.closeAllConnections(); provider.close(); });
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
