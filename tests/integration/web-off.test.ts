// Web access Off, and a run a trigger started, on each way a crew member runs: the Claude API, Claude
// Code (a fake `query`) and a runner. Off: the tools that read the web aren't offered, and one that's
// called anyway is answered with the setting's line. What decides it is webaccess.service.ts, and the
// crew's browser goes by it in src/services/browser/crewweb.test.ts.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { AsyncResource } from "node:async_hooks";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("web-off");
let script: (body: any) => Reply = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;
// (Claude Code is the stand-in from the start: whatever a test here gets wrong, no run finds the real one.)
process.env.CLAUDE_CODE_EXECUTABLE = join(REPO, "tests/fixtures/fake-claude.sh");

const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { addProject, updateProject } = await import("../../src/services/projects/conversations.service.ts");
const { GITHUB_HOSTS } = await import("../../src/services/run/webaccess.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { useQueryForTests } = await import("../../src/providers/claude-code.provider.ts");
const { serveCampMcp } = await import("../../src/providers/camptools.provider.ts");
const { sandboxKind } = await import("../../src/services/run/sandbox.service.ts");
const { setApprovalLevel, setShellLists } = await import("../../src/services/outposts/settings.service.ts");
const { procToolsFor } = await import("../../src/tools/procs.tool.ts");
const { runHook, campHooksFor } = await import("../../src/services/run/hooks.service.ts");
const { runJobScript } = await import("../../src/services/jobs/scheduler.service.ts");
const { approveScript } = await import("../../src/services/jobs/jobs.service.ts");
const { addLink, setLinkSetup } = await import("../../src/services/projects/links.service.ts");
const { setUpWorkspaces } = await import("../../src/services/projects/setup.service.ts");
const { bashFor, runShell, sandboxPlanFor, rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { useQueryForTests(null); rl.close(); await api.close(); });

const on = addProject("Open work").id, off = addProject("Offline work").id;
updateProject(off, { settings: { web: "off" } });
const noSession = () => { throw new Error("this run was to go to the API"); };
beforeEach(() => { api.seen.length = 0; process.env.CAMP_RUNTIME = "api"; useQueryForTests(noSession as never); });
const direct = (more: object) => runDirect("scout", "Look something up.", "direct", undefined, undefined, undefined, undefined, more as never);
const TRIGGER = { unattended: true, by: "trigger:pr-feedback" };
const OFF = /Web access is off for this project/;

// ---------- The Claude API ----------
const asksForFetch = () => { script = (body) => (isFirstTurn(body) ? { tools: [{ name: "web_fetch", input: { url: "https://example.com/" } }] } : { text: `Told: ${lastToolResults(body)}` }); };
const sent = () => api.seen.find((s) => whoAsks(s.body) === "Scout")!.body.tools as { name: string; blocked_domains?: string[] }[];

test("the API: with Off the web tools aren't sent, and a call for one is answered with the setting", async () => {
  asksForFetch();
  const r = await direct({ project: off });
  assert.deepEqual(sent().map((t) => t.name).filter((n) => /^web_/.test(n)), []);
  assert.match(r!.text, OFF);
  script = () => ({ text: "ok" });
  api.seen.length = 0;
  await direct({ project: on });
  const web = sent().filter((t) => /^web_/.test(t.name));
  assert.deepEqual(web.map((t) => t.name).sort(), ["web_fetch", "web_search"]);
  assert.ok(web.every((t) => !t.blocked_domains), "a run of yours reads GitHub like any site");
});

test("the API: a trigger's run is sent the web tools with GitHub's hosts left out of both, and your own job's with none", async () => {
  script = () => ({ text: "ok" });
  await direct({ project: on, ...TRIGGER });
  const web = sent().filter((t) => /^web_/.test(t.name));
  assert.equal(web.length, 2);
  for (const t of web) assert.deepEqual(t.blocked_domains, GITHUB_HOSTS, t.name);
  api.seen.length = 0;
  await direct({ project: on, unattended: true, by: "job:nightly" });
  assert.ok(sent().filter((t) => /^web_/.test(t.name)).every((t) => !t.blocked_domains));
});

// ---------- Claude Code ----------
async function onClaudeCode(more: object, calls: [string, Record<string, unknown>][]) {
  process.env.CAMP_RUNTIME = "claude-code";
  let tools: string[] = [];
  const said: any[] = [];
  useQueryForTests(async function* ({ prompt, options }: any) {
    for await (const _ of prompt) break;
    tools = options.tools;
    for (const [name, input] of calls) said.push(await options.canUseTool(name, input, { signal: new AbortController().signal }));
    yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "done" }] } };
    yield { type: "result", subtype: "success", result: "done", num_turns: 1, total_cost_usd: 0, is_error: false, usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  } as never);
  await direct(more);
  return { tools, said };
}

test("Claude Code: with Off its own web tools aren't switched on, and each is refused if it's called", async () => {
  const { tools, said } = await onClaudeCode({ project: off }, [["WebFetch", { url: "https://example.com/" }], ["WebSearch", { query: "x" }], ["mcp__camp__read_file", { path: "a" }]]);
  assert.deepEqual(tools, []);
  assert.deepEqual(said.map((s) => s.behavior), ["deny", "deny", "allow"]);
  assert.match(said[0].message, OFF);
  assert.match(said[1].message, OFF);
});

