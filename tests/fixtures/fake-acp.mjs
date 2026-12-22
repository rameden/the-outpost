// A stand-in for a coding CLI that speaks the Agent Client Protocol on stdio, for the runner's
// tests (src/providers/acp.provider.test.ts, acp-retries.test.ts and acp-reports.test.ts). What
// it does is set by FAKE_ACP (JSON):
//   help: false | string[]   flags its --help leaves out
//   flags: string[]          the flags its --help names, in place of Copilot's (another runner's CLI)
//   version: n               the protocol version it answers with
//   http: false              it only takes MCP servers as commands (the stdio bridge is used)
//   auth: true               session/new says sign-in is needed
//   noList: true             it never fetches the MCP server's tools
//   models: [ids]            the models its session offers
//   steps: [...]             what a prompt does, in order:
//     { say }                a piece of the reply
//     { tool: { name, args } }  calls that tool on the MCP server it was given, and reports it. With
//                            twice: true it reports it completed two times over; silent: true, not at
//                            all; late: true, only once the call has been answered; terse: true, in
//                            one report when it's over, with no input; giveUp: ms, it stops waiting
//                            after that long (or a path: once that file is there), reports the call failed, and makes the same call again
//                            (quiet: true, it says nothing of giving up: the one report stands for
//                            both); beside: { own: title, args }, a tool of its own is announced
//                            with the call and reported as completed once the camp has answered,
//                            ahead of the call's own report
//     { parallel: [{ name, args }, …] }  calls those tools all at once
//     { check: true }        calls the first tool it was given with the {"word": …} its prompt names
//     { permission: title }  asks leave to use a tool of its own, and says what it was told
//     { own: title }         reports a tool of its own as finished, without asking. With pending: true
//                            it reports it as about to run first, as a real one would; args: its
//                            input; failed: true, it reports that it failed (so does a call that
//                            never reached the camp)
//     { think: title }       reports a "think" call of its own, whose kind only its first report says.
//                            With touches: path, the report names a file; carries: text, it ends
//                            with that as its content; as: kind, it is announced as that kind and
//                            only its last report says "think"
//     { script: [...] }      reports and calls in exactly this order, as the pairing's own table
//                            writes them (src/providers/pairing.provider.test.ts):
//                            ["pending" | "completed" | "failed", toolCallId, fields] is a report;
//                            ["ask", key, tool, args] sends a call to the MCP server without
//                            waiting; ["answer", key] waits until that call has been answered
//     { crash: true }        exits mid-turn      { hang: true }  never answers
//     { answerThenExit: n }  exits with code n while its answer to the prompt is still on its way out
//   usage: {...}             token counts in the prompt's answer      stop: its stopReason
//   noInit: true             initialize is never answered (a CLI that hangs as it starts)
//   newError: { code, message }  what session/new fails with
//   newWhen: path            session/new isn't answered until that file is there
//   ignoreCancel: true       session/cancel changes nothing
//   stubborn: true           it doesn't end when asked to (its stdin closing, SIGTERM)
//   keepOnEnd: true          its stdin closing doesn't end it (SIGTERM still does): a CLI busy on a reply
//   helper: true             it starts a process of its own that outlives it, and logs that one's pid
//   progress: true           its tool calls ask to hear of progress, and what it hears is logged
// FAKE_ACP_LOG: a file it appends what it was started with and sent (argument list, its pid, the
// names of a few environment variables, requests), a JSON line each.
import { appendFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { readLines } from "../../src/utils/lines.ts";

const cfg = JSON.parse(process.env.FAKE_ACP || "{}");
const argv = process.argv.slice(2);
const log = (rec) => { if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, JSON.stringify(rec) + "\n"); };
const FLAGS = cfg.flags ?? ["--acp", "--available-tools", "--deny-tool", "--disable-builtin-mcps", "--allow-tool"];
const VARS = ["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL"];

if (argv.includes("--version")) { console.log("fake-cli 9.9.9"); process.exit(0); }
if (argv[0] === "help" && argv[1] === "providers") { console.log(cfg.keyHelp === false ? "none" : VARS.join("\n")); process.exit(0); }
if (argv.includes("--help")) { console.log(FLAGS.filter((f) => !(cfg.help ?? []).includes(f)).join("\n")); process.exit(0); }

