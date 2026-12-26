// Agent-loop context-budget enforcement (R2): response reserve outside Auto, skipping the 15%
// hysteresis at/over the hard ceiling, hard safety with compactAt: 0, compactedAt reset on route
// switch, keepInContext after reroute onto a smaller-context fallback, and capacity rerouting.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../../../tests/helpers/fake-api.ts";
import { listenLocally } from "../../../tests/helpers/stand-in.ts";

enterSandbox("compaction-loop");
let apiScript: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => apiScript(body));
process.env.ANTHROPIC_BASE_URL = api.url;

// Mock OpenRouter server (32k context / 8,192 maxOutput in PROVIDER_CAPS).
const orSeen: any[] = [];
let orReply: (body: any) => { text?: string; status?: number } = () => ({ text: "OpenRouter handled it." });
const orServer = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    if (req.url === "/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "small-fallback:free", pricing: { prompt: "0", completion: "0" } }] }));
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    orSeen.push(body);
    const out = orReply(body);
    if (out.status && out.status >= 400) {
      res.writeHead(out.status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: `status ${out.status}` } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: out.text ?? "ok" } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
process.env.PROVIDER_BASE_URL_OPENROUTER = await listenLocally(orServer);
delete process.env.OPENROUTER_API_KEY;

const { replyCost, runAgent, setContextForTests, setInlineCapForTests } = await import("./agent.service.ts");
const { setRetryWaitsForTests } = await import("./retry.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { onEvent } = await import("./events.service.ts");
const { tokensOf, SECTIONS } = await import("./compaction.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
const auto = await import("../routing/autoroute.service.ts");
after(async () => { rl.close(); await api.close(); orServer.closeAllConnections(); orServer.close(); });

const events: any[] = [];
onEvent((e) => events.push(e));
const notices = () => events.filter((e) => e.type === "notice").map((e) => e.text).join("\n");
const routeEvents = () => events.filter((e) => e.type === "route");
const SUMMARY = SECTIONS.map((h) => `## ${h}\n${h === "Progress" ? "### Done\n- done\n### In progress\n- next\n### Blocked\nNone." : "notes"}`).join("\n\n");
const specWith = (tools: any[], model?: string) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [], ...(model ? { model } : {}) });
const readerTool = (fn: (i: any) => string) => ({
  def: { name: "read_file", description: "read", input_schema: { type: "object" as const, properties: { path: { type: "string" } } } },
  run: async (i: any) => fn(i),
});
const mainRequests = () => api.seen.filter((s) => !String(s.body.system?.[0]?.text ?? s.body.system ?? "").includes("working notes"));
const reqSizeOf = (body: any) => {
  const sys = Array.isArray(body.system) ? body.system.map((b: any) => b.text ?? "").join("") : String(body.system ?? "");
  return Math.ceil((sys.length + JSON.stringify(body.tools ?? []).length) / 4) + tokensOf(body.messages ?? []);
};

beforeEach(() => {
  events.length = 0;
  api.seen.length = 0;
  orSeen.length = 0;
  apiScript = () => ({ text: "ok" });
  orReply = () => ({ text: "OpenRouter handled it." });
  setRetryWaitsForTests([]);
  setContextForTests(null);
  auto.setRoutingForTests(null);
  delete process.env.OPENROUTER_API_KEY;
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {} }));
});

test("pinned model enforces response reserve outside Auto and stops with a clear reason if unshrinkable", async () => {
  setContextForTests(8_000); // reserve = 2_000 -> hardLimit = 6_000
  // Even with compactAt set to 0.9 (softLimit = 7_200 > hardLimit 6_000), the reserve caps sends at 6_000.
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.9 }));

  let step = 0;
  const reader = readerTool(() => "R-" + "r".repeat(12_000));
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    return ++step <= 3 ? { tools: [{ name: "read_file", input: { path: `f${step}.ts` } }] } : { text: "Done." };
  };
  const r = await withExpedition({ id: "res1", thread: "t-res1" }, () =>
    runAgent(specWith([reader]) as any, "Read three files", { plain: true }));
  assert.equal(r.status, "done");
  for (const s of mainRequests()) {
    assert.ok(reqSizeOf(s.body) <= 6_000, `pinned send respected reserve: ${reqSizeOf(s.body)} <= 6000`);
  }

  // An unshrinkable request over hardLimit (6_000) — even though under raw 8_000 context — refuses before sending.
  api.seen.length = 0;
  const hugePrompt = "Task: " + "u".repeat(26_000); // ~6,500 tokens (> 6,000 hardLimit, < 8,000 context)
  await assert.rejects(
    withExpedition({ id: "res2", thread: "t-res2" }, () =>
      runAgent(specWith([]) as any, hugePrompt, { plain: true })),
    /exceeds .* context window .* reserved for the reply/,
  );
  assert.equal(mainRequests().length, 0, "oversized unshrinkable request was never sent to the API");
});

