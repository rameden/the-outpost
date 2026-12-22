// A connector that's slow, or never answers: it doesn't hold a run, a long call is let finish, and
// Stop ends either at once. The servers are stand-ins on this machine, and the clock is the test's own.
import { test, after, beforeEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("mcp-waiting");

// A server with a tool that reads and one that writes. What a test holds back stays unanswered:
// "connect" is everything it's asked, "call" its tool calls. deaf: it answers no ping either.
// resumes: a call's stream that ended can be picked up from its last event.
async function standIn() {
  const s = { holds: null as "connect" | "call" | null, asked: 0, calls: [] as { id: number; token: unknown; res: ServerResponse }[], cancelled: [] as number[], held: [] as (() => void)[], deaf: false, resumes: false, resumed: [] as { from: string; res: ServerResponse }[], begun: 0, url: "", close: () => {} };
  const http = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    s.asked++;
    const answer = () => {
      const from = req.method === "GET" && s.resumes ? req.headers["last-event-id"] : undefined;
      if (from) { res.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders(); s.resumed.push({ from: String(from), res }); return; }
      if (req.method !== "POST") { res.writeHead(405).end(); return; }
      const m = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const reply = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      if (m.method === "notifications/cancelled") s.cancelled.push(m.params.requestId);
      if (m.id === undefined) { res.writeHead(202).end(); return; }
      if (m.method === "ping" && s.deaf) return;
      if (m.method === "initialize") s.begun++;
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
const { mcpToolsFor, warmConnectors, connectorStatus, reconnect, closeConnectors } = await import("./mcp.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
setAsker(async () => "y");
let changes = 0; // connectors that have connected, or been given up on
onEvent((e: any) => { if (e.type === "changed" && e.what === "connectors") changes++; });
after(async () => { rl.close(); await closeConnectors(); hung.close(); quick.close(); });
beforeEach(async () => { for (const s of [hung, quick]) { s.holds = null; s.asked = 0; s.calls = []; s.cancelled = []; s.held = []; s.deaf = s.resumes = false; s.resumed = []; s.begun = 0; } await closeConnectors(); changes = 0; });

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

// Each way a remote server's connection can go while it's working on a call.
for (const [how, end] of [["breaks", (c: { res: ServerResponse }) => c.res.destroy()], ["ends with no answer", (c: { res: ServerResponse }) => c.res.end()]] as const) {
  test(`a call whose stream ${how} ends then: one that reads is made once more on a new connection, one that writes isn't`, LIMIT, async (t) => {
    clock(t); // (never moved on: nothing here waits for a limit)
    const read = await toolOf("scout", "mcp__hung__get_report"), write = await toolOf("scout", "mcp__hung__create_report");
    hung.holds = "call";
    const saved = watch(read.run!({}));
    await until(() => hung.calls.length === 1);
    end(hung.calls[0]);
    await until(() => hung.calls.length === 2);
    assert.equal(hung.begun, 2, "on a connection of its own");
    finish(hung.calls[1]);
    await until(() => saved.done);
    assert.match(JSON.stringify(saved.value), /the long report/);
    const wrote = watch(write.run!({}));
    await until(() => hung.calls.length === 3);
    end(hung.calls[2]);
    await until(() => wrote.done);
    assert.equal(wrote.error?.message, "hung's connection closed before it answered create_report. It may still have gone through: check whether it did before calling it again.");
    await settle();
    assert.equal(hung.calls.length, 3);
    const lost = watch(read.run!({}));
    for (const n of [4, 5]) { await until(() => hung.calls.length === n); end(hung.calls[n - 1]); }
    await until(() => lost.done);
    assert.equal(lost.error?.message, "hung's connection closed before it answered get_report.");
  });
}

test("a lost call doesn't take the others on its connection with it", LIMIT, async (t) => {
  clock(t);
  const read = await toolOf("scout", "mcp__hung__get_report"), write = await toolOf("scout", "mcp__hung__create_report");
  hung.holds = "call";
  const other = watch(read.run!({}));
  await until(() => hung.calls.length === 1);
  const lost = watch(write.run!({}));
  await until(() => hung.calls.length === 2);
  hung.calls[1].res.destroy();
  await until(() => lost.done);
  await settle();
  assert.equal(other.done, false);
  finish(hung.calls[0]);
  await until(() => other.done);
  assert.match(JSON.stringify(other.value), /the long report/);
});

test("a stream that can be picked up again is, and its call goes on; one that can't be after all ends it", LIMIT, async (t) => {
  clock(t);
  const write = await toolOf("scout", "mcp__hung__create_report");
  hung.holds = "call"; hung.resumes = true;
  const given = async (n: number) => {
    const call = watch(write.run!({}));
    await until(() => hung.calls.length === n);
    hung.calls[n - 1].res.write(`id: at-${n}\ndata:\n\n`);
    await settle();
    hung.calls[n - 1].res.end();
    await settle();
    assert.equal(call.done, false);
    return call;
  };
  const long = await given(1);
  t.mock.timers.tick(1_000);
  await until(() => hung.resumed.length === 1);
  assert.equal(hung.resumed[0].from, "at-1");
  finish({ id: hung.calls[0].id, res: hung.resumed[0].res });
  await until(() => long.done);
  assert.match(JSON.stringify(long.value), /the long report/);
  hung.resumes = false;
  const lost = await given(2);
  t.mock.timers.tick(1_000);
  await until(() => lost.done);
  assert.match(lost.error?.message ?? "", /connection closed before it answered create_report/);
});

test("a server that has died without a word costs one call its ten minutes, not the next one too", LIMIT, async (t) => {
  clock(t);
  const read = await toolOf("scout", "mcp__hung__get_report");
  hung.holds = "call"; hung.deaf = true;
  const call = watch(read.run!({}));
  await until(() => hung.calls.length === 1);
  const asked = hung.asked;
  t.mock.timers.tick(10 * MINUTE);
  await until(() => hung.asked >= asked + 2); // it's told the call is off, and asked whether it's there
  hung.holds = null;
  const next = watch(read.run!({})); // made before that's known: it waits to hear
  await settle();
  assert.deepEqual([hung.begun, hung.calls.length, next.done], [1, 1, false]);
  t.mock.timers.tick(5_000);
  await until(() => call.done && next.done);
  assert.match(call.error?.message ?? "", /said nothing for 10 minutes/);
  assert.match(JSON.stringify(next.value), /the report/);
  assert.equal(hung.begun, 2);
});

test("an hour is the most a call gets, whether or not more progress comes", LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const read = await toolOf("warden", "mcp__patient__get_report");
  quick.holds = "call";
  const call = watch(read.run!({}));
  await until(() => quick.calls.length === 1);
  for (let i = 1; i <= 2; i++) {
    t.mock.timers.tick(25 * MINUTE);
    send(quick.calls[0], { method: "notifications/progress", params: { progressToken: quick.calls[0].token, progress: i } });
    await settle();
  }
  assert.equal(call.done, false);
  t.mock.timers.tick(10 * MINUTE);
  await until(() => call.done);
  assert.match(call.error?.message ?? "", /was still working on get_report after 60 minutes/);
});

test("over SSE the one stream carries every answer: when it drops, the call ends", LIMIT, async (t) => {
  clock(t);
  let stream: ServerResponse | undefined, called = 0;
  const http = createServer(async (req, res) => {
    if (req.method === "GET") { stream = res.writeHead(200, { "content-type": "text/event-stream" }); res.write("event: endpoint\ndata: /messages\n\n"); return; }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const m = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(202).end();
    if (m.method === "tools/call") { called++; return; }
    const result = m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "old", version: "1" } }
      : m.method === "tools/list" ? { tools: [{ name: "create_note", inputSchema: { type: "object" } }] } : {};
    if (m.id !== undefined) send({ res: stream! }, { id: m.id, result });
  });
  const url = `${await listenLocally(http)}/sse`, before = readFileSync("camp/mcp.json", "utf8");
  t.after(async () => { writeFileSync("camp/mcp.json", before); await closeConnectors(); http.closeAllConnections(); http.close(); });
  writeFileSync("camp/mcp.json", JSON.stringify({ servers: { old: { url, transport: "sse", agents: ["scout"], allowWrite: true } } }));
  const call = watch((await toolOf("scout", "mcp__old__create_note")).run!({}));
  await until(() => called === 1);
  stream!.destroy();
  await until(() => call.done);
  assert.match(call.error?.message ?? "", /old's connection closed before it answered create_note\. It may still have gone through/);
});

test("a page's wait for a connector doesn't shorten a run's; and the crew's servers are connected as the outpost starts", LIMIT, async (t) => {
  clock(t);
  hung.holds = "connect";
  const page = watch(connectorStatus()), crew = watch(mcpToolsFor("scout", undefined, { looking: true }));
  await until(() => hung.held.length === 2 && changes === 2);
  await turn();
  t.mock.timers.tick(10_000);
  await until(() => page.done && crew.done);
  const run = watch(mcpToolsFor("scout"));
  await settle();
  t.mock.timers.tick(1_000);
  await settle();
  assert.equal(run.done, false);
  t.mock.timers.tick(9_000);
  await until(() => run.done);
  await closeConnectors();
  hung.holds = null; quick.begun = 0;
  warmConnectors();
  await until(() => quick.begun === 2); // "quick" and "patient"
});
