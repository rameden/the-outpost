// The notes kept across projects (a crew member's memory, the note about you, the wiki) and a run on
// another provider: webaccess.service.ts says where they go, agent.service.ts builds the prompt, and
// recall, the file tools, the sandbox and remember go by the run. Stand-ins play the provider and
// the Messages API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, systemText, type Reply } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("shared-notes");
let claudeSays: (body: any) => Reply = () => ({ text: "the API answered" });
const claude = await startFakeApi((body) => claudeSays(body));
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
const { runAgent, setContextForTests } = await import("./agent.service.ts");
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
const { RunStore } = await import("../../stores/runstore.store.ts");
const { sideModel } = await import("./side.service.ts");
const { SMALL_MODEL } = await import("../../providers/small.provider.ts");
const { spillOutput } = await import("../../stores/spill.store.ts");
await p.connectProvider("groq", "good-key-123456");
after(async () => { rl.close(); await claude.close(); provider.closeAllConnections(); provider.close(); });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { seen.length = 0; events.length = 0; claude.seen.length = 0; say = () => ({ text: "ok" }); claudeSays = () => ({ text: "the API answered" }); });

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

// camp/spill is one folder for the long tool output every run sets aside, in every project: a file
// there may be what a run that has the notes read of them.
test("held: long tool output another run set aside goes with the notes, and the run's own is read back", async () => {
  const earlier = "camp/spill/scribe__earlier-0a1b2c3d.txt";
  mkdirSync("camp/spill", { recursive: true });
  writeFileSync(earlier, "MEMOMARK the client wants weekly builds\n");
  const read = readFileFor("scribe");
  const camp = process.cwd();
  const hidden = () => sandboxPlanFor(camp, "scribe").unreadable.map((f) => f.replace(/^.*\/camp\//, "camp/"));
  // A long listing, with a line in the middle that the preview leaves out.
  const big = Array.from({ length: 3000 }, (_, i) => (i === 1500 ? "OWNMARK deep in the output" : `line ${i} of a long listing`)).join("\n");
  const middle = { offset: 1501, limit: 1 };
  const spilled = (text: string) => text.match(/camp\/spill\/scribe__[\w-]+\.txt/)![0];

  // A run the notes aren't held from reads what its crew member set aside, as before.
  assert.match(String(await read.run!({ path: earlier } as any)), /MEMOMARK/);
  assert.ok(!hidden().includes(earlier));
  await withNotes({ from: null }, async () => { assert.match(String(await read.run!({ path: earlier } as any)), /MEMOMARK/); });

  // Held: the file tools and a sandboxed command have only what this run set aside itself.
  let mine = "";
  await withNotes({ from: "Groq" }, async () => {
    assert.ok(hidden().includes("camp/spill"), "with nothing of its own there, the whole folder is hidden from its commands");
    mine = spilled(spillOutput(big, "scribe"));
    await assert.rejects(async () => read.run!({ path: earlier } as any), /set aside by another run, which may hold notes kept across projects, and those aren't sent to Groq/);
    assert.match(String(await read.run!({ path: mine, ...middle } as any)), /OWNMARK/);
    assert.ok(hidden().includes(earlier), "the earlier run's is hidden from its commands");
    assert.ok(!hidden().includes(mine), "its own isn't");
  });
  // Another run they're held from starts with none of its own.
  await withNotes({ from: "Groq" }, async () => {
    await assert.rejects(async () => read.run!({ path: mine } as any), /set aside by another run/);
    assert.ok(hidden().includes("camp/spill"));
  });

  // In a run on the provider: its own long output and then the earlier run's, asked for with read_file.
  const listing = { def: { name: "listing", description: "a long listing", input_schema: { type: "object" as const, properties: {} } }, run: async () => big };
  let turn = 0;
  say = (body) => {
    turn++;
    if (turn === 1) return { calls: [{ name: "listing", args: "{}", id: "call_1" }] };
    if (turn === 2) return { calls: [{ name: "read_file", args: JSON.stringify({ path: spilled(JSON.stringify(body.messages)), ...middle }), id: "call_2" }] };
    if (turn === 3) return { calls: [{ name: "read_file", args: JSON.stringify({ path: earlier }), id: "call_3" }] };
    return { text: "Done." };
  };
  assert.equal((await run(open.id, "groq:llama-fast", [listing, read])).status, "done");
  const results = seen.at(-1)!.messages.filter((m: any) => m.role === "tool").map((m: any) => String(m.content));
  assert.equal(results.length, 3);
  assert.match(results[0]!, /saved at camp\/spill\/scribe__/);
  assert.doesNotMatch(results[0]!, /OWNMARK/, "the preview leaves the middle out");
  assert.match(results[1]!, /OWNMARK deep in the output/, "what the run set aside itself, it pages through");
  assert.match(results[2]!, /set aside by another run.*aren't sent to Groq/);
  assert.equal(has(JSON.stringify(seen)).memory, false);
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

// ---------- What a run has already been given ----------
// The notes also travel in what a run that had them has written down: its sessions on file, its
// transcript as a small job summarises it, as /btw is told it, and as a later run takes it up.

test("held: a crew member's own sessions folder, which keeps every project's side by side, isn't read either", async () => {
  mkdirSync("camp/agents/scribe/sessions", { recursive: true });
  const file = "camp/agents/scribe/sessions/2026-12-01T00-00-00-000Z-abcd.json";
  writeFileSync(file, JSON.stringify({ time: "2026-12-01T00:00:00.000Z", agent: "scribe", project: "another", task: "SESSIONMARK draft the offer", result: "drafted", messages: [] }));
  const read = (path: string) => readFileFor("scribe").run!({ path } as any);
  const hidden = () => sandboxPlanFor(process.cwd(), "scribe").unreadable.map((f) => f.replace(/^.*\/camp\//, "camp/"));
  assert.match(String(await read(file)), /SESSIONMARK/, "its own sessions are its to read, as before");
  assert.ok(!hidden().includes("camp/agents/scribe/sessions"));
  await withNotes({ from: "Groq" }, async () => {
    for (const path of [file, "camp/agents/scribe/sessions/index.jsonl"]) await assert.rejects(async () => read(path), /holds your sessions from every project, which aren't sent to Groq: a project here is confidential/);
    assert.ok(hidden().includes("camp/agents/scribe/sessions"), "nor by a sandboxed command");
    mkdirSync("camp/agents/scribe/outputs", { recursive: true });
    writeFileSync("camp/agents/scribe/outputs/changelog.md", "OUTPUTMARK");
    assert.match(String(await read("camp/agents/scribe/outputs/changelog.md")), /OUTPUTMARK/, "its outputs are");
  });
  // A held run's prompt doesn't send it there for transcripts; a Claude run's still does.
  assert.equal((await run(open.id)).status, "done");
  assert.match(JSON.stringify(seen[0]), /## Your recent sessions \(build on these\)/);
  assert.equal((await run(open.id, "claude-sonnet-5-5")).status, "done");
  assert.match(systemText(claude.seen[0]!.body), /full transcripts are in camp\/agents\/scribe\/sessions\//);
});

const reader = { def: { name: "read_file", description: "read", input_schema: { type: "object" as const, properties: { path: { type: "string" } } } }, run: async (i: any) => `contents of ${i.path} ` + "z".repeat(4_000) };
const summaryAsked = (body: any) => /keep the working notes of an AI agent/.test(JSON.stringify(body.system ?? body.messages?.[0] ?? ""));

test("a long run that has had the notes is summarised where they may go, whatever the small model is set to", async () => {
  S.setSmallModel("groq:llama-fast");
  setContextForTests(8_000);
  try {
    // On Claude, with the notes: its transcript may hold them, so the summary is Claude's too.
    let step = 0;
    claudeSays = (body) => (summaryAsked(body) ? { whole: true, text: "## Goal\nPort it.\n## Next steps\nCarry on." } : ++step <= 10 ? { tools: [{ name: "read_file", input: { path: `src/f${step}.ts` } }] } : { text: "Ported." });
    assert.equal((await run(open.id, "claude-sonnet-5-5", [reader])).status, "done");
    assert.ok(events.some((e) => e.type === "notice" && /made smaller/.test(e.text)), "it was made smaller");
    assert.ok(claude.seen.some((s: any) => summaryAsked(s.body)), "Claude was asked for the summary");
    assert.equal(seen.length, 0, "and the provider was sent nothing of it");

    // On the provider, without them: its transcript never had them, and its summary may go there.
    let asked = 0;
    say = (body) => (summaryAsked(body) ? { text: "## Goal\nPort it.\n## Next steps\nCarry on." } : ++asked <= 10 ? { calls: [{ name: "read_file", args: JSON.stringify({ path: `src/g${asked}.ts` }), id: `call_${asked}` }] } : { text: "Ported." });
    claude.seen.length = 0;
    assert.equal((await run(open.id, "groq:llama-fast", [reader])).status, "done");
    assert.ok(seen.some(summaryAsked), "the provider summarised its own run");
    assert.equal(claude.seen.length, 0);
  } finally { setContextForTests(null); S.setSmallModel(null); }
});

test("/btw, which is told the work that's going in its own words, is answered where the notes may go", async () => {
  S.setSmallModel("groq:llama-fast");
  try {
    assert.equal(sideModel(open.id), SMALL_MODEL, "set to the provider, it's the small Claude model while they're held from it");
    S.setProviderApproved("groq", true);
    assert.equal(sideModel(open.id), "groq:llama-fast", "approved, it's the one you chose");
    S.setProviderApproved("groq", false);
    S.setSmallModel("auto");
    assert.equal(sideModel(open.id), "auto:economy");
    // Under Auto the run is told what it's handed may hold them, and keeps off the provider.
    providerFirst();
    const side = (id: string, model: string) => withExpedition({ id, model, project: open.id, side: true } as any, () => runAgent(spec() as any, "What is it doing?", { plain: true, extraSystem: "## The work that's going right now\nIt said: MEMOMARK", holdsNotes: true }));
    assert.equal((await side("side-1", "auto:economy")).status, "done");
    assert.equal(seen.length, 0, "the provider isn't sent the transcript");
    assert.ok(toClaude().length > 0);
    // Pinned to the provider all the same, it's refused before anything is sent.
    await assert.rejects(side("side-2", "groq:llama-fast"), /isn't? sent to Groq|aren't sent to Groq/);
    assert.equal(seen.length, 0);
  } finally { S.setProviderApproved("groq", false); S.setSmallModel(null); autoroute.setRoutingForTests(null); }
});

test("Auto goes by what the transcript was on, not only by its own log: a run you pinned to Claude in between counts", async () => {
  providerFirst();
  try {
    // Auto puts the task on the provider, without the notes: its log says so.
    const work: any = {};
    assert.equal((await turn("mix-1", "mix-a", "auto:balanced", "Write the changelog", work)).status, "done");
    assert.ok(seen.length > 0);
    // You pin the next turn to Claude, which has the notes. Auto's log knows nothing of that turn.
    assert.equal((await turn("mix-2", "mix-a", "claude-sonnet-5-5", "And the date?", work)).status, "done");
    assert.deepEqual(work.on.sort(), ["claude-sonnet-5-5", "groq:llama-fast"]);
    // Back on Auto: the transcript has been on Claude, so it stays where the notes may go.
    seen.length = 0; claude.seen.length = 0;
    assert.equal((await turn("mix-3", "mix-a", "auto:balanced", "And the author?", work)).status, "done");
    assert.equal(seen.length, 0, "the provider isn't sent a transcript that had the notes");
    assert.ok(toClaude().length > 0);
  } finally { autoroute.setRoutingForTests(null); }
});

test("pinned to a provider the notes are held from, a run doesn't take up work a model with the notes began", async () => {
  // Sent back to its work on another model.
  const had: any = {};
  assert.equal((await turn("pin-1", "pin-a", "claude-sonnet-5-5", "Write the changelog", had)).status, "done");
  seen.length = 0; events.length = 0;
  await assert.rejects(turn("pin-2", "pin-a", "groq:llama-fast", "And the date?", had),
    /Scribe is set to run on Groq, but this work was begun on a model that has Scribe's memory, the note about you and the wiki[\s\S]*Approve Groq for confidential projects \(Settings → Models\), or put Scribe back on a Claude model/);
  assert.equal(seen.length, 0, "nothing was sent");
  assert.equal(heldNotices().length, 0, "and it isn't said to be working without its memory");
  // Its own work, begun there without the notes, it carries on with.
  const own: any = {};
  assert.equal((await turn("pin-3", "pin-b", "groq:llama-fast", "Write the changelog", own)).status, "done");
  assert.equal((await turn("pin-4", "pin-b", "groq:llama-fast", "And the date?", own)).status, "done");
  assert.equal(has(JSON.stringify(seen)).memory, false);
  // Approved for confidential projects, it may take Claude's up.
  S.setProviderApproved("groq", true);
  try { assert.equal((await turn("pin-5", "pin-a", "groq:llama-fast", "And the date?", had)).status, "done"); }
  finally { S.setProviderApproved("groq", false); }
});

test("picked up after it broke off: what the saved transcript was on decides, and a refusal doesn't change it", async () => {
  // Left by a run on Claude through a CLI: its replies have no author, only the model it was on.
  const left = (thread: string, run: string, model: string) => {
    const store = new RunStore(thread, "scribe", `${run}:-:scribe:1`);
    store.save({ model, turn: 1, authorOf: () => undefined, ops: [], messages: [{ role: "user", content: "Write the changelog" }, { role: "assistant", content: "MEMOMARK says weekly builds, so: weekly." }] });
    store.abandon();
  };
  const pickUp = (id: string, thread: string, replyTo: string, model: string) =>
    withExpedition({ id, thread, replyTo, model, project: open.id } as any, () => runAgent(spec() as any, "carry on"));
  left("cut-a", "cut-0", "claude-sonnet-5-5");
  await assert.rejects(pickUp("cut-1", "cut-a", "cut-0", "groq:llama-fast"), /this work was begun on a model that has Scribe's memory/);
  // The attempt that was refused saved the transcript again, on the provider's model: it still says where it has been.
  await assert.rejects(pickUp("cut-2", "cut-a", "cut-1", "groq:llama-fast"), /this work was begun on a model that has Scribe's memory/);
  assert.equal(seen.length, 0, "nothing of it was sent either time");
  // On Claude it's picked up as ever.
  assert.equal((await pickUp("cut-3", "cut-a", "cut-2", "claude-sonnet-5-5")).status, "done");
  assert.ok(events.some((e) => e.type === "notice" && /Picked up from the saved transcript/.test(e.text)));

  // One the provider's own model left, which never had the notes, it picks up.
  left("cut-b", "cut-5", "groq:llama-fast");
  events.length = 0;
  assert.equal((await pickUp("cut-6", "cut-b", "cut-5", "groq:llama-fast")).status, "done");
  assert.ok(events.some((e) => e.type === "notice" && /Picked up from the saved transcript/.test(e.text)));
  assert.match(JSON.stringify(seen.at(-1)), /this task broke off part-way and was picked up again/);
});
