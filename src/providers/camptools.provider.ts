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
import { canonical } from "../services/run/oplog.service.js";
import { askingFor } from "../services/run/context.service.js";
import { noSuchTool } from "../services/run/webaccess.service.js";
import { pdfTextKnown, readPdfs } from "../services/run/pdftext.service.js";

export function toMcpContent(out: ToolOutput) {
  if (typeof out === "string") return [{ type: "text" as const, text: out }];
  return out.map((b: any) => {
    if (b.type === "text") return { type: "text" as const, text: b.text };
    if (b.type === "image" && b.source?.type === "base64") return { type: "image" as const, data: b.source.data, mimeType: b.source.media_type };
    if (b.type === "document") return { type: "text" as const, text: pdfTextKnown(b.source?.data) ?? "[A PDF was attached. PDFs can't be shown on this runtime; read its text another way or ask the user.]" };
    return { type: "text" as const, text: JSON.stringify(b).slice(0, 2000) };
  });
}

// Tools a CLI may run at the same time when the model calls several in one turn. Claude Code runs
// tools one after another unless they're marked read-only, so without this two quests sent
// together set out in a queue, and five file reads are five round trips. dispatch is on the list
// because quests are built to run side by side (the camp's own limit on quests at once still
// holds); the rest only read (process_output moves only its caller's own place in the output). Anything that writes, runs a command, or asks you stays one at a time.
export const SIDE_BY_SIDE = new Set(["dispatch", "dispatch_helper", "read_file", "view_file", "list_dir", "glob", "grep", "outline", "symbols", "find_references", "diagnostics", "process_output", "process_list", "git", "pull_request", "recall", "jira", "linear"]);

// The result of a call that was still to start when you pressed Stop: it isn't run.
export const NOT_RUN_STOPPED = "[Not run: the run was stopped before this call started.]";

// One call, as whoever is serving the tools knows it: id is the name `before` gave it.
export type CampCall = { id: string; name: string; input: unknown };
export type CampMcpOptions = {
  name?: string;                                // the server's name, as the CLI sees it
  inContext: <R>(fn: () => R) => R;             // handlers run in the run's own context, so budgets, quests, and Stop work across tool calls
  note?: () => string | null;                   // a heads-up that rides along with a result (near the turn limit, something you said)
  spillAs?: string;                             // whose long output this is (spill.store.ts)
  // Called as a call is about to run (after its wait in line, when it had one). refuse: it isn't
  // run, and that is its answer. id: a name for this call, handed back to `after` with its result,
  // so two calls under way at once are never mixed up.
  before?: (name: string, input: unknown) => { refuse: string } | { id: string } | void;
  // unheard: whoever asked had stopped waiting by the time it was answered (its connection had
  // closed, or it had cancelled the request), so the answer reached nobody.
  after?: (call: CampCall, output: ToolOutput | null, error?: string, unheard?: boolean) => void;
  // A call the same as one still running (below): told as it arrives, and what it returns is
  // called with how the first one came out, and whether this asking was still waiting for it.
  repeat?: (name: string, input: unknown) => ((failed: boolean, unheard: boolean) => void) | void;
  // Aborted when the run is over, however it ended (done, failed, stopped, the CLI gone): every
  // question its calls still wait on is withdrawn (askingFor, context.service.ts).
  over?: AbortSignal;
};

// What the calls of one run share, however many servers answer them (over HTTP each request gets
// a server of its own):
//   - a line. A CLI may send several calls at once. The ones in SIDE_BY_SIDE run together; any
//     other waits for the one ahead of it, as in the camp's own loop (agent.service.ts), so two
//     commands never trip over each other and two approvals never ask at once.
//   - the calls under way, for a CLI in another process (join). A call can outlast that CLI's
//     patience (a quest, an approval waiting on you): it gives up and the model asks again, while
//     the first is still running. The second isn't run: it waits for the first and gets its
//     answer, so nothing is done twice. (The same goes for two calls the same sent at once.)
//     waiting: how many such askings wait for it now.
//   - which call holds the line, where calls are joined. One given up on, that nothing else waits
//     for, is withdrawn from (its question comes down) when the CLI sends another call that would
//     wait behind it: the CLI has moved on, so nobody is left to hear what a yes would do.
type Answer = { content: ReturnType<typeof toMcpContent>; isError?: true };
type Running = { answer: Promise<Answer>; waiting: number };
type Holder = { forgotten: () => boolean; withdraw: () => void };
export type CampLine = { tail: Promise<void>; running: Map<string, Running>; join: boolean; holder?: Holder };
export const campLine = (join = false): CampLine => ({ tail: Promise.resolve(), running: new Map(), join });

// While a call runs, a CLI that asked to hear of progress (a progressToken on the call) is told
// every so often that it's still going. A client may count that against its own time limit, or
// not: that is the client's to decide.
let progressEvery = 15_000;
export function setCampProgressForTests(ms: number | null) { progressEvery = ms ?? 15_000; }

