// What of the web a run may read (webaccess.service.ts): a project's Web access setting, and the
// pages a run a trigger started stays out of. Pure decisions here; that each runtime and the
// browser go by them is in tests/integration/web-off.test.ts and src/services/browser/crewweb.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

const camp = join(enterSandbox("webaccess"), "camp");
writeFileSync(join(camp, "conversations.json"), JSON.stringify({ seenLinks: [], meta: {}, projects: ["Off", "careful", "on", null].map((web) => ({ id: `hand-${web}`, name: `By hand ${web}`, settings: { web } })) }));
const W = await import("./webaccess.service.ts");
const { addProject, updateProject, webSetting } = await import("../projects/conversations.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { ROSTER } = await import("../../config/roster.ts");
const { quartermasterSpec } = await import("./quartermaster.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close());

const project = (web?: "careful" | "off") => { const { id } = addProject(`Work ${web ?? "on"}`); if (web) updateProject(id, { settings: { web } }); return id; };
const on = project(), careful = project("careful"), off = project("off");
let n = 0;
const inRun = <T>(o: { project?: string; unattended?: boolean; startedBy?: string }, fn: () => T | Promise<T>) => withExpedition({ id: `r${++n}`, ...o } as Parameters<typeof withExpedition>[0], async () => fn());

test("a project's setting is what's asked, and a project nobody can find counts as Off", async () => {
  assert.deepEqual([W.webAccessOf(on), W.webAccessOf(careful), W.webAccessOf(off), W.webAccessOf("gone")], ["on", "careful", "off", "off"]);
  assert.equal(await inRun({ project: off }, () => W.webOff()), true);
  assert.equal(await inRun({ project: careful }, () => W.webOff()), false);
  assert.equal(await inRun({}, () => W.webOff()), false, "a conversation in no project has nothing to turn it off");
});

test("text that holds notes kept across projects goes by the strictest of them, and by its own where that's strict already", () => {
  for (const [own, by] of [[careful, careful], [off, off], ["gone", "gone"]]) assert.equal(W.strictestWith(own), by);
  for (const own of [on, undefined]) assert.equal(W.isConfidential(W.webAccessOf(W.strictestWith(own))), true, String(own));
});

test("asked from outside any run, nothing says whose project it's for: Off, for a tool, a command and an address alike", () => {
  assert.equal(W.webAccess(), "off");
  assert.equal(W.webOff(), true);
  assert.match(W.webRefusal("https://example.com/") ?? "opened", /Web access is off/);
  assert.equal(W.webRefusal("http://localhost:3000/"), null);
  assert.equal(W.wayFor(), "local");
});

test("a setting nobody here wrote counts as Off, however near it is to one that's known", () => {
  for (const raw of ["Off", "OFF", "off ", "none", "no", false, 0, "Careful", {}, ["off"]]) assert.equal(webSetting(raw), "off", JSON.stringify(raw));
  for (const raw of [undefined, null, "", "on"]) assert.equal(webSetting(raw), undefined, JSON.stringify(raw));
  assert.equal(webSetting("careful"), "careful");
  // As it's read from the file, where a hand can have been at it.
  for (const [id, web] of [["hand-Off", "off"], ["hand-careful", "careful"], ["hand-on", "on"], ["hand-null", "on"]]) assert.equal(W.webAccessOf(id), web, id);
});

test("every tool the crew has is either classed by how it reaches the network, or known to reach nothing", () => {
  const LOCAL = ["read_file", "view_file", "list_dir", "glob", "grep", "git", "outline", "symbols", "find_references", "diagnostics", "write_file", "edit_file",
    "recall", "remember", "wiki_write", "process_input", "process_list", "process_output", "process_stop", "process_wait", "bug_report", "bug_report_test"];
  const kit = new Set(Object.values(ROSTER).flatMap((s) => s.tools).flatMap((t) => ("name" in t.def ? [String((t.def as { name: string }).name)] : [])));
  const unknown = [...kit].filter((name) => !W.REACH[name] && !LOCAL.includes(name));
  assert.deepEqual(unknown, [], "a new tool: say in webaccess.service.ts how it reaches the network, or here that it doesn't");
  assert.deepEqual(LOCAL.filter((name) => W.REACH[name]), []);
  // The two that read any page are the ones that go.
  assert.deepEqual(Object.keys(W.REACH).filter(W.goneWhenOff).sort(), ["web_fetch", "web_search"]);
  // The Quartermaster's own tools that read the web are the same two.
  const his = quartermasterSpec().tools.flatMap((t) => ("name" in t.def ? [String((t.def as { name: string }).name)] : []));
  assert.ok(his.includes("web_fetch"));
  assert.deepEqual(his.filter((name) => /web|browser|fetch|search/.test(name) && !W.REACH[name]), []);
});

test("a call for a tool that's gone because of the setting is told so, and any other unknown tool isn't", async () => {
  assert.match(await inRun({ project: off }, () => W.noSuchTool("web_fetch")), /^Not run: Web access is off for this project/);
  assert.equal(await inRun({ project: off }, () => W.noSuchTool("web_fetsh")), "Unknown tool: web_fetsh");
  assert.equal(await inRun({ project: on }, () => W.noSuchTool("web_fetch")), "Unknown tool: web_fetch");
});

test("Off: pages on this machine open, and nothing else does, however it's written", () => {
  const limits = { project: off, gitHubShut: false };
  for (const url of ["http://localhost:3000/a", "http://127.0.0.1:8080/", "http://[::1]:5173/", "ws://localhost:5173/hmr", "about:blank", "data:text/html,hi", "blob:http://localhost:3000/x"])
    assert.equal(W.webRefusal(url, limits), null, url);
  for (const url of ["https://example.com/", "http://example.com", "wss://example.com/live", "https://localhost.example.com/", "https://user@example.com/", "https://github.com/o/r/pull/1", "http://192.168.1.10/", "ftp://example.com/x", "not an address"])
    assert.match(W.webRefusal(url, limits) ?? "opened", /Web access is off for this project/, url);
  for (const p of [on, careful, undefined]) assert.equal(W.webRefusal("https://example.com/", { project: p, gitHubShut: false }), null);
  assert.match(W.webRefusal("https://example.com/", { project: "gone", gitHubShut: false }) ?? "", /Web access is off/);
});

test("a trigger's run: GitHub's hosts are refused wherever the pull request can be read, and look-alikes aren't", () => {
  const limits = { project: on, gitHubShut: true };
  for (const url of ["https://github.com/o/r/pull/7", "https://github.com/o/r/pull/7.patch", "https://GitHub.com./o/r/issues/3", "https://api.github.com/repos/o/r/issues/7/comments",
    "https://raw.githubusercontent.com/fork/r/main/README.md", "https://patch-diff.githubusercontent.com/raw/o/r/pull/7.diff", "https://gist.github.com/x/1", "https://codeload.github.com/fork/r/zip/main", "https://github.dev/o/r/pull/7", "http://www.github.com/"])
    assert.match(W.webRefusal(url, limits) ?? "opened", /started by a trigger with nobody watching/, url);
  for (const url of ["https://example.com/", "https://notgithub.com/", "https://github.com.example.net/", "https://example.com/?u=https://github.com/o/r/pull/7", "http://localhost:3000/github.com"])
    assert.equal(W.webRefusal(url, limits), null, url);
});

test("which unattended runs that is: any but your own job's or command line's, and one nobody can place", async () => {
  const shut = (o: { unattended?: boolean; startedBy?: string }) => inRun(o, () => W.gitHubShut());
  assert.equal(await shut({ unattended: true, startedBy: "trigger:pr-feedback" }), true);
  assert.equal(await shut({ unattended: true }), true, "nothing says who started it");
  assert.equal(await shut({ unattended: true, startedBy: "trigger:job:x" }), true);
  assert.equal(await shut({ unattended: true, startedBy: "job:nightly" }), false);
  assert.equal(await shut({ unattended: true, startedBy: "command:run" }), false);
  assert.equal(await shut({ unattended: false, startedBy: "trigger:pr-feedback" }), false, "you're there to see it");
  assert.equal(W.gitHubShut(), true, "outside any run nothing is known, so the careful answer");
});

test("the browser's three ways out: how strict each is, and where each lets a connection go", async () => {
  assert.equal(W.wayFor({ project: off, gitHubShut: true }), "local");
  assert.equal(W.wayFor({ project: on, gitHubShut: true }), "no-github");
  assert.equal(W.wayFor({ project: careful, gitHubShut: false }), "web");
  assert.deepEqual([W.strictEnough("local", "web"), W.strictEnough("no-github", "local"), W.strictEnough("web", "no-github"), W.strictEnough("web", "web")], [true, false, false, true]);
  const no = async (way: "web" | "no-github" | "local", host: string, port = 443) => { const r = await W.wayRoute(way, host, port); return "no" in r ? r.no : null; };
  assert.match(await no("local", "example.com") ?? "", /Web access is off/);
  assert.match(await no("local", "93.184.216.34") ?? "", /Web access is off/);
  assert.equal(await no("local", "127.0.0.1", 3999), null);
  assert.equal(await no("local", "::1", 3999), null);
  assert.match(await no("no-github", "api.github.com") ?? "", /started by a trigger/);
  assert.match(await no("no-github", "GITHUB.com.") ?? "", /started by a trigger/);
  assert.equal(await no("web", "93.184.216.34"), null);
});

test("a connection that's already open goes by the setting as it is now: Off leaves only this machine's, whatever name led there", () => {
  const id = project(), limits = { project: id, gitHubShut: false };
  const may = () => [["example.com", ["93.184.216.34"]], ["localhost", ["0:0:0:0:0:0:0:1", "127.0.0.1"]], ["::1", ["0:0:0:0:0:0:0:1"]], ["localhost", ["127.0.0.1", "10.0.0.8"]], ["here.example.com", ["127.0.0.1"]]]
    .map(([host, to]) => W.mayGoOn(limits, host as string, to as string[]));
  assert.deepEqual(may(), [true, true, true, true, true]);
  updateProject(id, { settings: { web: "off" } });
  assert.deepEqual(may(), [false, true, true, false, false]);
  updateProject(id, { settings: { web: "careful" } });
  assert.deepEqual(may(), [true, true, true, true, true]);
  assert.equal(W.mayGoOn({ project: "gone", gitHubShut: false }, "example.com", ["93.184.216.34"]), false, "a project that's been taken away");
  assert.equal(W.mayGoOn({ project: null, gitHubShut: false }, "example.com", ["93.184.216.34"]), false, "no run to go by");
});

test("Claude Code's own web tools: refused with the setting's line, kept off GitHub, and no other tool is touched", async () => {
  const call = (o: Parameters<typeof inRun>[0], tool: string, input: Record<string, unknown>) => inRun(o, () => W.cliWebCall(tool, input)) as Promise<any>;
  const trigger = { project: on, unattended: true, startedBy: "trigger:pr" };
  for (const tool of ["WebFetch", "WebSearch"]) assert.match((await call({ project: off }, tool, { url: "https://example.com", query: "x" })).refuse, /Web access is off/);
  assert.deepEqual(await call({ project: off }, "mcp__camp__read_file", { path: "a" }), { input: { path: "a" } });
  assert.deepEqual(await call({ project: on }, "WebSearch", { query: "x" }), { input: { query: "x" } });
  assert.match((await call(trigger, "WebFetch", { url: "https://github.com/o/r/pull/7" })).refuse, /started by a trigger/);
  assert.deepEqual(await call(trigger, "WebFetch", { url: "https://example.com" }), { input: { url: "https://example.com" } });
  assert.deepEqual((await call(trigger, "WebSearch", { query: "x", blocked_domains: ["a.com"] })).input.blocked_domains, ["a.com", ...W.GITHUB_HOSTS]);
  assert.deepEqual((await call(trigger, "WebSearch", { query: "x", allowed_domains: ["gist.github.com", "a.com"] })).input, { query: "x", allowed_domains: ["a.com"] });
  assert.match((await call(trigger, "WebSearch", { query: "x", allowed_domains: ["github.com/o/r"] })).refuse, /started by a trigger/);
});
