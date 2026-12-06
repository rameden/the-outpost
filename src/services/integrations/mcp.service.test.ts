// MCP connectors: per-agent, read-only by default, writes need approval.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, existsSync, cpSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("mcp");
mkdirSync("notes");
writeFileSync("notes/shopping.md", "buy rope\n");
cpSync(join(REPO, "tests/fixtures/notes-server.mjs"), "notes-server.mjs");
const PID_FILE = resolve("notes.pid"); // the notes server writes its process id here each time it starts
const TOKEN = "tok_test_9f8e7d6c5b4a3210";
writeFileSync("camp/mcp.json", JSON.stringify({
  servers: {
    notes: { command: "node", args: ["notes-server.mjs", "notes"], agents: ["scribe"], allowWrite: true, env: { NOTES_PID_FILE: PID_FILE, NOTES_API_TOKEN: TOKEN } },
    readonly: { command: "node", args: ["notes-server.mjs", "notes"], agents: ["scout"] },
    broken: { command: "definitely-not-a-real-command-xyz", agents: ["artificer"] },
  },
}));
const { mcpToolsFor, connectorStatus, closeConnectors, reconnect } = await import("./mcp.service.ts");
const { onEvent } = await import("../run/events.service.ts");
const { redact } = await import("../../utils/redact.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { await closeConnectors(); rl.close(); });

const names = async (agent: string) => (await mcpToolsFor(agent)).map((t: any) => t.def.name);

test("only assigned agents get a server's tools", async () => {
  assert.deepEqual(await names("scribe"), ["mcp__notes__list_notes", "mcp__notes__read_note", "mcp__notes__delete_note"]);
  assert.deepEqual(await names("quartermaster"), []);
});

test("read-only by default: write tools aren't offered", async () => {
  assert.deepEqual(await names("scout"), ["mcp__readonly__list_notes", "mcp__readonly__read_note"]);
});

test("read tools run straight away; write tools ask every time", async () => {
  const tools = await mcpToolsFor("scribe");
  const list = tools.find((t: any) => t.def.name.endsWith("list_notes"))!;
  const del = tools.find((t: any) => t.def.name.endsWith("delete_note"))!;
  let asked = 0;
  setAsker(async () => { asked++; return "n"; });
  assert.match(String(await list.run!({})), /shopping\.md/);
  assert.equal(asked, 0);
  assert.match(String(await del.run!({ name: "shopping.md" })), /declined/);
  assert.ok(existsSync("notes/shopping.md"));
  setAsker(async () => { asked++; return "y"; });
  assert.match(String(await del.run!({ name: "shopping.md" })), /deleted/);
  assert.ok(!existsSync("notes/shopping.md"));
  assert.equal(asked, 2);
});

test("status shows connected servers and errors", async () => {
  const status = await connectorStatus();
  assert.equal(status.find((s) => s.name === "notes")?.state, "connected");
  const broken = status.find((s) => s.name === "broken");
  assert.equal(broken?.state, "error");
  assert.match(broken?.error ?? "", /ENOENT|Connection closed/); // (how a missing program is reported differs on Windows)
});

// The notes server's process id, as it wrote it when it last started.
const notesPid = () => Number(readFileSync(PID_FILE, "utf8"));
async function stopped(pid: number) {
  for (let i = 0; i < 200; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`process ${pid} is still running`);
}
// The next "connectors changed" announcement (how the page hears a server stopped).
const nextChange = () => new Promise<void>((done, fail) => {
  const timer = setTimeout(() => { off(); fail(new Error("no change announced")); }, 5000);
  const off = onEvent((e) => { if (e.type === "changed" && e.what === "connectors") { clearTimeout(timer); off(); done(); } });
});
const tool = (tools: any[], end: string) => tools.find((t) => t.def.name.endsWith(end))!;

test("a server that stops is let go, and the next call starts it again", async () => {
  writeFileSync("notes/rope.md", "coil it\n");
  const tools = await mcpToolsFor("scribe");
  assert.match(String(await tool(tools, "list_notes").run!({})), /rope\.md/);
  const first = notesPid();
  const changed = nextChange();
  process.kill(first, "SIGKILL");
  await stopped(first);
  await changed; // the dead client was dropped, and the page told
  // A tool handed out before the server stopped still works. A write isn't tried a second time,
  // so this passes only if the dead connection was dropped rather than reused.
  setAsker(async () => "y");
  assert.match(String(await tool(tools, "delete_note").run!({ name: "rope.md" })), /deleted/);
  assert.notEqual(notesPid(), first);
  assert.equal((await connectorStatus()).find((s) => s.name === "notes")?.state, "connected");
});

test("a read call that finds its server gone is tried again on a fresh start", async () => {
  writeFileSync("notes/twine.md", "x\n");
  const tools = await mcpToolsFor("scribe");
  await tool(tools, "list_notes").run!({});
  const first = notesPid();
  process.kill(first, "SIGKILL"); // and called at once, before the camp has heard it stopped
  assert.match(String(await tool(tools, "list_notes").run!({})), /twine\.md/);
  assert.notEqual(notesPid(), first);
});

test("reconnect starts a server again; an unknown name is undefined", async () => {
  await mcpToolsFor("scribe");
  const first = notesPid();
  assert.equal((await reconnect("notes"))?.state, "connected");
  assert.notEqual(notesPid(), first);
  assert.equal(await reconnect("nope"), undefined);
  assert.equal((await reconnect("broken"))?.state, "error");
});

test("a token in a server's env is redacted; a path there isn't", async () => {
  await connectorStatus();
  const out = redact(`the server said ${TOKEN} back`);
  assert.ok(!out.includes(TOKEN), out);
  assert.match(out, /\[redacted/);
  assert.equal(redact(`wrote ${PID_FILE}`), `wrote ${PID_FILE}`);
});
