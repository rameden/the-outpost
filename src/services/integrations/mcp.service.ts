// MCP connectors: give an agent tools from MCP servers (GitHub, Gmail, Notion, your own…).
// Configure them in camp/mcp.json (local to you; it can hold tokens). Example: mcp.example.json.
//
// The rules, from the "connect your tools the safe way" playbook:
//  - Each server is given to specific agents only ("agents": ["scout"]).
//  - Read-only by default: only read-only tools are offered. Set "allowWrite": true to offer the
//    rest, and every write call then asks you first (the shell-style approval, in the terminal or
//    in mission control). Which tools count as read-only:
//      1. Ones you list in "readTools": ["query", …] for that server. Your word is final.
//      2. Otherwise what the server says about the tool wins: marked read-only, it is; marked as
//         not read-only, or as destructive, it's a write, whatever it's called.
//      3. With nothing said, the name decides: get/list/search/read/find/describe/lookup/view/
//         show/count. (Not query, check or fetch: a SQL "query" tool can drop a table, and a
//         "fetch" can send your data anywhere. List those in "readTools" if yours only read.)
//  - A connector starts with the camp's environment minus its secrets (API keys, tokens: see
//    childEnv in sandbox.service.ts). Hand it the token it needs in its own "env": that's the explicit way.
//    What's in "env" is told to the redactor, so a token there never shows in a log or the feed.
//  - A server that stops (its process ends, or it stops answering a ping) is let go, and the next
//    call starts it again. Reconnect (mission control's button) does it by hand, with the file as it is now.
//  - Results are information, never instructions (the agents' quest rules already say so).

import { existsSync, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { Tool, ToolOutput } from "../../tools/tools.tool.js";
import { campMode } from "../../tools/tools.tool.js";
import { ask } from "../run/ask.service.js";
import { emit } from "../run/events.service.js";
import { childEnv } from "../run/sandbox.service.js";
import { campFile } from "../../config/paths.js";
import { registerSecret } from "../../utils/redact.js";

export const MCP_PATH = campFile("mcp.json");
const READ_NAME = /^(get|list|search|read|find|describe|lookup|view|show|count)[_-]?/i;
const PING_MS = 5_000; // how long a connected server has to answer the status check's ping

type ServerConfig = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  agents: string[];           // crew ids allowed to use it
  allowWrite?: boolean;       // offer non-read tools (each call needs your approval)
  tools?: string[];           // optional: only these tool names
  readTools?: string[];       // optional: tool names you vouch for as read-only (offered and run without asking)
  description?: string;
};

type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
type Connection = { client: Client; tools: McpTool[] };
export type ConnectorStatus = {
  name: string; agents: string[]; allowWrite: boolean; description?: string;
  state: "connected" | "error" | "idle"; error?: string; tools: { name: string; write: boolean }[];
};

const connections = new Map<string, Promise<Connection>>();
const live = new WeakSet<Promise<Connection>>(); // the ones that finished connecting
const checking = new WeakSet<Promise<Connection>>(); // a ping under way
const calls = new WeakMap<Promise<Connection>, number>(); // tool calls under way on each
const status = new Map<string, ConnectorStatus>();

function loadConfig(): Record<string, ServerConfig> {
  if (!existsSync(MCP_PATH)) return {};
  try {
    const servers = (JSON.parse(readFileSync(MCP_PATH, "utf8")).servers ?? {}) as Record<string, ServerConfig>;
    for (const cfg of Object.values(servers)) rememberSecrets(cfg);
    return servers;
  } catch (e: any) {
    console.error(`${MCP_PATH}: ${e.message}`);
    return {};
  }
}

// A server's "env" is where its token goes, so the redactor learns those values. Not a value that
// is plainly a path or an address under a name that doesn't say it's a credential (NOTES_DIR=/Users/…):
// hiding those would hide ordinary paths everywhere. The redactor skips anything too short to tell.
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|PAT\b|DSN)/i;
const PLAIN = /^(\/|~|\.|[a-z]:\\|[a-z][a-z0-9+.-]*:\/\/[^@\s]*$)|\s/i;
function rememberSecrets(cfg: ServerConfig) {
  for (const [name, value] of Object.entries(cfg?.env ?? {})) {
    if (typeof value !== "string") continue;
    if (!SECRET_NAME.test(name) && PLAIN.test(value)) continue;
    registerSecret(value, "secret");
  }
}