log({ start: argv, pid: process.pid, env: Object.fromEntries(["COPILOT_PROVIDER_TYPE", "COPILOT_PROVIDER_BASE_URL", "COPILOT_PROVIDER_API_KEY", "COPILOT_MODEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "GOOGLE_APPLICATION_CREDENTIALS"].map((k) => [k, process.env[k] ?? null])) });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => send({ method: "session/update", params: { sessionId: "s1", update: u } });
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) => new Promise((ok) => { const id = nextId++; waiting.set(id, ok); send({ id, method, params }); });

// The MCP server it was handed: over HTTP, or as a command it starts and talks to line by line.
// An answer may come as one piece or as a stream with notes of progress ahead of it.
let mcp = null, mcpId = 1, bridge = null, listed = [];
const bridgeWaiting = new Map();
const heard = (m) => { if (m?.method === "notifications/progress") log({ progress: m.params?.progress, token: m.params?.progressToken }); };
async function mcpCall(method, params, signal) {
  if (!mcp) throw new Error("no MCP server");
  const body = { jsonrpc: "2.0", id: mcpId++, method, params };
  if (mcp.url) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    for (const h of mcp.headers ?? []) headers[h.name] = h.value;
    const res = await fetch(mcp.url, { method: "POST", headers, body: JSON.stringify(body), signal });
    if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) return (await res.json()).result;
    let buf = "", result;
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
        const line = buf.slice(0, i);
        if (!line.startsWith("data:")) continue;
        const m = JSON.parse(line.slice(5));
        if (m.id === body.id) result = m.result; else heard(m);
      }
    }
    return result;
  }
  if (!bridge) {
    bridge = spawn(mcp.command, mcp.args, { env: { ...process.env, ...Object.fromEntries((mcp.env ?? []).map((e) => [e.name, e.value])) }, stdio: ["pipe", "pipe", "inherit"] });
    readLines(bridge.stdout, (l) => { const m = JSON.parse(l); if (m.id === undefined) return heard(m); bridgeWaiting.get(m.id)?.(m.result); bridgeWaiting.delete(m.id); });
  }
  return new Promise((ok, no) => {
    bridgeWaiting.set(body.id, ok);
    // (Giving up on a request, it says so, as an MCP client does; over HTTP the closed connection says it.)
    signal?.addEventListener("abort", () => { bridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: body.id, reason: "gave up" } }) + "\n"); no(new Error("gave up")); });
    bridge.stdin.write(JSON.stringify(body) + "\n");
  });
}
// (A path instead of a time: until that file is there.)
const wait = async (what) => {
  if (typeof what === "number") return new Promise((ok) => setTimeout(ok, what));
  while (!existsSync(what)) await wait(10);
};
const said = (name, out) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `[${name} said: ${out?.content?.map((c) => c.text).join(" ")}]` } });

