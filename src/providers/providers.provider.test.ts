// Other models (DeepSeek, Gemini, Groq, OpenAI, OpenRouter): connecting with a key, what's kept and what's shown,
// the request and reply translated both ways, a crew member running on one, the camp's small
// jobs sent to one, and confidential projects kept with Claude. A stand-in plays the provider.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";
import { startFakeApi } from "../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../tests/helpers/stand-in.ts";

enterSandbox("providers");
const claude = await startFakeApi(() => ({ text: "claude answered" }));
process.env.ANTHROPIC_BASE_URL = claude.url;

// The stand-in provider: lists models, and answers chat requests from a script, as a stream.
// think: reasoning sent ahead of the words, as DeepSeek does. usage: sent on the last chunk, as DeepSeek does.
// A call's signature comes on its first piece, as Gemini sends its thought signature.
// broke: an error sent part-way through the reply, after its words and calls, the way OpenRouter
// sends one (with finish_reason "error"); wrapped: in a list, as Google's own errors come; groq: as
// the reason Groq gives for stopping early (x_groq.error).
// For the Responses API (OpenAI's): sealed is the reasoning item's encrypted content (think, its
// summary); incomplete, why it stopped short; refusal, what it said instead; cut, a stream that ends
// before the reply says it's done.
type Said = { text?: string; think?: string; calls?: { name: string; args: string; id?: string; signature?: string }[]; finish?: string; status?: number; error?: string; code?: string; usage?: object;
  broke?: unknown; wrapped?: true; groq?: true; sealed?: string; incomplete?: string; refusal?: string; cut?: true };
let say: (body: any) => Said = () => ({ text: "ok" });
const seen: { path: string; auth: string; body: any }[] = [];
// A small job's request (no tools, "quick"), as small.provider.ts sends it.
const smallAsk = async (provider: string, model: string, maxTokens = 1500) =>
  (await import("./providers.provider.ts")).providerChat({ provider, model, system: "S", messages: [{ role: "user", content: "name this" }], maxTokens, quick: true });
