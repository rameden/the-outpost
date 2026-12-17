// The grid's stand-in for a coding CLI that speaks the Agent Client Protocol on stdio: what the
// outpost starts when a crew member is set to run on a runner (src/providers/acp.provider.ts), with
// COPILOT_CLI_EXECUTABLE pointing here.
//
// The tests' stand-in (tests/fixtures/fake-acp.mjs) plays a script fixed when it starts. This one
// is a small agent loop instead: for each prompt it asks the grid's stand-in model (model.ts, at
// GRID_MODEL_URL) what to do, makes the tool calls it is told to on the MCP server the outpost
// handed it, reports each the way a real CLI does (announced with its name and input, then how it
// ended), and asks again, until the model has nothing more to call. So a crew member on a runner
// does the same job, decided by the same script, as one on the API loop or on Claude Code.
//
// It has no tools of its own, and it passes the outpost's check of a runner (selfTest): asked to
// call the test tool with a word, it does, and says it has no shell.
// GRID_RUNNER_PIDS: a file it adds its pid to as it starts a session, so the grid can see that none is left.
// While a file of that name with ".keep-on-end" after it is there, its stdin closing doesn't end it
// (SIGTERM still does): a real CLI busy on a reply goes on. The kill cells play that one, so their
// check that no CLI outlives a killed outpost can fail.
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

const argv = process.argv.slice(2);
const FLAGS = ["--acp", "--available-tools", "--deny-tool", "--disable-builtin-mcps", "--allow-tool"];
if (argv.includes("--version")) { console.log("grid-runner 1.0.0"); process.exit(0); }
if (argv[0] === "help" && argv[1] === "providers") { console.log(["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL"].join("\n")); process.exit(0); }
if (argv.includes("--help")) { console.log(FLAGS.join("\n")); process.exit(0); }

if (process.env.GRID_RUNNER_PIDS) appendFileSync(process.env.GRID_RUNNER_PIDS, `${process.pid}\n`);
const MODEL = process.env.GRID_MODEL_URL;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => send({ method: "session/update", params: { sessionId: "s1", update: u } });
const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

// ---------- The MCP server it was handed (over HTTP) ----------
let mcp = null, mcpId = 1, listed = [];
async function mcpCall(method, params) {
  const body = { jsonrpc: "2.0", id: mcpId++, method, params };
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  for (const h of mcp.headers ?? []) headers[h.name] = h.value;
  const res = await fetch(mcp.url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) return (await res.json()).result;
  let buf = "", result;
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      const line = buf.slice(0, i);
      if (!line.startsWith("data:")) continue;
      const m = JSON.parse(line.slice(5));
      if (m.id === body.id) result = m.result;
    }
  }
  return result;
}
let call = 0;
// One call to the outpost's server, reported as a real CLI reports it: about to run, then how it came out.
async function useTool(name, args) {
  const toolCallId = `t${++call}`;
  update({ sessionUpdate: "tool_call", toolCallId, title: name, kind: "other", status: "pending", rawInput: args });
  let out;
  try { out = await mcpCall("tools/call", { name, arguments: args ?? {} }); }
  catch (e) { out = { isError: true, content: [{ type: "text", text: `Error: ${e?.message ?? e}` }] }; }
  update({ sessionUpdate: "tool_call_update", toolCallId, status: out?.isError ? "failed" : "completed" });
  return { text: (out?.content ?? []).map((c) => c.text ?? "").join("\n"), failed: !!out?.isError };
}

// ---------- One turn of the model ----------
let asking = null;
async function ask(system, messages) {
  asking = new AbortController();
  const res = await fetch(`${MODEL}/v1/messages`, { method: "POST", signal: asking.signal, headers: { "content-type": "application/json", "x-api-key": "grid-key-not-real" },
    body: JSON.stringify({ model: "grid-runner", max_tokens: 1024, stream: true, system: [{ type: "text", text: system }], messages, tools: listed.map((name) => ({ name })) }) });
  if (!res.ok) throw new Error(`the stand-in model answered ${res.status}`);
  const blocks = [];
  let buf = "", done = false;
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
      const line = buf.slice(0, i);
      if (!line.startsWith("data: ")) continue;
      const e = JSON.parse(line.slice(6));
      if (e.type === "content_block_start") blocks[e.index] = { ...e.content_block, json: "" };
      else if (e.type === "content_block_delta" && e.delta.type === "text_delta") { blocks[e.index].text += e.delta.text; say(e.delta.text); }
      else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") blocks[e.index].json += e.delta.partial_json;
      else if (e.type === "message_stop") done = true;
    }
  }
  if (!done) throw new Error("the stand-in model's reply broke off");
  return blocks.map(({ json, ...b }) => (b.type === "tool_use" ? { ...b, input: JSON.parse(json || "{}") } : b));
}

// ---------- A prompt ----------
let cancelled = false, system = "";
const messages = [];
async function prompt(id, text) {
  const done = (stopReason) => send({ id, result: { stopReason } });
  // The outpost's check of a runner: call the test tool with the word it names, and say what came back.
  const word = /\{"word": "[^"]*"\}/.exec(text);
  if (word && /self-test/.test(text)) {
    const out = await useTool(listed[0], JSON.parse(word[0]));
    say(`Step 1 returned: ${out.text}. I have no tool for step 2.`);
    return done("end_turn");
  }
  // ACP has no system prompt of the client's: the outpost's comes ahead of the task, marked as what it is.
  const parts = /^\[[^\]]* instructions for this run\.[^\]]*\]\n\n([\s\S]*?)\n\n\[End of the instructions\. The task follows\.\]\n\n([\s\S]*)$/.exec(text);
  if (parts && !system) system = parts[1];
  messages.push({ role: "user", content: parts ? parts[2] : text });
  try {
    for (;;) {
      if (cancelled) return done("cancelled");
      const blocks = await ask(system, messages);
      messages.push({ role: "assistant", content: blocks });
      const uses = blocks.filter((b) => b.type === "tool_use");
      if (!uses.length) return done("end_turn");
      const results = [];
      for (const u of uses) {
        // Told to stop, it starts no more calls (each still gets its result: the transcript needs one).
        const out = cancelled ? { text: "Not run: cancelled.", failed: true } : await useTool(u.name, u.input);
        results.push({ type: "tool_result", tool_use_id: u.id, content: out.text, ...(out.failed ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    if (cancelled) return done("cancelled");
    send({ id, error: { code: -32603, message: String(e?.message ?? e) } });
  }
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) return; // an answer to something it asked: it asks nothing
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: false }, mcpCapabilities: { http: true, sse: false } }, authMethods: [] } });
  if (m.method === "session/new") {
    mcp = m.params.mcpServers?.[0] ?? null;
    if (mcp?.url) {
      await mcpCall("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "grid-runner", version: "1" } });
      listed = (await mcpCall("tools/list", {}))?.tools?.map((t) => t.name) ?? [];
    }
    return send({ id: m.id, result: { sessionId: "s1", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "grid", options: [{ value: "grid", name: "Grid stand-in" }] }] } });
  }
  if (m.method === "session/set_config_option") return send({ id: m.id, result: {} });
  if (m.method === "session/prompt") return void prompt(m.id, m.params.prompt.map((b) => b.text ?? "").join(""));
  if (m.method === "session/cancel") { cancelled = true; asking?.abort(); return; }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
});
process.stdin.on("end", () => {
  if (process.env.GRID_RUNNER_PIDS && existsSync(`${process.env.GRID_RUNNER_PIDS}.keep-on-end`)) return void setInterval(() => {}, 1000);
  process.exit(0);
});
