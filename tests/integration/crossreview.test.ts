// The review by another provider, as the Quartermaster wires it (reviewerSpec): off until you turn
// it on, and then only to a provider you've approved for it; on that provider when it is; and back
// on the Warden's own model when that provider fails. Against a fake Claude API and a fake
// OpenAI-compatible provider, in a real linked folder.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, whoAsks, type Reply } from "../helpers/fake-api.ts";
import { listenLocally } from "../helpers/stand-in.ts";

enterSandbox("crossreview-wiring");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

// The other provider: lists two strong models, and answers a chat as a stream, or fails.
const chats: any[] = [];
let other: { fail?: boolean } = {};
const provider = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    if (req.url === "/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "gpt-6", name: "GPT-6" }, { id: "gpt-7", name: "GPT-7" }] })); }
    chats.push(JSON.parse(raw || "{}"));
    if (other.fail) { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "This key's balance is spent" } })); }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (j: object) => res.write(`data: ${JSON.stringify(j)}\n\n`);
    send({ choices: [{ delta: { content: "GPT Warden: read it, nothing wrong.\n```findings\n[]\n```" } }] });
    send({ choices: [{ delta: {}, finish_reason: "stop" }] });
    send({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
});
const base = await listenLocally(provider);
for (const id of ["DEEPSEEK", "GEMINI", "GROQ", "OPENAI", "OPENROUTER"]) process.env[`PROVIDER_BASE_URL_${id}`] = base;
for (const k of ["DEEPSEEK_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "mae-xreview-")));
const repo = join(scratch, "web");
mkdirSync(repo);
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("config", "user.email", "test@example.com");
git("config", "user.name", "Test");
writeFileSync(join(repo, "app.txt"), "v1\n");
git("add", "-A");
git("commit", "-qm", "first");

const { runExpedition, forgetReviewCoolingForTests } = await import("../../src/services/run/quartermaster.service.ts");
const { connectProvider } = await import("../../src/providers/providers.provider.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const settings = await import("../../src/services/outposts/settings.service.ts");
const { reviewerLog, resetHealthForTests, snapshot } = await import("../../src/services/routing/autoroute.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); await new Promise((ok) => provider.close(ok)); });

const link = addLink(repo, "write");
const L = `links/${link.name}`;
await connectProvider("openai", "good-key-123456");

setAsker(async () => "");
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { events.length = 0; api.seen.length = 0; chats.length = 0; other = {}; resetHealthForTests(); forgetReviewCoolingForTests(); });
const noticed = (re: RegExp) => events.some((e) => e.type === "notice" && re.test(e.text));
const claudeWarden = () => api.seen.filter((s) => s.who === "Warden" && isFirstTurn(s.body)).length;
const sentToOther = () => chats.map((c) => JSON.stringify(c.messages)).join("\n");

// The Artificer (on Claude) changes a file, and the camp has the Warden review it before the summary.
function changeThenReport(file: string) {
  let turn = 0;
  return (b: any): Reply => {
    const who = whoAsks(b);
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "write_file", input: { path: `${L}/${file}`, content: `export const secret = "${file}";\n` } }] } : { text: "Artificer: changed it." };
    if (who === "Warden") return { text: "Claude Warden: read it, nothing wrong.\n```findings\n[]\n```" };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Artificer makes the change" } }] };
    turn++;
    if (turn === 1) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "make the change" } }] };
    return { text: "Done: the change is made." };
  };
}

test("a camp that never touched the setting doesn't send a change to another provider, though one is connected", async () => {
  assert.equal(settings.reviewOtherProviderOn(), false);
  script = changeThenReport("fresh.ts");
  const r = await runExpedition("Add it", { review: true });
  assert.match(r.text, /Claude Warden: read it/);
  assert.equal(claudeWarden(), 1);
  assert.equal(chats.length, 0, "nothing went to OpenAI");
  assert.equal(reviewerLog().length, 0, "the choice wasn't even made");
});