let models: any = { data: [{ id: "llama-fast", name: "Llama Fast" }, { id: "text-embedding-1" }, { id: "whisper-large" }] };
const provider = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ path: req.url ?? "", auth: String(req.headers.authorization ?? ""), body });
    if (req.headers.authorization !== "Bearer good-key-123456") { res.writeHead(401, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "Invalid API Key" } })); }
    if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(models)); }
    const r = say(body);
    if (r.status) { res.writeHead(r.status, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: r.error ?? "nope", ...(r.code ? { code: r.code } : {}) } })); }
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (req.url === "/responses") return responses(r, res);
    const send = (j: object) => res.write(`data: ${JSON.stringify(j)}\n\n`);
    // Words and tool-call arguments arrive in pieces, as they do for real.
    if (r.think) res.write(": keep-alive\n\n"); // what DeepSeek sends while a request waits its turn
    for (const piece of (r.think ?? "").match(/.{1,11}/gs) ?? []) send({ choices: [{ delta: { content: null, reasoning_content: piece } }], usage: null });
    for (const piece of (r.text ?? "").match(/.{1,7}/gs) ?? []) send({ choices: [{ delta: { content: piece } }] });
    (r.calls ?? []).forEach((c, index) => {
      send({ choices: [{ delta: { tool_calls: [{ index, id: c.id ?? `call_${index}`, type: "function", function: { name: c.name, arguments: "" },
        ...(c.signature ? { extra_content: { google: { thought_signature: c.signature } } } : {}) }] } }] });
      for (const piece of c.args.match(/.{1,9}/gs) ?? []) send({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: piece } }] } }] });
    });
    if (r.broke !== undefined) {
      if (r.wrapped) res.write(`data: ${JSON.stringify([{ error: r.broke }])}\n\n`);
      else if (r.groq) send({ choices: [{ index: 0, delta: {} }], x_groq: { error: r.broke } });
      else send({ error: r.broke, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] });
      return res.end();
    }
    send({ choices: [{ delta: {}, finish_reason: r.finish ?? (r.calls?.length ? "tool_calls" : "stop") }], ...(r.usage ? { usage: r.usage } : {}) });
    if (!r.usage) send({ choices: [], usage: { prompt_tokens: 321, completion_tokens: 45 } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
// The Responses API's stream: each output item opened, filled in pieces and closed, then how it ended.
function responses(r: Said, res: http.ServerResponse) {
  const send = (j: { type: string; [k: string]: any }) => res.write(`event: ${j.type}\ndata: ${JSON.stringify(j)}\n\n`);
  const items: any[] = [];
  if (r.sealed) items.push({ type: "reasoning", id: "rs_1", summary: r.think ? [{ type: "summary_text", text: r.think }] : [], encrypted_content: r.sealed });
  if (r.text || r.refusal) items.push({ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [r.text ? { type: "output_text", text: r.text, annotations: [] } : { type: "refusal", refusal: r.refusal }] });
  (r.calls ?? []).forEach((c, i) => items.push({ type: "function_call", id: `fc_${i}`, call_id: c.id ?? `call_${i}`, name: c.name, arguments: c.args, status: "completed" }));
  send({ type: "response.created", response: { status: "in_progress" } });
  items.forEach((item, i) => {
    send({ type: "response.output_item.added", output_index: i, item: { ...item, ...(item.type === "message" ? { content: [] } : item.type === "function_call" ? { arguments: "" } : {}) } });
    if (item.type === "message" && r.text) for (const piece of r.text.match(/.{1,7}/gs) ?? []) send({ type: "response.output_text.delta", item_id: item.id, output_index: i, content_index: 0, delta: piece });
    if (item.type === "function_call") for (const piece of item.arguments.match(/.{1,9}/gs) ?? []) send({ type: "response.function_call_arguments.delta", item_id: item.id, output_index: i, delta: piece });
    if (!r.cut) send({ type: "response.output_item.done", output_index: i, item });
  });
  if (r.broke !== undefined) { send({ type: "error", ...(r.broke as object) }); return res.end(); }
  if (!r.cut) send({ type: r.incomplete ? "response.incomplete" : "response.completed", response: { status: r.incomplete ? "incomplete" : "completed",
    incomplete_details: r.incomplete ? { reason: r.incomplete } : null, usage: r.usage ?? { input_tokens: 321, input_tokens_details: { cached_tokens: 0 }, output_tokens: 45 } } });
  res.end();
}
const base = await listenLocally(provider);
for (const id of ["DEEPSEEK", "GEMINI", "GROQ", "OPENAI", "OPENROUTER"]) process.env[`PROVIDER_BASE_URL_${id}`] = base;
for (const k of ["DEEPSEEK_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];

const p = await import("./providers.provider.ts");
const stateOf = (id: string) => p.providersState().find((s) => s.id === id)!;
const { runDirect, runExpedition } = await import("../services/run/quartermaster.service.ts");
const { threadFor } = await import("../stores/threads.store.ts");
const { listModels } = await import("./models.provider.ts");
const { setAgentSettings, setSmallModel, smallModel } = await import("../services/outposts/settings.service.ts");
const { askSmall } = await import("./small.provider.ts");
const { resetHealthForTests } = await import("../services/routing/autoroute.service.ts");
const c = await import("../services/projects/conversations.service.ts");
const { readFileFor, rl } = await import("../tools/tools.tool.ts");
const { setAsker } = await import("../services/run/ask.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");
const { setRetryWaitsForTests } = await import("../services/run/retry.service.ts");
const { runAgent } = await import("../services/run/agent.service.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const autoroute = await import("../services/routing/autoroute.service.ts");
setRetryWaitsForTests([]); // a failure is a failure at once, except where a test is about asking again
after(async () => { rl.close(); await claude.close(); provider.closeAllConnections(); provider.close(); });
setAsker(async () => "y");
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { seen.length = 0; events.length = 0; claude.seen.length = 0; say = () => ({ text: "ok" }); });

test("Anthropic settings validate and privately store a key, with the environment as fallback", async (t) => {
  const environmentKey = process.env.ANTHROPIC_API_KEY;
  t.after(() => {
    if (environmentKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = environmentKey;
  });
  process.env.ANTHROPIC_API_KEY = "environment-key-123456";
  t.mock.method(globalThis, "fetch", async (request: unknown, init?: RequestInit) => {
    const accepted = new Headers(request instanceof Request ? request.headers : init?.headers).get("authorization") === "Bearer saved-key-123456";
    return new Response(JSON.stringify(accepted
      ? { data: [], has_more: false, first_id: null, last_id: null }
      : { type: "error", error: { type: "authentication_error", message: "invalid key" } }), { status: accepted ? 200 : 401 });
  });
  assert.equal(p.anthropicKeyState().from, "env");
  await assert.rejects(p.setAnthropicKey("short"), /doesn't look like an API key/);
  await assert.rejects(p.setAnthropicKey("bad-key-123456"), /Anthropic didn't accept/);
  assert.equal(p.anthropicKey(), "environment-key-123456");
  const state = await p.setAnthropicKey("  saved-key-123456  ");
  assert.deepEqual(state, { connected: true, saved: true, environment: true, from: "camp" });
  assert.equal(p.anthropicKey(), "saved-key-123456");
  assert.ok(!JSON.stringify(state).includes("key-123456"));
  assert.equal(statSync(p.PROVIDERS_PATH).mode & 0o777, 0o600);
  await assert.rejects(() => readFileFor("scout").run!({ path: p.PROVIDERS_PATH }) as Promise<unknown>);
  await assert.rejects(p.setAnthropicKey("bad-key-123456"), /Anthropic didn't accept/);
  assert.equal(p.anthropicKey(), "saved-key-123456", "a rejected replacement preserves the saved key");
  await p.setAnthropicKey(null);
  assert.equal(p.anthropicKey(), "environment-key-123456");
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(p.anthropicKeyState(), { connected: false, saved: false, environment: false, from: null });
});

test("agent and small-job requests use saved Anthropic keys and pick up replacements without restarting", async (t) => {
  const environmentKey = process.env.ANTHROPIC_API_KEY;
  const originalFetch = globalThis.fetch;
  const smallKeys: (string | null)[] = [];
  t.after(async () => {
    await p.setAnthropicKey(null);
    if (environmentKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = environmentKey;
  });
  delete process.env.ANTHROPIC_API_KEY;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname === "/v1/models") return new Response(JSON.stringify({ data: [], has_more: false, first_id: null, last_id: null }));
    if (new URL(request.url).pathname === "/v1/messages") {
      const body = await request.clone().json() as any;
      if (!body.stream) {
        smallKeys.push(request.headers.get("authorization"));
        return new Response(JSON.stringify({ id: "msg_small", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: "small answered" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { "content-type": "application/json" } });
      }
    }
    return originalFetch(input, init);
  });
  for (const key of ["saved-key-123456", "rotated-key-123456"]) {
    await p.setAnthropicKey(key);
    await runDirect("scout", "Reply briefly, without tools.");
    assert.equal(claude.seen.at(-1)?.headers.authorization, `Bearer ${key}`);
    assert.equal(await askSmall("Be brief.", "Hello."), "small answered");
    assert.equal(smallKeys.at(-1), `Bearer ${key}`);
  }
});

test("connecting: the provider checks the key, it's kept on disk for you alone, and the page is never shown it", async () => {
  assert.deepEqual(p.providersState().map((s) => [s.id, s.connected]), [["deepseek", false], ["gemini", false], ["groq", false], ["openai", false], ["openrouter", false]]);
  await assert.rejects(p.connectProvider("groq", "bad-key-000000"), /Groq didn't accept that key: Invalid API Key/);
  await assert.rejects(p.connectProvider("groq", "short"), /doesn't look like an API key/);
  await assert.rejects(p.connectProvider("groq", "has a space in it"), /doesn't look like an API key/);
  await assert.rejects(p.connectProvider("chatgpt", "good-key-123456"), /no such provider/);
  await assert.rejects(p.connectProvider("openrouter", "bad-key-000000"), /OpenRouter didn't accept that key/);
  assert.ok(!existsSync(p.PROVIDERS_PATH), "nothing is kept for a key that wasn't accepted");

  const state = await p.connectProvider("groq", "  good-key-123456 ");
  assert.deepEqual([state.connected, state.from, state.models, state.free], [true, "camp", 1, 0]); // the embedding and speech models aren't offered
  assert.equal(seen.at(-1)!.path, "/models");
  assert.equal(statSync(p.PROVIDERS_PATH).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(p.providersState()).includes("good-key"), "the key isn't in what the page gets");
  assert.match(stateOf("groq").privacy, /free tier/);
  // No crew member can read it.
  await assert.rejects(() => readFileFor("scout").run!({ path: "camp/providers.json" }) as Promise<unknown>);

  // Gemini names its models "models/…"; OpenRouter marks the free ones, which come first.
  models = { data: [{ id: "models/gemini-flash", display_name: "Gemini Flash" }, { id: "models/embedding-001" }] };
  await p.connectProvider("gemini", "good-key-123456");
  assert.deepEqual(await p.providerModels("gemini"), [{ id: "gemini-flash", name: "Gemini Flash" }]);
  models = { data: [{ id: "big/paid", name: "Paid", pricing: { prompt: "0.000003", completion: "0.000015" } }, { id: "meta/llama:free", name: "Llama (free)", pricing: { prompt: "0", completion: "0" } }] };
  seen.length = 0;
  await p.connectProvider("openrouter", "good-key-123456");
  assert.deepEqual(seen.map((s) => s.path), ["/key", "/models"], "its model list is public, so the key is checked where only a valid key is answered");
  assert.deepEqual((await p.providerModels("openrouter")).map((m) => [m.id, !!m.free]), [["meta/llama:free", true], ["big/paid", false]]);

  // In the camp's own list: after Claude's, named by provider; OpenRouter's paid ones are left off.
  const others = (await listModels()).models.filter((m) => m.provider);
  assert.deepEqual(others.map((m) => [m.id, m.provider, m.price ?? null, m.efforts.length]), [
    ["gemini:gemini-flash", "Gemini", null, 0], ["groq:llama-fast", "Groq", null, 0], ["openrouter:meta/llama:free", "OpenRouter", "free", 0]]);
  assert.deepEqual(p.otherModel("openrouter:meta/llama:free"), { provider: "openrouter", name: "OpenRouter", model: "meta/llama:free" });
  assert.equal(p.otherModel("claude-haiku-5-5"), null);

  assert.equal(p.disconnectProvider("gemini"), true);
  assert.equal(p.disconnectProvider("gemini"), false);
  assert.ok(!readFileSync(p.PROVIDERS_PATH, "utf8").includes("gemini"));
  assert.deepEqual(await p.providerModels("gemini"), []);
  // A key set where the camp starts is used, and can't be forgotten from the page.
  process.env.GEMINI_API_KEY = "good-key-123456";
  assert.deepEqual([stateOf("gemini").connected, stateOf("gemini").from], [true, "env"]);
  assert.equal(p.disconnectProvider("gemini"), false);
  delete process.env.GEMINI_API_KEY;
});

test("the camp's request and the provider's reply are translated both ways", async () => {
  const messages = [
    { role: "user" as const, content: "Read the notes" },
    { role: "assistant" as const, content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "Reading." }, { type: "tool_use", id: "tu_1", name: "read_file", input: { path: "notes.md" } }] },
    { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "tu_1", content: [{ type: "text", text: "# Notes" }] }, { type: "text", text: "(3 turns left)" }] },
    { role: "user" as const, content: [{ type: "text", text: "And this picture" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] },
  ];
  assert.deepEqual(p.toChatMessages("You are the Scout.", messages), [
    { role: "system", content: "You are the Scout." },
    { role: "user", content: "Read the notes" },
    { role: "assistant", content: "Reading.", tool_calls: [{ id: "tu_1", type: "function", function: { name: "read_file", arguments: '{"path":"notes.md"}' } }] },
    { role: "tool", tool_call_id: "tu_1", content: "# Notes" },
    { role: "user", content: "(3 turns left)" },
    { role: "user", content: [{ type: "text", text: "And this picture" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] },
  ]);
  // Claude's own web search has no schema of ours and no equivalent there: it's left out.
  assert.deepEqual(p.toChatTools([{ type: "web_search_20250305", name: "web_search" }, { name: "grep", description: "Search", input_schema: { type: "object", properties: {} } }]),
    [{ type: "function", function: { name: "grep", description: "Search", parameters: { type: "object", properties: {} } } }]);

  // A reply in pieces: the words as they come, a tool call's arguments put back together, the usage.
  say = () => ({ text: "Looking at the file now.", calls: [{ name: "read_file", args: '{"path":"docs/a long name.md"}', id: "c9" }, { name: "grep", args: '{"pattern":"x"}' }] });
  let streamed = "";
  const r = await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }], onDelta: (d) => (streamed += d) });
  assert.equal(streamed, "Looking at the file now.");
  assert.deepEqual(r, { stop_reason: "tool_use", usage: { input_tokens: 321, output_tokens: 45 }, content: [
    { type: "text", text: "Looking at the file now." },
    { type: "tool_use", id: "c9", name: "read_file", input: { path: "docs/a long name.md" } },
    { type: "tool_use", id: "call_1", name: "grep", input: { pattern: "x" } }] });
  const sent = seen.at(-1)!;
  assert.equal(sent.path, "/chat/completions");
  assert.deepEqual([sent.body.model, sent.body.stream, sent.body.tools.length, sent.body.messages[0].role], ["llama-fast", true, 1, "system"]);

  say = () => ({ text: "The end." });
  assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, "end_turn");
  assert.equal(seen.at(-1)!.body.tools, undefined, "no tools: none are sent");
  // Cut off: by length, or with a tool call whose arguments stop mid-way (which must not be run).
  say = () => ({ text: "Half a", finish: "length" });
  assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, "max_tokens");
  say = () => ({ calls: [{ name: "write_file", args: '{"path":"a.md","content":"half' }] });
  assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, "max_tokens");
  say = () => ({ text: "", finish: "content_filter" });
  assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, "refusal");
  // A way of finishing it doesn't know is passed on as it came, never as a finished answer (R7-a);
  // function_call is OpenAI's older name for tool_calls.
  for (const finish of ["SAFETY", "RECITATION", "end_of_something_new"]) {
    say = () => ({ text: "Partly", finish });
    assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, finish);
  }
  say = () => ({ calls: [{ name: "grep", args: '{"pattern":"x"}' }], finish: "function_call" });
  assert.equal((await p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] })).stop_reason, "tool_use");
  // What goes wrong is said plainly.
  say = () => ({ status: 429, error: "Rate limit reached for model" });
  await assert.rejects(p.providerChat({ provider: "groq", model: "m", system: "", messages: [{ role: "user", content: "x" }] }), /Groq says you've hit its rate limit: Rate limit reached for model Free tiers allow only so many requests a minute/);
  await assert.rejects(p.providerChat({ provider: "gemini", model: "m", system: "", messages: [{ role: "user", content: "x" }] }), /Gemini isn't connected\. Add its key under Settings → Models/);
});

