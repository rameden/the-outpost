// A crew member whose connector takes a request and never answers: the run starts without its tools
// and says so in the feed, and Stop during the wait ends the run there. The connector and the
// Anthropic API are stand-ins on this machine, and the clock is the test's own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";

enterSandbox("hung-connector");
let sent = 0;
const systems: string[] = [];
const api = await startFakeApi((body) => { sent++; systems.push(JSON.stringify(body.system)); return { text: "done without it" }; });
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.ANTHROPIC_API_KEY ??= "test-key-anthropic";
let asked = 0;
const hung = createServer(() => { asked++; });
writeFileSync("camp/mcp.json", JSON.stringify({ servers: { tracker: { url: `${await listenLocally(hung)}/mcp`, agents: ["scribe"] } } }));

const { runAgent, crewSetup } = await import("../../src/services/run/agent.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { closeConnectors } = await import("../../src/services/integrations/mcp.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await closeConnectors(); await api.close(); hung.closeAllConnections(); hung.close(); });
const notices: string[] = [];
onEvent((e: any) => { if (e.type === "notice") notices.push(e.text); });

const scribe = { id: "scribe", name: "Scribe", emoji: "", role: "r", persona: "You write.", tools: [], skillDirs: [] } as any;
const setup = () => withExpedition({ id: "setup" }, async () => crewSetup(scribe)); // (as the Quartermaster's run reads it)
const start = (id: string, signal: AbortSignal) => withExpedition({ id, thread: id, model: "claude-haiku-5-5", signal } as any, () =>
  runAgent(scribe, "Hello there", { signal } as any))
  .then((x: any) => ({ status: x.status as string, text: String(x.text) }), (e: any) => ({ status: "failed", text: String(e.message) }));
async function until(so: () => boolean) {
  // (Real time, and only for a test that has gone wrong: without it the file would never end.)
  for (const from = performance.now(); !so(); await new Promise<void>((ok) => setImmediate(ok))) assert.ok(performance.now() - from < 15_000, `never happened: ${so}`);
}

test("Stop while a run waits for its connector ends the run there; left alone, it starts without the connector's tools and says so", { timeout: 20_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = new AbortController();
  const stopped = start("stopped", stop.signal);
  await until(() => asked === 1);
  stop.abort();
  assert.equal((await stopped).status, "stopped");
  assert.match(await setup(), /connectors: tracker$/);
  assert.deepEqual([sent, notices.filter((n) => /tracker/.test(n))], [0, []]);
  let done = false;
  const run = start("alone", new AbortController().signal).finally(() => { done = true; });
  // (The run is moved past its wait however far it had got: the wait may not have begun yet.)
  await until(() => { t.mock.timers.tick(1_000); return done || notices.some((n) => /tracker/.test(n)); });
  t.mock.timers.reset();
  assert.deepEqual(await run, { status: "done", text: "done without it" });
  assert.deepEqual(notices.filter((n) => /tracker/.test(n)), ["tracker isn't answering, so Scribe is starting without its tools. It's still being tried: the next run has them if it answers."]);
  // The model is told as well, and so is the Quartermaster when he next picks who does what.
  assert.match(systems.at(-1)!, /Connectors missing from this run\\n- tracker: it isn't answering\\n.*say in your answer which connector was missing/);
  assert.match(await setup(), /connectors: tracker \(not answering when last tried\)$/);
});

test("a connector that can't be connected to is named to the model too, and one that's back isn't", { timeout: 20_000 }, async () => {
  await closeConnectors();
  hung.removeAllListeners("request");
  let refuse = true;
  hung.on("request", async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (refuse) { res.writeHead(500).end("down"); return; }
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    const m = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (m.id === undefined) { res.writeHead(202).end(); return; }
    const result = m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } } : { tools: [{ name: "get_issue", inputSchema: { type: "object" } }] };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  });
  const signal = new AbortController().signal;
  assert.equal((await start("down", signal)).status, "done");
  assert.match(systems.at(-1)!, /- tracker: it couldn't be connected to/);
  refuse = false;
  assert.equal((await start("back", signal)).status, "done");
  assert.doesNotMatch(systems.at(-1)!, /Connectors missing/);
  assert.match(await setup(), /connectors: tracker$/);
});