test("turned on, a provider nobody approved for review is still sent nothing, and the feed says why", async () => {
  settings.setReviewOtherProvider(true);
  script = changeThenReport("unapproved.ts");
  const r = await runExpedition("Add it", { review: true });
  assert.match(r.text, /Claude Warden: read it/);
  assert.equal(chats.length, 0, "nothing went to OpenAI");
  assert.ok(noticed(/Warden reviews on its own model: no other provider can take the review now \(openai:gpt-6: not approved to stand in as the reviewer/));
  const last = reviewerLog().at(-1)!;
  assert.deepEqual([last.selected, last.exclusions], [undefined, [{ routeId: "openai:gpt-6@default", reason: "not approved to stand in as the reviewer (Settings → Limits & budget)" }, { routeId: "openai:gpt-7@default", reason: "not approved to stand in as the reviewer (Settings → Limits & budget)" }]]);
  settings.setReviewOtherProvider(false);
});

test("approved, the Warden reviews on that provider's model: the diff goes there, not to Claude", async () => {
  settings.setReviewOtherProvider(true);
  settings.setReviewProvider("openai", true);
  script = changeThenReport("approved.ts");
  const r = await runExpedition("Add it", { review: true });
  assert.match(r.text, /GPT Warden: read it/);
  assert.equal(claudeWarden(), 0);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].model, "gpt-6");
  assert.match(sentToOther(), /approved\.ts/, "the brief names the changed file");
  assert.ok(noticed(/Warden reviews on openai:gpt-6: anthropic wrote the change, so a model from openai reviews it/));
  assert.equal(reviewerLog().at(-1)!.selected, "openai:gpt-6@default");
  settings.setReviewProvider("openai", false);
  settings.setReviewOtherProvider(false);
});

test("when that provider fails, the review runs again on the Warden's own model, and the provider is set aside as a reviewer", async () => {
  settings.setReviewOtherProvider(true);
  settings.setReviewProvider("openai", true);
  other = { fail: true };
  script = changeThenReport("failing.ts");
  const r = await runExpedition("Add it", { review: true });
  assert.equal(chats.length, 1, "asked once, and not again");
  assert.equal(claudeWarden(), 1);
  assert.match(r.text, /## Review\n[\s\S]*Claude Warden: read it/);
  assert.doesNotMatch(r.text, /didn't finish/);
  assert.ok(noticed(/openai:gpt-6 couldn't finish the review \([^)]*balance is spent[^)]*\), so Warden reviews on its own model instead/));
  // The next review tries none of its models while it cools down: the failure was the provider's.
  other = {};
  events.length = 0; chats.length = 0;
  script = changeThenReport("after.ts");
  await runExpedition("Add more", { review: true });
  assert.equal(chats.length, 0);
  const last = reviewerLog().at(-1)!;
  assert.match(last.reason, /cooling down/);
  assert.deepEqual(last.exclusions.map((x) => x.routeId).sort(), ["openai:gpt-6@default", "openai:gpt-7@default"]);
  assert.ok(last.exclusions.every((x) => /^cooling down for \d+s$/.test(x.reason)));
  // Only as a reviewer: Auto's own view of the provider is untouched.
  assert.equal(snapshot([], { confidential: false }).health["provider:openai"], undefined);
  settings.setReviewProvider("openai", false);
  settings.setReviewOtherProvider(false);
});

// What a camp from before this change has in camp/settings.json, written out as it was.
function oldSettings(more: object) {
  const now = JSON.parse(readFileSync("camp/settings.json", "utf8"));
  delete now.reviewOtherProvider; delete now.reviewProviders;
  writeFileSync("camp/settings.json", JSON.stringify({ ...now, ...more }, null, 2));
}

test("an old settings file: with the key absent (the old default, on) or set to true with no approvals, nothing is sent", async () => {
  oldSettings({});
  assert.equal(settings.reviewOtherProviderOn(), false);
  script = changeThenReport("old-default.ts");
  let r = await runExpedition("Add it", { review: true });
  assert.match(r.text, /Claude Warden: read it/);
  assert.equal(chats.length, 0, "nothing went to OpenAI");

  oldSettings({ reviewOtherProvider: true });
  assert.equal(settings.reviewOtherProviderOn(), true);
  assert.deepEqual(settings.reviewProviders(), []);
  script = changeThenReport("old-on.ts");
  r = await runExpedition("Add it", { review: true });
  assert.match(r.text, /Claude Warden: read it/);
  assert.equal(chats.length, 0, "nothing went to OpenAI");
  oldSettings({});
});
