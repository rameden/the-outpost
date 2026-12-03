// A stand-in for a coding CLI that speaks the Agent Client Protocol on stdio, for the runner's
// tests (src/providers/acp.provider.test.ts). What it does is set by FAKE_ACP (JSON):
//   help: false | string[]   flags its --help leaves out
//   version: n               the protocol version it answers with
//   http: false              it only takes MCP servers as commands (the stdio bridge is used)
//   auth: true               session/new says sign-in is needed
//   noList: true             it never fetches the MCP server's tools
//   models: [ids]            the models its session offers
//   steps: [...]             what a prompt does, in order:
//     { say }                a piece of the reply
//     { tool: { name, args } }  calls that tool on the MCP server it was given
//     { permission: title }  asks leave to use a tool of its own, and says what it was told
//     { own: title }         reports a tool of its own as finished, without asking
//     { crash: true }        exits mid-turn      { hang: true }  never answers
//   usage: {...}             token counts in the prompt's answer      stop: its stopReason
// FAKE_ACP_LOG: a file it appends what it was started with and sent (argument list, the names of
// a few environment variables, requests), a JSON line each.
import { appendFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const cfg = JSON.parse(process.env.FAKE_ACP || "{}");
const argv = process.argv.slice(2);
const log = (rec) => { if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(rec) + "\n"); };
const FLAGS = ["--acp", "--available-tools", "--deny-tool", "--disable-builtin-mcps", "--allow-tool"];
const VARS = ["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL"];

if (argv.includes("--version")) { console.log("fake-cli 9.9.9"); process.exit(0); }
if (argv[0] === "help" && argv[1] === "providers") { console.log(cfg.keyHelp === false ? "none" : VARS.join("\n")); process.exit(0); }
if (argv.includes("--help")) { console.log(FLAGS.filter((f) => !(cfg.help ?? []).includes(f)).join("\n")); process.exit(0); }

log({ start: argv, env: Object.fromEntries(["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"].map((k) => [k, process.env[k] ?? null])) });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => send({ method: "session/update", params: { sessionId: "s1", update: u } });
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) => new Promise((ok) => { const id = nextId++; waiting.set(id, ok); send({ id, method, params }); });

// The MCP server it was handed: over HTTP, or as a command it starts and talks to line by line.
let mcp = null, mcpId = 1, bridge = null;
const bridgeWaiting = new Map();
async function mcpCall(method, params) {
  if (!mcp) throw new Error("no MCP server");
  const body = { jsonrpc: "2.0", id: mcpId++, method, params };
  if (mcp.url) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    for (const h of mcp.headers ?? []) headers[h.name] = h.value;
    const res = await fetch(mcp.url, { method: "POST", headers, body: JSON.stringify(body) });
    return (await res.json()).result;
  }
  if (!bridge) {
    bridge = spawn(mcp.command, mcp.args, { env: { ...process.env, ...Object.fromEntries((mcp.env ?? []).map((e) => [e.name, e.value])) }, stdio: ["pipe", "pipe", "inherit"] });
    createInterface({ input: bridge.stdout }).on("line", (l) => { const m = JSON.parse(l); bridgeWaiting.get(m.id)?.(m.result); bridgeWaiting.delete(m.id); });
  }
  return new Promise((ok) => { bridgeWaiting.set(body.id, ok); bridge.stdin.write(JSON.stringify(body) + "\n"); });
}

let cancelled = false, promptId = null, call = 0;
async function prompt(id) {
  promptId = id;
  for (const step of cfg.steps ?? [{ say: "Done." }]) {
    if (cancelled) break;
    if (step.say) update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.say } });
    if (step.tool) {
      const toolCallId = `t${++call}`;
      update({ sessionUpdate: "tool_call", toolCallId, title: step.tool.name, kind: "other", status: "pending", rawInput: step.tool.args });
      const out = await mcpCall("tools/call", { name: step.tool.name, arguments: step.tool.args ?? {} });
      update({ sessionUpdate: "tool_call_update", toolCallId, status: out?.isError ? "failed" : "completed" });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `[${step.tool.name} said: ${out?.content?.map((c) => c.text).join(" ")}]` } });
    }
    if (step.permission) {
      const res = await ask("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: `p${++call}`, title: step.permission, kind: "execute" },
        options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `[permission: ${res?.outcome?.optionId ?? res?.outcome?.outcome}]` } });
    }
    if (step.own) update({ sessionUpdate: "tool_call", toolCallId: `o${++call}`, title: step.own, kind: "read", status: "completed" });
    if (step.crash) process.exit(3);
    if (step.hang) return;
    if (step.wait) await new Promise((ok) => setTimeout(ok, step.wait));
  }
  promptId = null;
  send({ id, result: { stopReason: cancelled ? "cancelled" : cfg.stop ?? "end_turn", ...(cfg.usage ? { usage: cfg.usage } : {}) } });
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) { waiting.get(m.id)?.(m.result); waiting.delete(m.id); return; }
  log({ got: m.method, params: m.method === "session/prompt" ? { prompt: m.params.prompt.map((b) => b.type === "text" ? b.text.slice(0, 4000) : `[${b.type}]`) } : m.params });
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: cfg.version ?? 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: true }, mcpCapabilities: { http: cfg.http !== false, sse: false } }, authMethods: [] } });
  if (m.method === "session/new") {
    if (cfg.auth) return send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
    mcp = m.params.mcpServers?.[0] ?? null;
    if (mcp && !cfg.noList) { await mcpCall("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake", version: "1" } }); log({ tools: (await mcpCall("tools/list", {}))?.tools?.map((t) => t.name) }); }
    const models = cfg.models ?? ["model-a", "model-b"];
    return send({ id: m.id, result: { sessionId: "s1", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: models[0], options: models.map((v) => ({ value: v, name: v.toUpperCase() })) }] } });
  }
  if (m.method === "session/set_config_option") return send({ id: m.id, result: {} });
  if (m.method === "session/prompt") return void prompt(m.id);
  if (m.method === "session/cancel") { cancelled = true; if (promptId !== null && (cfg.steps ?? []).some((s) => s.hang)) { send({ id: promptId, result: { stopReason: "cancelled" } }); promptId = null; } return; }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
});
process.stdin.on("end", () => { bridge?.kill(); process.exit(0); });
