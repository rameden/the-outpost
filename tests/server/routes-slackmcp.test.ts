// Slack through the server, as the page asks for it (src/routes/slackmcp.routes.ts): whether it
// can be read, your channels, a channel, a thread and a search. Slack's MCP server is a stand-in
// in this process (tests/fixtures/http-mcp-server.mjs with slackmcp.fixtures.ts's answers), which
// the outpost is told is Slack's by SLACK_MCP_TEST_HOST. One outpost has it in camp/mcp.json;
// another has no Slack server at all.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";
import { GATE, startRouteServer } from "../helpers/route-server.ts";
import { LONE_TS, LONG_TS, slackStandIn, UNKNOWN_LAYOUT } from "../../src/services/integrations/slackmcp.fixtures.ts";

const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const slack = await startHttpMcp({ bare: true });
slackStandIn(slack);
after(() => slack.close());
const calls = () => (slack.seen.calls as { name: string; args: any }[]).map((c) => c.name);

const without = enterSandbox("routes-slackmcp-none");
writeFileSync(join(without, "camp/mcp.json"), JSON.stringify({ servers: { things: { url: slack.url, agents: ["scout"] } } }));
const none = await startRouteServer(without); // (not told the stand-in is Slack's: to it, it's any server)

const camp = enterSandbox("routes-slackmcp");
writeFileSync(join(camp, "camp/mcp.json"), JSON.stringify({ servers: { slack: { url: slack.url, agents: [] } } }));
const s = await startRouteServer(camp, { SLACK_MCP_TEST_HOST: new URL(slack.url).host });

test("with no Slack server, each route says it isn't connected, and no server is asked anything", async () => {
  const status = await none.get("/api/slack/status");
  assert.deepEqual([status.status, status.json.state], [200, "none"]);
  for (const path of ["/api/slack/channels", "/api/slack/channels?q=harbour", "/api/slack/channel?id=C01HARB0UR", "/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319", "/api/slack/search?q=lamp"]) {
    const r = await none.get(path);
    assert.equal(r.status, 200, `${path} ${r.text}`);
    assert.deepEqual(Object.keys(r.json).sort(), ["not", "say"], path);
    assert.equal(r.json.not, "connected");
  }
  assert.deepEqual(calls(), []);
});

test("the routes are behind the key, and each is a GET", async () => {
  for (const path of ["/api/slack/status", "/api/slack/channels", "/api/slack/channel?id=C01HARB0UR", "/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319", "/api/slack/search?q=lamp"]) {
    const r = await s.get(path, null);
    assert.deepEqual([r.status, r.json], [401, GATE], path);
  }
  assert.deepEqual(calls(), []);
  assert.notEqual((await s.post("/api/slack/status", {})).status, 200, "a read is a GET");
});

test("status, then your channels and channels found by name, as rows", async () => {
  assert.deepEqual((await s.get("/api/slack/status")).json, { state: "connected", server: "slack" });
  const mine = await s.get("/api/slack/channels");
  assert.equal(mine.status, 200, mine.text);
  assert.deepEqual(mine.json.rows.map((c: any) => [c.id, c.name, c.kind, c.archived]), [["C01HARB0UR", "harbour", "public", false], ["C02LAMPR00M", "lamp-room", "private", false], ["C03OLDP1ER", "old-pier", "public", true]]);
  assert.equal(mine.json.next, "aWQ6MTIzNDU2Nzg5MDEy");
  assert.deepEqual((await s.get("/api/slack/channels?prefix=zz-nothing")).json, { rows: [] });
  const found = await s.get("/api/slack/channels?q=harbour");
  assert.deepEqual(found.json.rows.map((c: any) => c.id), ["C01HARB0UR", "C06L1GHTS"]);
  assert.deepEqual(calls(), ["slack_list_user_channels", "slack_list_user_channels", "slack_search_channels"]);
});

