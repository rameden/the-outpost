// The Claude Code runtime (your subscription): a fake `query` plays Claude Code, talking to the
// camp's in-process MCP server the way the real CLI does, so we can check what the camp sends,
// that its tools really run inside the camp (boundaries and all), and how results come back.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO } from "../../tests/helpers/sandbox.ts";


enterSandbox("claude-code");
process.env.CAMP_RUNTIME = "claude-code";
process.env.ANTHROPIC_API_KEY = "sk-should-never-reach-claude-code";
const fakeClaude = join(REPO, "tests/fixtures/fake-claude.sh");
chmodSync(fakeClaude, 0o755);
process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;
writeFileSync(".env", "SECRET=nope\n");

const { oneCall, runClaudeCode, useQueryForTests } = await import("./claude-code.provider.ts");
const { runDirect, runExpedition } = await import("../services/run/quartermaster.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");
const { setAgentSettings, setBudgetUsd } = await import("../services/outposts/settings.service.ts");
const { readMemory, recentSessions } = await import("../services/memory/memory.service.ts");
const { recentQuests } = await import("../stores/questlog.store.ts");
const { rl } = await import("../tools/tools.tool.ts");
const { addLink, loadLinks, removeLink, setLinkHooks } = await import("../services/projects/links.service.ts");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
after(() => { useQueryForTests(null); rl.close(); });

const events: any[] = [];
onEvent((e) => events.push(e));
let seen: any = null;
beforeEach(() => { events.length = 0; seen = null; delete process.env.FAKE_CLAUDE_LOGIN; setBudgetUsd(null); });

