// The camp's small jobs heard Stop (small.provider.ts): given a signal, the request is ended when
// it fires, on the API, on another provider and on a Claude subscription, and a job that was
// stopped isn't taken for a route that failed. Without one, a job is asked as it always was.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../tests/helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../tests/helpers/stand-in.ts";

enterSandbox("small");
let script: (body: any) => Reply = () => ({ whole: true, text: "a small answer" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;

// Another provider that takes the request and never answers it; it notes when the caller hangs up.
// (groqSays: what it streams back instead, for the tests of how a reply ended.)
let hungUp = 0, asked = 0, groqSays: any[] | null = null, groqBody: any;
const slow = http.createServer((req, res) => {
  if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "llama-fast" }] })); }
  asked++;
  if (groqSays) { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => { groqBody = JSON.parse(raw); res.writeHead(200, { "content-type": "text/event-stream" }); res.end(groqSays!.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n"); }); return; }
  res.on("close", () => { if (!res.writableEnded) hungUp++; });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(slow);
delete process.env.GROQ_API_KEY;

const { askSmall, askSmallFully, smallHeldUntil, smallModelFor, smallRoutes, SmallJobEnded, thinksHow, SMALL_MODEL, THINKING_ROOM } = await import("./small.provider.ts");
const { useQueryForTests } = await import("./claude-code.provider.ts");
const { connectProvider, disconnectProvider } = await import("./providers.provider.ts");
const { listModels } = await import("./models.provider.ts");
const { setSmallModel } = await import("../services/outposts/settings.service.ts");
const auto = await import("../services/routing/autoroute.service.ts");
const { addProject, updateProject } = await import("../services/projects/conversations.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(async () => { useQueryForTests(null); rl.close(); await api.close(); slow.closeAllConnections(); slow.close(); });
beforeEach(() => { api.seen.length = 0; hungUp = 0; asked = 0; groqSays = null; script = () => ({ whole: true, text: "a small answer" }); setSmallModel(null); process.env.CAMP_RUNTIME = "api"; auto.setRoutingForTests(null); });

// Stop once the job's request is out (`out` says when); the job then has two seconds to notice
// (unstopped, each stand-in takes far longer).
async function stoppedSoon(ask: (signal: AbortSignal) => Promise<string>, out: () => boolean): Promise<{ outcome: string }> {
  const c = new AbortController();
  const going = ask(c.signal).then((text) => `answered: ${text}`, () => "ended");
  for (let i = 0; i < 500 && !out(); i++) await new Promise((ok) => setTimeout(ok, 10));
  c.abort();
  return { outcome: await Promise.race([going, new Promise<string>((ok) => setTimeout(() => ok("still waiting"), 2_000))]) };
}

test("with no signal a small job is asked as before", async () => {
  assert.equal(await askSmall("Be brief.", "Name this conversation"), "a small answer");
  assert.equal(api.seen.at(-1)!.body.model, SMALL_MODEL);
});

test("on the API, Stop ends a small job's request", async () => {
  script = () => ({ whole: true, text: "too late", delayMs: 4_000 });
  const r = await stoppedSoon((signal) => askSmall("Be brief.", "Summarise", 500, { signal }), () => api.seen.length > 0);
  assert.equal(r.outcome, "ended");
  assert.equal(api.seen.length, 1, "it was asked once, and not again");
});

test("on another provider, Stop ends the request there", async () => {
  await connectProvider("groq", "good-key-123456");
  setSmallModel("groq:llama-fast");
  const r = await stoppedSoon((signal) => askSmall("Be brief.", "Summarise", 500, { signal }), () => asked > 0);
  assert.equal(r.outcome, "ended");
  assert.equal(asked, 1);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(hungUp, 1, "the provider saw the caller hang up");
});

test("under Auto, a small job that was stopped isn't a route that failed: nothing cools down and no other model is asked", async () => {
  setSmallModel("auto");
  script = () => ({ whole: true, text: "too late", delayMs: 4_000 });
  const r = await stoppedSoon((signal) => askSmall("Be brief.", "Summarise", 500, { signal }), () => api.seen.length + asked > 0);
  assert.equal(r.outcome, "ended");
  assert.equal(api.seen.length + asked, 1, "one model was asked");
  const health = auto.snapshot((await listModels()).models, { confidential: false }).health;
  assert.deepEqual(Object.values(health).filter((h: any) => /small job/.test(h.reason)), []);
});

test("on a Claude subscription, Stop ends the Claude Code run a small job is", async () => {
  process.env.CAMP_RUNTIME = "claude-code";
  let aborted = false, begun = false;
  // Claude Code, taking its time: it ends only when its run is aborted.
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _first of prompt) break;
    begun = true;
    await new Promise<void>((ok) => options.abortController.signal.addEventListener("abort", () => { aborted = true; ok(); }, { once: true }));
    throw new Error("aborted");
  }) as any);
  try {
    const r = await stoppedSoon((signal) => askSmall("Be brief.", "Summarise", 500, { signal }), () => begun);
    assert.equal(r.outcome, "ended");
    assert.equal(aborted, true, "the run itself was told");
    assert.equal(api.seen.length, 0, "and nothing went to the API");
  } finally { useQueryForTests(null); }
});