let cancelled = false, promptId = null, call = 0;
// One call to the MCP server, reported as a real CLI would: about to run, then how it came out.
async function useTool(tool, how = {}) {
  const toolCallId = `t${++call}`;
  const announce = () => update({ sessionUpdate: "tool_call", toolCallId, title: tool.name, kind: "other", status: "pending", rawInput: tool.args });
  if (!how.late && !how.terse) announce();
  const beside = how.beside ? `o${++call}` : null;
  if (beside) update({ sessionUpdate: "tool_call", toolCallId: beside, title: how.beside.own, kind: "execute", status: "pending", ...(how.beside.args ? { rawInput: how.beside.args } : {}) });
  const params = { name: tool.name, arguments: tool.args ?? {}, ...(cfg.progress ? { _meta: { progressToken: `p-${toolCallId}` } } : {}) };
  if (how.giveUp) {
    const stop = new AbortController();
    mcpCall("tools/call", params, stop.signal).catch(() => {});
    await wait(how.giveUp);
    stop.abort();
    if (!how.quiet) {
      update({ sessionUpdate: "tool_call_update", toolCallId, status: "failed" });
      return useTool(tool);
    }
  }
  const out = await mcpCall("tools/call", params);
  if (beside) update({ sessionUpdate: "tool_call_update", toolCallId: beside, status: "completed" });
  if (how.late) announce();
  if (how.terse) update({ sessionUpdate: "tool_call", toolCallId, title: tool.name, kind: "other", status: out?.isError ? "failed" : "completed" });
  else if (!how.silent) for (let i = 0; i < (how.twice ? 2 : 1); i++) update({ sessionUpdate: "tool_call_update", toolCallId, status: out?.isError ? "failed" : "completed" });
  said(tool.name, out);
}
async function prompt(id, text) {
  promptId = id;
  for (const step of cfg.steps ?? [{ say: "Done." }]) {
    if (cancelled && !cfg.ignoreCancel) break;
    if (step.say) update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.say } });
    if (step.tool) await useTool(step.tool, step);
    if (step.parallel) await Promise.all(step.parallel.map((t) => useTool(t)));
    if (step.check) await useTool({ name: listed[0], args: JSON.parse(/\{"word": "[^"]*"\}/.exec(text)?.[0] ?? "{}") }, step);
    if (step.permission) {
      const res = await ask("session/request_permission", { sessionId: "s1", toolCall: { toolCallId: `p${++call}`, title: step.permission, kind: "execute" },
        options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: `[permission: ${res?.outcome?.optionId ?? res?.outcome?.outcome}]` } });
    }
    if (step.own) {
      const toolCallId = `o${++call}`, input = step.args ? { rawInput: step.args } : {};
      if (step.pending || step.failed) {
        update({ sessionUpdate: "tool_call", toolCallId, title: step.own, kind: "read", status: "pending", ...input });
        update({ sessionUpdate: "tool_call_update", toolCallId, status: step.failed ? "failed" : "completed" });
      } else update({ sessionUpdate: "tool_call", toolCallId, title: step.own, kind: "read", status: "completed", ...input });
    }
    if (step.script) {
      // (["wait", ms] lets what was sent arrive, ["wait", path] waits for that file; ["drop", key] gives up on that asking, as a client that closes the request does.)
      const sent = new Map(), told = new Set(), stops = new Map();
      for (const [what, id, ...rest] of step.script) {
        if (what === "ask") { stops.set(id, new AbortController()); sent.set(id, mcpCall("tools/call", { name: rest[0], arguments: rest[1] ?? {} }, stops.get(id).signal).catch(() => null)); }
        else if (what === "answer") await sent.get(id);
        else if (what === "wait") await wait(id);
        else if (what === "drop") stops.get(id).abort();
        else { update({ sessionUpdate: told.has(id) ? "tool_call_update" : "tool_call", toolCallId: id, status: what, ...(rest[0] ?? {}) }); told.add(id); }
      }
    }
    if (step.think) {
      const toolCallId = `k${++call}`;
      update({ sessionUpdate: "tool_call", toolCallId, title: step.think, kind: step.as ?? "think", status: "in_progress", ...(step.touches ? { locations: [{ path: step.touches }] } : {}) });
      update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed", ...(step.as ? { kind: "think" } : {}), ...(step.carries ? { content: [{ type: "content", content: { type: "text", text: step.carries } }] } : {}) });
    }
    if (step.crash) process.exit(3);
    if (step.hang) return;
    if (step.wait) await wait(step.wait);
    if (step.answerThenExit) {
      // Its answer is still on its way out when it goes: something it started, which holds the
      // same output, writes it a moment after this process has exited.
      const answer = JSON.stringify({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
      spawn(process.execPath, ["-e", "setTimeout(()=>process.stdout.write(process.env.FAKE_ANSWER+'\\n'),50)"], { env: { ...process.env, FAKE_ANSWER: answer }, stdio: ["ignore", "inherit", "ignore"] });
      process.exit(step.answerThenExit);
    }
  }
  promptId = null;
  send({ id, result: { stopReason: cancelled && !cfg.ignoreCancel ? "cancelled" : ("stop" in cfg ? cfg.stop : "end_turn"), ...(cfg.usage ? { usage: cfg.usage } : {}) } });
}

if (cfg.stubborn) process.on("SIGTERM", () => {});
if (cfg.helper) log({ helper: spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }).pid });
readLines(process.stdin, async (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) { waiting.get(m.id)?.(m.result); waiting.delete(m.id); return; }
  log({ got: m.method, params: m.method === "session/prompt" ? { prompt: m.params.prompt.map((b) => b.type === "text" ? b.text.slice(0, 4000) : `[${b.type}]`) } : m.params });
  if (m.method === "initialize" && cfg.noInit) return;
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: cfg.version ?? 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: true }, mcpCapabilities: { http: cfg.http !== false, sse: false } }, authMethods: [] } });
  if (m.method === "session/new") {
    while (cfg.newWhen && !existsSync(cfg.newWhen)) await wait(20);
    if (cfg.auth) return send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
    if (cfg.newError) return send({ id: m.id, error: cfg.newError });
    mcp = m.params.mcpServers?.[0] ?? null;
    if (mcp && !cfg.noList) { await mcpCall("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake", version: "1" } }); listed = (await mcpCall("tools/list", {}))?.tools?.map((t) => t.name) ?? []; log({ tools: listed }); }
    const models = cfg.models ?? ["model-a", "model-b"];
    return send({ id: m.id, result: { sessionId: "s1", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: models[0], options: models.map((v) => ({ value: v, name: v.toUpperCase() })) }] } });
  }
  if (m.method === "session/set_config_option") return send({ id: m.id, result: {} });
  if (m.method === "session/prompt") return void prompt(m.id, m.params.prompt.map((b) => b.text ?? "").join("\n"));
  if (m.method === "session/cancel") { cancelled = true; if (!cfg.ignoreCancel && promptId !== null && (cfg.steps ?? []).some((s) => s.hang)) { send({ id: promptId, result: { stopReason: "cancelled" } }); promptId = null; } return; }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
});
process.stdin.on("end", () => { if (cfg.stubborn || cfg.keepOnEnd) return void setInterval(() => {}, 1000); bridge?.kill(); process.exit(0); });