const NEVER = new AbortController().signal;

// left: for a server on a port, whether the request by that id has been given up by whoever sent it.
export function campMcp(tools: Tool[], o: CampMcpOptions, line: CampLine = campLine(), left?: (requestId: string | number) => boolean): McpServer {
  const server = new McpServer({ name: o.name ?? "camp", version: "1.0.0" }, { capabilities: { tools: {} } });
  const handlers = new Map<string, NonNullable<Tool["run"]>>();
  const listed: { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: { readOnlyHint: true } }[] = [];
  for (const t of tools) {
    if (!t.run || !("name" in t.def) || !("input_schema" in t.def)) continue;
    handlers.set(t.def.name, t.run);
    listed.push({ name: t.def.name, description: t.def.description, inputSchema: t.def.input_schema as Record<string, unknown>,
      ...(SIDE_BY_SIDE.has(t.def.name) ? { annotations: { readOnlyHint: true as const } } : {}) });
  }
  const failed = (text: string): Answer => ({ content: [{ type: "text", text }], isError: true });
  // cut: aborted once nobody is waiting for this call (or the run is over): its questions are withdrawn.
  const runOne = async (name: string, input: unknown, gone: () => boolean, cut: AbortSignal): Promise<Answer> => {
    const handler = handlers.get(name);
    const went = o.before?.(name, input);
    if (went && "refuse" in went) return failed(went.refuse);
    const call: CampCall = { id: went?.id ?? "", name, input };
    const broke = (text: string) => { o.after?.(call, null, text, gone()); return failed(text); };
    if (!handler) return broke(noSuchTool(name));
    let out: ToolOutput;
    try { out = await o.inContext(() => askingFor(cut, () => handler(input))); }
    catch (err: any) { return broke(`Error: ${err?.stderr || err?.message || err}`); }
    o.after?.(call, out, undefined, gone());
    // (Nobody is waiting for this result any more: nothing rides along with it, to be counted as read.)
    const extra = gone() ? null : o.note?.() ?? null;
    // A PDF can't ride an MCP result, so it goes as its text, read here before the result is put together.
    if (Array.isArray(out)) await readPdfs([{ content: out }]);
    return { content: [...toMcpContent(o.spillAs ? spillOutput(out, o.spillAs) : clipOutput(out)), ...(extra ? [{ type: "text" as const, text: extra }] : [])] };
  };
  const inLine = async (name: string, input: unknown, gone: () => boolean, cut: AbortSignal, me?: Holder): Promise<Answer> => {
    if (SIDE_BY_SIDE.has(name)) return runOne(name, input, gone, cut);
    if (line.holder?.forgotten()) line.holder.withdraw();
    const ahead = line.tail;
    let done!: () => void;
    line.tail = new Promise<void>((ok) => { done = ok; });
    await ahead;
    if (me) line.holder = me;
    try { return await runOne(name, input, gone, cut); }
    finally { if (line.holder === me) line.holder = undefined; done(); }
  };
  server.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed as any }));
  server.server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const name = req.params.name, input = req.params.arguments ?? {};
    const token = req.params._meta?.progressToken;
    let beats = 0;
    const beat = token === undefined ? null : setInterval(() => {
      void extra.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++beats, message: `${name} is still running.` } }).catch(() => { /* it stopped listening */ });
    }, progressEvery);
    beat?.unref();
    const gone = () => extra.signal.aborted || !!left?.(extra.requestId);
    // A call that runs side by side (a quest, above all) goes on when it's given up on, and what it
    // does still counts (the plan board keeps a step's outcome), so its questions are withdrawn
    // only when the run is over. One in the line is withdrawn from once nobody waits for it.
    const cut = (own: AbortSignal) => {
      if (SIDE_BY_SIDE.has(name)) return o.over ?? NEVER;
      return o.over ? AbortSignal.any([o.over, own]) : own;
    };
    try {
      // Not joined: a call given up on has nobody to hear it from then on (the same asked again is
      // a call of its own), so its questions are withdrawn at once.
      if (!line.join) return await inLine(name, input, gone, cut(extra.signal));
      const key = `${name}\n${canonical(input)}`;
      const first = line.running.get(key);
      if (first) {
        const told = o.repeat?.(name, input);
        first.waiting++;
        let answer: Answer;
        try { answer = await first.answer; } finally { first.waiting--; }
        told?.(!!answer.isError, gone());
        return answer;
      }
      // Joined: one given up on is kept going for the same call asked again, so it is withdrawn
      // from only once the CLI has moved on to another (inLine), or the run is over.
      const own = new AbortController();
      const mine: Running = { answer: null as unknown as Promise<Answer>, waiting: 0 };
      const me: Holder = { forgotten: () => gone() && !mine.waiting, withdraw: () => own.abort() };
      mine.answer = inLine(name, input, gone, cut(own.signal), me);
      line.running.set(key, mine);
      try { return await mine.answer; } finally { line.running.delete(key); }
    } finally { if (beat) clearInterval(beat); }
  });
  return server;
}