test("a small job's refused key sets the provider aside as refused, which no run waits out; another failure only its route", async () => {
  process.env.CAMP_RUNTIME = "api";
  disconnectProvider("groq");
  auto.resetHealthForTests();
  setSmallModel("auto:economy");
  const healthNow = async () => auto.snapshot((await listModels()).models, { confidential: false }).health;
  script = () => ({ status: 401, message: "invalid x-api-key" });
  await askSmall("Be brief.", "Name this", 50).catch(() => {});
  const refused = (await healthNow())["provider:anthropic"];
  assert.equal(refused?.refused, true, JSON.stringify(refused));
  auto.resetHealthForTests();
  script = () => ({ status: 400, message: "no" });
  await askSmall("Be brief.", "Name this", 50).catch(() => {});
  const health = (await healthNow());
  assert.equal(health["provider:anthropic"], undefined);
  assert.ok(Object.values(health).some((h) => h.reason === "failed a small job"));
});

test("a project that can't be found counts as Web access off: its small jobs aren't said to go to another provider", () => {
  setSmallModel("groq:llama-fast");
  assert.equal(smallModelFor(), "groq:llama-fast", "no project: nothing turns the web off");
  assert.equal(smallModelFor("gone-project"), SMALL_MODEL);
});

test("what holds small jobs back is a limit on the whole plan, or a weekly one on the model they go to", async (t) => {
  const { noteRateLimit, resetLimitsForTests } = await import("../stores/limits.store.ts");
  t.after(() => resetLimitsForTests());
  process.env.CAMP_RUNTIME = "claude-code";
  const resetsAt = Math.floor(Date.now() / 1000) + 24 * 3600, until = resetsAt * 1000;
  noteRateLimit({ status: "rejected", rateLimitType: "seven_day_sonnet", resetsAt });
  assert.equal(smallModelFor(), SMALL_MODEL);
  assert.equal(smallHeldUntil(), null);
  setSmallModel("claude-sonnet-5-5");
  assert.equal(smallModelFor(), "claude-sonnet-5-5");
  assert.equal(smallHeldUntil(), until);
  setSmallModel("auto");
  assert.equal(smallModelFor(), undefined, "Auto sends each where there's room");
  assert.equal(smallHeldUntil(), null);
  noteRateLimit({ status: "rejected", rateLimitType: "seven_day", resetsAt });
  assert.equal(smallHeldUntil(), until, "but not round a limit on the whole plan");
});

// ---------- How a reply ended ----------
const { recentQuests } = await import("../stores/questlog.store.ts");
const { withExpedition, currentLedger } = await import("../services/run/context.service.ts");

