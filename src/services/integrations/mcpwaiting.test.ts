// A connector that's slow, or never answers: it doesn't hold a run, a long call is let finish, and
// Stop ends either at once. The servers are stand-ins on this machine, and the clock is the test's own.
import { test, after, beforeEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("mcp-waiting");

// A server with a tool that reads and one that writes. What a test holds back stays unanswered:
// "connect" is everything it's asked, "call" its tool calls.
async function standIn() {
  const s = { holds: null as "connect" | "call" | null, asked: 0, calls: [] as { id: number; token: unknown; res: ServerResponse }[], cancelled: [] as number[], held: [] as (() => void)[], url: "", close: () => {} };
  const http = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    s.asked++;
    const answer = () => {
      if (req.method !== "POST") { res.writeHead(405).end(); return; }
      const m = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const reply = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      if (m.method === "notifications/cancelled") s.cancelled.push(m.params.requestId);
      if (m.id === undefined) { res.writeHead(202).end(); return; }
      if (m.method === "initialize") return reply({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1" } });
      if (m.method === "tools/list") return reply({ tools: [{ name: "get_report", inputSchema: { type: "object" } }, { name: "create_report", inputSchema: { type: "object" } }] });
      if (m.method !== "tools/call") return reply({});
      s.calls.push({ id: m.id, token: m.params._meta?.progressToken, res });
      if (s.holds !== "call") return reply({ content: [{ type: "text", text: "the report" }] });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.flushHeaders();
    };
    if (s.holds === "connect") s.held.push(answer); else answer();
  });
  s.url = `${await listenLocally(http)}/mcp`;
  s.close = () => { http.closeAllConnections(); http.close(); };
  return s;
}
const hung = await standIn(), quick = await standIn();
const send = (call: { res: ServerResponse }, message: object) => call.res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", ...message })}\n\n`);
const finish = (call: { id: number; res: ServerResponse }) => { send(call, { id: call.id, result: { content: [{ type: "text", text: "the long report" }] } }); call.res.end(); };

writeFileSync("camp/mcp.json", JSON.stringify({ servers: {
  hung: { url: hung.url, agents: ["scout"], allowWrite: true },
  quick: { url: quick.url, agents: ["scout"] },
  stream: { url: hung.url, transport: "sse", agents: ["scribe"] },
  patient: { url: quick.url, agents: ["warden"], callMinutes: 30 },
} }));
const { mcpToolsFor, connectorStatus, reconnect, closeConnectors } = await import("./mcp.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
setAsker(async () => "y");
let changes = 0; // connectors that have connected, or been given up on
onEvent((e: any) => { if (e.type === "changed" && e.what === "connectors") changes++; });
after(async () => { rl.close(); await closeConnectors(); hung.close(); quick.close(); });
beforeEach(async () => { for (const s of [hung, quick]) { s.holds = null; s.asked = 0; s.calls = []; s.cancelled = []; s.held = []; } await closeConnectors(); changes = 0; });

const MINUTE = 60_000;
const clock = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout"] });
// Waited for as events, never as time. (settle is only for seeing that something has NOT happened.)
const turn = () => new Promise<void>((ok) => setImmediate(ok));
async function until(so: () => boolean) {
  // (Real time, and only for a test that has gone wrong: without it the file would never end.)
  for (const from = performance.now(); !so(); await turn()) assert.ok(performance.now() - from < 15_000, `never happened: ${so}`);
}
async function settle() { for (let i = 0; i < 50; i++) await turn(); }
function watch<T>(p: Promise<T>) {
  const w: { done: boolean; value?: T; error?: Error } = { done: false };
  p.then((value) => Object.assign(w, { done: true, value }), (error) => Object.assign(w, { done: true, error }));
  return w;
}
const namesOf = (tools: any[] | undefined) => (tools ?? []).map((t) => t.def.name);
const LIMIT = { timeout: 20_000 }; // real time: only a test that has gone wrong gets there

test("a connector that never answers doesn't hold a run: it starts without it, says which, and has its tools once it answers", LIMIT, async (t) => {
  clock(t);
  hung.holds = "connect";
  const late: string[] = [];
  const first = watch(mcpToolsFor("scout", undefined, { late: (s) => late.push(s) }));
  await until(() => hung.held.length > 0 && changes === 1); // both at once: the quick one isn't behind the other
  await settle();
  assert.equal(first.done, false);
  t.mock.timers.tick(10_000);
  await until(() => first.done);
  assert.deepEqual([first.done, namesOf(first.value), late], [true, ["mcp__quick__get_report"], ["hung"]]);
  // The next run gives it a second, not ten, and it's still the first try that's going.
  const second = watch(mcpToolsFor("scout", undefined, { late: (s) => late.push(s) }));
  await settle();
  assert.equal(second.done, false);
  t.mock.timers.tick(1_000);
  await until(() => second.done);
  assert.deepEqual([second.done, late, hung.held.length], [true, ["hung", "hung"], 1]);
  hung.holds = null;
  hung.held[0]();
  const third = await mcpToolsFor("scout", undefined, { late: (s) => late.push(s) });
  assert.deepEqual([namesOf(third), late.length], [["mcp__hung__get_report", "mcp__hung__create_report", "mcp__quick__get_report"], 2]);
});

test("one that hasn't answered in a minute is given up on, said on its card, and tried again; over SSE as well", LIMIT, async (t) => {
  clock(t);
  hung.holds = "connect";
  const run = watch(mcpToolsFor("scribe"));
  await until(() => hung.held.length === 1);
  t.mock.timers.tick(10_000);
  await until(() => run.done);
  const cards = watch(connectorStatus());
  await until(() => hung.held.length === 2 && changes === 2); // (the card for "hung" itself, which nobody had asked for yet; "quick" and "patient" are there)
  await turn();
  t.mock.timers.tick(10_000);
  await until(() => cards.done);
  const card = (name: string) => cards.value?.find((c) => c.name === name);
  assert.deepEqual([card("quick")?.state, card("stream")?.state, card("stream")?.error], ["connected", "error", "It hasn't answered yet. It's still being tried."]);
  t.mock.timers.tick(40_000);
  await until(() => changes === 3); // a minute since it was first asked: given up on
  const again = watch(mcpToolsFor("scribe"));
  await until(() => hung.held.length === 3); // a new try
  const after = watch(connectorStatus());
  await settle();
  t.mock.timers.tick(1_000);
  await until(() => again.done);
  t.mock.timers.tick(10_000);
  await until(() => after.done);
  assert.match(after.value?.find((c) => c.name === "stream")?.error ?? "", /didn't answer in 60 seconds/);
});

test("Stop ends the wait for a connector, and Reconnect and closing don't wait for one that's still connecting", LIMIT, async (t) => {
  clock(t);
  hung.holds = "connect";
  const stop = new AbortController(), late: string[] = [];
  const run = watch(mcpToolsFor("scout", undefined, { signal: stop.signal, late: (s) => late.push(s) }));
  await until(() => hung.held.length === 1);
  stop.abort();
  await until(() => run.done);
  assert.deepEqual(late, []);
  hung.holds = null;
  assert.equal((await reconnect("hung"))?.state, "connected");
  hung.holds = "connect";
  const other = watch(reconnect("hung"));
  await until(() => hung.held.length === 2);
  await closeConnectors();
  await until(() => other.done);
});

const toolOf = async (agent: string, name: string) => (await mcpToolsFor(agent)).find((x: any) => x.def.name === name)!;

test("a call may take minutes; ten without a word end it, and one that writes says it may have gone through", LIMIT, async (t) => {
  clock(t);
  const read = await toolOf("scout", "mcp__hung__get_report"), write = await toolOf("scout", "mcp__hung__create_report");
  hung.holds = "call";
  const long = watch(read.run!({}));
  await until(() => hung.calls.length === 1);
  t.mock.timers.tick(9 * MINUTE);
  await settle();
  assert.equal(long.done, false);
  finish(hung.calls[0]);
  await until(() => long.done);
  assert.match(JSON.stringify(long.value), /the long report/);
  const silent = [watch(read.run!({})), watch(write.run!({}))];
  await until(() => hung.calls.length === 3);
  t.mock.timers.tick(10 * MINUTE);
  await until(() => silent.every((s) => s.done));
  assert.equal(silent[0].error?.message, "hung said nothing for 10 minutes while working on get_report, so the call timed out.");
  assert.match(silent[1].error?.message ?? "", /create_report, so the call timed out\. It may still have gone through: check whether it did/);
});

test("progress keeps a call alive past ten minutes, up to an hour", LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const read = await toolOf("scout", "mcp__hung__get_report");
  hung.holds = "call";
  // (Each piece of progress sets the call's ten minutes going again, which is how it's seen to have arrived.)
  const set = globalThis.setTimeout;
  let again = 0;
  t.mock.method(globalThis, "setTimeout", ((fn: any, ms: any, ...rest: any[]) => { if (ms === 10 * MINUTE) again++; return set(fn, ms, ...rest); }) as any);
  const working = async (call: { token: unknown; res: ServerResponse }, times: number) => {
    for (let i = 1; i <= times; i++) {
      t.mock.timers.tick(9 * MINUTE);
      const before = again;
      send(call, { method: "notifications/progress", params: { progressToken: call.token, progress: i } });
      await until(() => again > before);
    }
  };
  const long = watch(read.run!({}));
  await until(() => hung.calls.length === 1);
  assert.notEqual(hung.calls[0].token, undefined, "the server is asked for progress");
  await working(hung.calls[0], 4);
  assert.equal(long.done, false);
  finish(hung.calls[0]);
  await until(() => long.done);
  assert.match(JSON.stringify(long.value), /the long report/);
  const endless = watch(read.run!({}));
  await until(() => hung.calls.length === 2);
  await working(hung.calls[1], 6);
  assert.equal(endless.done, false);
  t.mock.timers.tick(9 * MINUTE);
  send(hung.calls[1], { method: "notifications/progress", params: { progressToken: hung.calls[1].token, progress: 7 } });
  await until(() => endless.done);
  assert.match(endless.error?.message ?? "", /was still working on get_report after 60 minutes/);
});

test("a server's own callMinutes sets how long its calls may go without a word", LIMIT, async (t) => {
  clock(t);
  const read = await toolOf("warden", "mcp__patient__get_report");
  quick.holds = "call";
  const call = watch(read.run!({}));
  await until(() => quick.calls.length === 1);
  t.mock.timers.tick(29 * MINUTE);
  await settle();
  assert.equal(call.done, false);
  t.mock.timers.tick(MINUTE);
  await until(() => call.done);
  assert.match(call.error?.message ?? "", /said nothing for 30 minutes/);
});

test("Stop ends a call at once and tells the server, which hears nothing about the calls that had finished", LIMIT, async (t) => {
  clock(t);
  const stop = new AbortController();
  await withExpedition({ id: "stopping", thread: "stopping", signal: stop.signal } as any, async () => {
    const read = await toolOf("scout", "mcp__hung__get_report");
    await read.run!({});
    hung.holds = "call";
    const call = watch(read.run!({}));
    await until(() => hung.calls.length === 2);
    stop.abort();
    await until(() => call.done);
    assert.match(call.error?.message ?? "", /Stopped by the user/);
    await until(() => hung.cancelled.length > 0);
    await settle();
    assert.deepEqual(hung.cancelled, [hung.calls[1].id]);
  });
});