test("15% compaction hysteresis is bypassed when a request reaches or exceeds the hard ceiling", async () => {
  setContextForTests(8_000); // hardLimit = 6_000
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.7 })); // softLimit = 5_600
  let step = 0;
  // Turn 1: prompt + huge assistant text puts compactedAt right under 6,000 (~5,750), where
  // compactedAt * 1.15 is ~6,612 (> 6,000). Turn 2 adds a 2,400-char (~600-token) tool result so
  // size is ~6,350 (< 6,612 hysteresis, > 6,000 hardLimit). Compaction MUST NOT skip.
  const reader = readerTool(() => "H-" + "h".repeat(2_400));
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    step++;
    if (step === 1) return { text: "A".repeat(16_000), tools: [{ name: "read_file", input: { path: "a.ts" } }] };
    if (step === 2) return { tools: [{ name: "read_file", input: { path: "b.ts" } }] };
    return { text: "Finished." };
  };
  const prompt = "P".repeat(4_800); // ~1,200 tokens
  const r = await withExpedition({ id: "hys1", thread: "t-hys1" }, () =>
    runAgent(specWith([reader]) as any, prompt, { plain: true }));
  assert.equal(r.status, "done");
  for (const s of mainRequests()) {
    assert.ok(reqSizeOf(s.body) <= 6_000, `request never crossed hardLimit despite <15% growth: ${reqSizeOf(s.body)} <= 6000`);
  }
});

test("compactAt: 0 turns off optional summarisation but still enforces hard safety via spilling or clear refusal", async () => {
  setContextForTests(8_000); // hardLimit = 6_000
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0 }));

  // 1. Oversized tool results are spilled to files to stay under 6_000, without summarising messages.
  let step = 0;
  const reader = readerTool((i) => `contents of ${i.path}: ` + "z".repeat(16_000));
  apiScript = () => (++step <= 3 ? { tools: [{ name: "read_file", input: { path: `f${step}.ts` } }] } : { text: "Done." });
  const r = await withExpedition({ id: "off1", thread: "t-off1" }, () =>
    runAgent(specWith([reader]) as any, "Inspect files", { plain: true }));
  assert.equal(r.status, "done");
  assert.doesNotMatch(notices(), /made smaller/, "optional compaction notice not emitted");
  assert.match(notices(), /saved .* to file to stay within/i);
  assert.equal(mainRequests().at(-1)!.body.messages.length, 7, "all turns kept (no summary cut)");
  for (const s of mainRequests()) {
    assert.ok(reqSizeOf(s.body) <= 6_000, `hard limit enforced with compactAt: 0 (${reqSizeOf(s.body)} <= 6000)`);
  }

  // 2. Unshrinkable prompt with compactAt: 0 still stops cleanly instead of sending past hardLimit.
  api.seen.length = 0;
  await assert.rejects(
    withExpedition({ id: "off2", thread: "t-off2" }, () =>
      runAgent(specWith([]) as any, "X".repeat(28_000), { plain: true })),
    /exceeds .* context window/,
  );
  assert.equal(mainRequests().length, 0);
});