test("Claude Code: a trigger's run doesn't fetch GitHub's pages, and its searches leave them out", async () => {
  const { tools, said } = await onClaudeCode({ project: on, ...TRIGGER }, [["WebFetch", { url: "https://github.com/o/r/pull/7" }], ["WebFetch", { url: "https://example.com/" }], ["WebSearch", { query: "x" }]]);
  assert.deepEqual([...tools].sort(), ["WebFetch", "WebSearch"]);
  assert.deepEqual(said.map((s) => s.behavior), ["deny", "allow", "allow"]);
  assert.match(said[0].message, /started by a trigger with nobody watching/);
  assert.deepEqual(said[2].updatedInput, { query: "x", blocked_domains: GITHUB_HOSTS });
});

// ---------- A runner ----------
// A runner has the camp's tools and none of its own, and the two that read the web are the model
// provider's to run, so it's never handed them; what's left is a call for one by name.
test("a runner: a call for a web tool is answered with the setting", async () => {
  const mcp = await withExpedition({ id: "runner-1", project: off }, async () => {
    const here = new AsyncResource("run");
    return serveCampMcp([], { inContext: (fn: () => any) => here.runInAsyncScope(fn), after: () => {}, note: () => "" } as never);
  });
  try {
    const res = await fetch(mcp.url, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "web_fetch", arguments: { url: "https://example.com/" } } }),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${mcp.token}` } });
    assert.match(await res.text(), OFF);
  } finally { await mcp.close(); }
});

// ---------- The shell ----------
// The sandbox's way to the hosts you allowed is decided where a command starts, so what runs one
// without a word about it (a folder's checks, a hook, a job's script) goes by the project too.
const SHELL = { skip: sandboxKind() !== "seatbelt" && "allowed hosts are macOS's" };
const PROXY = 'echo "proxy=[$HTTPS_PROXY]"', GIVEN = /proxy=\[http/, NONE = /proxy=\[\]/;
let sh = 0;
const inRun = <T>(project: string | undefined, fn: () => Promise<T>) => withExpedition({ id: `sh-${++sh}`, project }, fn);
async function withHosts(fn: () => Promise<void>) {
  setShellLists({ allowHosts: ["allowed.example.com"] });
  setApprovalLevel("sandbox");
  try { await fn(); } finally { setShellLists({ allowHosts: [] }); }
}

test("a sandboxed command with Off isn't given the way to the hosts you allowed", SHELL, () => withHosts(async () => {
  const bash = bashFor("artificer");
  const say = (project: string) => inRun(project, async () => String(await bash.run!({ command: PROXY })));
  assert.match(await say(on), GIVEN);
  assert.match(await say(off), NONE);
}));

test("nor is one that says nothing about it: a check, a hook, and anything from outside a run", SHELL, () => withHosts(async () => {
  const box = { cwd: process.cwd(), sandbox: sandboxPlanFor(process.cwd()) };
  assert.match(await inRun(on, () => runShell(PROXY, box)), GIVEN);
  assert.match(await inRun(off, () => runShell(PROXY, box)), NONE);
  assert.match(await runShell(PROXY, box), NONE, "nothing says whose project it's for");
  // A repository's hook always runs in the sandbox; exit 2 makes what it said come back.
  const hook = { event: "PreToolUse" as const, command: `${PROXY} >&2; exit 2`, repo: true as const };
  const told = (project: string) => inRun(project, async () => JSON.stringify(await runHook(hook, { event: "PreToolUse", tool: "bash", input: {}, files: [], cwd: box.cwd, run: {} } as never, box.cwd)));
  assert.match(await told(on), GIVEN);
  assert.match(await told(off), NONE);
}));

test("the hooks on a message you send run before its run does, and go by the project it's for", SHELL, () => withHosts(async () => {
  const hook = { event: "UserPromptSubmit" as const, command: PROXY };
  const said = async (web: "on" | "off") => (await campHooksFor("UserPromptSubmit", { prompt: "hi" }, { who: "Hooks", emoji: "", depth: 0 }, [hook], web)).context ?? "";
  assert.match(await said("on"), GIVEN);
  assert.match(await said("off"), NONE);
}));

test("a background process with Off isn't given it either", SHELL, () => withHosts(async () => {
  const bash = bashFor("artificer"), wait = procToolsFor("artificer").find((t) => "name" in t.def && t.def.name === "process_wait")!;
  const said = (project: string) => inRun(project, async () => {
    const started = String(await bash.run!({ command: PROXY, background: true }));
    return `${started}\n${await wait.run!({ id: started.match(/\bp\w*\d+\b/)?.[0], timeoutSec: 20 })}`;
  });
  assert.match(await said(on), GIVEN);
  assert.match(await said(off), NONE);
}));

test("a job's script goes by its project, before any run of it has started, and a failure says why it had no network", SHELL, () => withHosts(async () => {
  const script = (name: string, project: string, text: string) => { approveScript(name, text); return runJobScript({ name, project, script: text } as never); };
  assert.match(JSON.stringify(await script("open", on, PROXY)), GIVEN);
  assert.match(JSON.stringify(await script("shut", off, PROXY)), NONE);
  assert.match(JSON.stringify(await script("shut-fails", off, "exit 7")), /Web access is off for the job's project/);
  assert.match(JSON.stringify(await script("open-fails", on, "exit 7")), /only the hosts you allowed/);
}));

test("setting up a new worktree keeps the hosts you allowed, and is the one that says so", SHELL, () => withHosts(async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-set-up-")));
  const link = addLink(dir, "write");
  setLinkSetup(link.name, [`${PROXY}; exit 1`]);
  const ws = { [link.name]: { link: link.name, path: dir, branch: "b", created: true } };
  assert.match(await withExpedition({ id: "set-up", project: off, unattended: true }, () => setUpWorkspaces(ws as never, { who: "Camp", emoji: "" })), GIVEN);
}));