// A fake Claude Code session: connects to the camp's MCP server, calls the given tools, and
// streams back messages shaped like the real SDK's.
function fakeSession(calls: { name: string; args: any }[], finalText: string) {
  return async function* ({ prompt, options }: any) {
    seen = { options, permissions: {} as Record<string, string> };
    for await (const first of prompt) { seen.first = first; break; }
    for (const name of ["mcp__camp__read_file", "Bash", "Read", "WebSearch"]) {
      seen.permissions[name] = (await options.canUseTool(name, {}, { signal: new AbortController().signal })).behavior;
    }
    const server = options.mcpServers.camp.instance;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    const listed = (await client.listTools()).tools;
    seen.tools = listed.map((t: any) => t.name);
    seen.sideBySide = listed.filter((t: any) => t.annotations?.readOnlyHint).map((t: any) => t.name).sort();
    seen.results = [];
    for (const c of calls) {
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: `tu_${c.name}`, name: `mcp__camp__${c.name}`, input: c.args }] } };
      const res: any = await client.callTool({ name: c.name, arguments: c.args });
      const text = res.content.map((x: any) => x.text ?? `[${x.type}]`).join("");
      seen.results.push(text);
      yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu_${c.name}`, content: text }] } };
    }
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: finalText } } };
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: finalText }] } };
    await client.close();
    yield { type: "result", subtype: "success", result: finalText, num_turns: calls.length + 1, total_cost_usd: 0.0123, is_error: false,
      usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 } };
  };
}

test("a Claude Code session's own variables stay behind; how you log in goes through", async () => {
  const { passedOn } = await import("./claude-code.provider.ts");
  const session = {
    PATH: "/usr/bin", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_SESSION_ID: "s1",
    CLAUDE_CODE_MESSAGING_TOKEN: "t", CLAUDE_CODE_USER_EMAIL: "a@b.c", CLAUDE_AGENT_SDK_VERSION: "9", CLAUDE_AGENT_SDK_MCP_NO_PREFIX: "1",
    CLAUDE_EFFORT: "low", CLAUDE_PID: "42", CLAUDE_CODE_OAUTH_TOKEN: "oauth", CLAUDE_CONFIG_DIR: "/c", CLAUDE_CODE_USE_BEDROCK: "1",
    ANTHROPIC_BASE_URL: "http://localhost:1",
  };
  assert.deepEqual(passedOn(session), { PATH: "/usr/bin", CLAUDE_CODE_OAUTH_TOKEN: "oauth", CLAUDE_CONFIG_DIR: "/c", CLAUDE_CODE_USE_BEDROCK: "1" });
  // Not started from a session (a headless box, say): every CLAUDE* variable is yours.
  const own = { PATH: "/usr/bin", CLAUDE_CODE_OAUTH_TOKEN: "oauth", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000", CLAUDE_EFFORT: "high", ANTHROPIC_API_KEY: "sk" };
  assert.deepEqual(passedOn(own), { PATH: "/usr/bin", CLAUDE_CODE_OAUTH_TOKEN: "oauth", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "8000", CLAUDE_EFFORT: "high" });
});

test("a run started from inside a Claude Code session doesn't carry that session to the CLI", async () => {
  const was = { ...process.env };
  Object.assign(process.env, { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_SESSION_ID: "s1", CLAUDE_CODE_OAUTH_TOKEN: "oauth" });
  try {
    useQueryForTests(fakeSession([], "I'm the Scout.") as any);
    await runDirect("scout", "Who are you?");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in was)) delete process.env[k];
    Object.assign(process.env, was);
  }
  const env = seen.options.env;
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.CLAUDE_CODE_ENTRYPOINT, undefined, "the SDK puts in its own");
  assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined);
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, "oauth", "a token login still works");
  assert.equal(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1");
});

test("reading the plan's usage may reach the server, with telemetry still off", async () => {
  const { usageEnv } = await import("./claude-code.provider.ts");
  const env = usageEnv({});
  assert.equal(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, undefined, "with it Claude Code never asks for the figures");
  for (const off of ["DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING", "DISABLE_FEEDBACK_COMMAND", "DISABLE_AUTOUPDATER"]) assert.equal(env[off], "1");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(usageEnv({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }).CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1", "turned off by you, it stays off");
});

// The answer of a session's PreToolUse hook to a call: its refusal, or the input it changed, or null when it lets it by.
async function hookSays(options: any, tool_name: string, tool_input: unknown = {}): Promise<{ refused?: string; input?: unknown } | null> {
  const out: any = await options.hooks.PreToolUse[0].hooks[0]({ hook_event_name: "PreToolUse", tool_name, tool_input }, "tu", { signal: new AbortController().signal });
  const h = out.hookSpecificOutput;
  return !h ? null : h.permissionDecision === "deny" ? { refused: h.permissionDecisionReason } : { input: h.updatedInput };
}

test("every call is judged before Claude Code decides anything itself, and its permission mode isn't yours to widen", async () => {
  const run = (more: object) => runClaudeCode({ who: "Scout", model: "claude-opus-5-5", system: "s", task: "t", tools: [], maxTurns: 2, onTool: () => {}, onDelta: () => {}, onText: () => {}, messages: [], ...more } as never);
  const fetches = { def: { type: "web_fetch_20250910", name: "web_fetch" } };
  useQueryForTests(fakeSession([], "ok") as any);
  await run({ tools: [fetches], webCall: (_: string, input: any) => (input.url === "no" ? { refuse: "Not that one." } : input.url === "odd" ? (() => { throw new Error("lost"); })() : { input: input.url === "more" ? { ...input, extra: 1 } : input }) });
  const o = seen.options;
  assert.equal(o.permissionMode, "default");
  assert.equal(o.hooks.PreToolUse[0].matcher, undefined, "it's shown every tool");
  assert.deepEqual(o.disallowedTools, ["WebSearch"], "the web tool it wasn't given is named");
  assert.deepEqual(await hookSays(o, "WebFetch", { url: "no" }), { refused: "Not that one." });
  assert.deepEqual(await hookSays(o, "WebFetch", { url: "more" }), { input: { url: "more", extra: 1 } });
  assert.equal(await hookSays(o, "WebFetch", { url: "yes" }), null);
  assert.match((await hookSays(o, "WebFetch", { url: "odd" }))!.refused!, /couldn't check this call \(lost\)/, "a check that fails is a refusal: a hook that throws would let the call go");
  for (const name of ["Bash", "Read", "WebSearch", "mcp__other__read"]) assert.match((await hookSays(o, name))!.refused!, /isn't available/, name);
  for (const name of ["mcp__camp__read_file", "ToolSearch"]) assert.equal(await hookSays(o, name), null, name);
  await run({ mayUse: (name: string) => (name === "mcp__camp__write_file" ? "Not in a review." : null) });
  assert.deepEqual(await hookSays(seen.options, "mcp__camp__write_file"), { refused: "Not in a review." });
});

test("a one-call session has no web tool of Claude Code's either", async () => {
  useQueryForTests(fakeSession([], "ok") as any);
  await oneCall({ model: "claude-haiku-4-5", system: "s", tools: [], task: "t", signal: new AbortController().signal, inContext: (fn: any) => fn(), onTool: () => {} } as never);
  assert.equal(seen.options.permissionMode, "default");
  assert.deepEqual([...seen.options.disallowedTools].sort(), ["WebFetch", "WebSearch"]);
  assert.match((await hookSays(seen.options, "WebFetch", { url: "https://docs.python.org/" }))!.refused!, /isn't available/);
});

test("runs on the subscription: no API key, camp prompt, only camp tools", async () => {
  useQueryForTests(fakeSession([], "I'm the Scout.") as any);
  const r = await runDirect("scout", "Who are you?");
  assert.equal(r?.status, "done");
  assert.equal(r?.runtime, "claude-code");
  const o = seen.options;
  assert.equal(o.env.ANTHROPIC_API_KEY, undefined, "the API key never reaches Claude Code");
  assert.match(o.systemPrompt, /You are the Scout/);
  assert.deepEqual(o.settingSources, [], "none of your own Claude Code settings load");
  assert.equal(o.persistSession, false);
  assert.deepEqual(o.tools, ["WebSearch", "WebFetch"], "the Scout keeps web search and fetch; no built-in file or shell tools");
  assert.deepEqual(seen.permissions, { mcp__camp__read_file: "allow", Bash: "deny", Read: "deny", WebSearch: "allow" });
  assert.ok(seen.tools.includes("read_file") && seen.tools.includes("remember") && seen.tools.includes("grep"));
  assert.ok(!seen.tools.includes("web_search"), "server tools become Claude Code built-ins, not camp tools");
});

test("your own Claude Code memory stays out of a crew run", async () => {
  useQueryForTests(fakeSession([], "ok") as any);
  process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "0";
  try {
    const r = await runDirect("scout", "Who are you?");
    assert.equal(r?.status, "done");
  } finally { delete process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY; }
  const env = seen.options.env;
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1", "the CLI's auto-memory is off, whatever the outpost was started with");
  assert.equal(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1");
  assert.equal(env.DISABLE_AUTOUPDATER, "1");
});

test("camp tools run inside the camp, with its boundaries", async () => {
  useQueryForTests(fakeSession([
    { name: "remember", args: { entry: "Prefers primary sources." } },
    { name: "read_file", args: { path: ".env" } },
    { name: "list_dir", args: { path: "." } },
  ], "Noted.") as any);
  const r = await runDirect("scout", "Remember that I like primary sources.");
  assert.equal(r?.status, "done");
  assert.match(readMemory("scout"), /Prefers primary sources/, "remember wrote the Scout's own memory");
  assert.match(seen.results[1], /secrets and is off limits/, ".env stays protected through MCP too");
  assert.doesNotMatch(seen.results[2], /\.env/);
});

test("a linked folder's hooks run on the subscription too: a PreToolUse block, and a PostEdit's words on the result", async () => {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "cc-hooks-")));
  try {
    const link = addLink(folder, "write", process.cwd());
    setLinkHooks(link.name, [
      { event: "PreToolUse", matcher: "write_file", command: `node -e 'const c = JSON.parse(require("fs").readFileSync(0, "utf8")); if (c.tool_input.path.endsWith(".lock")) { process.stderr.write("Lock files are generated."); process.exit(2); }'` },
      { event: "PostEdit", command: `echo "lint: clean"` },
    ]);
    useQueryForTests(fakeSession([
      { name: "write_file", args: { path: `links/${link.name}/deps.lock`, content: "x" } },
      { name: "write_file", args: { path: `links/${link.name}/app.ts`, content: "export {};" } },
    ], "Done.") as any);
    const r = await runDirect("artificer", "Write the two files.");
    assert.equal(r?.status, "done");
    assert.match(seen.results[0], /Blocked by a hook in links\/.+\nLock files are generated\./);
    assert.equal(existsSync(join(folder, "deps.lock")), false);
    assert.match(seen.results[1], /^Wrote 10 chars[\s\S]*\nlint: clean/);
    assert.equal(readFileSync(join(folder, "app.ts"), "utf8"), "export {};");
    assert.ok(events.some((e) => e.type === "tool" && e.tool === "hook" && /^PreToolUse: /.test(e.input)), "the feed shows the hook");
  } finally {
    for (const l of loadLinks()) if (l.path === folder) removeLink(l.name);
    rmSync(folder, { recursive: true, force: true });
  }
});

test("results, costs, sessions, and live events come back like any run", async () => {
  useQueryForTests(fakeSession([{ name: "list_dir", args: { path: "." } }], "All done.") as any);
  const r = await runDirect("scribe", "Tidy up");
  assert.equal(r?.text, "All done.");
  assert.equal(r?.costUsd, 0.0123);
  assert.deepEqual(r?.usage, { input: 1200, output: 80, cacheRead: 9000, cacheWrite: 0 });
  assert.ok(events.some((e) => e.type === "text_delta" && e.delta === "All done."));
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "list_dir"));
  const q = recentQuests(1)[0];
  assert.equal(q.runtime, "claude-code");
  assert.equal(q.costUsd, 0.0123);
  assert.ok(existsSync(r!.session!));
  assert.ok(JSON.parse(readFileSync(r!.session!, "utf8")).messages.length >= 3, "the transcript has the steps");
  assert.ok(recentSessions("scribe").length >= 1);
});

test("an expedition budget becomes Claude Code's own budget cap", async () => {
  setBudgetUsd(1.5);
  useQueryForTests(fakeSession([], "ok") as any);
  process.env.CAMP_APPROVE_PLANS = "0";
  await runExpedition("Small thing");
  assert.equal(seen.options.maxBudgetUsd, 1.5);
});

test("a Claude model with no known price costs what Claude Code says it did, and nobody is told its budget can't stop it", async () => {
  setBudgetUsd(1.5);
  setAgentSettings("scribe", { model: "claude-mystery-1" });
  try {
    useQueryForTests(fakeSession([], "ok") as any);
    assert.equal((await runDirect("scribe", "Small thing"))?.costUsd, 0.0123);
    assert.equal(seen.options.maxBudgetUsd, 1.5, "Claude Code holds it to the budget by its own prices");
    assert.deepEqual(events.filter((e) => e.type === "notice" && /price of/.test(e.text)), []);
  } finally { setAgentSettings("scribe", { model: null }); }
});

test("a missing or API-key login is refused with a clear message", async () => {
  useQueryForTests(fakeSession([], "should not run") as any);
  process.env.FAKE_CLAUDE_LOGIN = "out";
  await assert.rejects(() => runDirect("scout", "hi") as Promise<unknown>, /isn't signed in/);
  useQueryForTests(fakeSession([], "should not run") as any); // clears the cached login
  process.env.FAKE_CLAUDE_LOGIN = "apikey";
  await assert.rejects(() => runDirect("scout", "hi") as Promise<unknown>, /bills the API, not your subscription/);
});

// A session that reports usage with each reply, like the real one does.
function meteredSession(steps: number, fail?: string) {
  return async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    for (let i = 0; i < steps; i++) {
      if (options.abortController.signal.aborted) throw new Error("aborted");
      yield { type: "assistant", parent_tool_use_id: null, message: { id: `msg_${i}`, content: [{ type: "text", text: `step ${i}` }],
        usage: { input_tokens: 400_000, output_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } };
      await new Promise((r) => setTimeout(r, 5));
    }
    if (fail) throw new Error(fail);
    yield { type: "result", subtype: "success", result: "finished", num_turns: steps, total_cost_usd: 9, is_error: false,
      usage: { input_tokens: 400_000 * steps, output_tokens: 1000 * steps, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  };
}

test("the budget is enforced while a run is going, not after it", async () => {
  setBudgetUsd(1); // each reply above costs about $0.81 on the default model
  useQueryForTests(meteredSession(10) as any);
  const r = await runDirect("scribe", "Write a lot");
  assert.equal(r?.status, "over_budget");
  assert.equal(r?.turns, 2, "stopped after the reply that crossed the budget");
  assert.ok(r!.costUsd! > 1 && r!.costUsd! < 2, `spent ${r!.costUsd}`);
  assert.equal(r?.usage.input, 800_000, "a stopped run still reports what it used");
});

// Claude Code hands over a result that isn't a success and then exits with an error, which the
// SDK raises ("Claude Code returned an error result: …"). Found by the loop-budget-stop eval.
function endsWith(subtype: string, why: string) {
  return async function* ({ prompt }: any) {
    for await (const _ of prompt) break;
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_0", content: [{ type: "text", text: "part of the work" }] } };
    yield { type: "result", subtype, num_turns: 1, total_cost_usd: 0.5, is_error: true, errors: [why],
      usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
    throw new Error(`Claude Code returned an error result: ${why}`);
  };
}

test("Claude Code's own budget cap ends the run as over budget, not as a failure", async () => {
  useQueryForTests(endsWith("error_max_budget_usd", "Reached maximum budget ($0.50)") as any);
  const r = await runDirect("scribe", "Write a lot");
  assert.equal(r?.status, "over_budget");
  assert.match(r!.text, /part of the work[\s\S]*reached its budget/);
  assert.equal(r?.costUsd, 0.5, "what it spent is still reported");
});

test("running out of turns ends the run as out of turns, not as a failure", async () => {
  useQueryForTests(endsWith("error_max_turns", "Reached maximum number of turns (1)") as any);
  assert.equal((await runDirect("scribe", "Go on for ever"))?.status, "out_of_turns");
});

// A streaming session the way the real CLI runs one: each message it's sent is a turn of its own,
// ending in a result, and the session stays open for the next until the prompt ends. The first
// outOfTurns turns end at the turn limit; after that it finishes (or, with hang, waits to be stopped).
function turnsSession(outOfTurns: number, opts: { hang?: boolean } = {}) {
  return async function* ({ prompt, options }: any) {
    seen = { sent: [] as any[] };
    const it = prompt[Symbol.asyncIterator]();
    for (let k = 0; ; k++) {
      const next = await it.next();
      if (next.done) throw new Error("Claude Code returned an error result: Reached maximum number of turns");
      seen.sent.push(next.value.message.content);
      yield { type: "assistant", parent_tool_use_id: null, message: { id: `msg_${k}`, content: [{ type: "text", text: `worked on part ${k + 1}` }, { type: "tool_use", id: `tu_${k}`, name: "mcp__camp__list_dir", input: { path: `part${k + 1}` } }],
        usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } };
      if (opts.hang && k === outOfTurns) {
        await new Promise((_, no) => options.abortController.signal.addEventListener("abort", () => no(new Error("aborted")), { once: true }));
      }
      const out = k < outOfTurns;
      yield { type: "result", subtype: out ? "error_max_turns" : "success", result: out ? undefined : "All done.", num_turns: 3, total_cost_usd: 0.1 * (k + 1),
        is_error: out, ...(out ? { errors: ["Reached maximum number of turns"] } : {}),
        usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
      if (!out) return;
    }
  };
}

test("out of turns: the run carries on in the same session and finishes, as one run", async () => {
  useQueryForTests(turnsSession(1) as any);
  const before = recentQuests(1000).length;
  const r = await runDirect("scribe", "Write it all");
  assert.equal(r?.status, "done");
  assert.equal(r?.text, "All done.");
  assert.equal(seen.sent.length, 2, "one more message into the open session, not a new session");
  assert.match(String(seen.sent[1]), /you used this run's \d+ turns without finishing, so you have \d+ more to carry on \(1 of 2\)/);
  assert.equal(r?.turns, 6, "turns from both allowances");
  assert.equal(r?.usage.input, 2000, "usage from both allowances");
  assert.ok(Math.abs(r!.costUsd! - 0.2) < 1e-9, "cost is the session's running total");
  assert.deepEqual(events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).map((e) => e.text), [`Scribe used its ${seen.sent[1].match(/run's (\d+) turns/)[1]} turns and is carrying on, 1 of 2.`]);
  assert.equal(events.filter((e) => e.type === "return").length, 1);
  const all = recentQuests(1000);
  assert.equal(all.length, before + 1, "one quest-log record");
  assert.equal(all.at(-1)!.turns, 6);
});

