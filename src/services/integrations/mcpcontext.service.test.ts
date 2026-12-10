// A connector's resources and prompts: only from the servers a crew member is given, only from
// one that has them, fenced and capped on the way to the crew.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";

enterSandbox("mcpcontext");
const { startHttpMcp, LONG_LENGTH } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const things = await startHttpMcp();
const bare = await startHttpMcp({ bare: true });
// One you sign in to (tests/fixtures/oauth-server.mjs), never signed in here: its status is "signin".
const { startOAuth } = await import(pathToFileURL(join(REPO, "tests/fixtures/oauth-server.mjs")).href);
const auth = await startOAuth();
const locked = await startHttpMcp({ oauth: { issuer: auth.issuer, valid: auth.valid } });
writeFileSync("camp/mcp.json", JSON.stringify({
  servers: {
    things: { url: things.url, agents: ["warden"] },
    bare: { url: bare.url, agents: ["warden", "scout"] },
    broken: { command: "definitely-not-a-real-command-xyz", agents: ["warden"] },
    locked: { url: locked.url, auth: "oauth", agents: ["warden"] },
    elsewhere: { url: things.url, agents: ["pilot"] },
    // For confidential projects: the same server, trusted with them, for the scribe.
    trusted: { url: things.url, agents: ["scribe"], confidentialOk: true },
    outward: { url: things.url, agents: ["scribe"] },
  },
}));
const { listResources, listPrompts, readResource, getPrompt, RESOURCE_MAX_CHARS } = await import("./mcpcontext.service.ts");
const { closeConnectors } = await import("./mcp.service.ts");
const { addProject, updateProject } = await import("../projects/conversations.service.ts");
const careful = addProject("Careful work").id, off = addProject("Offline work").id, open = addProject("Open work").id;
updateProject(careful, { settings: { web: "careful" } });
updateProject(off, { settings: { web: "off" } });
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { await closeConnectors(); rl.close(); await things.close(); await bare.close(); await locked.close(); await auth.close(); });

const tagOf = (text: string) => text.match(/<(connector-[0-9a-f]{16})>/)?.[1];

test("a crew member sees the resources and prompts of the servers they're given, and no one else's", async () => {
  const resources = await listResources("warden");
  assert.deepEqual(resources.map((r) => `${r.server} ${r.uri}`), ["things things://readme", "things things://long", "things things://logo"]);
  assert.equal(resources[0].name, "Readme", "the title, with what can't be seen taken out");
  const prompts = await listPrompts("warden");
  assert.deepEqual(prompts.map((p) => `${p.server} ${p.name}`), ["things summarize"]);
  assert.equal(prompts[0].description, "Summarize a thing");
  assert.deepEqual(prompts[0].arguments.map((a) => [a.name, a.required]), [["topic", true], ["style", false]]);
  // (The broken server and the one waiting for a sign-in list nothing, and hold up no one.)
  const { connectorStatus } = await import("./mcp.service.ts");
  assert.equal((await connectorStatus()).find((c) => c.name === "locked")?.state, "signin");
  // The scout has only the server without resources or prompts; the quartermaster has none.
  assert.deepEqual(await listResources("scout"), []);
  assert.deepEqual(await listPrompts("scout"), []);
  assert.deepEqual(await listResources("quartermaster"), []);
  // The pilot has the same server under another name.
  assert.deepEqual((await listPrompts("pilot")).map((p) => p.server), ["elsewhere"]);
});

test("a resource is read fenced as data from its server", async () => {
  const r = await readResource("warden", "things", "things://readme");
  assert.equal(r.cut, false);
  const tag = tagOf(r.text);
  assert.ok(tag, r.text);
  assert.match(r.text, /from 127\.0\.0\.1:\d+/);
  assert.match(r.text, /Take care with this one/);
  assert.ok(!r.text.includes("​"));
  // The hostile text's own </connector> can't close the fence: only the made-up tag does.
  assert.equal(r.text.slice(r.text.indexOf(`<${tag}>\n`)).split(`</${tag}>`).length, 2);
  assert.ok(r.text.indexOf("The readme.") > r.text.indexOf(`<${tag}>\n`));
});

test("a long resource is cut, with a note", async () => {
  const r = await readResource("warden", "things", "things://long");
  assert.equal(r.cut, true);
  assert.ok(LONG_LENGTH > RESOURCE_MAX_CHARS);
  assert.equal((r.text.match(/x/g) ?? []).length, RESOURCE_MAX_CHARS);
  assert.match(r.text, /Cut short: the resource is 50,000 characters, and this is the first 40,000/);
});

test("a binary resource is refused, with a line saying so", async () => {
  await assert.rejects(readResource("warden", "things", "things://logo"), (e: any) => e.fixable && /isn't text \(it's image\/png\)/.test(e.message));
});

test("only a resource the server lists, from a server the crew member has", async () => {
  await assert.rejects(readResource("warden", "things", "things://secret"), (e: any) => e.fixable && /doesn't list/.test(e.message));
  await assert.rejects(readResource("scout", "things", "things://readme"), (e: any) => e.fixable && /no connector/.test(e.message));
  await assert.rejects(readResource("warden", "bare", "things://readme"), (e: any) => e.fixable && /has no resources/.test(e.message));
  assert.ok(!things.seen.read.includes("things://secret"), "never asked of the server");
});

test("a prompt's arguments are filled in, and its messages fenced", async () => {
  const p = await getPrompt("warden", "things", "summarize", { topic: "the week", style: "briefly" });
  assert.match(p.text, /The prompt "summarize" from things with topic = "the week", style = "briefly"/);
  assert.match(p.text, /User: Summarize the week, briefly\./);
  assert.ok(tagOf(p.text));
  assert.deepEqual(things.seen.prompts.at(-1), { name: "summarize", args: { topic: "the week", style: "briefly" } });
});

test("a prompt missing a required argument isn't sent", async () => {
  const before = things.seen.prompts.length;
  await assert.rejects(getPrompt("warden", "things", "summarize", { style: "briefly" }), (e: any) => e.fixable && /needs "topic"/.test(e.message));
  await assert.rejects(getPrompt("warden", "things", "summarize", { topic: "x", mood: "y" }), (e: any) => e.fixable && /doesn't take "mood"/.test(e.message));
  assert.equal(things.seen.prompts.length, before);
});

test("a confidential project: no remote server's resources or prompts with the web off, only a trusted one's when careful", async () => {
  const from = async (project?: string) => [...new Set([...(await listResources("scribe", project)), ...(await listPrompts("scribe", project))].map((x) => x.server))];
  assert.deepEqual(await from(), ["trusted", "outward"]);
  assert.deepEqual(await from(open), ["trusted", "outward"]);
  assert.deepEqual(await from(careful), ["trusted"]);
  assert.deepEqual(await from(off), []);
  // Reading one is refused the same way: the server isn't one of theirs there.
  await assert.rejects(readResource("scribe", "outward", "things://readme", careful), /no connector called "outward"/);
  await assert.rejects(getPrompt("scribe", "trusted", "summarize", { topic: "x" }, off), /no connector called "trusted"/);
  assert.match((await readResource("scribe", "trusted", "things://readme", careful)).text, /The readme/);
  assert.match((await getPrompt("scribe", "trusted", "summarize", { topic: "x" }, careful)).text, /Summarize x/);
});