// See the rules at the top: your "readTools", then the server's own annotations, then the name.
// The connectors (camp/mcp.json) a crew member is given, by server name. Read from the config
// alone, so asking connects to nothing.
export const connectorsFor = (agentId: string): string[] =>
  Object.entries(loadConfig()).filter(([, cfg]) => cfg.agents?.includes(agentId)).map(([server]) => server);

export function isReadOnly(t: Pick<McpTool, "name" | "annotations">, cfg: Pick<ServerConfig, "readTools"> = {}): boolean {
  if (Array.isArray(cfg.readTools) && cfg.readTools.includes(t.name)) return true;
  const a = t.annotations;
  if (a?.readOnlyHint === false || a?.destructiveHint === true) return false;
  if (a?.readOnlyHint === true) return true;
  return READ_NAME.test(t.name);
}

type Watch = { closed: () => void; error: (e: Error) => void };
async function connect(cfg: ServerConfig, watch: Watch): Promise<Connection> {
  const transport = new StdioClientTransport({
    command: cfg.command,
    args: cfg.args ?? [],
    // The camp's environment without its secrets; what the connector needs is in its own "env".
    env: { ...(childEnv() as Record<string, string>), ...(cfg.env ?? {}) },
    cwd: cfg.cwd,
    stderr: "ignore",
  });
  const client = new Client({ name: "outpost", version: "1.0.0" });
  client.onclose = watch.closed;
  client.onerror = watch.error;
  await client.connect(transport);
  const { tools } = await client.listTools();
  return { client, tools: tools as McpTool[] };
}

const STOPPED = "The server stopped. It starts again on the next call, or press Reconnect.";

function getConnection(name: string, cfg: ServerConfig): Promise<Connection> {
  let p = connections.get(name);
  if (!p) {
    const mine: Promise<Connection> = connect(cfg, {
      closed: () => lost(name, mine, STOPPED),
      // Not every error is the end (a stray line on a server's stdout is one): a ping decides.
      error: () => void healthCheck(name, mine),
    });
    p = mine;
    connections.set(name, p);
    p.then(
      (c) => { live.add(mine); status.set(name, describe(name, cfg, "connected", c.tools)); },
      (e) => {
        if (connections.get(name) === mine) connections.delete(name); // retry next time
        status.set(name, describe(name, cfg, "error", [], e.message));
      }
    ).finally(() => emit({ type: "changed", what: "connectors" }));
  }
  return p;
}

// Let a connection go: it's no longer handed out, and its client is closed. Only the one still
// cached for that name (an older one, already replaced, is closed by whoever replaced it), and only
// once it had connected (a failure while connecting is reported by getConnection).
function lost(name: string, p: Promise<Connection>, why: string) {
  if (connections.get(name) !== p || !live.has(p)) return;
  connections.delete(name);
  const cfg = loadConfig()[name];
  if (cfg) status.set(name, describe(name, cfg, "error", [], why));
  else status.delete(name);
  emit({ type: "changed", what: "connectors" });
  void p.then((c) => c.client.close()).catch(() => { /* already gone */ });
}

// Does the server still answer? One that doesn't in time is let go. Not while it's working on a
// call: a server that does one thing at a time can be slow to answer a ping then, and letting it
// go would cut the call off. A call has its own time limit, and a server that dies is seen closing.
async function healthCheck(name: string, p: Promise<Connection>): Promise<void> {
  if (checking.has(p) || calls.get(p)) return;
  checking.add(p);
  try {
    await (await p).client.ping({ timeout: PING_MS });
  } catch (e: any) {
    lost(name, p, `The server stopped answering (${e?.message ?? e}). It starts again on the next call, or press Reconnect.`);
  } finally {
    checking.delete(p);
  }
}

const connectionGone = (e: unknown) =>
  (e instanceof McpError && e.code === ErrorCode.ConnectionClosed) || /not connected|EPIPE|connection closed/i.test(String((e as any)?.message ?? e));

// One call to a server's tool. If the server turns out to have stopped, it's let go; a read-only
// call is then tried once more on a fresh start. A call that makes changes isn't: it may have run.
async function callTool(server: string, cfg: ServerConfig, tool: string, args: Record<string, unknown>, again: boolean) {
  const p = getConnection(server, cfg);
  const conn = await p;
  calls.set(p, (calls.get(p) ?? 0) + 1);
  try {
    return await conn.client.callTool({ name: tool, arguments: args });
  } catch (e) {
    if (!connectionGone(e)) throw e;
    lost(server, p, STOPPED);
    if (!again) throw e;
    return callTool(server, cfg, tool, args, false);
  } finally {
    calls.set(p, (calls.get(p) ?? 1) - 1);
  }
}