test("out of turns: after the last allowance the run ends as today, with the note and the handoff", async () => {
  useQueryForTests(turnsSession(99) as any);
  const r = await runDirect("scribe", "Go on for ever");
  assert.equal(r?.status, "out_of_turns");
  assert.equal(seen.sent.length, 3, "the task, then 2 words to carry on");
  assert.match(String(seen.sent[2]), /\(2 of 2\)[^\]]*This is the last allowance/);
  assert.equal(r?.turns, 9);
  assert.match(r!.text, /worked on part 3[\s\S]*used all \d+ turns \(\d+, then 2 more allowances of \d+ in the same run\)[\s\S]*Send Scribe back to continue[\s\S]*Handoff for whoever continues[\s\S]*- list_dir[^\n]*part1[\s\S]*- list_dir[^\n]*part3/, "the handoff lists steps from every allowance");
  assert.equal(events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).length, 2);
});

test("out of turns: Stop during an extension stops the run at once", async () => {
  useQueryForTests(turnsSession(1, { hang: true }) as any);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const t0 = Date.now();
  const r = await runDirect("scribe", "Write it all", "direct", undefined, controller.signal);
  assert.equal(r?.status, "stopped");
  assert.ok(Date.now() - t0 < 1500);
  assert.equal(seen.sent.length, 2, "it was in its first extension");
});