test("a channel's messages and a thread, with the cursor passed on; an id or a ts that isn't one is a 400 that asks Slack nothing", async () => {
  const before = calls().length;
  const page = await s.get("/api/slack/channel?id=C01HARB0UR&cursor=abc");
  assert.equal(page.status, 200, page.text);
  assert.deepEqual([page.json.channel, page.json.rows.length, page.json.rows[0].ts, page.json.next], [{ id: "C01HARB0UR", name: "harbour" }, 3, "1773504415.791319", "bmV4dF90czoxNzAwMDAwMDAwMTExMTEx"]);
  assert.equal(slack.seen.calls.at(-1).args.cursor, "abc");
  const thread = await s.get("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319");
  assert.deepEqual([thread.status, thread.json.rows.length, thread.json.replies, thread.json.rows[3].user], [200, 4, 4, { id: "U04OREN0AKS", name: "Oren Oaks" }]);
  assert.equal(calls().length, before + 2);
  for (const [path, why] of [
    ["/api/slack/channel", /"id" isn't a Slack channel's id/], ["/api/slack/channel?id=general", /"id" isn't/], ["/api/slack/thread?channel=C01HARB0UR", /"ts" isn't a Slack message's ts/],
    ["/api/slack/thread?channel=C01HARB0UR&ts=1773504415791319", /"ts" isn't/], ["/api/slack/thread?ts=1773504415.791319", /"channel" isn't/], ["/api/slack/search?q=lamp&channel=%23general", /"channel" isn't/],
  ] as const) {
    const r = await s.get(path);
    assert.equal(r.status, 400, `${path} ${r.text}`);
    assert.match(r.json.error, why);
  }
  assert.equal(calls().length, before + 2);
});

test("a search, in one channel when asked; one for nothing asks nothing", async () => {
  const hits = await s.get(`/api/slack/search?q=${encodeURIComponent('lamp from:@oren')}&channel=C01HARB0UR`);
  assert.equal(hits.status, 200, hits.text);
  assert.deepEqual(hits.json.rows.map((h: any) => [h.ts, h.channel.id, h.threadTs]), [["1769453188.101769", "C01HARB0UR", "1769453188.101769"], ["1761666077.685399", "C01HARB0UR", undefined]]);
  assert.deepEqual([slack.seen.calls.at(-1).name, slack.seen.calls.at(-1).args.keywords, slack.seen.calls.at(-1).args.filters], ["slack_search_public", ["lamp"], "from:@oren in:<#C01HARB0UR>"]);
  const before = calls().length;
  assert.deepEqual((await s.get("/api/slack/search")).json, { rows: [] });
  assert.equal(calls().length, before);
  assert.deepEqual((await s.get("/api/slack/search?q=nothing")).json, { rows: [] });
});

test("an answer laid out some other way is sent as it came; what Slack refuses is a 502 in its words", async () => {
  assert.deepEqual((await s.get("/api/slack/channel?id=C09CHANGED0")).json, { raw: UNKNOWN_LAYOUT, next: "bmV4dF90czoxNzAwMDAwMDAwMTExMTEx" });
  const gone = await s.get("/api/slack/channel?id=C09N0TTHERE");
  assert.equal(gone.status, 502);
  assert.match(gone.json.error, /answered slack_read_channel with an error: channel_not_found/);
});

test("a thread attached to a message is read then and saved with the message's uploads, fenced; a long one is cut and says so", async () => {
  const short = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONE_TS, permalink: `https://quay.slack.com/archives/C01HARB0UR/p${LONE_TS.replace(".", "")}` });
  assert.equal(short.status, 200, short.text);
  assert.deepEqual([short.json.name, short.json.replies, short.json.left, short.json.cut], [`slack-harbour-${LONE_TS}.md`, 0, 0, false]);
  assert.match(short.json.path, /^camp\/uploads\/[^/]+\/slack-harbour-/);
  const text = readFileSync(join(camp, short.json.path), "utf8");
  assert.match(text, /^A Slack message in #harbour, read when the message was sent\. https:\/\/quay\.slack\.com\//);
  assert.match(text, /<connector-[0-9a-f]{16}>\nMilo Trent, [^\n]*:\nThe #lamp-room rota is up/);
  // A second one goes in the same message's folder.
  const long = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONG_TS, batch: short.json.batch });
  assert.deepEqual([long.status, long.json.batch, long.json.replies, long.json.cut], [200, short.json.batch, 140, true]);
  assert.ok(long.json.left > 80 && long.json.size < 42_000, JSON.stringify(long.json));
  assert.match(readFileSync(join(camp, long.json.path), "utf8"), /\(Left out: \d+ replies of the thread's 140, the ones before those above\. slack's slack_read_thread tool reads the rest: \{channel_id: "C01HARB0UR", message_ts: "1773400000\.000100"\}\.\)\n$/);
  // Not a message's place, no key, no Slack server: none of them asks Slack.
  const before = calls().length;
  assert.equal((await s.post("/api/slack/attach", { channel: "general", ts: LONE_TS })).status, 400);
  assert.deepEqual((await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONE_TS }, null)).status, 401);
  const nowhere = await none.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONE_TS });
  assert.equal(nowhere.status, 400);
  assert.match(nowhere.json.error, /Slack isn't connected/);
  assert.equal(calls().length, before);
});

test("a confidential project that doesn't use Slack's server: the status says why, and attaching is refused without asking Slack", async () => {
  const added = await s.post("/api/history", { action: "project.add", name: "Careful work", settings: { web: "careful" } });
  assert.equal(added.status, 200, added.text);
  const project = added.json.project;
  const status = await s.get(`/api/slack/status?project=${project}`);
  assert.equal(status.json.state, "connected");
  assert.match(status.json.held, /confidential and doesn't use slack/);
  assert.equal((await s.get("/api/slack/status?project=general")).json.held, undefined);
  const before = calls().length;
  const refused = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONE_TS, project });
  assert.equal(refused.status, 403, refused.text);
  assert.match(refused.json.error, /nothing from Slack goes into a message here/);
  assert.equal(calls().length, before);
});

test("when Slack says to wait, the route answers 429 with how long, and doesn't ask again meanwhile", async () => {
  slack.busy = 90;
  const told = await s.send("GET", "/api/slack/channel?id=C01HARB0UR");
  assert.equal(told.status, 429, told.text);
  assert.equal(told.json.wait, 90);
  assert.match(told.json.error, /Try again in 90 seconds/);
  slack.busy = null;
  const before = calls().length;
  const still = await s.get("/api/slack/thread?channel=C01HARB0UR&ts=1773504415.791319");
  assert.equal(still.status, 429);
  assert.equal(calls().length, before);
  assert.equal((await s.get("/api/slack/channels")).status, 200, "what's in memory still answers");
  const attach = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: LONE_TS });
  assert.equal(attach.status, 429, attach.text);
  assert.ok(attach.json.wait > 0 && /Try again in \d+ seconds/.test(attach.json.error));
  assert.equal(calls().length, before);
});
