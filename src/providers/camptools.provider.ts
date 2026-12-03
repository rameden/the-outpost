// The camp's own tools as an MCP server, for the runtimes that are a CLI rather than a model API:
// Claude Code (claude-code.provider.ts, inside this process) and the runners that speak the Agent
// Client Protocol (acp.provider.ts, over a local HTTP port). The CLI's own shell and file tools are
// switched off and these are what it works with, so every approval, boundary, checkpoint and
// journal entry is the camp's, whichever CLI is asking.
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { spillOutput } from "../stores/spill.store.js";
import type { Tool, ToolOutput } from "../tools/tools.tool.js";
import { clipOutput } from "../utils/tool-output.js";

export function toMcpContent(out: ToolOutput) {
  if (typeof out === "string") return [{ type: "text" as const, text: out }];
  return out.map((b: any) => {
    if (b.type === "text") return { type: "text" as const, text: b.text };
    if (b.type === "image" && b.source?.type === "base64") return { type: "image" as const, data: b.source.data, mimeType: b.source.media_type };
    if (b.type === "document") return { type: "text" as const, text: "[A PDF was attached. PDFs can't be shown on this runtime; read its text another way or ask the user.]" };
    return { type: "text" as const, text: JSON.stringify(b).slice(0, 2000) };
  });
}

// Tools a CLI may run at the same time when the model calls several in one turn. Claude Code runs
// tools one after another unless they're marked read-only, so without this two quests sent
// together set out in a queue, and five file reads are five round trips. dispatch is on the list
// because quests are built to run side by side (the camp's own limit on quests at once still
// holds); the rest only read. Anything that writes, runs a command, or asks you stays one at a time.
export const SIDE_BY_SIDE = new Set(["dispatch", "dispatch_helper", "read_file", "view_file", "list_dir", "glob", "grep", "outline", "git", "pull_request", "recall", "jira", "linear"]);

export type CampMcpOptions = {
  name?: string;                                // the server's name, as the CLI sees it
  inContext: <R>(fn: () => R) => R;             // handlers run in the run's own context, so budgets, quests, and Stop work across tool calls
  note?: () => string | null;                   // a heads-up that rides along with a result (near the turn limit, something you said)
  spillAs?: string;                             // whose long output this is (spill.store.ts)
  // Called as each call arrives; a string refuses it with that message (the tool doesn't run).
  before?: (name: string, input: unknown) => string | null;
  after?: (name: string, input: unknown, output: ToolOutput | null, error?: string) => void;
};

export function campMcp(tools: Tool[], o: CampMcpOptions): McpServer {
  const server = new McpServer({ name: o.name ?? "camp", version: "1.0.0" }, { capabilities: { tools: {} } });
  const handlers = new Map<string, NonNullable<Tool["run"]>>();
  const listed: { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint: true } }[] = [];
  for (const t of tools) {
    if (!t.run || !("name" in t.def) || !("input_schema" in t.def)) continue;
    handlers.set(t.def.name, t.run);
    listed.push({ name: t.def.name, description: t.def.description, inputSchema: t.def.input_schema as Record<string, unknown>,
      ...(SIDE_BY_SIDE.has(t.def.name) ? { annotations: { readOnlyHint: true as const } } : {}) });
  }
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed as any }));
  server.server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name, input = req.params.arguments ?? {};
    const handler = handlers.get(name);
    if (!handler) return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
    const refused = o.before?.(name, input);
    if (refused) return { content: [{ type: "text", text: refused }], isError: true };
    try {
      const out = await o.inContext(() => handler(input));
      o.after?.(name, input, out);
      const extra = o.note?.() ?? null;
      return { content: [...toMcpContent(o.spillAs ? spillOutput(out, o.spillAs) : clipOutput(out)), ...(extra ? [{ type: "text" as const, text: extra }] : [])] };
    } catch (err: any) {
      const text = `Error: ${err?.stderr || err?.message || err}`;
      o.after?.(name, input, null, text);
      return { content: [{ type: "text", text }], isError: true };
    }
  });
  return server;
}

// The same tools on a port of this machine's own, for a CLI in another process. Only 127.0.0.1,
// and only a caller that knows the address's secret part (made here, new for every run) is
// answered. Each request gets a server of its own, which is what the transport asks of a server
// that keeps no session; the tools and their handlers are the run's, shared by all of them.
export type CampMcpHttp = { url: string; token: string; close: () => Promise<void>; listed: () => number };
export async function serveCampMcp(tools: Tool[], o: CampMcpOptions): Promise<CampMcpHttp> {
  const token = randomBytes(24).toString("hex");
  let listed = 0;
  const http: Server = createServer(async (req, res) => {
    try {
      if (req.url !== `/mcp/${token}` || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
      if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }).end(); return; }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
      if ([body].flat().some((m: any) => m?.method === "tools/list")) listed++;
      const server = campMcp(tools, o);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) res.writeHead(400).end();
    }
  });
  await new Promise<void>((ok, no) => { http.once("error", no); http.listen(0, "127.0.0.1", ok); });
  const port = (http.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/mcp/${token}`, token, listed: () => listed,
    close: () => new Promise<void>((ok) => { http.closeAllConnections?.(); http.close(() => ok()); }),
  };
}

// For a CLI that only starts MCP servers as commands: a few lines of Node that pass each line it
// is given to the port above and print what comes back. The address and its secret reach it in
// its environment, never on its command line.
export const STDIO_BRIDGE = [
  "const rl=require('node:readline').createInterface({input:process.stdin});",
  "const u=process.env.OUTPOST_MCP_URL,t=process.env.OUTPOST_MCP_TOKEN;let q=Promise.resolve();",
  "rl.on('line',(l)=>{if(!l.trim())return;q=q.then(async()=>{try{",
  "const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+t},body:l});",
  "const b=(await r.text()).trim();if(b)process.stdout.write(b.replace(/\\n/g,' ')+'\\n');",
  "}catch(e){try{const m=JSON.parse(l);if(m&&m.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32000,message:String(e&&e.message||e)}})+'\\n');}catch{}}});});",
  "rl.on('close',()=>q.then(()=>process.exit(0)));",
].join("");