test("any other error result is still a failure, and says why", async () => {
  useQueryForTests(endsWith("error_during_execution", "the model went away") as any);
  await assert.rejects(() => runDirect("scribe", "Doomed") as Promise<unknown>, /the model went away/);
});

test("a run that failed is put down to a plan limit only where the limit holds its own model", async () => {
  const { noteRateLimit, resetLimitsForTests, LIMITS_PATH } = await import("../stores/limits.store.ts");
  const { agentSettings } = await import("../services/outposts/settings.service.ts");
  const scribes = agentSettings("scribe").model ?? "claude-sonnet-5-5";
  const [its, other] = scribes.includes("opus") ? ["seven_day_opus", "seven_day_sonnet"] : ["seven_day_sonnet", "seven_day_opus"];
  useQueryForTests(endsWith("error_during_execution", "the model went away") as any);
  try {
    for (const [type, says] of [[other, /the model went away/], [its, /weekly (Opus|Sonnet) limit is used up/]] as const) {
      rmSync(LIMITS_PATH, { force: true }); resetLimitsForTests();
      noteRateLimit({ status: "rejected", rateLimitType: type, resetsAt: Math.floor(Date.now() / 1000) + 3600 });
      await assert.rejects(() => runDirect("scribe", "Doomed") as Promise<unknown>, says, type);
    }
  } finally { rmSync(LIMITS_PATH, { force: true }); resetLimitsForTests(); }
});

