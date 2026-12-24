// A budget on a model whose price isn't known: its use counts as $0, so the budget can't stop the run,
// and the run says so when it starts. Against a stand-in provider that never stops asking for tools.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";

enterSandbox("unpriced-budget");
let claude: Reply = { whole: true, text: "A title" };
const api = await startFakeApi(() => claude);
process.env.ANTHROPIC_BASE_URL = api.url;
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.CAMP_RUNTIME = "api";

// Each reply asks to read the file again, and says it used this many tokens.
let used = { prompt_tokens: 40_000, completion_tokens: 2_000 };
let asked = 0;
const LAST = 12; // (a run no budget stops ends here, so a failure isn't an endless one)
const server = http.createServer((req, res) => {
  if (req.url?.endsWith("/models")) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "llama-fast" }] }));
  req.resume().on("end", () => {
    asked++;
    const done = asked >= LAST;
    const delta = done ? { content: "Done." } : { tool_calls: [{ index: 0, id: `c${asked}`, function: { name: "read_file", arguments: JSON.stringify({ path: `notes-${asked}.txt` }) } }] };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: done ? "stop" : "tool_calls" }], usage: used })}\n\ndata: [DONE]\n\n`);
  });
});
const base = await listenLocally(server);
for (const id of ["GROQ", "OPENROUTER"]) { process.env[`PROVIDER_BASE_URL_${id}`] = base; process.env[`${id}_API_KEY`] = "good-key-123456"; }

const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { setAgentSettings, setBudgetUsd, setModelPrice, setSmallModel } = await import("../../src/services/outposts/settings.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { allQuests } = await import("../../src/stores/questlog.store.ts");
const { questTally } = await import("../../src/services/outposts/questtally.service.ts");
const { withExpedition, currentLedger, toSayUnpriced } = await import("../../src/services/run/context.service.ts");
const { askSmall } = await import("../../src/providers/small.provider.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
for (let i = 1; i <= LAST; i++) writeFileSync(`notes-${i}.txt`, `note ${i}\n`);
const events: any[] = [];
onEvent((e) => events.push(e));
const notices = () => events.filter((e) => e.type === "notice" && /price of/.test(e.text)).map((e) => e.text as string);
beforeEach(() => { asked = 0; events.length = 0; used = { prompt_tokens: 40_000, completion_tokens: 2_000 }; });
after(async () => { rl.close(); server.close(); await api.close(); });

test("a run on a model with no known price isn't stopped by its budget, and says so when it starts", async () => {
  setAgentSettings("scout", { model: "groq:llama-fast" });
  setBudgetUsd(0.01);
  const r = (await runDirect("scout", "Read the notes"))!;
  assert.equal(r.status, "done");
  assert.equal(asked, LAST);
  assert.deepEqual(notices(), ["The price of llama-fast isn't known, so its use counts as $0 and the $0.01 budget can't stop it. Say what it costs, or that it's free, in Settings → Models → Prices you've set."], "said once, at the start");
  const lines = allQuests().filter((q) => q.model === "groq:llama-fast");
  assert.ok(lines.length && lines.every((q) => q.costUsd === 0 && !("guessedUsd" in q)), "logged at $0, and not as a guess");
  assert.equal(questTally(allQuests()).guessed.total, 0);
});

test("with no budget it runs on, and nothing is said about a price", async () => {
  setBudgetUsd(null);
  const r = (await runDirect("scout", "Read the notes"))!;
  assert.equal(r.status, "done");
  assert.equal(asked, LAST);
  assert.deepEqual(notices(), []);
});

test("one of OpenRouter's free models costs nothing, so a budget doesn't stop it", async () => {
  setAgentSettings("scout", { model: "openrouter:maker/llama-fast:free" });
  setBudgetUsd(1);
  const before = questTally(allQuests()).guessed.total;
  const r = (await runDirect("scout", "Read the notes"))!;
  assert.equal(r.status, "done");
  assert.deepEqual(notices(), []);
  assert.equal(questTally(allQuests()).guessed.total, before, "and none of it is a guess");
});

test("a model you've said is free, or the price of, is counted at that, and nothing is said", async () => {
  setAgentSettings("scout", { model: "groq:llama-fast" });
  setBudgetUsd(1);
  const before = questTally(allQuests()).guessed.total;
  setModelPrice("groq:", { input: 0, output: 0 });
  assert.equal((await runDirect("scout", "Read the notes"))!.status, "done");
  asked = 0;
  setModelPrice("groq:llama-fast", { input: 5, output: 50 }); // $0.30 a reply
  assert.equal((await runDirect("scout", "Read the notes"))!.status, "over_budget");
  assert.equal(asked, 4);
  assert.deepEqual(notices(), []);
  assert.equal(questTally(allQuests()).guessed.total, before);
  setModelPrice("groq:llama-fast", null); setModelPrice("groq:", null);
});

test("a small job on such a model takes nothing from the budget of the run it's asked in, and marks it; the crew member's run on it still says so, once", async () => {
  setSmallModel("groq:llama-fast");
  asked = LAST - 1; // (it answers in words)
  await withExpedition({ id: "r9", budget: 1 }, async () => {
    await askSmall("Be brief.", "Name this", 200, { what: "Naming the conversation" });
    const l = currentLedger()!;
    assert.equal(l.spent, 0);
    assert.deepEqual(l.unpriced, ["groq:llama-fast"]);
    assert.deepEqual([toSayUnpriced("groq:llama-fast", l), toSayUnpriced("groq:llama-fast", l)], [true, false]);
    assert.equal(toSayUnpriced("claude-opus-5-6", l), false);
  });
});