test("a crew member set to another provider's model runs there: same tools, same loop, nothing sent to Claude", async () => {
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/policy.md", "Deploy freezes start on the 15th.\n");
  setAgentSettings("scout", { model: "groq:llama-fast" });
  say = (body) => (body.messages.some((m: any) => m.role === "tool")
    ? { text: "Freezes start on the **15th** (docs/policy.md)." }
    : { text: "Let me look.", calls: [{ name: "read_file", args: '{"path":"docs/policy.md"}' }] });
  const r = await runDirect("scout", "When do deploy freezes start?");
  assert.equal(r?.status, "done");
  assert.match(r!.text, /15th/);
  assert.equal(r!.model, "groq:llama-fast");
  assert.equal(claude.seen.length, 0, "Claude wasn't asked");
  const chats = seen.filter((s) => s.path === "/chat/completions");
  assert.equal(chats.length, 2);
  assert.match(chats[0].body.messages[0].content, /You are the Scout/);
  const names = chats[0].body.tools.map((t: any) => t.function.name);
  assert.ok(names.includes("read_file") && names.includes("recall") && names.includes("remember"));
  assert.ok(!names.includes("web_search") && !names.includes("web_fetch"), "Claude's web tools aren't offered there");
  // The second request carries the tool's result back.
  assert.deepEqual(chats[1].body.messages.at(-1), { role: "tool", tool_call_id: "call_0", content: chats[1].body.messages.at(-1).content });
  assert.match(chats[1].body.messages.at(-1).content, /Deploy freezes start on the 15th/);
  // The page sees it like any run: words as they come, the tool, the final text.
  assert.ok(events.some((e) => e.type === "text_delta" && e.who === "Scout"));
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "read_file"));
  assert.deepEqual([r!.usage.input, r!.usage.output], [642, 90]);

  // A project you've marked confidential isn't sent there: the run stops and says how to fix it.
  const secret = c.addProject({ name: "Work app" });
  c.updateProject(secret.id, { settings: { web: "careful" } });
  seen.length = 0;
  await assert.rejects(runDirect("scout", "Summarise the repo", "direct", [], undefined, "conf1", undefined, { project: secret.id, links: [] }),
    /Scout is set to run on Groq \(llama-fast\), but this project is marked confidential, so nothing from it is sent to another provider/);
  assert.equal(seen.length, 0, "nothing reached the provider");
  // Unless you've said that provider is approved for confidential work: then it runs there.
  assert.equal(p.maySend("groq", "careful"), false);
  assert.equal(p.maySend("groq", undefined), true, "a project that isn't confidential never needed it");
  assert.equal(p.approveProvider("groq", true), true);
  assert.equal(p.approveProvider("chatgpt", true), false);
  assert.deepEqual(p.providersState().map((s) => [s.id, s.approved]), [["deepseek", false], ["gemini", false], ["groq", true], ["openai", false], ["openrouter", false]]);
  assert.deepEqual([p.maySend("groq", "careful"), p.maySend("groq", "off"), p.maySend("openrouter", "careful")], [true, true, false], "the approval is that provider's alone");
  say = () => ({ text: "A summary of the work app." });
  const ok = await runDirect("scout", "Summarise the repo", "direct", [], undefined, "conf2", undefined, { project: secret.id, links: [] });
  assert.equal(ok?.status, "done");
  assert.equal(seen.filter((s) => s.path === "/chat/completions").length, 1);
  p.approveProvider("groq", false);
  await assert.rejects(runDirect("scout", "Again", "direct", [], undefined, "conf3", undefined, { project: secret.id, links: [] }), /If Groq is approved for this work, say so under Settings → Models/);
  // A provider that fails mid-run is a failed run with its reason, not a crash.
  say = () => ({ status: 500, error: "upstream exploded" });
  await assert.rejects(runDirect("scout", "Anything"), /Groq answered 500: upstream exploded/);
  setAgentSettings("scout", { model: null });
});