test("a run that fails part-way is still logged, with what it spent", async () => {
  useQueryForTests(meteredSession(1, "connection lost") as any);
  const before = recentQuests(1000).length;
  await assert.rejects(() => runDirect("scribe", "Doomed") as Promise<unknown>, /connection lost/);
  const all = recentQuests(1000);
  assert.equal(all.length, before + 1);
  const q = all[all.length - 1];
  assert.equal(q.status, "error");
  assert.equal(q.usage.input, 400_000);
  assert.ok(q.costUsd! > 0.5);
  assert.ok(q.session && existsSync(q.session), "its transcript is kept");
});

// What you say to a run goes into the session at a point the camp chooses, so it's known to have
// been read: with a tool's result, or as a turn of its own once the model has finished one.
test("steering: what you say while it works rides along with the next tool result, once", async () => {
  const { newSteering, steer, unreadIn } = await import("../services/run/context.service.ts");
  const steering = newSteering();
  let results: string[] = [], extra: any = "none";
  useQueryForTests((async function* ({ prompt, options }: any) {
    const it = prompt[Symbol.asyncIterator]();
    await it.next(); // the task
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    steer(steering, "Skip the changelog");
    for (const n of [1, 2]) {
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: `tu_${n}`, name: "mcp__camp__list_dir", input: { path: "." } }] } };
      const res: any = await client.callTool({ name: "list_dir", arguments: { path: "." } });
      const text = res.content.map((x: any) => x.text ?? "").join("\n");
      results.push(text);
      yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu_${n}`, content: text }] } };
    }
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Skipped it." }] } };
    await client.close();
    yield { type: "result", subtype: "success", result: "Skipped it.", num_turns: 3, total_cost_usd: 0, is_error: false, usage: {} };
    extra = await Promise.race([it.next().then((n: any) => (n.done ? "closed" : n.value)), new Promise((ok) => setTimeout(() => ok("open"), 300))]);
  }) as any);
  const r = await runDirect("scribe", "Write the release notes", "direct", undefined, undefined, undefined, undefined, { steering });
  assert.equal(r?.status, "done");
  assert.match(results[0], /The user sent this while you were working[\s\S]*Skip the changelog/);
  assert.doesNotMatch(results[1], /Skip the changelog/, "not a second time");
  assert.equal(extra, "closed", "nothing more was written into the session, and it closed");
  assert.deepEqual(unreadIn(steering), [], "read");
  assert.equal(steering.over, true);
});

test("steering: what you say during its last turn gets a turn of its own before the session closes (it used to reach a session that was closing)", async () => {
  const { newSteering, steer, unreadIn } = await import("../services/run/context.service.ts");
  const steering = newSteering();
  let got: any = null, closed: any = null;
  useQueryForTests((async function* ({ prompt }: any) {
    const it = prompt[Symbol.asyncIterator]();
    await it.next(); // the task
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Here are the notes." }] } };
    steer(steering, "Skip the changelog"); // said as the model finishes: no tool result is left to carry it
    yield { type: "result", subtype: "success", result: "Here are the notes.", num_turns: 1, total_cost_usd: 0, is_error: false, usage: {} };
    got = (await it.next()).value;
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Skipping it." }] } };
    yield { type: "result", subtype: "success", result: "Skipping it.", num_turns: 2, total_cost_usd: 0, is_error: false, usage: {} };
    closed = (await it.next()).done;
  }) as any);
  const r = await runDirect("scribe", "Write the release notes", "direct", undefined, undefined, undefined, undefined, { steering });
  assert.equal(r?.status, "done");
  assert.match(got.message.content, /The user sent this while you were working[\s\S]*Skip the changelog/);
  assert.equal(r?.text, "Skipping it.", "the answer is the one that took it into account");
  assert.equal(closed, true);
  assert.deepEqual(unreadIn(steering), []);
  // From its last look on, what's said is nobody's to read in this run: it stays unread, to be carried on.
  steer(steering, "Too late");
  assert.deepEqual(unreadIn(steering), ["Too late"]);
});

test("steering: taken with a tool result and never answered (the session ran out of turns there): unread again, so it's carried on", async () => {
  const { newSteering, steer, unreadIn } = await import("../services/run/context.service.ts");
  const steering = newSteering();
  useQueryForTests((async function* ({ prompt, options }: any) {
    const it = prompt[Symbol.asyncIterator]();
    await it.next();
    const [a, b] = InMemoryTransport.createLinkedPair();
    await options.mcpServers.camp.instance.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "tu_1", name: "mcp__camp__list_dir", input: { path: "." } }] } };
    steer(steering, "Skip the changelog");
    const res: any = await client.callTool({ name: "list_dir", arguments: { path: "." } });
    yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: res.content.map((x: any) => x.text ?? "").join("\n") }] } };
    await client.close();
    yield { type: "result", subtype: "error_max_turns", num_turns: 1, total_cost_usd: 0, is_error: true, usage: {} };
  }) as any);
  const r = await runDirect("scribe", "Write the release notes", "direct", undefined, undefined, undefined, undefined, { steering });
  assert.equal(r?.status, "out_of_turns");
  assert.deepEqual(unreadIn(steering), ["Skip the changelog"], "the model never answered it, and the transcript it's in is let go");
});

test("tools that only read, and dispatch, are marked so Claude Code runs several at once; writers and commands aren't", async () => {
  const { SIDE_BY_SIDE } = await import("./claude-code.provider.ts");
  // The Quartermaster: two quests sent in one turn have to set out together, not in a queue.
  useQueryForTests(fakeSession([], "I'm the Quartermaster.") as any);
  const { runExpedition } = await import("../services/run/quartermaster.service.ts");
  await runExpedition("Who are you?");
  assert.ok(seen.sideBySide.includes("dispatch"));
  assert.ok(seen.sideBySide.includes("read_file") && seen.sideBySide.includes("grep") && seen.sideBySide.includes("recall"));
  for (const one of ["submit_plan", "ask_user", "remember", "schedule_job"]) assert.ok(!seen.sideBySide.includes(one), `${one} stays one at a time`);
  // The Artificer: reading goes side by side; writing, editing and the shell don't.
  useQueryForTests(fakeSession([], "Done.") as any);
  await runDirect("artificer", "Hello");
  assert.ok(seen.tools.includes("bash") && seen.tools.includes("write_file") && seen.tools.includes("edit_file"));
  for (const one of ["bash", "write_file", "edit_file", "wiki_write", "remember"]) assert.ok(!seen.sideBySide.includes(one), `${one} stays one at a time`);
  assert.deepEqual(seen.sideBySide.filter((t: string) => !SIDE_BY_SIDE.has(t)), []);
});

test("a session that goes quiet while it's the model's turn is ended as a failure; a slow tool call isn't", async () => {
  const { setQuietLimitForTests } = await import("./claude-code.provider.ts");
  setQuietLimitForTests(60);
  try {
    // A tool call that takes far longer than the limit: that's a tool working, not the model gone quiet.
    useQueryForTests((async function* ({ prompt }: any) {
      for await (const _ of prompt) break;
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "tu_slow", name: "mcp__camp__list_dir", input: {} }] } };
      await new Promise((ok) => setTimeout(ok, 250));
      yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_slow", content: "a.txt" }] } };
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Listed." }] } };
      yield { type: "result", subtype: "success", result: "Listed.", num_turns: 2, total_cost_usd: 0, is_error: false, usage: {} };
    }) as any);
    const slow = await runDirect("scout", "List it");
    assert.equal(slow?.status, "done");
    assert.equal(slow?.text, "Listed.");

    // A reply that starts and then never ends: the session is closed and the run says why.
    let closed = false;
    useQueryForTests((async function* ({ prompt, options }: any) {
      for await (const _ of prompt) break;
      yield { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Let me" } } };
      await new Promise<void>((ok) => options.abortController.signal.addEventListener("abort", () => ok(), { once: true }));
      closed = true;
      throw new Error("aborted");
    }) as any);
    const stalled = await runDirect("scout", "Say something").then((r) => ({ text: r?.text ?? "", status: r?.status }), (e) => ({ text: String(e?.message), status: "threw" }));
    assert.equal(closed, true, "the session was closed");
    assert.notEqual(stalled.status, "stopped", "not put down as you stopping it");
    assert.match(stalled.text + JSON.stringify(events), /went quiet/);
  } finally {
    setQuietLimitForTests(null);
  }
});

test("Stop: a call that reaches the camp's tools after it isn't run, and says so", async () => {
  const { NOT_RUN_STOPPED } = await import("./camptools.provider.ts");
  const controller = new AbortController();
  const said: string[] = [];
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    const server = options.mcpServers.camp.instance;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    for (const entry of ["Kept before Stop.", "Sent after Stop."]) {
      const res: any = await client.callTool({ name: "remember", arguments: { entry } });
      said.push(res.content.map((x: any) => x.text).join(""));
      controller.abort(); // you press Stop once the first is done; the second was already on its way
    }
    await client.close();
    yield { type: "result", subtype: "success", result: "", num_turns: 1, total_cost_usd: 0, is_error: false, usage: {} };
  }) as any);
  const r = await runDirect("scout", "Remember two things", "direct", undefined, controller.signal);
  assert.equal(r?.status, "stopped");
  assert.match(readMemory("scout"), /Kept before Stop\./);
  assert.doesNotMatch(readMemory("scout"), /Sent after Stop\./, "the second wasn't run");
  assert.equal(said[1], NOT_RUN_STOPPED);
});

test("calls that start while their reply is still arriving wait for the rest of it before quests decide (Claude Code 2.1.345)", async () => {
  // Claude Code starts a call that may run beside others as soon as its own part of the reply is
  // in, while the model writes the next one: two dispatches in one reply reach the camp seconds apart.
  const { runClaudeCode } = await import("./claude-code.provider.ts");
  const { settle } = await import("../services/projects/questtrees.service.ts");
  const t0 = Date.now();
  const settled: Record<string, number> = {};
  const going = (name: string): any => ({
    def: { name, description: name, input_schema: { type: "object", properties: {} } },
    run: async () => { await settle(); settled[name] = Date.now() - t0; return "set out"; },
  });
  let stopAt = 0;
  useQueryForTests((async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    const server = options.mcpServers.camp.instance;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: "fake-claude", version: "0" });
    await client.connect(a);
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_start", message: {} } };
    const first = client.callTool({ name: "dispatch", arguments: {} });   // its block is in: it starts
    await new Promise((ok) => setTimeout(ok, 400));                       // the model writes the second brief
    const second = client.callTool({ name: "dispatch_helper", arguments: {} });
    await new Promise((ok) => setTimeout(ok, 50));
    stopAt = Date.now() - t0;
    yield { type: "stream_event", parent_tool_use_id: null, event: { type: "message_stop" } };
    await Promise.all([first, second]);
    await client.close();
    yield { type: "result", subtype: "success", result: "Both out.", num_turns: 1, total_cost_usd: 0, is_error: false, usage: {} };
  }) as any);
  const r = await runClaudeCode({ model: "sonnet", system: "", task: "Send both", tools: [going("dispatch"), going("dispatch_helper")], maxTurns: 3, messages: [],
    onDelta: () => {}, onText: () => {}, onTool: () => {} });
  assert.equal(r.status, "done");
  assert.ok(settled.dispatch >= stopAt, `the first waited for the reply to end (${settled.dispatch} ms, the reply ended at ${stopAt} ms)`);
  assert.ok(settled.dispatch_helper >= stopAt);
});

// ---------- Stop before the session starts ----------
// The sign-in check runs two CLI calls (cached for 5 minutes) before the session starts. A Stop
// that lands while they run, or that was pressed before the run was called, ends the run there.
function slowClaude(): string {
  const dir = mkdtempSync(join(tmpdir(), "slow-claude-"));
  const exe = join(dir, "claude");
  writeFileSync(exe, "#!/bin/sh\nexec sleep 30\n");
  chmodSync(exe, 0o755);
  return exe;
}
// A session that would do the whole task if it were ever started.
function wouldRun(state: { started: boolean }) {
  return async function* ({ prompt }: any) {
    state.started = true;
    for await (const _ of prompt) break;
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [{ type: "text", text: "All the work, done after Stop." }], usage: { input_tokens: 10, output_tokens: 5 } } };
    yield { type: "result", subtype: "success", is_error: false, result: "All the work, done after Stop.", stop_reason: "end_turn", terminal_reason: "completed", num_turns: 1, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 } };
  };
}
const quietRun = (signal: AbortSignal) => ({ model: "sonnet", system: "", task: "do it", tools: [], maxTurns: 3, messages: [], signal,
  onDelta: () => {}, onText: () => {}, onTool: () => {} });

test("Stop while Claude Code's sign-in is checked ends the run as stopped, and the session never starts", async () => {
  const { runClaudeCode } = await import("./claude-code.provider.ts");
  const state = { started: false };
  useQueryForTests(wouldRun(state) as any); // also clears the cached sign-in, so it's checked again
  process.env.CLAUDE_CODE_EXECUTABLE = slowClaude();
  try {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 150);
    const t0 = Date.now();
    const r = await runClaudeCode(quietRun(stop.signal));
    assert.equal(r.status, "stopped");
    assert.equal(state.started, false, "no session, so no tool ran");
    assert.ok(Date.now() - t0 < 5_000, `the sign-in check gave up when Stop came (${Date.now() - t0} ms)`);
  } finally {
    process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;
  }
  // The check that was cut short isn't kept as the answer: the next run checks again, and runs.
  const r = await runClaudeCode(quietRun(new AbortController().signal));
  assert.equal(r.status, "done");
  assert.equal(state.started, true);
});

test("a run called with Stop already pressed ends as stopped without checking the sign-in", async () => {
  const { runClaudeCode } = await import("./claude-code.provider.ts");
  const state = { started: false };
  useQueryForTests(wouldRun(state) as any);
  process.env.CLAUDE_CODE_EXECUTABLE = slowClaude();
  try {
    const stop = new AbortController();
    stop.abort();
    const t0 = Date.now();
    const r = await runClaudeCode(quietRun(stop.signal));
    assert.equal(r.status, "stopped");
    assert.equal(state.started, false);
    assert.ok(Date.now() - t0 < 1_000);
  } finally {
    process.env.CLAUDE_CODE_EXECUTABLE = fakeClaude;
  }
});

// ---------- How a session ended: the result's stop_reason and terminal_reason ----------
// What the real CLI (2.1.347) was seen to send: a finished reply ends success / end_turn /
// completed. A reply cut at the output limit is sent back for more by Claude Code itself, three
// times, and then the session ends with a made-up assistant message (error: max_output_tokens)
// and success / is_error / stop_sequence / api_error. The rest are from the SDK's types.
type Ending = { subtype?: string; is_error?: boolean; stop_reason?: string | null; terminal_reason?: string; result?: string; before?: any[] };
function endsAs(e: Ending) {
  return async function* ({ prompt }: any) {
    for await (const _ of prompt) break;
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "msg_0", content: [{ type: "text", text: "part of the answer" }], usage: { input_tokens: 10, output_tokens: 5 } } };
    for (const m of e.before ?? []) yield m;
    const subtype = e.subtype ?? "success", isError = e.is_error ?? false;
    yield { type: "result", subtype, is_error: isError, num_turns: 1, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 },
      ...("stop_reason" in e ? { stop_reason: e.stop_reason } : {}), ...(e.terminal_reason ? { terminal_reason: e.terminal_reason } : {}),
      ...(subtype === "success" ? { result: e.result ?? "part of the answer" } : { errors: [e.result ?? "it went wrong"] }) };
    // (Claude Code exits with an error after a result that is one, and the SDK raises it.)
    if (isError || subtype !== "success") throw new Error(`Claude Code returned an error result: ${e.result ?? subtype}`);
  };
}
const cutByCli = { type: "assistant", parent_tool_use_id: null, error: "max_output_tokens",
  message: { id: "3ecb177e", content: [{ type: "text", text: "API Error: Claude's response exceeded the 30 output token maximum." }], stop_reason: "stop_sequence" } };
const refusedNoFallback = { type: "system", subtype: "model_refusal_no_fallback", original_model: "claude-sonnet-5-5", request_id: null, api_refusal_category: "cyber", content: "declined" };

test("a session's status follows how the SDK says it ended", async () => {
  const { runClaudeCode } = await import("./claude-code.provider.ts");
  const cases: [string, Ending, string | RegExp][] = [
    ["a finished reply", { stop_reason: "end_turn", terminal_reason: "completed" }, "done"],
    ["a stop sequence", { stop_reason: "stop_sequence", terminal_reason: "completed" }, "done"],
    ["no reply to give a reason (completed)", { stop_reason: null, terminal_reason: "completed" }, "done"],
    ["an older CLI that sends neither", {}, "done"],
    ["a refusal", { stop_reason: "refusal", terminal_reason: "completed" }, "refused"],
    ["a refusal no other model took up", { is_error: true, stop_reason: "refusal", before: [refusedNoFallback], result: "declined" }, "refused"],
    ["a refusal said only by the system message", { stop_reason: null, terminal_reason: "completed", before: [refusedNoFallback] }, "refused"],
    ["the output token limit", { stop_reason: "max_tokens", terminal_reason: "completed" }, "cut_off"],
    ["the context window", { stop_reason: "model_context_window_exceeded", terminal_reason: "completed" }, "cut_off"],
    ["cut off after Claude Code's own retries", { is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", before: [cutByCli], result: "API Error: Claude's response exceeded the 30 output token maximum." }, "cut_off"],
    ["a prompt too long to send", { subtype: "error_during_execution", is_error: true, stop_reason: null, terminal_reason: "prompt_too_long", result: "Prompt is too long" }, "cut_off"],
    ["out of turns, said by terminal_reason", { stop_reason: "tool_use", terminal_reason: "max_turns" }, "out_of_turns"],
    ["the budget, said by terminal_reason", { stop_reason: "end_turn", terminal_reason: "budget_exhausted" }, "over_budget"],
    ["a tool call left unanswered", { stop_reason: "tool_use", terminal_reason: "completed" }, /stopped for a reason this run doesn't handle \(tool_use\)/],
    ["a paused turn", { stop_reason: "pause_turn", terminal_reason: "completed" }, /doesn't handle \(pause_turn\)/],
    ["a stop reason it doesn't know", { stop_reason: "something_new", terminal_reason: "completed" }, /doesn't handle \(something_new\)/],
    ["a hook that stopped it", { stop_reason: "end_turn", terminal_reason: "hook_stopped" }, /doesn't handle \(hook_stopped\)/],
    ["a deferred tool", { stop_reason: "tool_use", terminal_reason: "tool_deferred" }, /doesn't handle \(tool_deferred\)/],
    ["an end it doesn't know", { stop_reason: "end_turn", terminal_reason: "something_newer" }, /doesn't handle \(something_newer\)/],
    ["aborted, though nobody here stopped it", { stop_reason: null, terminal_reason: "aborted_streaming" }, /doesn't handle \(aborted_streaming\)/],
    ["an API error", { is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", result: "API Error: 529 overloaded" }, /Claude Code stopped with an error: API Error: 529 overloaded/],
  ];
  for (const [what, ending, want] of cases) {
    useQueryForTests(endsAs(ending) as any);
    const got = await runClaudeCode({ model: "sonnet", system: "", task: "go", tools: [], maxTurns: 3, messages: [], onDelta: () => {}, onText: () => {}, onTool: () => {} })
      .then((r) => r.status, (e) => String(e?.message ?? e));
    if (typeof want === "string") assert.equal(got, want, what);
    else assert.match(got, want, what);
  }
});

test("a refused or cut-off session ends the crew member's run that way, saying so", async () => {
  useQueryForTests(endsAs({ stop_reason: "refusal", terminal_reason: "completed" }) as any);
  const refused = await runDirect("scout", "Something it won't do");
  assert.equal(refused?.status, "refused");
  assert.match(refused!.text, /part of the answer[\s\S]*\[Stopped: the model declined this request\.\]/);
  useQueryForTests(endsAs({ is_error: true, stop_reason: "stop_sequence", terminal_reason: "api_error", before: [cutByCli], result: "API Error: Claude's response exceeded the 30 output token maximum." }) as any);
  const cut = await runDirect("scribe", "Write a very long thing");
  assert.equal(cut?.status, "cut_off");
  assert.match(cut!.text, /part of the answer[\s\S]*\[Stopped: the model reached its token limit/);
  assert.doesNotMatch(cut!.text, /API Error/, "the made-up error message isn't the answer");
});

test("one call that ends with no total from Claude Code is costed reply by reply, not as one long prompt", async () => {
  const reply = (id: string) => ({ type: "assistant", parent_tool_use_id: null, message: { id, content: [{ type: "text", text: id }], usage: { input_tokens: 0, output_tokens: 1_000, cache_read_input_tokens: 60_000, cache_creation_input_tokens: 0 } } });
  useQueryForTests((async function* () { yield reply("one"); yield reply("two"); }) as any);
  const r = await oneCall({ model: "claude-haiku-5-5", system: "s", tools: [], thinkingOff: true, task: "t", signal: new AbortController().signal, inContext: (fn) => fn(), onTool: () => {} });
  assert.equal(r.usage.cacheRead, 120_000);
  assert.ok(Math.abs(r.costUsd - 2 * (60_000 * 0.01 + 1_000 * 0.5) / 1e6) < 1e-9, `${r.costUsd}`);
  // On a model with no known price there's nothing to cost them by: they count as nothing, not at the dearest price listed.
  useQueryForTests((async function* () { yield reply("one"); yield reply("two"); }) as any);
  const unpriced = await oneCall({ model: "claude-mystery-1", system: "s", tools: [], thinkingOff: true, task: "t", signal: new AbortController().signal, inContext: (fn) => fn(), onTool: () => {} });
  assert.deepEqual([unpriced.usage.cacheRead, unpriced.costUsd], [120_000, 0]);
});

test("what a reply is priced by: the model asked for, else the one that answered, else the subscription's own default", async () => {
  const { pricedBy } = await import("./claude-code.provider.ts");
  const { priceKnown } = await import("../services/run/costs.service.ts");
  assert.equal(pricedBy("claude-opus-5-6", "claude-haiku-5-5"), "claude-opus-5-6");
  assert.equal(pricedBy("", "claude-haiku-5-5"), "claude-haiku-5-5");
  assert.ok(priceKnown(pricedBy("")), "with neither known, still a model with a price, so the run isn't counted at $0");
});
