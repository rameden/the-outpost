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
let hungUp = 0, asked = 0;
const slow = http.createServer((req, res) => {
  if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "llama-fast" }] })); }
  asked++;
  res.on("close", () => { if (!res.writableEnded) hungUp++; });
});
process.env.PROVIDER_BASE_URL_GROQ = await listenLocally(slow);
delete process.env.GROQ_API_KEY;

const { askSmall, smallHeldUntil, smallModelFor, SMALL_MODEL } = await import("./small.provider.ts");
const { useQueryForTests } = await import("./claude-code.provider.ts");
const { connectProvider, disconnectProvider } = await import("./providers.provider.ts");
const { listModels } = await import("./models.provider.ts");
const { setSmallModel } = await import("../services/outposts/settings.service.ts");
const auto = await import("../services/routing/autoroute.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(async () => { useQueryForTests(null); rl.close(); await api.close(); slow.closeAllConnections(); slow.close(); });
beforeEach(() => { api.seen.length = 0; hungUp = 0; asked = 0; script = () => ({ whole: true, text: "a small answer" }); setSmallModel(null); process.env.CAMP_RUNTIME = "api"; auto.setRoutingForTests(null); });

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