// One route's way of ending a reply each way, on: which model, and what it's to say.
type Ways = Record<"done" | "cut_off" | "refused" | "stopped" | "empty", () => void>;
const anthropicSays = (text: string, stop: Reply["stop"]) => () => { script = () => ({ whole: true, text, stop, usage: { input_tokens: 1000, output_tokens: 100 } }); };
const groqStreams = (delta: any, finish: string) => () => { groqSays = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }]; };
const planSays = (text: string, stop: string, over: any = {}) => () => useQueryForTests((async function* ({ prompt }: any) {
  for await (const _first of prompt) break;
  yield { type: "assistant", message: { content: text ? [{ type: "text", text }] : [], stop_reason: stop, usage: { input_tokens: 1000, output_tokens: 100 } }, parent_tool_use_id: null };
  yield { type: "result", subtype: "success", is_error: false, result: text, stop_reason: stop, num_turns: 1, total_cost_usd: 0.002, usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...over };
}) as any);
const ROUTES: { name: string; on: () => Promise<void>; ways: Ways }[] = [
  { name: "the Anthropic API", on: async () => {}, ways: {
    done: anthropicSays("Freeze dates", "end_turn"), cut_off: anthropicSays("Freeze da", "max_tokens"), refused: anthropicSays("I can't help with that", "refusal"),
    stopped: anthropicSays("Freeze", "something_new"), empty: anthropicSays("  ", "end_turn") } },
  { name: "another provider", on: async () => { groqSays = [{ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }]; await connectProvider("groq", "good-key-123456"); setSmallModel("groq:llama-fast"); }, ways: {
    done: groqStreams({ content: "Freeze dates" }, "stop"), cut_off: groqStreams({ content: "Freeze da" }, "length"), refused: groqStreams({ content: "I can't help with that" }, "content_filter"),
    stopped: groqStreams({ content: "Freeze" }, "SAFETY"), empty: groqStreams({ content: "" }, "stop") } },
  { name: "a Claude subscription", on: async () => { process.env.CAMP_RUNTIME = "claude-code"; }, ways: {
    done: planSays("Freeze dates", "end_turn"), cut_off: planSays("Freeze da", "max_tokens"), refused: planSays("I can't help with that", "refusal"),
    stopped: planSays("Freeze", "end_turn", { subtype: "error_max_turns", is_error: true }), empty: planSays("", "end_turn") } },
];

