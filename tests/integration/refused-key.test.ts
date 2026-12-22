// A provider that refuses outright (a key it doesn't take, a balance that's spent) is something you
// have to put right: a run under Auto says so at once, naming the key and where it's set, rather
// than waiting for a provider that won't come back by itself. Groq and the Anthropic API are
// stand-ins on this machine.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";

enterSandbox("refused-key");
let claude: (body: any) => Reply = () => ({ text: "ok" });
const api = await startFakeApi((body) => claude(body));
process.env.ANTHROPIC_BASE_URL = api.url;
const ANTHROPIC = process.env.ANTHROPIC_API_KEY ?? "test-key-anthropic";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.GROQ_API_KEY;

type Said = { status: number; message?: string; code?: string; page?: string; after?: string };
let refuses: Said | null = null;
let refusesModel: Record<string, Said> = {}; // these models only
let lists = ["llama-3.3-70b-versatile"];
let asked: string[] = []; // the key each chat request came with
let askedFor: string[] = []; // and the model
const groq = http.createServer((req, res) => {
  let sent = "";
  req.on("data", (d) => { sent += d; });
  req.on("end", () => {
    if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: lists.map((id) => ({ id })) })); }
    asked.push(String(req.headers.authorization).replace("Bearer ", ""));
    const model = JSON.parse(sent).model as string;
    askedFor.push(model);
    const no = refuses ?? refusesModel[model];
    if (no) {
      res.writeHead(no.status, { "content-type": no.page ? "text/html" : "application/json", ...(no.after ? { "retry-after": no.after } : {}) });
      return res.end(no.page ?? JSON.stringify({ error: { message: no.message, code: no.code } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "hello" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(groq);

const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
const { connectProvider, disconnectProvider } = await import("../../src/providers/providers.provider.ts");
const auto = await import("../../src/services/routing/autoroute.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); groq.closeAllConnections(); groq.close(); });

// A run that starts to wait is a run that failed this test: it's stopped there, so no test sits out a wait.
let waiting: (text: string) => void = () => {};
let notices: string[] = [];
onEvent((e: any) => { if (e.type === "notice") { notices.push(e.text); if (/cooling down/.test(e.text)) waiting(e.text); } });
beforeEach(() => { refuses = null; refusesModel = {}; lists = ["llama-3.3-70b-versatile"]; asked = []; askedFor = []; notices = []; claude = () => ({ text: "ok" }); setRetryWaitsForTests([5, 5, 5]); auto.resetHealthForTests(); delete process.env.ANTHROPIC_API_KEY; delete process.env.GROQ_API_KEY; });

let n = 0;
async function run(model = "auto:balanced") {
  const id = `refused-${++n}`, stop = new AbortController();
  let waited: string | null = null;
  waiting = (text) => { waited = text; stop.abort(); };
  const spec: any = { id: "scribe", name: "Scribe", emoji: "", role: "r", persona: "You write.", tools: [], skillDirs: [] };
  const r = await withExpedition({ id, thread: id, model, signal: stop.signal } as any, () => runAgent(spec, "Hello there", { plain: true, signal: stop.signal } as any))
    .then((x: any) => ({ status: x.status as string, text: x.text as string, error: "" }), (e: any) => ({ status: "failed", text: "", error: String(e.message) }));
  assert.equal(waited, null, `it waited instead of saying what's wrong: ${waited}`);
  return r;
}

test("Auto with one provider: a refused key is named at once, by every run that meets it, and a key that works is used at once", async () => {
  await connectProvider("groq", "first-key-123456");
  refuses = { status: 401, message: "Invalid API Key" };
  const r = await run();
  assert.equal(r.status, "failed");
  assert.match(r.error, /Groq didn't accept your API key: Invalid API Key\. Set a new one under Settings → Models\./);
  assert.equal(asked.length, 1, "asked once: a refused key is refused again");
  // The next run asks again rather than going by what the last one was told.
  assert.match((await run()).error, /Groq didn't accept your API key/);
  await connectProvider("groq", "second-key-123456");
  refuses = null;
  const fixed = await run();
  assert.deepEqual([fixed.status, fixed.text, asked.at(-1)], ["done", "hello", "second-key-123456"]);
});

test("a key from the environment is named by its variable, and so is one refused on a model you picked", async () => {
  process.env.GROQ_API_KEY = "env-key-123456";
  refuses = { status: 401, message: "Invalid API Key" };
  for (const model of ["auto:balanced", "groq:llama-3.3-70b-versatile"]) assert.match((await run(model)).error, /Groq didn't accept your API key: Invalid API Key\. .*GROQ_API_KEY/, model);
});

test("a spent balance and a spent quota are said at once, and a top-up is noticed by the next run", async () => {
  await connectProvider("groq", "first-key-123456");
  refuses = { status: 402, message: "Insufficient Balance" };
  assert.match((await run()).error, /Groq says your balance has run out: Insufficient Balance/);
  refuses = { status: 429, message: "You exceeded your current quota.", code: "insufficient_quota" };
  assert.match((await run()).error, /Groq says your account has no credit left: You exceeded your current quota\./);
  refuses = null;
  assert.equal((await run()).status, "done");
});

test("a request it won't take fails with what it said, not after a wait", async () => {
  await connectProvider("groq", "first-key-123456");
  refuses = { status: 400, message: "messages: too many" };
  assert.match((await run()).error, /Groq answered 400: messages: too many/);
  refuses = { status: 403, message: "Your project does not have access to this model", code: "model_not_found" };
  const { error } = await run();
  assert.match(error, /Groq answered 403: Your project does not have access to this model/);
  assert.doesNotMatch(error, /API key/, "the key is fine");
  refuses = null;
  assert.equal((await run()).status, "done", "another run isn't held up by it");
});

test("with another provider to turn to, the run carries on and still says which key was refused", async () => {
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  await connectProvider("groq", "first-key-123456");
  claude = () => ({ status: 401, message: "invalid x-api-key" });
  const r = await run();
  assert.equal(r.status, "done", r.error);
  assert.equal(r.text, "hello");
  assert.ok(notices.some((t) => /Anthropic didn't accept your API key.*ANTHROPIC_API_KEY/.test(t)), notices.join("\n"));
});

test("Claude's own key: refused or out of credit, it's said in the same words, under Auto or picked", async () => {
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  disconnectProvider("groq");
  for (const model of ["auto:balanced", "claude-sonnet-5-5"]) {
    auto.resetHealthForTests();
    claude = () => ({ status: 401, message: "invalid x-api-key" });
    assert.match((await run(model)).error, /Anthropic didn't accept your API key: invalid x-api-key\. .*ANTHROPIC_API_KEY/, model);
    claude = () => ({ status: 400, message: "Your credit balance is too low to access the Anthropic API." });
    assert.match((await run(model)).error, /Anthropic says your account has no credit left: Your credit balance is too low/, model);
  }
});

test("nothing connected: it says where a key goes", async () => {
  disconnectProvider("groq");
  assert.match((await run()).error, /Settings → Models/);
  assert.match((await run("claude-sonnet-5-5")).error, /Anthropic isn't connected\. Add its key under Settings → Models\./);
});

// ---------- A 403 is rarely about the key ----------
// The words are the providers' own, or as near as their pages give them.
test("a 403 about a model, a place or a permission is said in the provider's words, and the key isn't blamed", async () => {
  await connectProvider("groq", "first-key-123456");
  for (const no of [
    { status: 403, message: "The model `llama-3.3-70b-versatile` is blocked at the project level. Please have a project admin enable this model.", code: "model_permission_blocked_project" },
    { status: 403, message: "Country, region, or territory not supported", code: "unsupported_country_region_territory" },
    { status: 403, message: "Your API key does not have permission to use the specified resource." },
    { status: 403, message: "Key limit exceeded (total limit)." },
  ]) {
    auto.resetHealthForTests();
    refuses = no;
    for (const model of ["auto:balanced", "groq:llama-3.3-70b-versatile"]) {
      const { error } = await run(model);
      assert.ok(error.includes(`Groq answered 403: ${no.message}`), error);
      assert.doesNotMatch(error, /didn't accept your API key|Set a new one|GROQ_API_KEY/, model);
    }
  }
});

test("a 403 that says the key itself is bad is the key's", async () => {
  await connectProvider("groq", "first-key-123456");
  for (const no of [{ status: 403, message: "Your API key was reported as leaked. Please use another API key." }, { status: 403, message: "This API key has been disabled." }, { status: 403, message: "No.", code: "invalid_api_key" }]) {
    refuses = no;
    assert.match((await run()).error, /Groq didn't accept your API key: .*Set a new one under Settings → Models\./, no.message);
  }
});

test("a page from something in between is called that, and none of its markup is shown", async () => {
  await connectProvider("groq", "first-key-123456");
  refuses = { status: 403, page: "<!DOCTYPE html><html><head><title>Access denied</title></head><body>Blocked by your network</body></html>" };
  const { error } = await run();
  assert.match(error, /Groq answered 403 with a web page, not a reply from its API/);
  assert.doesNotMatch(error, /[<>]|didn't accept your API key/);
});

test("Claude's 403 is a permission, not the key", async () => {
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  disconnectProvider("groq");
  claude = () => ({ status: 403, message: "Your API key does not have permission to use the specified resource." });
  for (const model of ["auto:balanced", "claude-sonnet-5-5"]) {
    auto.resetHealthForTests();
    const { error } = await run(model);
    assert.match(error, /Anthropic answered 403: Your API key does not have permission to use the specified resource\./, model);
    assert.doesNotMatch(error, /didn't accept your API key|ANTHROPIC_API_KEY/, model);
  }
});

// ---------- One model, or the whole provider ----------
test("a model that can't be had doesn't take its provider's others with it", async () => {
  lists = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
  await connectProvider("groq", "first-key-123456");
  await run();
  const first = askedFor[0]!, other = lists.find((m) => m !== first)!;
  for (const no of [{ status: 404, message: `The model \`${first}\` does not exist`, code: "model_not_found" }, { status: 403, message: "The model is blocked at the project level." }, { status: 400, message: "messages: too many" }]) {
    auto.resetHealthForTests(); askedFor = []; notices = [];
    refusesModel = { [first]: no };
    const r = await run();
    assert.deepEqual([r.status, r.text, askedFor], ["done", "hello", [first, other]], r.error);
    assert.ok(notices.some((t) => t.includes(no.message) && t.includes(`groq:${other} carries on`)), notices.join("\n"));
  }
  // The next run starts with the one that works, where it was the model that couldn't be had.
  auto.resetHealthForTests();
  refusesModel = { [first]: { status: 404, message: "no such model" } };
  await run(); askedFor = [];
  assert.equal((await run()).status, "done");
  assert.deepEqual(askedFor, [other]);
  // A refused key is every model's: the other isn't asked.
  auto.resetHealthForTests(); askedFor = []; refusesModel = {};
  refuses = { status: 401, message: "Invalid API Key" };
  assert.match((await run()).error, /didn't accept your API key/);
  assert.deepEqual(askedFor, [first]);
});

test("a request a provider's models keep refusing isn't put to every one it lists", async () => {
  lists = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "gemma-9b-it", "qwen-32b", "kimi-k2", "compound-beta"];
  await connectProvider("groq", "first-key-123456");
  refuses = { status: 400, message: "tools: not like this" };
  assert.match((await run()).error, /Groq answered 400: tools: not like this/);
  assert.equal(askedFor.length, 3);
});

test("when a refusal isn't all that's in the way, Auto says what else is", async () => {
  lists = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
  await connectProvider("groq", "first-key-123456");
  const { setAutoExcluded } = await import("../../src/services/outposts/settings.service.ts");
  await run();
  const first = askedFor[0]!, other = lists.find((m) => m !== first)!;
  auto.resetHealthForTests();
  refuses = { status: 401, message: "Invalid API Key" };
  setAutoExcluded(`groq:${other}`, false); // not one of its choices
  try {
    const { error } = await run();
    assert.match(error, /Groq didn't accept your API key: Invalid API Key\. Set a new one under Settings → Models\. Auto couldn't carry on: .*excluded by your model policy/);
  } finally { setAutoExcluded(`groq:${other}`, true); }
});

test("a provider that says to come back in a year is asked again after an hour", async () => {
  process.env.ANTHROPIC_API_KEY = ANTHROPIC;
  await connectProvider("groq", "first-key-123456");
  const { listModels } = await import("../../src/providers/models.provider.ts");
  claude = () => ({ status: 401, message: "invalid x-api-key" });
  refuses = { status: 429, message: "slow down", after: String(365 * 24 * 3600) };
  await run();
  const { models } = await listModels();
  const { health, now } = auto.snapshot(models, { confidential: false });
  const until = health["groq:llama-3.3-70b-versatile@default"]?.cooldownUntil ?? 0;
  assert.ok(until > now + 50 * 60_000 && until <= now + 60 * 60_000, JSON.stringify(health));
});