test("Auto reroute to a smaller-context fallback resets compactedAt and runs keepInContext before sending", async () => {
  process.env.OPENROUTER_API_KEY = "test-or-key";

  const STRONG = { attemptSuccess: 0.97, attemptUsd: 0.05, attemptSeconds: 20 };
  const FALLBACK = { attemptSuccess: 0.9, attemptUsd: 0.04, attemptSeconds: 30 };
  const WEAK = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200 };
  const allRoutes = [
    "claude-fable-5-2@high", "claude-fable-5-1@high", "claude-opus-5-6@medium", "claude-opus-5-6@high", "claude-opus-5-5@medium", "claude-opus-5-5@high",
    "claude-sonnet-5-6@low", "claude-sonnet-5-6@medium", "claude-sonnet-5-6@high",
    "claude-sonnet-5-5@low", "claude-sonnet-5-5@medium", "claude-sonnet-5-5@high", "claude-haiku-5-5@default",
    "openrouter:small-fallback:free@default",
  ];
  auto.setRoutingForTests({
    estimates: Object.fromEntries(allRoutes.map((r) => [
      r,
      r === "claude-sonnet-5-6@medium" ? STRONG : r === "openrouter:small-fallback:free@default" ? FALLBACK : WEAK,
    ])),
  });

  // Turn 1 on Claude (1M context): 3 parallel 29,600-char read_file calls (~23.1k total tokens,
  // <= 23,808 OpenRouter hardLimit so Auto admits the 32k fallback on 503, yet > 22,400 OpenRouter
  // 70% soft limit). Turn 2 fails on Claude with 503 -> Auto reroutes to 32k OpenRouter ->
  // ensureFits runs keepInContext() after reroute and spills before sending.
  let claudeCalls = 0;
  const reader = readerTool((i) => `FILE ${i.path}\n` + "m".repeat(29_600));
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    claudeCalls++;
    if (claudeCalls === 1) {
      return {
        tools: [
          { name: "read_file", input: { path: "a.ts" } },
          { name: "read_file", input: { path: "b.ts" } },
          { name: "read_file", input: { path: "c.ts" } },
        ],
      };
    }
    return { status: 503 };
  };

  const r = await withExpedition({ id: "fb1", thread: "t-fb1" }, () =>
    runAgent(specWith([reader], "auto:balanced") as any, "Compare a.ts, b.ts, and c.ts", { plain: true }));
  assert.equal(r.status, "done");
  assert.equal(r.text, "OpenRouter handled it.");
  assert.equal(orSeen.length, 1, `OpenRouter received 1 compacted request, got ${orSeen.length}`);
  const orSentTokens = tokensOf(orSeen[0].messages);
  assert.ok(orSentTokens <= 22_400, `request sent to 32k fallback fit budget (${orSentTokens} <= 22400)`);
  assert.ok(JSON.stringify(orSeen[0].messages).includes("saved at camp/spill/scribe__"), "oversized results spilled before fallback send");
  assert.ok(routeEvents().some((e) => e.switched && e.model === "openrouter:small-fallback:free"), "switched to smaller fallback route");
});