test("a reply that ends for a reason the camp doesn't know fails the run, saying so, and its tool calls never run (R7-a)", async () => {
  setAgentSettings("scout", { model: "groq:llama-fast" });
  say = () => ({ text: "I'll write it.", calls: [{ name: "write_file", args: '{"path":"x.md","content":"x"}' }], finish: "SAFETY" });
  await assert.rejects(runDirect("scout", "Write x.md"), /stopped for a reason this run doesn't handle \("SAFETY"\)/);
  assert.equal(existsSync("x.md"), false, "the call in that reply wasn't run");
  assert.equal(seen.filter((s) => s.path === "/chat/completions").length, 1, "not asked again: it isn't a passing failure");
  setAgentSettings("scout", { model: null });
});

test("a model you picked on another provider is asked again when it's rate limited or falls over, a few times and no more", async () => {
  setAgentSettings("scout", { model: "groq:llama-fast" });
  setRetryWaitsForTests([5, 5]);
  try {
    // Twice it can't answer, then it does: the run carries on as if nothing happened.
    let asked = 0;
    say = () => (++asked <= 2 ? { status: asked === 1 ? 429 : 503, error: "busy" } : { text: "Third time lucky." });
    const r = await runDirect("scout", "Say something");
    assert.equal(r?.status, "done");
    assert.match(r!.text, /Third time lucky/);
    assert.equal(asked, 3);
    assert.ok(events.some((e) => e.type === "notice" && /Asking again in/.test(e.text)), "and the feed says it's waiting");
    assert.equal(claude.seen.filter((s) => s.who === "Scout").length, 0, "still nothing sent to Claude");
    // It never recovers: the tries run out and the run fails with the provider's reason.
    asked = 0;
    say = () => (asked++, { status: 503, error: "still down" });
    await assert.rejects(runDirect("scout", "Again"), /Groq answered 503: still down[\s\S]*Pick Auto/);
    assert.equal(asked, 3, "the first try and two more");
    // A refusal that won't clear by itself (a bad request) isn't asked twice.
    asked = 0;
    say = () => (asked++, { status: 400, error: "no such model" });
    await assert.rejects(runDirect("scout", "Again"), /no such model/);
    assert.equal(asked, 1);
  } finally {
    setRetryWaitsForTests([]);
    setAgentSettings("scout", { model: null });
  }
});

// ---------- An error part-way through the stream ----------
const tools = [{ name: "bash", description: "run", input_schema: { type: "object" } }];
const ask = () => p.providerChat({ provider: "groq", model: "llama-fast", system: "s", messages: [{ role: "user", content: "go" }], tools }).catch((e) => e);

test("an error sent part-way through the stream: what's said tells a passing failure from a refusal, and nothing of the reply is used", async () => {
  // What each provider sends once its reply has started (status 200 already sent).
  const cases: [string, Said, boolean, RegExp][] = [
    ["OpenRouter, its model's host dropped out", { text: "Half a sen", broke: { code: 502, message: "Provider disconnected unexpectedly" } }, true, /Groq broke off its reply part-way: Provider disconnected unexpectedly/],
    ["OpenRouter, a string code", { broke: { code: "server_error", message: "Upstream overloaded" } }, true, /broke off its reply part-way: Upstream overloaded/],
    ["OpenAI's server_error", { text: "Partly", broke: { message: "The server had an error while processing your request.", type: "server_error", code: null } }, true, /The server had an error/],
    ["Gemini, overloaded, in a list", { broke: { code: 503, message: "The model is overloaded. Please try again later.", status: "UNAVAILABLE" }, wrapped: true }, true, /overloaded/],
    ["Gemini, its rate limit", { broke: { code: 429, message: "Resource has been exhausted", status: "RESOURCE_EXHAUSTED" }, wrapped: true }, true, /part-way \(rate limited\): Resource has been exhausted/],
    ["one it didn't label", { broke: "Internal error" }, true, /broke off its reply part-way: Internal error/],
    ["OpenRouter's moderation flag", { text: "Sure", broke: { code: 403, message: "Your input was flagged" } }, false, /Groq stopped its reply part-way and won't take it as it is: Your input was flagged/],
    ["OpenRouter, overloaded, by its error_type", { broke: { code: 503, message: "Provider returned error", metadata: { error_type: "provider_overloaded" } } }, true, /broke off its reply part-way: Provider returned error/],
    ["Groq, the reason it stopped early", { text: "Let me", broke: "upstream capacity exceeded", groq: true }, true, /Groq broke off its reply part-way: upstream capacity exceeded/],
    ["Groq, a tool call it wrote wrong (a fresh try usually gets it right)", { broke: { message: "Failed to call a function.", type: "invalid_request_error", code: "tool_use_failed" } }, true, /Groq wrote a tool call it couldn't parse: Failed to call a function/],
    ["OpenRouter, too long for the model", { broke: { code: 400, message: "This endpoint's maximum context length is 8192 tokens", metadata: { error_type: "context_length_exceeded" } } }, false, /won't take it as it is: This endpoint's maximum context length/],
    ["a content filter, said in words only", { broke: { message: "Output blocked by content filtering policy" } }, false, /won't take it as it is/],
  ];
  for (const [what, said, passing, message] of cases) {
    say = () => ({ ...said, calls: [{ name: "bash", args: '{"command":"rm -rf build"}' }] });
    const err = await ask();
    assert.ok(err instanceof p.ProviderError, what);
    assert.equal(err.passing, passing, what);
    assert.match(err.message, message, what);
  }
  // A status it sent as a number is kept, so a rate limit's wait can be told apart from an outage's.
  say = () => ({ broke: { code: 503, message: "busy" } });
  assert.equal((await ask()).status, 503);
  // OpenRouter's way of ending a broken reply, even with no error chunk before it: not a finished reply.
  say = () => ({ text: "All done, I think", finish: "error" });
  const err = await ask();
  assert.ok(err instanceof p.ProviderError && err.passing);
  assert.match(err.message, /broke off its reply part-way/);
});

test("a pinned model whose reply breaks off part-way is asked again, the broken turn never kept or run; a refusal isn't; the tries run out", async () => {
  setAgentSettings("scout", { model: "groq:llama-fast" });
  setRetryWaitsForTests([5, 5]);
  try {
    // Words and a tool call have streamed when the error comes: the turn is asked again from where it was.
    let asked = 0;
    say = () => (++asked === 1
      ? { text: "Reading the policy fi", calls: [{ name: "read_file", args: '{"path":"docs/policy.md"}' }], broke: { code: 502, message: "Provider disconnected unexpectedly" } }
      : { text: "Freezes start on the 15th." });
    const r = await runDirect("scout", "When do deploy freezes start?");
    assert.equal(r?.status, "done");
    assert.equal(r!.text, "Freezes start on the 15th.");
    assert.equal(asked, 2);
    const chats = seen.filter((s) => s.path === "/chat/completions");
    assert.deepEqual(chats[1].body.messages, chats[0].body.messages, "the second ask is the first again: nothing of the broken reply was kept");
    assert.ok(!events.some((e) => e.type === "tool"), "the broken reply's tool call never ran");
    assert.ok(events.some((e) => e.type === "notice" && e.retry && /reply was cut off \(Groq broke off its reply part-way: Provider disconnected unexpectedly\)\. Asking again in/.test(e.text)), "the notice says it's a retry, so the page drops the words that had streamed");
    assert.deepEqual(events.filter((e) => e.type === "text").map((e) => e.text), ["Freezes start on the 15th."], "only the reply that finished is said");

    // It keeps breaking off: the first try and two more, then the run fails, saying why and that Auto could carry on.
    asked = 0;
    say = () => (asked++, { text: "Hm", broke: { code: "server_error", message: "Upstream overloaded" } });
    await assert.rejects(runDirect("scout", "Again"), /Groq broke off its reply part-way: Upstream overloaded[\s\S]*Pick Auto/);
    assert.equal(asked, 3);

    // A refusal sent part-way isn't asked again.
    asked = 0;
    say = () => (asked++, { text: "Sure", broke: { code: 403, message: "Your input was flagged" } });
    await assert.rejects(runDirect("scout", "Again"), /Groq stopped its reply part-way and won't take it as it is: Your input was flagged/);
    assert.equal(asked, 1);
  } finally {
    setRetryWaitsForTests([]);
    setAgentSettings("scout", { model: null });
  }
});

test("under Auto, a reply that breaks off part-way is asked of the same model again, and its provider isn't set aside; a refusal moves on", async () => {
  // Auto's estimates favour Groq's model, so that's the route it takes.
  const strong = { attemptSuccess: 0.99, attemptUsd: 0.0001, attemptSeconds: 2 };
  const weak = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200, fallbackProbability: 0.7, recoverySuccess: 0.2, recoveryUsd: 0.5 };
  const estimates = new Proxy({}, { get: (_t, id) => (id === "groq:llama-fast@default" ? strong : weak) });
  autoroute.setRoutingForTests({ estimates: estimates as any });
  setRetryWaitsForTests([5, 5, 5]);
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools: [], skillDirs: [] };
  try {
    let asked = 0;
    say = () => (++asked === 1 ? { text: "Here is", broke: { code: 502, message: "Provider disconnected unexpectedly" } } : { text: "Here is the summary." });
    const r = await withExpedition({ id: "midauto1", thread: "midauto1", model: "auto:balanced" }, () => runAgent(spec as any, "Summarise the notes", { plain: true }));
    assert.equal(r.status, "done");
    assert.equal(r.model, "groq:llama-fast");
    assert.equal(asked, 2);
    assert.equal(r.route!.steps.length, 1, "no switch");
    assert.ok(events.some((e) => e.type === "notice" && /Asking groq:llama-fast again in/.test(e.text)));
    assert.equal(autoroute.snapshot([], { confidential: false }).health["provider:groq"], undefined, "Groq isn't set aside");
    assert.equal(claude.seen.filter((s) => s.body?.messages).length, 0);

    // A refusal part-way: that model won't take it as it is, so Auto moves on. It was about this request, so other tasks may still ask it.
    say = () => ({ text: "Sure", broke: { code: 403, message: "Your input was flagged" } });
    const r2 = await withExpedition({ id: "midauto2", thread: "midauto2", model: "auto:balanced" }, () => runAgent(spec as any, "Summarise the notes", { plain: true }));
    assert.equal(r2.status, "done");
    assert.notEqual(r2.model, "groq:llama-fast");
    assert.equal(r2.route!.steps.at(-1)!.trigger, "provider_unavailable");
    const { health } = autoroute.snapshot([], { confidential: false });
    assert.deepEqual([health["provider:groq"], health["model:groq:llama-fast"]], [undefined, undefined]);
  } finally {
    autoroute.setRoutingForTests(null);
    setRetryWaitsForTests([]);
  }
});

test("the camp's small jobs go to the model you chose, except for a confidential project's", async () => {
  assert.equal(smallModel(), null);
  setSmallModel("openrouter:meta/llama:free");
  say = () => ({ text: "Release notes plan" });
  assert.equal(await askSmall("You name conversations.", "The user asked: write the release notes"), "Release notes plan");
  const sent = seen.at(-1)!;
  assert.deepEqual([sent.path, sent.body.model, sent.body.messages.map((m: any) => m.role).join(","), sent.body.tools], ["/chat/completions", "meta/llama:free", "system,user", undefined]);
  assert.equal(claude.seen.length, 0);
  // A confidential project's text stays with Claude, whatever you chose.
  const secret = c.history().projects.find((x) => x.name === "Work app")!;
  seen.length = 0;
  await askSmall("You name conversations.", "The user asked about the work app", 40, { project: secret.id }).catch(() => "");
  assert.equal(seen.length, 0, "the provider wasn't sent it");
  assert.equal(claude.seen.length, 1, "Claude was asked instead");
  assert.equal(claude.seen[0].body.model, "claude-haiku-5-5");
  // Auto: each small job goes to the cheapest model that's up to it (the free one, here).
  setSmallModel("auto");
  seen.length = 0; claude.seen.length = 0;
  say = () => ({ text: "Auto named it" });
  assert.equal(await askSmall("You name conversations.", "The user asked: tidy the changelog"), "Auto named it");
  const asked = () => claude.seen.filter((r) => r.body?.messages); // (Auto also looks up which models there are)
  assert.deepEqual([seen.at(-1)!.body.model, asked().length], ["meta/llama:free", 0]);
  // A confidential project's still stays with Claude: its smallest model.
  seen.length = 0;
  await askSmall("You name conversations.", "The user asked about the work app", 40, { project: secret.id }).catch(() => "");
  resetHealthForTests(); // (the stand-in for Claude doesn't answer a small job, which sets its model aside)
  assert.deepEqual([seen.length, asked().at(-1)!.body.model], [0, "claude-haiku-5-5"]);
  // When the model it chose fails, the next best takes the job, and the one that failed is set aside for a while.
  claude.seen.length = 0;
  say = (body) => (body.model === "meta/llama:free" ? { status: 500, error: "down for the count" } : { text: "another provider answered" });
  const rescued = await askSmall("You name conversations.", "The user asked: tidy the changelog");
  assert.ok(seen.some((r) => r.body?.model === "meta/llama:free"), "the free one was tried first");
  assert.equal(rescued, "another provider answered");
  seen.length = 0;
  await askSmall("You name conversations.", "The user asked: tidy the changelog");
  assert.ok(!seen.some((r) => r.body?.model === "meta/llama:free"), "it isn't asked again while it's set aside");
  resetHealthForTests();
  setSmallModel("openrouter:meta/llama:free");
  seen.length = 0; claude.seen.length = 0;
  // Approved, that provider gets the confidential project's small jobs too. Forgetting its key takes the approval with it.
  p.approveProvider("openrouter", true);
  say = () => ({ text: "Work app title" });
  assert.equal(await askSmall("You name conversations.", "The user asked about the work app", 40, { project: secret.id }), "Work app title");
  assert.equal(p.disconnectProvider("openrouter"), true);
  assert.equal(stateOf("openrouter").approved, false);
  setSmallModel(null);
});

test("a conversation can name its own model: whoever you're talking to answers on it, replies keep it, and quests keep theirs", async () => {
  // A direct chat with the Scribe, on Groq for this conversation only.
  say = () => ({ text: "Hello from the stand-in." });
  const r = await runDirect("scribe", "Say hello", "direct", [], undefined, "pick1", undefined, { project: "general", links: [], model: "groq:llama-fast" });
  assert.equal(r?.model, "groq:llama-fast");
  assert.equal(seen.at(-1)!.body.model, "llama-fast");
  assert.equal(claude.seen.length, 0);
  // It's the conversation's: kept with its record, and what a reply starts from.
  assert.equal(threadFor("pick1")!.model, "groq:llama-fast");
  assert.equal(c.history().conversations.find((x) => x.id === "pick1")!.model, "groq:llama-fast");
  // The Scribe's own setting hasn't changed: another conversation with no pick is on Claude.
  seen.length = 0;
  const plain = await runDirect("scribe", "Say hello again", "direct", [], undefined, "pick2", undefined, { project: "general", links: [] });
  assert.notEqual(plain?.model, "groq:llama-fast");
  assert.equal(seen.length, 0);
  assert.equal(claude.seen.at(-1)!.who, "Scribe");
  assert.equal(threadFor("pick2")!.model, undefined);

  // With the Quartermaster: it plans and dispatches on the picked model; the Scout it sends stays on its own (Claude).
  seen.length = 0; claude.seen.length = 0;
  say = (body) => {
    const results = body.messages.filter((m: any) => m.role === "tool").length;
    return results === 0 ? { calls: [{ name: "submit_plan", args: '{"plan":"Ask the Scout."}' }] }
      : results === 1 ? { calls: [{ name: "dispatch", args: '{"adventurer":"scout","brief":"Look it up"}' }] }
      : { text: "The Scout is back. Done." };
  };
  const x = await runExpedition("Find something out", { id: "pick3", project: "general", links: [], model: "groq:llama-fast" });
  assert.equal(x.status, "done");
  assert.equal(x.model, "groq:llama-fast");
  assert.ok(seen.filter((s) => s.path === "/chat/completions").every((s) => /You are the Quartermaster/.test(s.body.messages[0].content)), "only the Quartermaster went to the provider");
  assert.deepEqual(claude.seen.map((s) => s.who), ["Scout"], "the quest ran on the Scout's own model");
});

test("the models guide: every model the camp can reach, by cost, speed and what it's good for, saying what's known and what's a rule of thumb", async () => {
  const { rateModel, modelGuide, writeModelGuide, GUIDE_PATH } = await import("../services/routing/modelguide.service.ts");
  // Claude: real prices, from the camp's own table.
  const haiku = rateModel({ id: "claude-haiku-5-5", name: "Claude Haiku 5.5" });
  assert.deepEqual([haiku.cost, haiku.speed, haiku.rated], ["$ ($0.1 in / $0.5 out per million tokens; $0.5 / $2.5 for a prompt over 100k)", "Fastest", true]);
  assert.match(rateModel({ id: "claude-opus-5-5", name: "Opus" }).cost, /^\$\$\$ \(\$4 in \/ \$20 out/);
  assert.match(rateModel({ id: "claude-opus-5-5", name: "Opus" }).fit, /Hard, many-step work/);
  assert.match(rateModel({ id: "claude-fable-5-1", name: "Fable" }).cost, /^\$\$\$\$/);
  // Others: judged from the family name, and said to be unrated when the name says nothing.
  const g = (id: string, provider = "Gemini", free = false) => rateModel({ id: `${provider.toLowerCase()}:${id}`, name: id, provider, free });
  assert.deepEqual([g("gemini-2.5-flash-lite").speed, g("gemini-2.5-flash").speed, g("gemini-2.5-pro").speed], ["Fastest", "Fast", "Steady"]);
  assert.deepEqual([g("gemini-2.5-flash").cost, g("gemini-2.5-pro").cost], ["$", "$$$"]);
  assert.match(g("llama-3.1-8b-instant", "Groq").fit, /Simple jobs/);
  assert.match(g("llama-3.3-70b-versatile", "Groq").fit, /Everyday work where speed or cost matters/);
  assert.match(g("llama-3.3-70b-versatile", "Groq").speed, /^Very fast/);
  assert.equal(g("meta/llama-small:free", "OpenRouter", true).cost, "free");
  assert.deepEqual([g("mystery-model", "Groq").rated, g("mystery-model", "Groq").fit], [false, "Not rated: try it on a small task first."]);

  models = { data: [{ id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B" }, { id: "llama-3.1-8b-instant", name: "Llama 3.1 8B" }] };
  await p.connectProvider("groq", "good-key-123456");
  p.approveProvider("groq", true);
  const page = await modelGuide(new Date("2026-11-12T10:00:00Z"));
  assert.match(page, /^---\nsummary: Every model this outpost can use[^\n]*\nupdated: 2026-11-12\n---\n\n# Models guide/);
  assert.match(page, /## How to choose/);
  assert.match(page, /## Claude\n\nUsed by default\. Prices are this outpost's own/);
  assert.match(page, /\| Claude Haiku 5\.5 \| `claude-haiku-5-5` \| \$ \(\$0\.1 in \/ \$0\.5 out per million tokens; \$0\.5 \/ \$2\.5 for a prompt over 100k\) \| Fastest \|/);
  // The provider's section says whether it's approved, what to watch for, and that its ratings are a rule of thumb.
  assert.match(page, /## Groq\n\nYou've approved it for confidential projects\. [^\n]*judged from each model's family name, as a rule of thumb/);
  assert.match(page, /\| Llama 3\.3 70B \| `groq:llama-3\.3-70b-versatile` \| \$ \| Very fast/);
  assert.match(page, /Treat the ratings for other providers as a starting point, not a measurement/);
  assert.match(page, /## Not connected\n\nDeepSeek, Gemini, OpenAI, OpenRouter: add a key under Settings → Models/);
  assert.ok(page.indexOf("claude-haiku") < page.indexOf("claude-opus"), "cheapest first within a group");
  assert.ok(!page.includes("good-key"), "no key is ever in it");
  // Written into the wiki's notes (claims to weigh), where the crew's index lists it.
  assert.equal(await writeModelGuide(), "camp/wiki/notes/models-guide.md");
  assert.ok(readFileSync(GUIDE_PATH, "utf8").includes("# Models guide"));
  const { wikiIndex } = await import("../services/memory/wiki.service.ts");
  assert.match(wikiIndex(), /camp\/wiki\/notes\/models-guide\.md: Every model this outpost can use/);
  p.approveProvider("groq", false);
});

test("DeepSeek: its thinking goes back with every later request, small jobs skip it, pictures go only to the model that takes them, and its cost is counted", async () => {
  const { costOf } = await import("../services/run/costs.service.ts");
  const { rateModel, modelGuide } = await import("../services/routing/modelguide.service.ts");
  // Its model list says what each model can be shown. The key is checked by listing it.
  models = { object: "list", data: [
    { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input_modalities: ["text"] },
    { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input_modalities: ["text", "image"] }] };
  await assert.rejects(p.connectProvider("deepseek", "bad-key-000000"), /DeepSeek didn't accept that key: Invalid API Key/);
  const state = await p.connectProvider("deepseek", "good-key-123456");
  assert.deepEqual([state.connected, state.from, state.models, state.keysAt], [true, "camp", 2, "https://platform.deepseek.com/api_keys"]);
  assert.match(state.privacy, /kept in China/);
  assert.deepEqual(await p.providerModels("deepseek"), [{ id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", images: true }, { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", noImages: true }]);
  // In the pickers under its own name, each with its listed price.
  assert.deepEqual((await listModels()).models.filter((m) => m.provider === "DeepSeek").map((m) => [m.id, m.price, m.efforts.length]),
    [["deepseek:deepseek-flash", "$0.30 / $1.20", 0], ["deepseek:deepseek-v4-pro", "$1.32 / $3.96", 0]]);
  assert.deepEqual(p.otherModel("deepseek:deepseek-flash"), { provider: "deepseek", name: "DeepSeek", model: "deepseek-flash" });

  // A reply: the thinking is kept with it but isn't streamed as words, and the usage (on the last
  // chunk, with what was cached counted apart) is read.
  const thinking = "The user wants the notes. I should read the file first.";
  say = () => ({ think: thinking, text: "Reading.", calls: [{ name: "read_file", args: '{"path":"notes.md"}', id: "c1" }],
    usage: { prompt_tokens: 1000, completion_tokens: 200, prompt_cache_hit_tokens: 600, prompt_cache_miss_tokens: 400, completion_tokens_details: { reasoning_tokens: 150 } } });
  let streamed = "";
  const r = await p.providerChat({ provider: "deepseek", model: "deepseek-flash", system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }], maxTokens: 32_000, onDelta: (d) => (streamed += d) });
  assert.equal(streamed, "Reading.");
  assert.deepEqual(r, { stop_reason: "tool_use", usage: { input_tokens: 400, output_tokens: 200, cache_read_input_tokens: 600 }, content: [
    { type: "thinking", thinking }, { type: "text", text: "Reading." }, { type: "tool_use", id: "c1", name: "read_file", input: { path: "notes.md" } }] });
  assert.deepEqual([seen.at(-1)!.path, seen.at(-1)!.body.model, seen.at(-1)!.body.max_tokens, seen.at(-1)!.body.thinking], ["/chat/completions", "deepseek-flash", 32_000, undefined], "a crew member's run leaves thinking on");
  // Sent back as reasoning_content on every reply of the run, empty where there was none. Other providers are never sent it.
  const history = [{ role: "user" as const, content: "go" }, { role: "assistant" as const, content: r.content }, { role: "assistant" as const, content: [{ type: "text", text: "Done." }] }];
  assert.deepEqual(p.toChatMessages("", history, { reasoning: true }).slice(1), [
    { role: "assistant", content: "Reading.", reasoning_content: thinking, tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"notes.md"}' } }] },
    { role: "assistant", content: "Done.", reasoning_content: "" }]);
  assert.ok(!JSON.stringify(p.toChatMessages("", history)).includes("reasoning_content"));

  // A crew member on it: the second request of the run carries the first reply's thinking back.
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/policy.md", "Deploy freezes start on the 15th.\n");
  setAgentSettings("scout", { model: "deepseek:deepseek-flash" });
  seen.length = 0;
  say = (body) => (body.messages.some((m: any) => m.role === "tool")
    ? { think: "The file says the 15th.", text: "Freezes start on the **15th**.", usage: { prompt_tokens: 900, completion_tokens: 50, prompt_cache_hit_tokens: 500, prompt_cache_miss_tokens: 400 } }
    : { think: thinking, calls: [{ name: "read_file", args: '{"path":"docs/policy.md"}' }], usage: { prompt_tokens: 500, completion_tokens: 100, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 500 } });
  const run = await runDirect("scout", "When do deploy freezes start?");
  assert.equal(run?.status, "done");
  assert.match(run!.text, /15th/);
  assert.equal(claude.seen.length, 0, "Claude wasn't asked");
  const chats = seen.filter((x) => x.path === "/chat/completions");
  assert.equal(chats.length, 2);
  const back = chats[1].body.messages.find((m: any) => m.role === "assistant");
  assert.deepEqual([back.reasoning_content, back.content, back.tool_calls.length], [thinking, null, 1]);
  assert.ok(!events.some((e) => e.type === "text" && /should read the file/.test(e.text)), "its thinking isn't shown as the reply");
  // The run's cost, at DeepSeek's peak prices: input $0.30, cached input $0.006, output $1.20 a million.
  assert.deepEqual(run!.usage, { input: 900, output: 150, cacheRead: 500, cacheWrite: 0 });
  assert.equal(costOf(run!.model, run!.usage).toFixed(6), ((900 * 0.3 + 500 * 0.006 + 150 * 1.2) / 1_000_000).toFixed(6));
  // One that isn't listed yet is costed at the dearest listed, so a budget still stops it. Another provider's has no known price, so it counts as nothing.
  assert.equal(costOf("deepseek:deepseek-v5", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }), 1.32);
  assert.equal(costOf("openrouter:deepseek/deepseek-flash", { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }), 0);
  setAgentSettings("scout", { model: null });

  // A small job wants a few words: it's told not to think first.
  setSmallModel("deepseek:deepseek-flash");
  say = () => ({ text: "Deploy freeze dates" });
  assert.equal(await askSmall("You name conversations.", "The user asked when deploy freezes start", 40), "Deploy freeze dates");
  assert.deepEqual([seen.at(-1)!.body.model, seen.at(-1)!.body.max_tokens, seen.at(-1)!.body.thinking], ["deepseek-flash", 40, { type: "disabled" }]);
  setSmallModel(null);
  say = () => ({ text: "ok" });
  await smallAsk("groq", "llama-fast");
  assert.equal(seen.at(-1)!.body.thinking, undefined, "a provider that doesn't think isn't told anything");

  // A picture: shown to the model that takes images, named in words to the one that's text only.
  const picture = [{ role: "user" as const, content: [{ type: "text", text: "What's this?" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }];
  await p.providerChat({ provider: "deepseek", model: "deepseek-flash", system: "", messages: picture });
  assert.deepEqual(seen.at(-1)!.body.messages[0].content[1], { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
  await p.providerChat({ provider: "deepseek", model: "deepseek-v4-pro", system: "", messages: picture });
  assert.match(seen.at(-1)!.body.messages[0].content, /^What's this\?\n\[An image was attached\. This model can't be shown images/);

  // What goes wrong is said plainly: no balance left, too many requests at once, and a reply it gave up on part-way.
  const ask = () => p.providerChat({ provider: "deepseek", model: "deepseek-flash", system: "", messages: [{ role: "user", content: "x" }] });
  say = () => ({ status: 402, error: "Insufficient Balance" });
  await assert.rejects(ask(), /DeepSeek says your balance has run out: Insufficient Balance Top up with DeepSeek, then try again\./);
  say = () => ({ status: 429, error: "Rate Limit Reached" });
  await assert.rejects(ask(), /DeepSeek says you've hit its rate limit: Rate Limit Reached It allows only so many requests at once\./);
  say = () => ({ text: "Half an ans", finish: "insufficient_system_resource" });
  await assert.rejects(ask(), /DeepSeek ran out of capacity part-way through the reply\. Try again in a moment\./);
  say = () => ({ text: "Half", finish: "aborted" });
  await assert.rejects(ask(), /DeepSeek stopped the reply part-way/);

  // The guide: its real prices, and a note that only speed and fit are a rule of thumb.
  const flash = rateModel({ id: "deepseek:deepseek-flash", name: "DeepSeek-V4.1-Flash", provider: "DeepSeek" });
  assert.deepEqual([flash.cost, flash.speed, flash.rated], ["$ ($0.3 in / $1.2 out per million tokens at peak hours, half that off-peak)", "Fast", true]);
  assert.match(rateModel({ id: "deepseek:deepseek-v4-pro", name: "DeepSeek-V4-Pro", provider: "DeepSeek" }).cost, /^\$\$ \(\$1\.32 in \/ \$3\.96 out/);
  assert.match(rateModel({ id: "deepseek:deepseek-v4-pro", name: "DeepSeek-V4-Pro", provider: "DeepSeek" }).fit, /Text only/);
  const page = await modelGuide(new Date("2026-11-15T10:00:00Z"));
  assert.match(page, /## DeepSeek\n\nNot approved for confidential projects[^\n]*Its prices below are DeepSeek's listed ones[^\n]*\n\n[^\n]*\n[^\n]*\n\| DeepSeek-V4\.1-Flash \| `deepseek:deepseek-flash` \| \$ \(\$0\.3 in/);

  // Forgetting the key: nothing of it is left, and its models leave the pickers.
  assert.equal(p.disconnectProvider("deepseek"), true);
  assert.ok(!readFileSync(p.PROVIDERS_PATH, "utf8").includes("deepseek"));
  assert.ok(!(await listModels()).models.some((m) => m.provider === "DeepSeek"));
  await assert.rejects(ask(), /DeepSeek isn't connected\. Add its key under Settings → Models/);
  // A key set where the camp starts is used instead.
  process.env.DEEPSEEK_API_KEY = "good-key-123456";
  assert.deepEqual([stateOf("deepseek").connected, stateOf("deepseek").from], [true, "env"]);
  delete process.env.DEEPSEEK_API_KEY;
});

test("OpenAI: only its chat models are offered, the allowance goes as max_completion_tokens, small jobs ask its reasoning models to think briefly, and no credit is said plainly", async () => {
  const { rateModel } = await import("../services/routing/modelguide.service.ts");
  const { tierOf, PROVIDER_CAPS } = await import("../services/routing/autoroute.service.ts");
  const { costOf, priceLabel } = await import("../services/run/costs.service.ts");
  // Its list has everything it sells, with no names: only the chat models stay, without their dated snapshots.
  models = { object: "list", data: ["gpt-5", "gpt-5-mini", "gpt-5-2025-08-07", "gpt-5-pro", "gpt-5-codex", "gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-realtime-preview",
    "gpt-4o-mini-tts", "gpt-4-turbo", "gpt-3.5-turbo", "o3-mini", "o4-mini", "chatgpt-4o-latest", "gpt-6-cyber", "dall-e-3", "gpt-image-1", "text-embedding-3-small", "omni-moderation-latest", "whisper-1"]
    .map((id) => ({ id, object: "model", owned_by: "openai" })) };
  await assert.rejects(p.connectProvider("openai", "bad-key-000000"), /OpenAI didn't accept that key: Invalid API Key/);
  const state = await p.connectProvider("openai", "good-key-123456");
  assert.deepEqual([state.connected, state.models, state.keysAt], [true, 6, "https://platform.openai.com/api-keys"]);
  assert.match(state.privacy, /separately from a ChatGPT Plus or Pro subscription/);
  assert.deepEqual(await p.providerModels("openai"), [
    { id: "chatgpt-4o-latest", name: "ChatGPT-4o-latest" }, { id: "gpt-4o", name: "GPT-4o" }, { id: "gpt-5", name: "GPT-5" },
    { id: "gpt-5-mini", name: "GPT-5-mini" }, { id: "o3-mini", name: "o3-mini", noImages: true }, { id: "o4-mini", name: "o4-mini" }]);
  assert.deepEqual((await listModels()).models.filter((m) => m.provider === "OpenAI").map((m) => m.id).slice(0, 2), ["openai:chatgpt-4o-latest", "openai:gpt-4o"]);
  assert.deepEqual(p.otherModel("openai:gpt-5"), { provider: "openai", name: "OpenAI", model: "gpt-5" });

  // A crew member's request: the allowance as max_completion_tokens, cut to what 4o can write; cached input counted apart.
  say = () => ({ text: "Hi.", usage: { prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 700 } } });
  const r = await p.providerChat({ provider: "openai", model: "gpt-4o", system: "S", messages: [{ role: "user", content: "hi" }], maxTokens: 32_000 });
  assert.deepEqual(r.usage, { input_tokens: 300, output_tokens: 20, cache_read_input_tokens: 700 });
  assert.deepEqual([seen.at(-1)!.body.max_completion_tokens, seen.at(-1)!.body.max_tokens, seen.at(-1)!.body.reasoning_effort], [16_384, undefined, undefined]);
  await p.providerChat({ provider: "openai", model: "gpt-5", system: "S", messages: [{ role: "user", content: "hi" }], maxTokens: 32_000 });
  assert.deepEqual([seen.at(-1)!.body.max_completion_tokens, seen.at(-1)!.body.reasoning_effort], [32_000, "medium"], "a crew member's run reasons at medium when no effort is picked");
  // An effort picked for it is sent when the model takes that level, else medium.
  const effortOf = async (model: string, effort: any) => { await p.providerChat({ provider: "openai", model, system: "S", messages: [{ role: "user", content: "hi" }], effort }); return seen.at(-1)!.body.reasoning_effort; };
  assert.deepEqual([await effortOf("gpt-5", "high"), await effortOf("gpt-5", "xhigh"), await effortOf("gpt-6.2-sol", "xhigh"), await effortOf("gpt-6.2-sol", "max"), await effortOf("gpt-4o", "high")],
    ["high", "medium", "xhigh", "medium", undefined]);
  assert.deepEqual([p.providerEfforts("openai", "gpt-5"), p.providerEfforts("openai", "gpt-6.2-sol"), p.providerEfforts("openai", "gpt-4o"), p.providerEfforts("groq", "openai/gpt-oss-120b"), p.providerEfforts("groq", "llama-fast"), p.providerEfforts("deepseek", "deepseek-chat")],
    [["low", "medium", "high"], ["low", "medium", "high", "xhigh"], [], ["low", "medium", "high"], [], []]);
  assert.deepEqual((await listModels()).models.find((m) => m.id === "openai:gpt-5")?.efforts, ["low", "medium", "high"], "the pickers offer its levels");
  // A small job on a reasoning model: think briefly, with room to.
  await smallAsk("openai", "gpt-5-mini", 40);
  assert.deepEqual([seen.at(-1)!.body.max_completion_tokens, seen.at(-1)!.body.reasoning_effort, seen.at(-1)!.body.thinking], [2048, "low", undefined]);
  await smallAsk("openai", "gpt-4o", 40);
  assert.deepEqual([seen.at(-1)!.body.max_completion_tokens, seen.at(-1)!.body.reasoning_effort], [40, undefined], "one that doesn't reason is asked as usual");
  // Other providers still get max_tokens.
  await smallAsk("groq", "llama-fast", 40);
  assert.deepEqual([seen.at(-1)!.body.max_tokens, seen.at(-1)!.body.max_completion_tokens], [40, undefined]);

  // No credit left isn't a rate limit to wait out.
  const ask = () => p.providerChat({ provider: "openai", model: "gpt-5", system: "", messages: [{ role: "user", content: "x" }] });
  say = () => ({ status: 429, error: "You exceeded your current quota.", code: "insufficient_quota" });
  await assert.rejects(ask(), (e: any) => /OpenAI says your account has no credit left: You exceeded your current quota\. Add credit with OpenAI/.test(e.message) && !e.passing);
  // Nor is a spend limit, which is told as what it is.
  for (const code of ["project_spend_limit_exceeded", "organization_spend_limit_exceeded", "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded", "billing_hard_limit_reached"]) {
    say = () => ({ status: 429, error: "Your project has reached its configured enforced spend limit.", code });
    await assert.rejects(ask(), (e: any) => /OpenAI says you've reached a spend limit: Your project has reached its configured enforced spend limit\. Raise it with OpenAI/.test(e.message) && !e.passing && e.account && e.spent, code);
    const broke = p.streamError("OpenAI", { message: "The limit was reached.", code });
    assert.deepEqual([broke.passing, broke.account, broke.spent], [false, true, true], `${code}, part-way through a reply`);
  }
  assert.deepEqual((({ passing, account, spent }) => [passing, account, spent])(p.streamError("OpenAI", { message: "No such key.", code: 401 })), [false, true, undefined], "a refused key isn't about the money");
  say = () => ({ status: 429, error: "Rate limit reached" });
  await assert.rejects(ask(), (e: any) => /OpenAI says you've hit its rate limit/.test(e.message) && e.passing && !e.spent);

  // Auto and the guide place its models.
  assert.deepEqual(["openai:gpt-5", "openai:gpt-5-mini", "openai:gpt-4o"].map(tierOf), ["open-strong", "open-fast", "open-unknown"]);
  assert.match(rateModel({ id: "openai:gpt-5", name: "GPT-5", provider: "OpenAI" }).fit, /many-step/);
  assert.equal(rateModel({ id: "openai:gpt-5-nano", name: "GPT-5-nano", provider: "OpenAI" }).speed, "Fastest");

  // GPT-6: Luna calls tools with its thinking off; Sol and Terra call them only through the Responses API.
  say = () => ({ text: "Done." });
  const work = (model: string, effort?: any) => p.providerChat({ provider: "openai", model, system: "S", messages: [{ role: "user", content: "go" }], tools: [{ name: "read_file", input_schema: {} }], effort });
  await work("gpt-6-luna");
  assert.equal(seen.at(-1)!.body.reasoning_effort, "none");
  await work("gpt-6.2-sol");
  assert.equal(seen.at(-1)!.path, "/responses", "Sol refuses tools on chat completions either way since December 2026");
  // A model that's sent none and refuses it is asked again at its effort (medium when none was
  // picked), and later turns go that way straight off.
  const noNone = "Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'low', 'medium', 'high', and 'xhigh'.";
  say = (body) => (body.reasoning_effort === "none" ? { status: 400, error: noNone } : { text: "Done." });
  let before = seen.length;
  assert.equal((await work("gpt-6-luna")).stop_reason, "end_turn");
  await work("gpt-6-luna", "high");
  assert.deepEqual(seen.slice(before).map((s) => s.body.reasoning_effort), ["none", "medium", "high"]);
  // One not on the list that answers that 400 is asked once more, with its reasoning off.
  say = (body) => (body.reasoning_effort === "none" ? { text: "Done." } : { status: 400, error: refuses });
  const refuses = "Function tools with reasoning_effort are not supported for gpt-6.3-nova in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
  say = (body) => (body.reasoning_effort === "none" ? { text: "Done." } : { status: 400, error: refuses });
  before = seen.length;
  assert.equal((await work("gpt-6.3-nova")).stop_reason, "end_turn");
  await work("gpt-6.3-nova");
  assert.deepEqual(seen.slice(before).map((s) => s.body.reasoning_effort), ["medium", "none", "none"]);
  // Any other 400 isn't asked again.
  say = () => ({ status: 400, error: "no such model" });
  before = seen.length;
  await assert.rejects(work("gpt-6.3-nova"), /no such model/);
  assert.equal(seen.length - before, 1);
  say = () => ({ text: "Done." });
  await work("gpt-6.1-terra");
  assert.equal(seen.at(-1)!.path, "/responses");
  await smallAsk("openai", "gpt-6.1-terra", 40);
  assert.deepEqual([seen.at(-1)!.path, seen.at(-1)!.body.reasoning_effort], ["/chat/completions", "low"], "a small job without tools stays on chat completions");
  assert.deepEqual(["openai:gpt-6.2-astra", "openai:gpt-6.2-sol", "openai:gpt-6-luna", "openai:gpt-5.6-luna"].map(tierOf), ["open-strong", "open-strong", "open-fast", "open-fast"]);
  assert.equal(PROVIDER_CAPS.openai.tools, undefined, "every OpenAI model calls tools, one way or another");
  // Its listed prices count; one not listed yet is counted at the dearest.
  const u = { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 };
  assert.equal(costOf("openai:gpt-6-luna", u), 0.6);
  assert.equal(costOf("openai:gpt-4o", u), 12.5);
  assert.equal(costOf("openai:gpt-7-sol", u), 60);
  assert.equal(priceLabel("openai:gpt-6.2-sol"), "$2 / $10");
  assert.equal(priceLabel("openai:gpt-4o"), "$2.50 / $10");
  assert.equal(priceLabel("openai:gpt-7-sol"), undefined);
  assert.match(rateModel({ id: "openai:gpt-6.2-sol", name: "GPT-6.2-sol", provider: "OpenAI" }).cost, /^\$\$ \(\$2 in \/ \$10 out/);
  assert.match(rateModel({ id: "openai:gpt-6.1-terra", name: "GPT-6.1-terra", provider: "OpenAI" }).fit, /Everyday work/, "it calls tools now, through the Responses API");

  assert.equal(p.disconnectProvider("openai"), true);
  assert.ok(!(await listModels()).models.some((m) => m.provider === "OpenAI"));
});

test("OpenAI's Responses API: Sol and Terra call tools through it, with their reasoning carried from turn to turn, and a model that refuses tools both ways on chat completions moves to it", async () => {
  await p.connectProvider("openai", "good-key-123456");
  const tools = [{ name: "read_file", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } } } }, { name: "web_search", type: "web_search_20250305" }];
  const deltas: string[] = [];
  say = () => ({ sealed: "SEALED-1", think: "Look at the file first.", text: "Reading it.", calls: [{ name: "read_file", args: '{"path":"a.md"}', id: "call_a" }],
    usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 600 }, output_tokens: 80 } });
  const first = await p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "You are the Designer.", messages: [{ role: "user", content: "Draw five pictures." }], tools, effort: "high", onDelta: (d) => deltas.push(d) });
  const sent = seen.at(-1)!;
  assert.equal(sent.path, "/responses");
  assert.deepEqual([sent.body.instructions, sent.body.input, sent.body.max_output_tokens, sent.body.reasoning, sent.body.store, sent.body.include, sent.body.stream],
    ["You are the Designer.", [{ role: "user", content: "Draw five pictures." }], 8192, { effort: "high" }, false, ["reasoning.encrypted_content"], true]);
  assert.deepEqual(sent.body.tools, [{ type: "function", name: "read_file", description: "Read a file", parameters: tools[0].input_schema, strict: false }], "Claude's server tools are left out");
  assert.equal(deltas.join(""), "Reading it.", "its words stream as they come");
  assert.deepEqual(first, { stop_reason: "tool_use", usage: { input_tokens: 400, output_tokens: 80, cache_read_input_tokens: 600 }, content: [
    { type: "thinking", thinking: "Look at the file first.", openai_reasoning: { encrypted_content: "SEALED-1", summary: [{ type: "summary_text", text: "Look at the file first." }] } },
    { type: "text", text: "Reading it." },
    { type: "tool_use", id: "call_a", name: "read_file", input: { path: "a.md" } }] });

  // The next turn sends it all back, its reasoning sealed as it came, without the ids nothing stored can name.
  say = () => ({ text: "Done." });
  const second = await p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "S", tools, messages: [
    { role: "user", content: "Draw five pictures." },
    { role: "assistant", content: first.content },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "call_a", content: [{ type: "text", text: "# A" }] }, { type: "text", text: "Go on." },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0K" } }] }] });
  assert.deepEqual(seen.at(-1)!.body.input, [
    { role: "user", content: "Draw five pictures." },
    { type: "reasoning", summary: [{ type: "summary_text", text: "Look at the file first." }], encrypted_content: "SEALED-1" },
    { role: "assistant", content: "Reading it." },
    { type: "function_call", call_id: "call_a", name: "read_file", arguments: '{"path":"a.md"}' },
    { type: "function_call_output", call_id: "call_a", output: "# A" },
    { role: "user", content: [{ type: "input_text", text: "Go on." }, { type: "input_image", image_url: "data:image/png;base64,iVBORw0K" }] }]);
  assert.deepEqual([second.stop_reason, second.content], ["end_turn", [{ type: "text", text: "Done." }]]);
  assert.equal(seen.at(-1)!.body.reasoning.effort, "medium", "medium when no effort is picked");
  // Thinking another model wrote (DeepSeek's, kept as words) isn't sent: there's nothing sealed to send.
  await p.providerChat({ provider: "openai", model: "gpt-6.1-terra", system: "S", tools, messages: [{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "b" }] }, { role: "user", content: "c" }] });
  assert.deepEqual(seen.at(-1)!.body.input, [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]);
  assert.equal(seen.at(-1)!.path, "/responses");

  // A model that refuses tools both ways on chat completions is asked through the Responses API,
  // and later turns go there straight off.
  const toolsOff = "Function tools with reasoning_effort are not supported for gpt-6.4-vega in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
  const noNone = "Unsupported value: 'reasoning_effort' does not support 'none' with this model.";
  say = (body) => (body.input ? { text: "Done." } : { status: 400, error: body.reasoning_effort === "none" ? noNone : toolsOff });
  const vega = () => p.providerChat({ provider: "openai", model: "gpt-6.4-vega", system: "S", messages: [{ role: "user", content: "go" }], tools });
  let before = seen.length;
  assert.equal((await vega()).stop_reason, "end_turn");
  await vega();
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/chat/completions", "/responses", "/responses"]);
  // A refusal of tools with an effort that doesn't offer none goes straight to the Responses API.
  const conflict = "On this model, function tools conflict with the requested 'reasoning_effort' in Chat Completions. For reasoning across tool turns, check whether /v1/responses supports your model and settings.";
  say = (body) => (body.input ? { text: "Done." } : { status: 400, error: conflict });
  const lyra = () => p.providerChat({ provider: "openai", model: "gpt-6.5-lyra", system: "S", messages: [{ role: "user", content: "go" }], tools, effort: "high" });
  before = seen.length;
  assert.equal((await lyra()).stop_reason, "end_turn");
  await lyra();
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/responses", "/responses"]);
  // Astra is known to take its tools that way: no first ask on chat completions.
  before = seen.length;
  await p.providerChat({ provider: "openai", model: "gpt-6.3-astra", system: "S", messages: [{ role: "user", content: "go" }], tools, effort: "high" });
  assert.deepEqual(seen.slice(before).map((s) => [s.path, s.body.reasoning?.effort]), [["/responses", "high"]]);
  // The way that worked is kept on disk: after a start of the server there's no first ask to refuse.
  const { forgetToolRoutes, toolRoutesPath } = await import("../stores/toolroutes.store.ts");
  const kept = () => JSON.parse(readFileSync(toolRoutesPath(), "utf8"));
  assert.deepEqual([kept()["openai:gpt-6.5-lyra"], kept()["openai:gpt-6.4-vega"], kept()["openai:gpt-6.3-astra"]], ["responses", "responses", undefined], "a model the camp already knows isn't written down");
  forgetToolRoutes();
  before = seen.length;
  await lyra();
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/responses"]);
  // A route that failed isn't kept: the next ask starts where this one did.
  say = () => ({ status: 400, error: conflict });
  const mira = () => p.providerChat({ provider: "openai", model: "gpt-6.5-mira", system: "S", messages: [{ role: "user", content: "go" }], tools });
  await assert.rejects(mira(), /conflict with the requested/);
  assert.equal(kept()["openai:gpt-6.5-mira"], undefined);
  // The refusal worded without the effort's name, about tools and the Responses API, counts too.
  say = (body) => (body.input ? { text: "Done." } : { status: 400, error: "Function tools aren't available while this model reasons in Chat Completions. Use the Responses API." });
  before = seen.length;
  await mira();
  await mira();
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/responses", "/responses"]);
  // A 400 about something else is no reason to go anywhere.
  say = () => ({ status: 400, error: "Invalid schema for function 'read': see the Responses API guide." });
  before = seen.length;
  await assert.rejects(p.providerChat({ provider: "openai", model: "gpt-5", system: "S", messages: [{ role: "user", content: "go" }], tools }), /Invalid schema/);
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/responses"], "asked once through the Responses API, whose answer stands");
  assert.equal(kept()["openai:gpt-5"], undefined);
  // A model served only by the Responses API has every call sent there, tools or none.
  say = (body) => (body.input ? { text: "Done." } : { status: 404, error: "This model is only supported in v1/responses and not in v1/chat/completions." });
  const solo = (withTools: boolean) => p.providerChat({ provider: "openai", model: "gpt-6.5-solo", system: "S", messages: [{ role: "user", content: "go" }], ...(withTools ? { tools } : {}) });
  before = seen.length;
  assert.equal((await solo(false)).stop_reason, "end_turn");
  await solo(true);
  forgetToolRoutes();
  await solo(false);
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/responses", "/responses", "/responses"]);
  assert.equal(kept()["openai:gpt-6.5-solo"], "responses-only");
  // A file that can't be read is no routes, and the next one learned is written over it.
  writeFileSync(toolRoutesPath(), "{ not json");
  forgetToolRoutes();
  before = seen.length;
  await solo(false);
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/responses"]);
  assert.deepEqual(kept(), { "openai:gpt-6.5-solo": "responses-only" });
  // Another provider has no Responses API: its refusal stands.
  const groqWas = stateOf("groq").connected;
  await p.connectProvider("groq", "good-key-123456");
  say = (body) => ({ status: 400, error: body.reasoning_effort === "none" ? noNone : toolsOff });
  before = seen.length;
  await assert.rejects(p.providerChat({ provider: "groq", model: "odd-one", system: "S", messages: [{ role: "user", content: "go" }], tools }), /does not support 'none'/);
  assert.deepEqual(seen.slice(before).map((s) => s.path), ["/chat/completions", "/chat/completions"]);
  if (!groqWas) p.disconnectProvider("groq"); // as it was found: the tests after this one use it

  // A crew member's whole run on Sol: its effort goes with every request, and its sealed reasoning
  // comes back on the turn after.
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/circus.md", "Five routines: juggling, tightrope, clowns, lions, trapeze.\n");
  setAgentSettings("scout", { model: "openai:gpt-6.2-sol", effort: "high" });
  say = (body) => (body.input.some((i: any) => i.type === "function_call_output")
    ? { sealed: "SEALED-2", text: "Five routines: juggling, tightrope, clowns, lions and trapeze." }
    : { sealed: "SEALED-1", text: "Let me look.", calls: [{ name: "read_file", args: '{"path":"docs/circus.md"}', id: "call_c" }] });
  before = seen.length;
  const run = await runDirect("scout", "Which routines are there?");
  setAgentSettings("scout", { model: null, effort: null });
  assert.equal(run?.status, "done");
  assert.match(run!.text, /trapeze/);
  const asked = seen.slice(before).filter((x) => x.path === "/responses");
  assert.equal(asked.length, 2);
  assert.deepEqual(asked.map((x) => x.body.reasoning), [{ effort: "high" }, { effort: "high" }]);
  assert.ok(asked[0].body.tools.some((t: any) => t.name === "read_file"));
  const back = asked[1].body.input;
  assert.deepEqual(back.find((i: any) => i.type === "reasoning"), { type: "reasoning", summary: [], encrypted_content: "SEALED-1" });
  assert.match(back.find((i: any) => i.type === "function_call_output" && i.call_id === "call_c")?.output ?? "", /juggling, tightrope/);

  // How a reply can end: short of its allowance, refused, broken off, cut off.
  const sol = () => p.providerChat({ provider: "openai", model: "gpt-6.2-sol", system: "S", messages: [{ role: "user", content: "go" }], tools });
  say = () => ({ text: "Half a", incomplete: "max_output_tokens" });
  assert.equal((await sol()).stop_reason, "max_tokens");
  say = () => ({ calls: [{ name: "read_file", args: '{"path":"a' }] });
  assert.equal((await sol()).stop_reason, "max_tokens", "a call whose arguments don't parse isn't run");
  say = () => ({ text: "Partly", incomplete: "something_new" });
  assert.equal((await sol()).stop_reason, "incomplete: something_new", "an incomplete reply for a reason it doesn't know isn't a finished one");
  say = () => ({ refusal: "I can't help with that." });
  assert.deepEqual(await sol(), { stop_reason: "refusal", content: [{ type: "text", text: "I can't help with that." }], usage: { input_tokens: 321, output_tokens: 45 } });
  say = () => ({ text: "Partly", broke: { code: "server_error", message: "The server had an error." } });
  await assert.rejects(sol(), (e: any) => /OpenAI broke off its reply part-way: The server had an error/.test(e.message) && e.passing);
  say = () => ({ text: "Partly", broke: { code: "context_length_exceeded", message: "Too long." } });
  await assert.rejects(sol(), (e: any) => /won't take it as it is/.test(e.message) && !e.passing);
  say = () => ({ text: "Partly", cut: true });
  await assert.rejects(sol(), (e: any) => /cut off part-way/.test(e.message) && e.passing);
  say = () => ({ status: 429, error: "You exceeded your current quota.", code: "insufficient_quota" });
  await assert.rejects(sol(), /no credit left/);
  p.disconnectProvider("openai");
});

test("Gemini: the signature on a reply's tool call goes back with it, and a call it didn't make gets the stand-in", async () => {
  models = { data: [{ id: "models/gemini-4-neon", display_name: "Gemini 4 Neon" }] };
  await p.connectProvider("gemini", "good-key-123456");
  // Two calls at once: Gemini signs only the first. The signature is kept with the call.
  say = () => ({ calls: [{ name: "list_dir", args: '{"path":"."}', id: "g1", signature: "sig-A" }, { name: "bash", args: '{"command":"ls"}', id: "g2" }] });
  const tools = [{ name: "list_dir", input_schema: {} }, { name: "bash", input_schema: {} }];
  const r = await p.providerChat({ provider: "gemini", model: "gemini-4-neon", system: "S", messages: [{ role: "user", content: "go" }], tools });
  assert.deepEqual(r.content, [
    { type: "tool_use", id: "g1", name: "list_dir", input: { path: "." }, thought_signature: "sig-A" },
    { type: "tool_use", id: "g2", name: "bash", input: { command: "ls" } }]);

  // The next request: the first call carries its signature back, the second goes as it came. A reply
  // another model wrote earlier in the run (on a switch) has no signature, so its first call gets the stand-in.
  const history = [
    { role: "user" as const, content: "go" },
    { role: "assistant" as const, content: [{ type: "tool_use", id: "c0", name: "bash", input: { command: "pwd" } }] },
    { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "c0", content: "/camp" }] },
    { role: "assistant" as const, content: r.content },
    { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "g1", content: "a.md" }, { type: "tool_result", tool_use_id: "g2", content: "a.md" }] },
  ];
  say = () => ({ text: "Done." });
  await p.providerChat({ provider: "gemini", model: "gemini-4-neon", system: "S", messages: history, tools });
  const sent = seen.at(-1)!.body.messages.filter((m: any) => m.role === "assistant").map((m: any) => m.tool_calls.map((c: any) => [c.id, c.extra_content?.google?.thought_signature ?? null]));
  assert.deepEqual(sent, [[["c0", p.UNSIGNED]], [["g1", "sig-A"], ["g2", null]]]);

  // Other providers are never sent it.
  say = () => ({ text: "Done." });
  await p.providerChat({ provider: "groq", model: "llama-fast", system: "S", messages: history, tools });
  assert.ok(!JSON.stringify(seen.at(-1)!.body).includes("extra_content"));
  p.disconnectProvider("gemini");
});

test("TR-2: work Gemini did, sent back to a crew member pinned to Claude, reaches Claude without Gemini's signatures or thinking", async () => {
  models = { data: [{ id: "models/gemini-4-neon", display_name: "Gemini 4 Neon" }] };
  await p.connectProvider("gemini", "good-key-123456");
  const ran: string[] = [];
  const spec = { id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", skillDirs: [],
    tools: [{ def: { name: "list_dir", description: "list", input_schema: { type: "object" as const, properties: { path: { type: "string" } } } }, run: async ({ path }: any) => { ran.push(path); return "a.md"; } }] };
  const carried: any = {};
  try {
    // The first run, on Gemini: a signed tool call, then its report.
    let n = 0;
    say = () => (n++ === 0 ? { calls: [{ name: "list_dir", args: '{"path":"."}', id: "g1", signature: "sig-A" }] } : { text: "One file: a.md." });
    const first = await withExpedition({ id: "tr2-1", thread: "tr2", model: "gemini:gemini-4-neon" }, () => runAgent(spec as any, "List the files", { plain: true, carried }));
    assert.equal(first.status, "done");
    assert.ok(JSON.stringify(carried.messages).includes("sig-A"), "the carried transcript holds Gemini's signature");
    // A thought Gemini's reply carried (as another provider's reasoning would be kept): never Claude's to read.
    carried.messages.find((m: any) => m.role === "assistant").content.unshift({ type: "thinking", thinking: "Gemini's own reasoning" });

    // Sent back, on Claude with no Auto: Claude gets the work, without what only Gemini can read.
    claude.seen.length = 0;
    const back = await withExpedition({ id: "tr2-2", thread: "tr2", model: "claude-sonnet-5-5" }, () => runAgent(spec as any, "Now say how big it is", { plain: true, carried }));
    assert.equal(back.status, "done");
    const sent = claude.seen.at(-1)!.body.messages;
    assert.ok(JSON.stringify(sent).includes('"g1"'), "the call Gemini made is still there");
    assert.ok(!JSON.stringify(sent).includes("thought_signature"), "Gemini's signature isn't sent to Claude");
    assert.ok(!JSON.stringify(sent).includes("Gemini's own reasoning"), "nor its thinking");
    assert.deepEqual(ran, ["."]);
  } finally { p.disconnectProvider("gemini"); }
});

test("a keys file that can't be read is no keys, with the file as it was kept beside it", () => {
  writeFileSync(p.PROVIDERS_PATH, '{"groq": {"key": "gsk_cut-off-mid-wri');
  assert.equal(stateOf("groq").connected, false);
  const kept = readdirSync("camp").filter((f) => f.startsWith("providers.json.damaged-"));
  assert.equal(kept.length, 1, "set aside before a new key is written over it");
  assert.match(readFileSync(`camp/${kept[0]}`, "utf8"), /gsk_cut-off/);
  stateOf("groq");
  assert.equal(readdirSync("camp").filter((f) => f.startsWith("providers.json.damaged-")).length, 1, "once, not on every read");
  rmSync(p.PROVIDERS_PATH);
  rmSync(`camp/${kept[0]}`);
});

test("a 403 is taken for the key's only when it says the key is bad", async () => {
  const { saysBadKey } = await import("./providers.provider.ts");
  for (const said of ["Your API key was reported as leaked. Please use another API key.", "This API key has been disabled.", "Incorrect API key provided: sk-1234", "The access token expired.", "Invalid credentials"]) assert.ok(saysBadKey(said), said);
  for (const mark of ["invalid_api_key", "api_key_expired", "API_KEY_INVALID"]) assert.ok(saysBadKey("No.", [mark]), mark);
  for (const said of ["", "Forbidden", "The model is blocked at the project level", "Country, region, or territory not supported", "Your API key does not have permission to use the specified resource.",
    "Key limit exceeded (total limit).", "Your input was flagged", "Your API key's project has the model gpt-6.2-sol disabled.", "This request was blocked by your workspace's guardrail."]) assert.ok(!saysBadKey(said, ["403", "permission_denied"]), said);
});