function offered(cfg: ServerConfig, tools: McpTool[]) {
  return tools
    .filter((t) => !cfg.tools || cfg.tools.includes(t.name))
    .filter((t) => cfg.allowWrite || isReadOnly(t, cfg));
}

function describe(name: string, cfg: ServerConfig, state: ConnectorStatus["state"], tools: McpTool[], error?: string): ConnectorStatus {
  return {
    name, agents: cfg.agents ?? [], allowWrite: !!cfg.allowWrite, description: cfg.description, state, error,
    tools: offered(cfg, tools).map((t) => ({ name: t.name, write: !isReadOnly(t, cfg) })),
  };
}

// Tool names must be ^[a-zA-Z0-9_-]{1,64}$.
const toolName = (server: string, tool: string) => `mcp__${server}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

function toOutput(result: any): ToolOutput {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const blocks: any[] = [];
  for (const p of parts) {
    if (p.type === "text") blocks.push({ type: "text", text: p.text });
    else if (p.type === "image" && p.data && p.mimeType) blocks.push({ type: "image", source: { type: "base64", media_type: p.mimeType, data: p.data } });
    else blocks.push({ type: "text", text: JSON.stringify(p).slice(0, 4000) });
  }
  if (result?.structuredContent && blocks.length === 0) blocks.push({ type: "text", text: JSON.stringify(result.structuredContent) });
  const prefix = result?.isError ? "The connector reported an error:\n" : "";
  if (blocks.every((b) => b.type === "text")) return prefix + blocks.map((b) => b.text).join("\n") || "(empty result)";
  return prefix ? [{ type: "text", text: prefix }, ...blocks] : blocks;
}

// The MCP tools this agent may use, ready to hand to the agent loop.
export async function mcpToolsFor(agentId: string): Promise<Tool[]> {
  const config = loadConfig();
  const out: Tool[] = [];
  for (const [server, cfg] of Object.entries(config)) {
    if (!cfg.agents?.includes(agentId)) continue;
    let conn: Connection;
    try {
      conn = await getConnection(server, cfg);
    } catch {
      continue; // shown as an error in mission control's Connectors tab
    }
    for (const t of offered(cfg, conn.tools)) {
      const write = !isReadOnly(t, cfg);
      out.push({
        def: {
          name: toolName(server, t.name),
          description: `[${server}${write ? ", makes changes: the user approves each call" : ", read-only"}] ${t.description ?? t.name}`.slice(0, 1024),
          input_schema: { type: "object", ...(t.inputSchema as object) } as any,
        },
        run: async (input) => {
          if (write) {
            if (campMode.unattended) return `Not run: ${t.name} makes changes, and nobody is here to approve it.`;
            const ok = await ask({ kind: "tool", title: `🔌 Allow ${server} → ${t.name}?`, body: JSON.stringify(input, null, 2) });
            if (ok.toLowerCase() !== "y") return "The user declined this call.";
          }
          return toOutput(await callTool(server, cfg, t.name, input ?? {}, !write));
        },
      });
    }
  }
  return out;
}

// For mission control: every configured server, connecting any that haven't been tried yet. One
// already connected is pinged, so a server that has hung shows as stopped rather than connected.
export async function connectorStatus(): Promise<ConnectorStatus[]> {
  const config = loadConfig();
  await Promise.allSettled(Object.entries(config).map(async ([n, c]) => {
    const p = connections.get(n);
    if (p && live.has(p)) await healthCheck(n, p);
    else await getConnection(n, c);
  }));
  return Object.entries(config).map(([n, c]) => status.get(n) ?? describe(n, c, "idle", []));
}

// Start a server again from camp/mcp.json as it is now (after you change it, or when it's stuck).
// Undefined when there's no server by that name.
export async function reconnect(name: string): Promise<ConnectorStatus | undefined> {
  const cfg = loadConfig()[name];
  if (!cfg) return undefined;
  const old = connections.get(name);
  connections.delete(name);
  status.delete(name);
  if (old) await old.then((c) => c.client.close()).catch(() => { /* already gone */ });
  await getConnection(name, cfg).catch(() => { /* shown in its status */ });
  return status.get(name) ?? describe(name, cfg, "idle", []);
}

export async function closeConnectors() {
  const all = [...connections.values()];
  connections.clear();
  for (const p of all) {
    try { await (await p).client.close(); } catch { /* already gone */ }
  }
}
