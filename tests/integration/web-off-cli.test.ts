// Web access Off, and a run a trigger started, against a Claude Code that decides for itself which of
// its own tools to ask the outpost about. web-off.test.ts asks the outpost's answer of a stand-in
// `query`, which asks about every call; the CLI doesn't: it fetches from a list of documentation
// sites of its own without asking. So here the CLI is the one the Agent SDK ships, started as the
// stop / resume / restart grid starts it (tests/smoke/grid/paths.ts): a made-up key, a config folder
// in a temp folder, and a stand-in model at the API's address. Your own Claude Code and its sign-in
// have no part in it.
//
// Nothing here reaches the network either: the CLI is given a proxy that notes what it's asked for
// and refuses it, so a call that gets past the outpost shows up as a site asked for.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, whoAsks, type Reply } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";
import { setUpPath } from "../smoke/grid/paths.ts";

enterSandbox("web-off-cli");
let script: (body: any) => Reply = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
const asked: string[] = [];
const proxy = http.createServer((req, res) => { asked.push(req.url ?? ""); res.writeHead(403).end(); });
proxy.on("connect", (req, socket) => { asked.push(req.url ?? ""); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
const proxyAt = await listenLocally(proxy);

const cli = setUpPath("claude-code", api.url);
process.env.CLAUDE_CODE_EXECUTABLE = cli.env.CLAUDE_CODE_EXECUTABLE;
process.env.CAMP_RUNTIME = "claude-code";
for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"]) process.env[name] = proxyAt;
for (const name of ["NO_PROXY", "no_proxy"]) process.env[name] = "127.0.0.1,localhost";

const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { addProject, updateProject } = await import("../../src/services/projects/conversations.service.ts");
const { GITHUB_HOSTS } = await import("../../src/services/run/webaccess.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); proxy.close(); await api.close(); cli.close(); });

const skip = cli.skip ?? false;
const project = addProject("Open work").id;
beforeEach(() => { api.seen.length = 0; asked.length = 0; updateProject(project, { settings: {} }); });
const crew = (body: any) => whoAsksIn(body) === "Scout";
const whoAsksIn = (body: any): string => { const s = JSON.stringify(body.system ?? ""); return s.match(/You are the (\w+)/)?.[1] ?? whoAsks(body); };
const results = (body: any): string[] => body.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : []))
  .filter((b: any) => b.type === "tool_result").map((b: any) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));

// One call by the crew member for a web tool of the CLI's own; what it was told. before: as the model answers.
async function call(more: object, name: string, input: Record<string, unknown>, before = () => {}): Promise<string> {
  let told = "";
  script = (body) => {
    if (!crew(body)) return { text: "ok" };
    const back = results(body);
    if (back.length) { told = back.join("\n"); return { text: "Done." }; }
    before();
    return { tools: [{ name, input }] };
  };
  await runDirect("scout", "Look something up.", "direct", undefined, undefined, undefined, undefined, { project, ...more } as never);
  return told;
}

// (Both addresses are ones the CLI fetches without asking anybody.)
const DOCS = "https://docs.python.org/3/library/json.html";
const GITHUB = "https://github.com/anthropics/claude-code/pull/7";

test("a fetch that's let through does reach the proxy, so one that isn't would be seen", { skip }, async () => {
  const told = await call({}, "WebFetch", { url: DOCS, prompt: "What is it?" });
  // (Claude Code first asks its own service whether the site is safe to fetch, and stops when that can't be reached.)
  assert.match(told, /docs\.python\.org/);
  assert.ok(asked.length, "nothing was asked of the proxy");
});

test("a run that began with Web access on fetches nothing once it's switched Off, a site on Claude Code's own list included", { skip }, async () => {
  const told = await call({}, "WebFetch", { url: DOCS, prompt: "What is it?" }, () => updateProject(project, { settings: { web: "off" } }));
  assert.match(told, /Web access is off for this project/);
  assert.deepEqual(asked, []);
});

test("a run a trigger started fetches none of GitHub's pages, one on Claude Code's own list included", { skip }, async () => {
  const told = await call({ unattended: true, by: "trigger:pr-feedback" }, "WebFetch", { url: GITHUB, prompt: "What was said?" });
  assert.match(told, /started by a trigger with nobody watching/);
  assert.deepEqual(asked, []);
});

test("a run a trigger started searches with GitHub's hosts left out of what Claude Code sends", { skip }, async () => {
  await call({ unattended: true, by: "trigger:pr-feedback" }, "WebSearch", { query: "what was said" });
  const search = api.seen.flatMap((s) => (s.body.tools ?? []) as any[]).find((t) => /^web_search_/.test(t.type ?? ""));
  assert.deepEqual(search?.blocked_domains, GITHUB_HOSTS);
});

test("with Off from the start Claude Code's model isn't shown its web tools", { skip }, async () => {
  updateProject(project, { settings: { web: "off" } });
  const told = await call({}, "WebFetch", { url: DOCS, prompt: "What is it?" });
  const shown = api.seen.filter((s) => crew(s.body)).flatMap((s) => (s.body.tools ?? []).map((t: any) => t.name));
  assert.ok(shown.some((n) => n.startsWith("mcp__camp__")));
  assert.deepEqual(shown.filter((n) => /^Web/.test(n)), []);
  assert.notEqual(told, "");
  assert.deepEqual(asked, []);
});
