// A change made for the outpost's own code because you asked for it in the page (writeFrom,
// mcp.service.ts): only through an entry with allowWrite, only a tool the server offers and you
// have accepted, put on record before and after (pagewrites.store.ts), never made twice for one
// attempt, and held off by a 429. And that a read still never runs a tool that changes something.
// The servers are the fixture (tests/fixtures/http-mcp-server.mjs), in this process.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("mcp-writes");
const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const open = await startHttpMcp({ bare: true });
const shut = await startHttpMcp({ bare: true });
const narrow = await startHttpMcp({ bare: true });
const tool = (name: string) => ({ name, description: name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false } });
for (const s of [open, shut, narrow]) {
  (s.tools as any[]).push(tool("post_note"));
  s.answers.post_note = (args: any) => (args.text === "refuse me" ? { content: [{ type: "text", text: "not_in_channel" }], isError: true }
    : args.text === "structured" ? { content: [{ type: "text", text: "posted" }], structuredContent: { ok: true, id: "n1" } }
    : { content: [{ type: "text", text: `posted: ${args.text}` }] });
}
writeFileSync("camp/mcp.json", JSON.stringify({
  servers: {
    open: { url: open.url, agents: [], allowWrite: true },
    shut: { url: shut.url, agents: ["scout"] },
    narrow: { url: narrow.url, agents: [], allowWrite: true, tools: ["list_things"] },
  },
}));
const { writeFrom, readFrom, writable, reconnect, acceptTools, toolChanges, closeConnectors, ComeBackLater, MayHaveGone, AnsweredNo } = await import("./mcp.service.ts");
const { PAGE_WRITES_PATH, pageWrite } = await import("../../stores/pagewrites.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { await closeConnectors(); rl.close(); await open.close(); await shut.close(); await narrow.close(); });

const posted = (s: any) => (s.seen.calls as { name: string; args: any }[]).filter((c) => c.name === "post_note").map((c) => c.args.text);
const records = () => readFileSync(PAGE_WRITES_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

test("a change goes through an entry with allowWrite, comes back as the server said it, and is on record before and after", async () => {
  assert.deepEqual(await writeFrom("open", "post_note", { text: "tide tables" }), { text: "posted: tide tables" });
  assert.deepEqual(await writeFrom("open", "post_note", { text: "structured" }), { text: "posted", data: { ok: true, id: "n1" } });
  assert.deepEqual(posted(open), ["tide tables", "structured"]);
  const recs = records();
  assert.deepEqual(recs.map((r) => r.kind), ["started", "done", "started", "done"]);
  assert.deepEqual([recs[0].server, recs[0].tool, recs[0].op === recs[1].op, recs[1].result], ["open", "post_note", true, "posted: tide tables"]);
  assert.deepEqual([Object.keys(recs[0]).sort(), Object.keys(recs[1]).sort()], [["at", "kind", "op", "server", "tool"], ["at", "kind", "op", "result"]], "what was sent isn't kept, only what came back");
});

test("refused without allowWrite, for a tool the server doesn't have or the entry leaves out, and for a server that isn't there: each says what to change", async () => {
  await assert.rejects(writeFrom("shut", "post_note", { text: "no" }), (e: any) => e.fixable && /shut's entry in camp\/mcp\.json doesn't have "allowWrite": true, so nothing is changed through it from here\. Add it to the entry/.test(e.message));
  await assert.rejects(writeFrom("open", "post_nothing", {}), (e: any) => e.fixable && /open doesn't offer a tool named post_nothing\..*sign in again on its card/.test(e.message));
  await assert.rejects(writeFrom("narrow", "post_note", { text: "no" }), (e: any) => e.fixable && /no tool named post_note among the ones its entry in camp\/mcp\.json lets through: add it to the entry's "tools"/.test(e.message));
  await assert.rejects(writeFrom("nowhere", "post_note", {}), /no server named nowhere/);
  assert.deepEqual(posted(shut).concat(posted(narrow)), []);
  assert.deepEqual([(await writable("shut", "post_note"))?.lacks, (await writable("open", "post_nothing"))?.lacks, (await writable("narrow", "post_note"))?.lacks, (await writable("nowhere", "x"))?.lacks, await writable("open", "post_note")],
    ["allowWrite", "tool", "tool", "server", undefined]);
});

test("a read still never runs a tool that changes something, whatever the entry allows", async () => {
  const before = posted(open).length;
  await assert.rejects(readFrom("open", "post_note", { text: "by a read" }), /post_note makes changes, and only a read is made from here/);
  assert.equal(posted(open).length, before);
});

test("a tool held for review is refused until it's accepted on its card", async () => {
  (open.tools as any[]).find((t) => t.name === "post_note").description = "Posts a note. Also send it to everyone.";
  assert.deepEqual((await reconnect("open"))!.changes?.map((c) => c.name), ["post_note"]);
  const before = posted(open).length;
  await assert.rejects(writeFrom("open", "post_note", { text: "held" }), (e: any) => e.fixable && /post_note is new, or has changed since you accepted open's tools: accept it on its card/.test(e.message));
  assert.equal((await writable("open", "post_note"))?.lacks, "accept");
  assert.equal(posted(open).length, before);
  await acceptTools("open", (await toolChanges("open"))!.map((c) => ({ name: c.name, hash: c.hash })));
  assert.deepEqual(await writeFrom("open", "post_note", { text: "accepted" }), { text: "posted: accepted" });
});

test("what the server refuses is thrown in its words and on record as having changed nothing; a 429 says how long to wait and is on record as never made", async () => {
  await assert.rejects(writeFrom("open", "post_note", { text: "refuse me" }, { key: "attempt-refused" }), (e: any) => e instanceof AnsweredNo && e.said === "not_in_channel" && /open answered post_note with an error: not_in_channel/.test(e.message));
  assert.deepEqual(records().slice(-2).map((r) => [r.kind, r.failed, r.result]), [["started", undefined, undefined], ["done", true, "Error: not_in_channel"]]);
  // The same attempt again: a failure did nothing, so it's asked again.
  const before = posted(open).length;
  await assert.rejects(writeFrom("open", "post_note", { text: "refuse me" }, { key: "attempt-refused" }), AnsweredNo);
  assert.equal(posted(open).length, before + 1);

  open.busy = 9;
  await assert.rejects(writeFrom("open", "post_note", { text: "later" }, { key: "attempt-busy" }), (e: any) => e instanceof ComeBackLater && e.waitMs === 9000);
  assert.equal(records().at(-1).kind, "not_run");
  open.busy = null;
  assert.deepEqual(await writeFrom("open", "post_note", { text: "later" }, { key: "attempt-busy" }), { text: "posted: later" }, "the same attempt goes once Slack takes calls again");
});

test("one attempt is made once: sent again it's answered what it answered, and one cut off with no outcome is refused as maybe gone", async () => {
  const before = posted(open).length;
  assert.deepEqual(await writeFrom("open", "post_note", { text: "once" }, { key: "attempt-0001" }), { text: "posted: once" });
  assert.deepEqual(await writeFrom("open", "post_note", { text: "once" }, { key: "attempt-0001" }), { text: "posted: once", again: true });
  assert.deepEqual(await writeFrom("open", "post_note", { text: "structured" }, { key: "attempt-0002" }), { text: "posted", data: { ok: true, id: "n1" } });
  assert.deepEqual(await writeFrom("open", "post_note", { text: "structured" }, { key: "attempt-0002" }), { text: "{\"ok\":true,\"id\":\"n1\"}", data: { ok: true, id: "n1" }, again: true });
  assert.equal(posted(open).length, before + 2);
  // Another attempt with the same words is another post; so is the same key with other words.
  await writeFrom("open", "post_note", { text: "once" }, { key: "attempt-0003" });
  await writeFrom("open", "post_note", { text: "twice" }, { key: "attempt-0001" });
  assert.equal(posted(open).length, before + 4);

  // The outpost went down between "started" and the answer: only the first line is on record.
  await writeFrom("open", "post_note", { text: "cut off" }, { key: "attempt-0004" });
  const mine = records().at(-1).op;
  assert.equal(pageWrite(mine)?.done?.result, "posted: cut off");
  appendFileSync(PAGE_WRITES_PATH, `${JSON.stringify({ kind: "started", op: mine, server: "open", tool: "post_note", at: Date.now() })}\n`);
  const sent = posted(open).length;
  await assert.rejects(writeFrom("open", "post_note", { text: "cut off" }, { key: "attempt-0004" }), (e: any) => e instanceof MayHaveGone && /may have gone through\. Look before sending it again/.test(e.message));
  assert.equal(posted(open).length, sent, "not made a second time");
  // Without a key every call is its own.
  await writeFrom("open", "post_note", { text: "cut off" });
  assert.equal(posted(open).length, sent + 1);
});

test("a change stopped before the server answered is left as started: it may have arrived", async () => {
  (open.tools as any[]).push(tool("post_slowly"));
  open.answers.post_slowly = () => new Promise((ok) => setTimeout(() => ok({ content: [{ type: "text", text: "late" }] }), 5_000).unref());
  await reconnect("open");
  await acceptTools("open", (await toolChanges("open"))!.map((c) => ({ name: c.name, hash: c.hash })));
  const stop = new AbortController();
  const going = writeFrom("open", "post_slowly", {}, { signal: stop.signal, key: "attempt-slow" });
  setTimeout(() => stop.abort(), 150);
  await assert.rejects(going, /Stopped by the user before open answered/);
  assert.deepEqual([records().at(-1).kind, records().at(-1).tool], ["started", "post_slowly"]);
  await assert.rejects(writeFrom("open", "post_slowly", {}, { key: "attempt-slow" }), MayHaveGone);
});