// The same tools on a port of this machine's own, for a CLI in another process. Only 127.0.0.1,
// and only a caller that knows the address's secret part (made here, new for every run) is
// answered. Each request gets a server of its own, which is what the transport asks of a server
// that keeps no session; the tools, their handlers and the line they wait in are the run's,
// shared by all of them.
export type CampMcpHttp = { url: string; token: string; close: () => Promise<void>; listed: () => number };
export async function serveCampMcp(tools: Tool[], o: CampMcpOptions): Promise<CampMcpHttp> {
  const token = randomBytes(24).toString("hex");
  const line = campLine(true);
  let listed = 0;
  // The calls being answered now, by request id. A notifications/cancelled marks the ones under
  // way by that id and nothing else: an id is only a number the CLI counts up, so one used again
  // later (by a client that connected afresh, say) is not the call that was given up.
  const underWay = new Map<string, Set<{ givenUp: boolean }>>();
  const http: Server = createServer(async (req, res) => {
    try {
      if (req.url !== `/mcp/${token}` || req.headers.authorization !== `Bearer ${token}`) { res.writeHead(404).end(); return; }
      if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }).end(); return; }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
      const all: any[] = [body].flat();
      if (all.some((m) => m?.method === "tools/list")) listed++;
      for (const m of all) if (m?.method === "notifications/cancelled" && m.params?.requestId !== undefined)
        for (const call of underWay.get(String(m.params.requestId)) ?? []) call.givenUp = true;
      const mine = new Map<string, { givenUp: boolean }>();
      for (const m of all) if (m?.method === "tools/call" && m.id !== undefined && m.id !== null) {
        const id = String(m.id), call = { givenUp: false };
        mine.set(id, call);
        if (!underWay.has(id)) underWay.set(id, new Set());
        underWay.get(id)!.add(call);
      }
      const over = () => { for (const [id, call] of mine) { const set = underWay.get(id); set?.delete(call); if (set && !set.size) underWay.delete(id); } };
      // Answered in one piece, unless the call asked to hear of progress: that needs a stream.
      const stream = all.some((m) => m?.method === "tools/call" && m?.params?._meta?.progressToken !== undefined);
      // Closed before it was answered, or cancelled: whoever asked isn't waiting for the answer.
      let closed = false;
      const server = campMcp(tools, o, line, (id) => closed || !!mine.get(String(id))?.givenUp);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: !stream });
      res.on("close", () => { closed = true; over(); void transport.close(); void server.close(); });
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
// is given to the port above and print what comes back (a stream's messages one by one, as they
// come). The address and its secret reach it in its environment, never on its command line.
// Nothing waits here for the line before it: which calls run together and which take turns is
// decided by the server (campMcp, above), and a call asked again while the first is still running
// has to reach the server to be given the first one's answer.
// It is run as it stands, with nothing to import, so it carries its own readLines (utils/lines.ts):
// a line ends at "\n" alone, since a message may hold U+2028 or U+2029.
export const STDIO_BRIDGE = [
  "const u=process.env.OUTPOST_MCP_URL,t=process.env.OUTPOST_MCP_TOKEN,open=new Set();",
  "const out=(s)=>{s=s.trim();if(s)process.stdout.write(s.replace(/\\n/g,' ')+'\\n');};",
  "const pass=async(l)=>{try{",
  "const r=await fetch(u,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',authorization:'Bearer '+t},body:l});",
  "if(!(r.headers.get('content-type')||'').includes('text/event-stream')){out(await r.text());return;}",
  "let b='';const d=new TextDecoder();for await(const c of r.body){b+=d.decode(c,{stream:true});for(let i;(i=b.indexOf('\\n'))>=0;b=b.slice(i+1)){const e=b.slice(0,i);if(e.startsWith('data:'))out(e.slice(5));}}",
  "}catch(e){try{const m=JSON.parse(l);if(m&&m.id!==undefined)out(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{code:-32000,message:String(e&&e.message||e)}}));}catch{}}};",
  "const line=(l)=>{if(!l.trim())return;const p=pass(l);open.add(p);p.finally(()=>open.delete(p));};",
  "let held=[];process.stdin.setEncoding('utf8');",
  "process.stdin.on('data',(s)=>{let from=0;for(let i;(i=s.indexOf('\\n',from))>=0;from=i+1){held.push(s.slice(from,i));const l=held.join('');held=[];line(l);}if(from<s.length)held.push(s.slice(from));});",
  "process.stdin.on('end',()=>{line(held.join(''));Promise.allSettled([...open]).then(()=>process.exit(0));});",
].join("");