test("compactedAt resets on route switch so a smaller route does not skip soft compaction under hysteresis", async () => {
  process.env.OPENROUTER_API_KEY = "test-or-key";
  // Set compactAt to 0.3 (a Claude run is made smaller at 220k; OpenRouter 32k soft limit = 9.6k).
  // Turn 1 on Claude gets ~270k tokens of results, compacting down to ~21k (sets compactedAt = ~21k).
  // Turn 2 fails on Claude with 503 -> switches to 32k OpenRouter (hardLimit = 23,808, softLimit = 9,600). Without compactedAt reset, 21k < 21k * 1.15 would skip
  // compaction on OpenRouter and send ~21k (> 9.6k); with the reset, OpenRouter receives <= 9.6k!
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.3 }));

  const STRONG = { attemptSuccess: 0.97, attemptUsd: 0.05, attemptSeconds: 20 };
  const FALLBACK = { attemptSuccess: 0.9, attemptUsd: 0.04, attemptSeconds: 30 };
  const WEAK = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200 };
  const allRoutes = [
    "claude-fable-5-2@high", "claude-fable-5-1@high", "claude-opus-5-6@medium", "claude-opus-5-6@high", "claude-opus-5-5@medium", "claude-opus-5-5@high",
    "claude-sonnet-5-6@low", "claude-sonnet-5-6@medium", "claude-sonnet-5-6@high",
    "claude-sonnet-5-5@low", "claude-sonnet-5-5@medium", "claude-sonnet-5-5@high", "claude-haiku-5-5@default",
    "openrouter:small-fallback:free@default",
  ];
  auto.setRoutingForTests({
    estimates: Object.fromEntries(allRoutes.map((r) => [
      r,
      r === "claude-sonnet-5-6@medium" ? STRONG : r === "openrouter:small-fallback:free@default" ? FALLBACK : WEAK,
    ])),
  });

  // 50 older 20k results + 8 newer 10k results = ~270k tokens (> 220k).
  // Step 1 clears the 50 older results, leaving ~21k tokens (compactedAt = ~21k).
  // Turn 2 fails on Claude with 503 -> Auto switches to 32k OpenRouter (hardLimit 23,808, softLimit 9,600).
  // Without resetting compactedAt, 21k < 21k * 1.15 would skip soft compaction on OpenRouter;
  // with the reset in applyRoute, keepInContext spills down to <= 9,600 before sending.
  let claudeCalls = 0;
  const reader = readerTool((i) => (i.old ? "O".repeat(20_000) : "N".repeat(10_000)));
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    claudeCalls++;
    if (claudeCalls === 1) {
      return {
        tools: [
          ...Array.from({ length: 50 }, (_, idx) => ({ name: "read_file", input: { path: `old${idx}.ts`, old: true } })),
          ...Array.from({ length: 8 }, (_, idx) => ({ name: "read_file", input: { path: `new${idx}.ts`, old: false } })),
        ],
      };
    }
    return { status: 503 };
  };

  const r = await withExpedition({ id: "rst1", thread: "t-rst1" }, () =>
    runAgent(specWith([reader], "auto:balanced") as any, "Scan all 58 files", { plain: true }));
  assert.equal(r.status, "done");
  assert.equal(orSeen.length, 1);
  const orSentTokens = tokensOf(orSeen[0].messages);
  assert.ok(orSentTokens <= 9_600, `compactedAt reset forced soft compaction on 32k fallback (${orSentTokens} <= 9600)`);
  assert.ok(JSON.stringify(orSeen[0].messages).includes("saved at camp/spill/scribe__"), "recent 10k results spilled after route switch");
});

test("when a smaller route cannot fit an unshrinkable request under hard limit, Auto reroutes for capacity to a bigger route", async () => {
  process.env.OPENROUTER_API_KEY = "test-or-key";
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0 }));

  const PREF_SMALL = { attemptSuccess: 0.97, attemptUsd: 0.01, attemptSeconds: 10 };
  const BIG = { attemptSuccess: 0.95, attemptUsd: 0.05, attemptSeconds: 30 };
  const WEAK = { attemptSuccess: 0.2, attemptUsd: 0.5, attemptSeconds: 200 };
  const allRoutes = [
    "claude-fable-5-2@high", "claude-fable-5-1@high", "claude-opus-5-6@medium", "claude-opus-5-6@high", "claude-opus-5-5@medium", "claude-opus-5-5@high",
    "claude-sonnet-5-6@low", "claude-sonnet-5-6@medium", "claude-sonnet-5-6@high",
    "claude-sonnet-5-5@low", "claude-sonnet-5-5@medium", "claude-sonnet-5-5@high", "claude-haiku-5-5@default",
    "openrouter:small-fallback:free@default",
  ];
  auto.setRoutingForTests({
    estimates: Object.fromEntries(allRoutes.map((r) => [
      r,
      r === "openrouter:small-fallback:free@default" ? PREF_SMALL : r === "claude-sonnet-5-6@medium" ? BIG : WEAK,
    ])),
  });

  // Start small on OpenRouter (32k), then OpenRouter replies with a giant unshrinkable assistant turn
  // (~25k tokens > 23,808 hardLimit) + tiny tool call so Turn 2 cannot shrink under 32k ->
  // ensureFits triggers capacity reroute to Claude (1M).
  orServer.removeAllListeners("request");
  let orTurn = 0;
  orServer.on("request", (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.url === "/models") {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ data: [{ id: "small-fallback:free", pricing: { prompt: "0", completion: "0" } }] }));
      }
      orSeen.push(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      orTurn++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (orTurn === 1) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "B".repeat(100_000), tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"tiny.ts"}' } }] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 25000 } })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "should not reach small route again" } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ finish_reason: "stop" }] })}\n\n`);
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });

  apiScript = () => ({ text: "Claude carried on after capacity reroute." });
  const reader = readerTool(() => "tiny");
  const r = await withExpedition({ id: "cap1", thread: "t-cap1" }, () =>
    runAgent(specWith([reader], "auto:balanced") as any, "Start small then grow", { plain: true }));
  assert.equal(r.status, "done");
  assert.equal(r.text, "Claude carried on after capacity reroute.");
  assert.equal(orSeen.length, 1, "OpenRouter was NOT sent the oversized Turn 2 request");
  assert.equal(mainRequests().length, 1, "Claude handled Turn 2 after capacity reroute");
  assert.ok(routeEvents().some((e) => e.switched && e.trigger === "capacity" && e.model === "claude-sonnet-5-6"));
});

