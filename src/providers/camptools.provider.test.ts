// The camp's tools served on a port: which answers it says nobody was waiting for. (The rest of
// what it does is tried through the runner, in acp.provider.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { serveCampMcp, STDIO_BRIDGE } from "./camptools.provider.ts";
import type { Tool } from "../tools/tools.tool.ts";
import { readLines } from "../utils/lines.ts";

const tool = (name: string, run: (input: any) => Promise<string> | string): Tool =>
  ({ def: { name, description: name, input_schema: { type: "object", properties: {} } }, run: async (input: any) => run(input) }) as Tool;

async function served(tools: Tool[]) {
  const heard: { name: string; unheard: boolean }[] = [];
  const notes = { asked: 0 };
  const mcp = await serveCampMcp(tools, { inContext: (fn) => fn(), after: (call, _out, _error, unheard) => { heard.push({ name: call.name, unheard: !!unheard }); },
    note: () => { notes.asked++; return "[Outpost note: the user said something]"; } });
  const post = (body: object) => fetch(mcp.url, {
    method: "POST", body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${mcp.token}` },
  });
  const call = (id: number, name: string) => post({ id, method: "tools/call", params: { name, arguments: {} } });
  const giveUp = (requestId: number) => post({ method: "notifications/cancelled", params: { requestId, reason: "gave up" } });
  return { mcp, heard, notes, call, giveUp };
}

test("a request given up marks the call under way by that id, and not a later call that uses the id again", async () => {
  let letGo!: () => void;
  const held = new Promise<void>((ok) => { letGo = ok; });
  let started!: () => void;
  const under = new Promise<void>((ok) => { started = ok; });
  const { mcp, heard, call, giveUp } = await served([tool("slow", async () => { started(); await held; return "done"; }), tool("quick", () => "done")]);
  try {
    // Given up while it runs: its answer reaches nobody who wanted it.
    const first = call(7, "slow");
    await under;
    await giveUp(7);
    letGo();
    await (await first).text();
    assert.deepEqual(heard, [{ name: "slow", unheard: true }]);

    // The same id, used again once that call is over (a client that connected afresh counts
    // from where it likes): this one was never given up.
    const again = await call(7, "quick");
    assert.equal(again.status, 200);
    await again.text();
    assert.deepEqual(heard[1], { name: "quick", unheard: false });

    // And a giving up that names no call under way marks nothing that comes after it.
    await giveUp(9);
    await (await call(9, "quick")).text();
    assert.deepEqual(heard[2], { name: "quick", unheard: false });
  } finally { await mcp.close(); }
});

test("what was said rides only on an answer somebody is waiting for: a call given up takes nothing with it", async () => {
  let letGo!: () => void;
  const held = new Promise<void>((ok) => { letGo = ok; });
  let started!: () => void;
  const under = new Promise<void>((ok) => { started = ok; });
  const { mcp, notes, call, giveUp } = await served([tool("slow", async () => { started(); await held; return "done"; }), tool("quick", () => "done")]);
  try {
    const first = call(3, "slow");
    await under;
    await giveUp(3);
    letGo();
    await (await first).text();
    assert.equal(notes.asked, 0, "nothing was taken to go with an answer nobody gets: it would count as read");
    const heardIt = await (await call(4, "quick")).text();
    assert.equal(notes.asked, 1);
    assert.match(heardIt, /the user said something/, "it goes with the next answer that is waited for");
  } finally { await mcp.close(); }
});

test("the stdio bridge passes a message on whole: cut inside a character, holding U+2028 and U+2029, very long, or last with no newline", async () => {
  const got: string[] = [];
  const { mcp } = await served([tool("echo", ({ text }) => { got.push(text); return `heard ${text.length}: ${text.slice(0, 20)}`; })]);
  const bridge = spawn(process.execPath, ["-e", STDIO_BRIDGE], { env: { ...process.env, OUTPOST_MCP_URL: mcp.url, OUTPOST_MCP_TOKEN: mcp.token }, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const back = new Map<number, string>();
    readLines(bridge.stdout, (l) => { const m = JSON.parse(l); back.set(m.id, m.result.content[0].text); });
    const over = once(bridge, "close");
    const texts = ["one\u2028two\u2029three", "⛺ tents", "x".repeat(1_000_000), "last"];
    const said = Buffer.from(texts.map((text, id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "echo", arguments: { text } } })).join("\n"));
    const cut = said.indexOf("⛺") + 1; // inside the tent
    bridge.stdin.write(said.subarray(0, cut));
    await new Promise((ok) => setTimeout(ok, 300)); // so the rest comes as a chunk of its own
    bridge.stdin.end(said.subarray(cut));
    assert.deepEqual(await over, [0, null]);
    assert.deepEqual([...got].sort(), [...texts].sort());
    assert.deepEqual(texts.map((_, id) => back.get(id)), texts.map((t) => `heard ${t.length}: ${t.slice(0, 20)}`));
  } finally { bridge.kill(); await mcp.close(); }
});