for (const route of ROUTES) test(`how a small reply ended is told apart on ${route.name}, and what isn't an answer is never handed on`, async () => {
  await route.on();
  try {
    for (const way of ["done", "cut_off", "refused", "stopped", "empty"] as const) {
      route.ways[way]();
      const r = await askSmallFully("Name it.", "x", 40);
      assert.equal(r.ended, way);
      assert.equal(r.text, way === "done" ? "Freeze dates" : way === "cut_off" ? "Freeze da" : "", `${way}: the words of a refusal aren't given out as an answer`);
      assert.ok(r.usage.output >= 100, `${way}: it was paid for all the same`);
      const line = recentQuests(1)[0];
      assert.deepEqual([line.kind, line.status, line.usage?.output], ["small", way === "done" || way === "cut_off" || way === "refused" ? way : "error", r.usage.output]);
      if (way === "done") assert.equal(await askSmall("Name it.", "x", 40), "Freeze dates");
      else await assert.rejects(askSmall("Name it.", "x", 40), (e: any) => e instanceof SmallJobEnded && e.reply.ended === way && !/can't help/.test(e.message));
      const withRest = askSmall("Name it.", "x", 40, { ifCut: " [cut short]" });
      if (way === "cut_off") assert.equal(await withRest, "Freeze da [cut short]");
      else if (way !== "done") await assert.rejects(withRest, SmallJobEnded);
      else await withRest;
    }
  } finally { useQueryForTests(null); disconnectProvider("groq"); setSmallModel(null); }
});

test("a small job asks each Claude model not to think, or to think little with room for it", async () => {
  const sent = async (model: string) => { setSmallModel(model); await askSmall("Name it.", "x", 40); const b = api.seen.at(-1)!.body; return [b.max_tokens, b.thinking, b.output_config]; };
  assert.deepEqual(await sent("claude-haiku-5-5"), [40, { type: "disabled" }, undefined]);
  assert.deepEqual(await sent("claude-haiku-4-5-20251001"), [40, { type: "disabled" }, undefined]);
  assert.deepEqual(await sent("claude-sonnet-5-5"), [40, { type: "between_tools" }, { effort: "low" }]);
  for (const m of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5", "claude-fable-5-2"]) assert.deepEqual(await sent(m), [40 + THINKING_ROOM, undefined, { effort: "low" }], m);
  assert.equal(thinksHow("claude-something-9"), "always", "one that isn't known is given the room");
});

test("a model that won't take the thinking setting is asked once more without it; any other refusal of the request isn't", async () => {
  let n = 0;
  script = (b) => (n++, b.thinking ? { status: 400, message: "thinking.type: disabled isn't supported on this model" } : { whole: true, text: "Freeze dates" });
  assert.equal(await askSmall("Name it.", "x", 40), "Freeze dates");
  assert.deepEqual([n, api.seen.at(-1)!.body.max_tokens], [2, 40 + THINKING_ROOM]);
  n = 0;
  script = () => (n++, { status: 400, message: "prompt is too long" });
  await assert.rejects(askSmall("Name it.", "x", 40), /too long/);
  assert.equal(n, 1);
});

test("what a small job costs goes to the run it was asked in, and to nobody when there's none", async () => {
  script = () => ({ whole: true, text: "ok", usage: { input_tokens: 100_000, output_tokens: 1_000 } });
  await askSmall("S", "x", 40, { what: "Names a conversation" });
  const loose = recentQuests(1)[0];
  assert.deepEqual([loose.expedition, loose.task], [undefined, "Names a conversation"]);
  assert.ok(loose.costUsd! > 0);
  await withExpedition({ id: "run-1", budget: 5 } as any, async () => {
    await askSmall("S", "x", 40);
    assert.ok(Math.abs(currentLedger()!.spent - loose.costUsd!) < 1e-9, "counted against the run's budget");
    assert.equal(recentQuests(1)[0].expedition, "run-1", "and on the log under the run");
  });
  let told: any;
  const before = recentQuests(50).length;
  await askSmall("S", "x", 40, { onSpent: (s) => { told = s; } });
  assert.equal(told.costUsd, loose.costUsd);
  assert.equal(recentQuests(50).length, before, "whoever keeps its own record gets no second line");
});

test("on the Claude plan, a small job on a Claude model with no known price costs what Claude Code says, and isn't marked as counted at $0", async () => {
  const was = process.env.CAMP_RUNTIME;
  process.env.CAMP_RUNTIME = "claude-code";
  setSmallModel("claude-mystery-1");
  planSays("Freeze dates", "end_turn")();
  try {
    await withExpedition({ id: "run-2", budget: 5 } as any, async () => {
      await askSmall("S", "x", 40);
      assert.deepEqual([currentLedger()!.spent, currentLedger()!.unpriced], [0.002, undefined]);
    });
  } finally {
    useQueryForTests(null); setSmallModel(null);
    if (was === undefined) delete process.env.CAMP_RUNTIME; else process.env.CAMP_RUNTIME = was;
  }
});

// ---------- Auto: the next route on a reply that's no answer ----------
test("on Auto, a reply that was refused or came back empty goes to the next route, once; one cut off is kept", async () => {
  const claude = ROUTES.find((r) => r.name === "the Anthropic API")!.ways, groq = ROUTES.find((r) => r.name === "another provider")!.ways;
  try {
    await ROUTES.find((r) => r.name === "another provider")!.on();
    auto.resetHealthForTests();
    setSmallModel("auto:economy");
    const routes = (await smallRoutes("Name it.", "The words", 40)).map((r) => r.model);
    assert.equal(routes.length, 2, JSON.stringify(routes));
    // Which of the two comes first is the router's to say: each is told how to end by its place.
    const place = (n: number) => (/^claude-/.test(routes[n]) ? claude : groq);
    const ask = async (first: keyof Ways, second: keyof Ways) => {
      place(0)[first](); place(1)[second]();
      api.seen.length = 0; groqBody = undefined;
      const r = await askSmallFully("Name it.", "The words", 40);
      return [r.ended, r.model === routes[0] ? "first" : "second", api.seen.length + (groqBody ? 1 : 0)];
    };
    assert.deepEqual(await ask("refused", "done"), ["done", "second", 2]);
    assert.deepEqual(await ask("empty", "done"), ["done", "second", 2]);
    assert.deepEqual(await ask("done", "done"), ["done", "first", 1]);
    assert.deepEqual(await ask("cut_off", "done"), ["cut_off", "first", 1], "it has text to use, and another model would be held to the same cap");
    const both = await ask("refused", "refused");
    assert.deepEqual([both[0], both[2]], ["refused", 2], "two in a row is the answer: whoever asked falls back");
  } finally { disconnectProvider("groq"); setSmallModel(null); auto.resetHealthForTests(); }
});

test("on Auto, a small job over shared notes has only the routes a confidential project's text may take, and is counted under its own project", async () => {
  try {
    await ROUTES.find((r) => r.name === "another provider")!.on();
    auto.resetHealthForTests();
    setSmallModel("auto:economy");
    const open = addProject("Open").id, careful = addProject("Careful").id;
    updateProject(careful, { settings: { web: "careful" } });
    assert.ok((await smallRoutes("Name it.", "The words", 40, open)).some((r) => r.provider !== "anthropic"), "an open project's could go elsewhere");
    ROUTES.find((r) => r.name === "the Anthropic API")!.ways.refused(); // so the next route is tried too, if there's one
    ROUTES.find((r) => r.name === "another provider")!.ways.done();
    groqBody = undefined;
    assert.equal((await askSmallFully("Name it.", "The words", 40, { project: open, shared: true, what: "Shared notes" })).ended, "refused");
    assert.equal(groqBody, undefined);
    assert.equal(recentQuests(1)[0].project, open);
  } finally { disconnectProvider("groq"); setSmallModel(null); auto.resetHealthForTests(); }
});

test("on Auto, the next route is held to its own limit on your plan, though the limit came in after the routes were listed", async (t) => {
  const { noteRateLimit, resetLimitsForTests } = await import("../stores/limits.store.ts");
  const { setModelPrice } = await import("../services/outposts/settings.service.ts");
  const other = ROUTES.find((r) => r.name === "another provider")!;
  let asked = 0;
  const count = () => useQueryForTests((async function* () { asked++; throw new Error("asked"); }) as any);
  const limit = (type: string) => noteRateLimit({ status: "rejected", rateLimitType: type, resetsAt: Math.floor(Date.now() / 1000) + 24 * 3600 });
  const was = globalThis.fetch;
  t.after(() => { globalThis.fetch = was; useQueryForTests(null); resetLimitsForTests(); disconnectProvider("groq"); setModelPrice("groq:llama-fast", null); setSmallModel(null); auto.resetHealthForTests(); });
  await other.on();
  process.env.CAMP_RUNTIME = "claude-code";
  setSmallModel("auto:economy");
  setModelPrice("groq:llama-fast", { input: 0, output: 0 }); // free, so it's asked before Claude
  for (const type of ["model:Haiku", "seven_day"]) {
    resetLimitsForTests(); auto.resetHealthForTests(); count(); asked = 0;
    const routes = (await smallRoutes("Name it.", "The words", 40)).map((r) => r.model);
    assert.equal(routes.length, 2, JSON.stringify(routes));
    assert.ok(!/^claude-/.test(routes[0]), `the test needs the other provider first: ${routes}`);
    other.ways.refused();
    globalThis.fetch = (async (...a: Parameters<typeof fetch>) => { limit(type); return was(...a); }) as typeof fetch;
    assert.equal((await askSmallFully("Name it.", "The words", 40)).ended, "refused", "the one answer there was");
    globalThis.fetch = was;
    assert.equal(asked, 0, `${type}: Claude isn't asked`);
  }
});

test("a small job isn't sent to a Claude model your plan holds back, on Auto's default or a model you chose", async (t) => {
  const { noteRateLimit, resetLimitsForTests } = await import("../stores/limits.store.ts");
  let asked = 0;
  t.after(() => { useQueryForTests(null); resetLimitsForTests(); setSmallModel(null); auto.resetHealthForTests(); });
  useQueryForTests((async function* () { asked++; throw new Error("asked"); }) as any);
  process.env.CAMP_RUNTIME = "claude-code";
  noteRateLimit({ status: "rejected", rateLimitType: "model:Haiku", resetsAt: Math.floor(Date.now() / 1000) + 24 * 3600 });
  for (const choice of ["auto:economy", null]) {
    setSmallModel(choice);
    await assert.rejects(askSmallFully("Name it.", "The words", 40), /is used up\. It resets /);
  }
  assert.equal(asked, 0);
  setSmallModel("claude-sonnet-5-5");
  await assert.rejects(askSmallFully("Name it.", "The words", 40), /asked/, "a limit on Haiku says nothing about another model");
  assert.equal(asked, 1);
});

test("on Auto, a refusal is still what's said when the next route can't be reached", async () => {
  const other = ROUTES.find((r) => r.name === "another provider")!;
  try {
    await other.on();
    auto.resetHealthForTests();
    setSmallModel("auto:economy");
    const claudeFirst = /^claude-/.test((await smallRoutes("Name it.", "The words", 40))[0].model);
    if (claudeFirst) { anthropicSays("No.", "refusal")(); groqSays = [{ error: { message: "no such model", code: 400 } }]; }
    else { other.ways.refused(); script = () => ({ status: 400, message: "no" }); }
    assert.equal((await askSmallFully("Name it.", "The words", 40)).ended, "refused");
  } finally { disconnectProvider("groq"); setSmallModel(null); auto.resetHealthForTests(); }
});

// ---------- Auto: a provider that's out of money ----------
// OpenAI's models, beside Claude on your plan. With its larger ones on the list too, as a real key's
// are, the three cheapest a small job can go to are all OpenAI's.
const OPENAI_MODELS = ["gpt-6.3-astra", "gpt-6.1-sol", "gpt-6-luna", "gpt-5.5", "gpt-5.4-mini", "gpt-5-mini", "gpt-5-nano", "gpt-4o", "gpt-4o-mini"];
const HOUR = 3_600_000;
type Said = { status: number; type?: string; code?: string; message: string } | "answers";
async function withOpenAI(t: any, first: Said) {
  const o = { says: first, asked: [] as string[], claude: 0, claudeSays: "a small answer" as string | null };
  const server = http.createServer((req, res) => {
    const send = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url!.endsWith("/models")) return send(200, { data: OPENAI_MODELS.map((id) => ({ id })) });
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      o.asked.push(JSON.parse(raw).model);
      if (o.says !== "answers") { const { status, ...error } = o.says; return send(status, { error }); }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end([{ choices: [{ delta: { content: "from OpenAI" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n");
    });
  });
  process.env.PROVIDER_BASE_URL_OPENAI = await listenLocally(server);
  t.after(() => { disconnectProvider("openai"); delete process.env.PROVIDER_BASE_URL_OPENAI; setSmallModel(null); auto.setRoutingForTests(null); useQueryForTests(null); server.closeAllConnections(); server.close(); });
  disconnectProvider("groq");
  process.env.CAMP_RUNTIME = "claude-code";
  useQueryForTests((async function* ({ prompt }: any) {
    for await (const _first of prompt) break;
    o.claude++;
    if (o.claudeSays === null) throw new Error("Claude Code couldn't be reached");
    yield { type: "assistant", message: { content: [{ type: "text", text: o.claudeSays }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null };
    yield { type: "result", subtype: "success", is_error: false, result: o.claudeSays, stop_reason: "end_turn", num_turns: 1, total_cost_usd: 0.002, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  }) as any);
  await connectProvider("openai", "good-key-123456");
  setSmallModel("auto:economy");
  return o;
}
// What came back, how many times OpenAI was asked, and how many times Claude was.
const ask = async (o: { asked: string[]; claude: number }) => {
  o.asked.length = 0; o.claude = 0;
  const text = await askSmall("Name it.", "The words", 40).catch((e) => `failed: ${e.message}`);
  return [text, o.asked.length, o.claude];
};

for (const [name, says] of [
  ["a spend limit", { status: 429, type: "insufficient_quota", code: "project_spend_limit_exceeded", message: "Your project has reached its configured enforced spend limit." }],
  ["a spend limit under its code alone", { status: 429, type: "requests", code: "organization_spend_limit_exceeded", message: "Your organization has reached its spend limit." }],
  ["no credit", { status: 429, type: "insufficient_quota", code: "insufficient_quota", message: "You exceeded your current quota." }],
  ["an empty balance", { status: 402, message: "Insufficient balance" }],
] as [string, Said][]) test(`on Auto, a provider that answers with ${name} is asked once, the same job ends on another provider, and small jobs leave it for hours`, async (t) => {
  const o = await withOpenAI(t, says);
  const start = Date.now();
  let now = start;
  auto.setRoutingForTests({ now: () => now });
  assert.match((await smallRoutes("Name it.", "The words", 40))[0].model, /^openai:/, "the test needs OpenAI first");
  assert.deepEqual(await ask(o), ["a small answer", 1, 1]);
  for (const later of [60_000, HOUR, 5 * HOUR]) {
    now = start + later;
    assert.deepEqual(await ask(o), ["a small answer", 0, 1], `${later / 60_000} minutes on`);
  }
  // Hours on it's tried again, once; and when the money's there it's a choice like any other.
  now = start + 7 * HOUR;
  assert.deepEqual(await ask(o), ["a small answer", 1, 1]);
  o.says = "answers";
  now = start + 14 * HOUR;
  assert.deepEqual(await ask(o), ["from OpenAI", 1, 0]);
  assert.deepEqual(await ask(o), ["from OpenAI", 1, 0]);
});

test("on Auto, one small job's tries don't all go to one provider when another is connected, whatever the first one's trouble is", async (t) => {
  const o = await withOpenAI(t, { status: 400, message: "no" });
  assert.deepEqual(await ask(o), ["a small answer", 2, 1], "two of OpenAI's models, then Claude");
});

test("on Auto, a provider that's out of money is still asked when no other can take the job, and is back in once it answers", async (t) => {
  const o = await withOpenAI(t, { status: 429, type: "insufficient_quota", code: "insufficient_quota", message: "You exceeded your current quota." });
  o.claudeSays = null;
  assert.match((await ask(o))[0] as string, /^failed: /);
  o.says = "answers";
  assert.deepEqual(await ask(o), ["from OpenAI", 1, 0], "nothing else is left, so it's asked after all");
  o.claudeSays = "a small answer";
  assert.deepEqual(await ask(o), ["from OpenAI", 1, 0]);
});

test("the API key's money running out isn't held against Claude once it's on your plan", (t) => {
  t.after(() => auto.setRoutingForTests(null));
  auto.spentOut("anthropic");
  process.env.CAMP_RUNTIME = "api";
  assert.equal(auto.isSpentOut("anthropic"), true);
  process.env.CAMP_RUNTIME = "claude-code";
  assert.equal(auto.isSpentOut("anthropic"), false);
});