test("Stop while the summary is being written ends the run at once, with its transcript as it was", async () => {
  setContextForTests(8_000);
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.7 }));
  const c = new AbortController();
  let step = 0, summaryAsked = 0;
  const reader = readerTool((i) => `read ${i.path}`);
  // Long replies, turn after turn: nothing to clear or save to a file, so the middle has to be summarised.
  apiScript = (body) => {
    // The summariser takes four seconds: Stop is pressed just after it's asked.
    if (String(body.system).includes("working notes")) { summaryAsked = Date.now(); setTimeout(() => c.abort(), 30); return { whole: true, text: SUMMARY, delayMs: 4_000 }; }
    step++;
    return step <= 12 ? { text: `Step ${step}: ` + "T".repeat(3_000), tools: [{ name: "read_file", input: { path: `f${step}.ts` } }] } : { text: "Finished." };
  };
  const carried: any = {};
  const r = await withExpedition({ id: "stop-sum", thread: "t-stop-sum", signal: c.signal }, () =>
    runAgent(specWith([reader]) as any, "Read the files one by one", { plain: true, carried }));
  assert.ok(summaryAsked, "the run got as far as asking for a summary");
  assert.ok(Date.now() - summaryAsked < 1_500, `Stop was heard at once, not when the summariser answered (${Date.now() - summaryAsked} ms)`);
  assert.equal(r.status, "stopped");
  const kept = JSON.stringify(carried.messages);
  assert.ok(!kept.includes("[Summary of the earlier part"), "nothing was replaced by a summary");
  for (let i = 1; i <= step; i++) assert.ok(kept.includes(`Step ${i}: TTT`) && kept.includes(`read f${i}.ts`), `turn ${i} is still there, as it stood`);
  assert.ok(!/made smaller/.test(notices()), "and nothing says it was made smaller");
  assert.equal(mainRequests().length, step, "no request went out after Stop");
});

