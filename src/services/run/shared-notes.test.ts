// The notes kept across projects (a crew member's memory, the note about you, the wiki) and a run on
// another provider: webaccess.service.ts says where they go, agent.service.ts builds the prompt, and
// recall, the file tools, the sandbox and remember go by the run. Stand-ins play the provider and
// the Messages API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, systemText } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("shared-notes");
const claude = await startFakeApi(() => ({ text: "the API answered" }));
process.env.ANTHROPIC_BASE_URL = claude.url;

// The provider: an OpenAI-compatible stream of words and tool calls.
type Said = { text?: string; calls?: { name: string; args: string; id: string }[] };
let say: (body: any) => Said = () => ({ text: "ok" });
const seen: any[] = [];
const provider = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "llama-fast", name: "Llama Fast" }] })); }
    const body = JSON.parse(raw);
    seen.push(body);
    const r = say(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (j: object) => res.write(`data: ${JSON.stringify(j)}\n\n`);
    if (r.text) send({ choices: [{ delta: { content: r.text } }] });
    (r.calls ?? []).forEach((c, index) => send({ choices: [{ delta: { tool_calls: [{ index, id: c.id, type: "function", function: { name: c.name, arguments: c.args } }] } }] }));
    send({ choices: [{ delta: {}, finish_reason: r.calls?.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 300, completion_tokens: 40 } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(provider);
delete process.env.GROQ_API_KEY;

const p = await import("../../providers/providers.provider.ts");
const { runAgent } = await import("./agent.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { onEvent } = await import("./events.service.ts");
const { sharedHeldFrom, withNotes } = await import("./webaccess.service.ts");
const { addProject } = await import("../projects/conversations.service.ts");
const { addProjectNote } = await import("../projects/projects.service.ts");
const { addRule } = await import("../../stores/rules.store.ts");
const { recallTool } = await import("../memory/recall.service.ts");
const { rememberTool } = await import("../memory/memory.service.ts");
const S = await import("../outposts/settings.service.ts");
const { readFileFor, sandboxPlanFor, rl } = await import("../../tools/tools.tool.ts");
await p.connectProvider("groq", "good-key-123456");
after(async () => { rl.close(); await claude.close(); provider.closeAllConnections(); provider.close(); });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { seen.length = 0; events.length = 0; claude.seen.length = 0; say = () => ({ text: "ok" }); });

// One marked line in each place, so a request says which of them it was sent.
mkdirSync("camp/agents/scribe", { recursive: true });
mkdirSync("camp/wiki/notes", { recursive: true });
writeFileSync("camp/agents/scribe/memory.md", "# Scribe's memory\n\n- 2026-12-01 MEMOMARK the client wants weekly builds\n");
writeFileSync("camp/about-you.md", "- 2026-12-01 ABOUTMARK likes the answer first\n");
writeFileSync("camp/wiki/notes/releases.md", "# WIKIMARK release steps\nsummary: WIKIMARK release steps\nupdated: 2026-12-01\n\nWIKIBODY releases go out on Fridays.\n");
addRule({ place: "camp", text: "RULEMARK say which file changed" });
const open = addProject({ name: "Open" } as any);
addProjectNote(open.id, "NOTEMARK lint with oxlint on port 3000");

const spec = (tools: any[] = []) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [] });
const has = (text: string) => ({ memory: /MEMOMARK/.test(text), about: /ABOUTMARK/.test(text), wiki: /WIKIMARK|WIKIBODY/.test(text), note: /NOTEMARK/.test(text), rule: /RULEMARK/.test(text) });
const HELD = /Notes kept across projects \(not loaded for this run\)/;
let n = 0;
const run = (project: string, model = "groq:llama-fast", tools: any[] = []) =>
  withExpedition({ id: `x-${++n}`, thread: `t-${n}`, model, project } as any, () => runAgent(spec(tools) as any, "Write the changelog"));
const heldNotices = () => events.filter((e) => e.type === "notice" && /works without/.test(e.text));
const all = { memory: true, about: true, wiki: true, note: true, rule: true };

test("with no confidential project, a crew member on another provider has its notes as before", async () => {
  assert.equal(sharedHeldFrom("groq", open.id), false);
  assert.equal((await run(open.id)).status, "done");
  assert.deepEqual(has(JSON.stringify(seen[0])), all);
  assert.doesNotMatch(JSON.stringify(seen[0]), HELD);
  assert.equal(heldNotices().length, 0);
});

test("while a project is confidential, a provider that isn't approved is sent no notes kept across projects", async () => {
  const secret = addProject({ name: "Secret", settings: { web: "careful" } } as any);
  assert.equal(sharedHeldFrom("groq", open.id), true);
  assert.equal(sharedHeldFrom("groq", undefined), true, "a conversation in no project too");
  assert.equal(sharedHeldFrom("anthropic", open.id), false);
  assert.equal(sharedHeldFrom(undefined, open.id), false);

  // The open project's run: its own notes and your rules, and why the rest is missing.
  assert.equal((await run(open.id)).status, "done");
  const sent = JSON.stringify(seen[0]);
  assert.deepEqual(has(sent), { memory: false, about: false, wiki: false, note: true, rule: true });
  assert.match(sent, HELD);
  assert.match(sent, /Groq isn't approved for confidential work/);
  assert.doesNotMatch(sent, /## Your memory/);
  // You're told once, with who it is and how to give them back.
  assert.equal(heldNotices().length, 1);
  assert.match(heldNotices()[0].text, /^Scribe is on Groq, which isn't approved for confidential work/);
  assert.match(heldNotices()[0].text, /Settings → Models/);

  // The confidential project itself is refused as it was, and says nothing of notes.
  events.length = 0; seen.length = 0;
  await assert.rejects(run(secret.id), /this project is marked confidential, so nothing from it is sent to another provider/);
  assert.equal(seen.length, 0);
  assert.equal(heldNotices().length, 0);

  // A Claude model in the open project has everything.
  assert.equal((await run(open.id, "claude-sonnet-5-5")).status, "done");
  assert.deepEqual(has(systemText(claude.seen[0]!.body)), all);
  assert.equal(heldNotices().length, 0);
});

test("the run's tools keep the same notes back, and say why", async () => {
  // The provider asks recall and read_file for them; what comes back goes out with the next request.
  const asks = [
    { name: "recall", args: JSON.stringify({ query: "oxlint port" }), id: "call_1" },
    { name: "recall", args: JSON.stringify({ query: "weekly builds" }), id: "call_2" },
    { name: "recall", args: JSON.stringify({ query: "releases Fridays" }), id: "call_3" },
    { name: "read_file", args: JSON.stringify({ path: "camp/about-you.md" }), id: "call_4" },
    { name: "read_file", args: JSON.stringify({ path: "camp/agents/scribe/memory.md" }), id: "call_5" },
    { name: "read_file", args: JSON.stringify({ path: "camp/wiki/notes/releases.md" }), id: "call_6" },
  ];
  let turn = 0;
  say = () => (turn < asks.length ? { calls: [asks[turn++]!] } : { text: "Done." });
  assert.equal((await run(open.id, "groq:llama-fast", [recallTool("scribe"), readFileFor("scribe")])).status, "done");
  const results = seen.at(-1)!.messages.filter((m: any) => m.role === "tool").map((m: any) => String(m.content));
  assert.equal(results.length, 6);
  assert.deepEqual(has(JSON.stringify(seen)), { memory: false, about: false, wiki: false, note: true, rule: true });
  assert.match(results[0]!, /NOTEMARK/, "this project's notes are still found");
  for (const r of results.slice(0, 3)) assert.match(r, /weren't looked through: a project here is confidential, and Groq isn't approved/);
  for (const r of results.slice(1, 3)) assert.match(r, /^Nothing in your past work matches/);
  for (const r of results.slice(3)) assert.match(r, /holds notes kept across projects, which aren't sent to Groq/);
});

test("held: a sandboxed command can't read them, and remember saves a line without showing an old one", async () => {
  const camp = process.cwd();
  const hidden = () => sandboxPlanFor(camp, "scribe").unreadable.map((f) => f.replace(/^.*\/camp\//, "camp/"));
  for (const f of ["camp/about-you.md", "camp/wiki", "camp/agents/scribe/memory.md"]) assert.ok(!hidden().includes(f), `${f} is readable as before`);
  await withNotes({ from: "Groq" }, async () => {
    for (const f of ["camp/about-you.md", "camp/wiki", "camp/agents/scribe/memory.md"]) assert.ok(hidden().includes(f), `${f} is hidden`);
    const remember = rememberTool("scribe", { againstOwn: async () => { throw new Error("an old line isn't looked for"); } } as any);
    const out = String(await remember.run!({ entry: "The client wants builds weekly" } as any));
    assert.match(out, /^Remembered, for later runs/);
    assert.doesNotMatch(out, /MEMOMARK/);
    assert.match(readFileSync("camp/agents/scribe/memory.md", "utf8"), /The client wants builds weekly/);
    assert.match(String(await remember.run!({ entry: "Everything, rewritten", mode: "rewrite" } as any)), /^Rewrite refused: your memory isn't loaded for this run/);
    assert.match(readFileSync("camp/agents/scribe/memory.md", "utf8"), /MEMOMARK/);
    // Another crew member's memory is refused as it always was, in its own words.
    await assert.rejects(async () => readFileFor("scribe").run!({ path: "camp/agents/scout/memory.md" } as any), /private memory/);
  });
});

test("a provider you've approved for confidential projects has the notes again", async () => {
  S.setProviderApproved("groq", true);
  assert.equal(sharedHeldFrom("groq", open.id), false);
  assert.equal((await run(open.id)).status, "done");
  assert.deepEqual(has(JSON.stringify(seen[0])), all);
  assert.equal(heldNotices().length, 0);
  S.setProviderApproved("groq", false);
});

test("a plain chat on a provider that isn't approved goes without the note about you", async () => {
  assert.equal((await withExpedition({ id: "x-plain", thread: "t-plain", model: "groq:llama-fast", project: open.id } as any, () => runAgent(spec() as any, "Hello", { plain: true }))).status, "done");
  const sent = JSON.stringify(seen[0]);
  assert.equal(has(sent).about, false);
  assert.match(sent, /Not loaded for this chat: a project here is confidential, and Groq isn't approved/);
  assert.match(heldNotices()[0].text, /works without the note about you/);
});

// ---------- Auto ----------
// Auto's estimates favour the provider, so a new task starts there; every Claude route is the weaker choice.
const autoroute = await import("../routing/autoroute.service.ts");
const strong = { attemptSuccess: 0.99, attemptUsd: 0.0001, attemptSeconds: 2 };
const weak = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200, fallbackProbability: 0.7, recoverySuccess: 0.2, recoveryUsd: 0.5 };
const providerFirst = () => autoroute.setRoutingForTests({ estimates: new Proxy({}, { get: (_t, id) => (id === "groq:llama-fast@default" ? strong : weak) }) as any });
const turn = (id: string, thread: string, model: string, said: string, carried: any) =>
  withExpedition({ id, thread, model, project: open.id } as any, () => runAgent(spec() as any, said, { carried }));
const toClaude = () => claude.seen.filter((s: any) => s.body?.messages);

test("Auto: a task on a provider that isn't approved goes without the notes, and one that has had them stays where they may go", async () => {
  providerFirst();
  try {
    // A new task lands on the provider, with the prompt that leaves the notes out.
    const fresh: any = {};
    assert.equal((await turn("auto-1", "auto-a", "auto:balanced", "Write the changelog", fresh)).status, "done");
    assert.ok(seen.length > 0);
    assert.deepEqual(has(JSON.stringify(seen)), { memory: false, about: false, wiki: false, note: true, rule: true });
    assert.match(JSON.stringify(seen[0]), HELD);
    assert.equal(heldNotices().length, 1);
    // Sent back to that work: its transcript never had the notes, so the provider may have it again.
    seen.length = 0;
    assert.equal((await turn("auto-2", "auto-a", "auto:balanced", "And the date?", fresh)).status, "done");
    assert.ok(seen.length > 0);
    assert.equal(has(JSON.stringify(seen)).memory, false);

    // A task a Claude model had first, with the notes: Auto doesn't move it to the provider.
    const had: any = {};
    assert.equal((await turn("auto-3", "auto-b", "claude-sonnet-5-5", "Write the changelog", had)).status, "done");
    seen.length = 0; claude.seen.length = 0;
    assert.equal((await turn("auto-4", "auto-b", "auto:balanced", "And the date?", had)).status, "done");
    assert.equal(seen.length, 0, "the provider isn't sent a transcript that had the notes");
    assert.ok(toClaude().length > 0);
    const last = autoroute.routingLog().filter((r: any) => r.kind === "decision").at(-1) as any;
    assert.match(JSON.stringify(last), /has had the notes kept across projects/);

    // Approved for confidential projects, the provider may take it, notes and all.
    S.setProviderApproved("groq", true);
    seen.length = 0;
    assert.equal((await turn("auto-5", "auto-b", "auto:balanced", "And the author?", had)).status, "done");
    assert.ok(seen.length > 0);
    assert.equal(has(JSON.stringify(seen[0])).memory, true);
  } finally { S.setProviderApproved("groq", false); autoroute.setRoutingForTests(null); }
});