test("Stop while a PreCompact hook runs ends the run there: no summary is asked for, and the transcript is as it was", async () => {
  const { mkdtempSync, realpathSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { addLink, setLinkHooks } = await import("../projects/links.service.ts");
  const { writeFileFor } = await import("../../tools/tools.tool.ts");
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "compact-hook-")));
  const scripts = realpathSync.native(mkdtempSync(join(tmpdir(), "compact-hook-scripts-")));
  const began = join(scripts, "began"), hook = join(scripts, "slow.mjs");
  // A hook that takes five seconds, and says when it has begun.
  writeFileSync(hook, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(began)}, "x");\nsetTimeout(() => {}, 5_000);\n`);
  const link = addLink(folder, "write", process.cwd());
  setLinkHooks(link.name, [{ event: "PreCompact", command: `node "${hook}"` }]);
  setContextForTests(8_000);
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.7 }));
  const c = new AbortController();
  let step = 0, summaries = 0;
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) { summaries++; return { whole: true, text: SUMMARY }; }
    step++;
    return step <= 12 ? { text: `Step ${step}: ` + "T".repeat(3_000), tools: [{ name: "write_file", input: { path: `links/${link.name}/f${step}.txt`, content: "x" } }] } : { text: "Finished." };
  };
  const artificer = { id: "artificer" as const, name: "Artificer", emoji: "🔨", role: "test", persona: "test", tools: [writeFileFor("artificer")], skillDirs: [] };
  const carried: any = {};
  const going = withExpedition({ id: "stop-hook", thread: "t-stop-hook", signal: c.signal }, () => runAgent(artificer as any, "Write the files one by one", { plain: true, carried }));
  while (!existsSync(began)) await new Promise((ok) => setTimeout(ok, 10));
  const stoppedAt = Date.now();
  c.abort();
  const r = await going;
  assert.ok(Date.now() - stoppedAt < 1_500, "Stop was heard while the hook ran");
  assert.equal(r.status, "stopped");
  assert.equal(summaries, 0, "no summary was asked for after Stop");
  const kept = JSON.stringify(carried.messages);
  assert.ok(!kept.includes("[Summary of the earlier part"));
  for (let i = 1; i <= step; i++) assert.ok(kept.includes(`Step ${i}: TTT`), `turn ${i} is still there`);
});

// ---------- A Claude model's two numbers: its window, and the size its conversation is made smaller at ----------

// Six turns, each reading five files (about 50k tokens a turn), then an answer.
const readsALot = () => {
  let step = 0;
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    step++;
    return step <= 6 ? { tools: Array.from({ length: 5 }, (_, i) => ({ name: "read_file", input: { path: `t${step}-${i}.ts` } })) } : { text: "Read them all." };
  };
  return readerTool((i) => `FILE ${i.path}\n` + "z".repeat(40_000));
};

test("a Claude run on a 1M model isn't made smaller at 140k tokens, and is at 220k", async () => {
  const r = await withExpedition({ id: "big1", thread: "t-big1" }, () => runAgent(specWith([readsALot()], "claude-sonnet-5-6") as any, "Read them", { plain: true }));
  assert.equal(r.status, "done");
  const sizes = mainRequests().map((s) => reqSizeOf(s.body));
  assert.equal(sizes.length, 7);
  assert.ok(sizes[4] > 190_000, `four turns of reading are sent whole (${sizes.join(", ")})`);
  assert.ok(Math.max(...sizes) < 220_000, `nothing past 220k is sent (${sizes.join(", ")})`);
  assert.equal(notices().match(/made smaller/g)?.length, 1);
});

test("a Haiku 5.5 run is made smaller at 100k tokens, where its price goes up, and not before", async () => {
  let step = 0;
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    return ++step <= 14 ? { tools: [{ name: "read_file", input: { path: `t${step}.ts` } }] } : { text: "Read them all." };
  };
  const reader = readerTool((i) => `FILE ${i.path}\n` + "z".repeat(40_000));
  const r = await withExpedition({ id: "hk1", thread: "t-hk1" }, () => runAgent(specWith([reader], "claude-haiku-5-5") as any, "Read them", { plain: true }));
  assert.equal(r.status, "done");
  const sizes = mainRequests().map((s) => reqSizeOf(s.body));
  assert.ok(Math.max(...sizes) > 85_000 && Math.max(...sizes) < 100_000, sizes.join(", "));
  assert.match(notices(), /made smaller/);
  assert.equal(mainRequests()[0].body.context_management.edits[0].trigger.value, 100_000, "the API's own clearing starts there too");
});

test("220k only makes a run smaller: a prompt past it that can't be is sent, not refused, and with compactAt off nothing is touched", async () => {
  for (const share of [0, 0.7]) {
    writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: share }));
    api.seen.length = 0;
    const r = await withExpedition({ id: `long${share}`, thread: `t-long${share}` }, () => runAgent(specWith([], "claude-sonnet-5-6") as any, "Sum this up: " + "u".repeat(1_000_000), { plain: true }));
    assert.equal(r.status, "done", `compactAt ${share}`);
    assert.equal(mainRequests().length, 1);
    assert.ok(reqSizeOf(mainRequests()[0].body) > 240_000);
  }
});

test("what a run cost has Haiku 5.5's price step request by request, and its web searches", async () => {
  let step = 0;
  const short = { input_tokens: 1_000, output_tokens: 100, cache_read_input_tokens: 60_000 };
  const long = { input_tokens: 5_000, output_tokens: 1_500, cache_read_input_tokens: 140_000, cache_creation_input_tokens: 5_000, server_tool_use: { web_search_requests: 2 } };
  apiScript = () => (++step === 1 ? { tools: [{ name: "read_file", input: { path: "a.ts" } }], usage: short } : { text: "Done.", usage: long });
  const r = await withExpedition({ id: "usd1", thread: "t-usd1" }, () => runAgent(specWith([readerTool(() => "tiny")], "claude-haiku-5-5") as any, "Look it up", { plain: true }));
  assert.equal(r.status, "done");
  const cheap = (1_000 * 0.1 + 60_000 * 0.01 + 100 * 0.5) / 1e6, dear = (5_000 * 0.5 + 140_000 * 0.05 + 5_000 * 0.625 + 1_500 * 2.5) / 1e6;
  assert.ok(Math.abs(r.costUsd! - (cheap + dear + 0.02)) < 1e-9, `${r.costUsd}`);
  assert.equal(r.usage.searches, 2);
});

const HAIKU = "claude-haiku-5-5";
const round = (fresh: number, cached: number, output = 0, more: object = {}) => ({ type: "message", model: HAIKU, input_tokens: fresh, output_tokens: output, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, ...more });

test("a reply that searched the web is priced round by round, and its context is its last round's", async () => {
  // Five rounds of 30,000 tokens: 150,000 added up, and none of them past Haiku 5.5's step.
  const rounds = Array.from({ length: 5 }, () => round(1_000, 29_000, 100));
  apiScript = () => ({ text: "Found it.", iterations: rounds, usage: { input_tokens: 5_000, output_tokens: 500, cache_read_input_tokens: 145_000, server_tool_use: { web_search_requests: 4 } } });
  const r = await withExpedition({ id: "web1", thread: "t-web1" }, () => runAgent(specWith([], HAIKU) as any, "Look it up", { plain: true }));
  assert.equal(r.status, "done");
  assert.ok(Math.abs(r.costUsd! - (5 * (1_000 * 0.1 + 29_000 * 0.01 + 100 * 0.5) / 1e6 + 0.04)) < 1e-9, `${r.costUsd}`);
  assert.equal(r.usage.cacheRead, 145_000, "the usage itself is still everything that was read");
});

test("only the rounds past the step are dearer, a round with no model named is the one asked, and a compaction's round is paid for", () => {
  const turn = { input: 1, output: 1, cacheRead: 1, cacheWrite: 0, searches: 1 };
  const cheap = (40_000 * 0.1) / 1e6, dear = (120_000 * 0.5) / 1e6;
  assert.ok(Math.abs(replyCost(HAIKU, turn, [round(40_000, 0), round(120_000, 0, 0, { model: null })]) - (cheap + dear + 0.01)) < 1e-9);
  assert.ok(Math.abs(replyCost(HAIKU, turn, [round(40_000, 0, 0, { type: "compaction" }), round(40_000, 0)]) - (2 * cheap + 0.01)) < 1e-9);
  assert.equal(replyCost(HAIKU, turn, []), replyCost(HAIKU, turn, null), "no rounds listed: the usage as it stands");
});

test("a run far past its window is made small enough for the point, not just for the window", async () => {
  // compactAt off lets it grow; turned on again, the next request is already past the hard ceiling.
  writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0 }));
  let step = 0;
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    if (++step === 24) writeFileSync("camp/settings.json", JSON.stringify({ agents: {}, compactAt: 0.7 }));
    return step <= 24 ? { text: "w".repeat(164_000), tools: [{ name: "read_file", input: { path: `t${step}.ts` } }] } : { text: "Done." };
  };
  const r = await withExpedition({ id: "past1", thread: "t-past1" }, () => runAgent(specWith([readerTool(() => "tiny")], "claude-sonnet-5-6") as any, "Go on", { plain: true }));
  assert.equal(r.status, "done");
  const sizes = mainRequests().map((s) => reqSizeOf(s.body));
  assert.ok(sizes.at(-2)! > 900_000 && sizes.at(-1)! < 220_000, sizes.join(", "));
});

test("a Haiku 5.5 run with a large system prompt keeps room for its messages, and isn't summarised every few turns", async () => {
  let step = 0, summaries = 0;
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) { summaries++; return { whole: true, text: SUMMARY }; }
    return ++step <= 40 ? { text: "w".repeat(10_000), tools: [{ name: "read_file", input: { path: `t${step}.ts` } }] } : { text: "Done." };
  };
  const spec = { ...specWith([readerTool(() => "tiny")], HAIKU), persona: "p".repeat(85_000 * 4) };
  const r = await withExpedition({ id: "fix1", thread: "t-fix1" }, () => runAgent(spec as any, "Go on", { plain: true }));
  assert.equal(r.status, "done");
  const messages = mainRequests().map((s) => tokensOf(s.body.messages));
  assert.ok(Math.max(...messages) > 30_000, messages.join(", "));
  assert.ok(summaries <= 5, `${summaries} summaries over 100k tokens of messages`);
  const trigger = mainRequests()[0].body.context_management.edits[0].trigger.value;
  assert.ok(trigger === 120_000, `the API's own clearing waits as well (${trigger})`);
});

test("where the provider counts more tokens than estimated, a Haiku 5.5 run is made smaller that much sooner", async () => {
  let step = 0;
  const real = (body: any) => Math.round(reqSizeOf(body) * 1.3);
  apiScript = (body) => {
    if (String(body.system).includes("working notes")) return { whole: true, text: SUMMARY };
    const usage = { input_tokens: real(body), output_tokens: 10 };
    return ++step <= 12 ? { usage, tools: [{ name: "read_file", input: { path: `t${step}.ts` } }] } : { usage, text: "Done." };
  };
  const r = await withExpedition({ id: "real1", thread: "t-real1" }, () => runAgent(specWith([readerTool((i) => `FILE ${i.path}\n` + "z".repeat(40_000))], HAIKU) as any, "Read them", { plain: true }));
  assert.equal(r.status, "done");
  const sizes = mainRequests().map((s) => real(s.body));
  assert.ok(Math.max(...sizes) > 85_000 && Math.max(...sizes) <= 100_000, sizes.join(", "));
});

// ---------- Pictures and PDFs, by their weight ----------
const MB = 1024 * 1024;
const pic = (chars: number, fill: string) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: fill.repeat(chars) } });
const inlineOf = (v: any): string[] => (Array.isArray(v) ? v.flatMap(inlineOf) : v && typeof v === "object"
  ? ((v.type === "image" || v.type === "document") && typeof v.source?.data === "string" ? [v.source.data] : Object.values(v).flatMap(inlineOf)) : []);

test("a conversation that already holds too many bytes of pictures goes out under the cap on its next reply, the newest still shown", async () => {
  // What a run left: two pictures with the task, a third looked at with a tool. With the one that
  // comes with the reply that's 28 MB of base64, more than the cap this test sets.
  const carried = { messages: [
    { role: "user" as const, content: [pic(7 * MB, "A"), pic(7 * MB, "B"), { type: "text" as const, text: "Compare these two." }] },
    { role: "assistant" as const, content: [{ type: "text" as const, text: "Looking at the third." }, { type: "tool_use" as const, id: "toolu_view1", name: "view_file", input: { path: "c.png" } }] },
    { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "toolu_view1", content: [pic(7 * MB, "C")] }] },
    { role: "assistant" as const, content: [{ type: "text" as const, text: "They differ in the header." }] },
  ] };
  setInlineCapForTests(20 * MB); // (what another provider's model gets; a Claude model's 96 MB would take 100 MB of test data)
  const r = await withExpedition({ id: "pics1", thread: "t-pics1" }, () =>
    runAgent(specWith([]) as any, [pic(7 * MB, "D"), { type: "text", text: "And this one?" }], { plain: true, carried: carried as any })).finally(() => setInlineCapForTests(null));
  assert.equal(r.status, "done");
  const sent = mainRequests();
  assert.equal(sent.length, 1);
  const messages = sent[0].body.messages;
  const inline = inlineOf(messages);
  assert.ok(inline.reduce((n, d) => n + d.length, 0) <= 20 * MB, `${inline.reduce((n, d) => n + d.length, 0)} characters of pictures in one request`);
  assert.deepEqual(inline.map((d) => d[0]), ["C", "D"], "the newest are the ones still shown");
  // The older two are each a line saying so, where they stood; the call and its result still answer each other.
  assert.equal(messages[0].content.length, 3);
  for (const b of messages[0].content.slice(0, 2)) { assert.equal(b.type, "text"); assert.match(b.text, /too large to show inline/); }
  assert.equal(messages[0].content[2].text, "Compare these two.");
  assert.equal(messages[2].content[0].tool_use_id, messages[1].content.find((b: any) => b.type === "tool_use").id);
  assert.match(notices(), /Left 2 older pictures or PDFs out of what Scribe is sent/);
});
