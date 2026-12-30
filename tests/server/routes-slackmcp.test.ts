// Slack through the server, as the page asks for it (src/routes/slackmcp.routes.ts): whether it
// can be read, your channels, a channel, a thread and a search, and a reply posted to a linked
// thread or saved as a draft, once for one press. Slack's MCP server is a stand-in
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
import { LONE_TS, LONG_TS, slackStandIn, THREAD_TS, UNKNOWN_LAYOUT } from "../../src/services/integrations/slackmcp.fixtures.ts";

const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const slack = await startHttpMcp({ bare: true });
const later = slackStandIn(slack); // replies written in the harbour thread since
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
  const status = (await s.get("/api/slack/status")).json;
  assert.deepEqual([status.state, status.server], ["connected", "slack"]);
  // This outpost's entry has no allowWrite: the status says a reply can't be posted from here, and what to change.
  assert.deepEqual([status.post.ok, status.post.lacks, status.draft.lacks], [false, "allowWrite", "allowWrite"]);
  assert.match(status.post.why, /doesn't have "allowWrite": true, so nothing is posted from here/);
  const mine = await s.get("/api/slack/channels");
  assert.equal(mine.status, 200, mine.text);
  assert.deepEqual(mine.json.rows.map((c: any) => [c.id, c.name, c.kind, c.archived]), [["C01HARB0UR", "harbour", "public", false], ["C02LAMPR00M", "lamp-room", "private", false], ["C03OLDP1ER", "old-pier", "public", true]]);
  assert.equal(mine.json.next, "aWQ6MTIzNDU2Nzg5MDEy");
  assert.deepEqual((await s.get("/api/slack/channels?prefix=zz-nothing")).json.rows, []);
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

test("for the Slack view: your channels say when Slack was asked and are asked again on Refresh, lists page to their end, and an empty channel is no rows", async () => {
  const before = calls().length;
  const first = (await s.get("/api/slack/channels")).json; // (asked in the test above: from memory)
  assert.ok(typeof first.at === "number" && Date.now() - first.at < 60_000, JSON.stringify(first.at));
  assert.equal(calls().length, before, "within five minutes the list is answered from memory");
  const again = (await s.get("/api/slack/channels?now=1")).json;
  assert.deepEqual([calls().length, again.at >= first.at, again.rows.length], [before + 1, true, 3], "a Refresh asks Slack again");
  const more = (await s.get(`/api/slack/channels?cursor=${first.next}`)).json;
  assert.deepEqual([more.rows.map((c: any) => [c.name, c.kind]), more.next], [[["ferry-office", "public"], ["quiet-cove", "private"], ["slipway", "public"]], undefined]);
  // The harbour's older page, by the cursor its newest page gave; then there's no more.
  const newest = (await s.get("/api/slack/channel?id=C01HARB0UR")).json;
  const older = (await s.get(`/api/slack/channel?id=C01HARB0UR&cursor=${newest.next}`)).json;
  assert.deepEqual([older.channel.name, older.rows.map((m: any) => m.user.name), older.next], ["harbour", ["Oren Oaks", "Ada Finch", "Milo Trent"], undefined]);
  assert.ok(older.rows[0].ts < newest.rows.at(-1).ts, "older than everything on the page before");
  assert.deepEqual((await s.get("/api/slack/channel?id=C0AQU1ETC0V")).json, { channel: { id: "C0AQU1ETC0V", name: "quiet-cove" }, rows: [] });
  const ferry = (await s.get("/api/slack/channel?id=C06FERRY0FF")).json;
  assert.deepEqual([ferry.channel.name, ferry.rows.length, ferry.rows[0].replies], ["ferry-office", 3, undefined]);
  // One of its messages read as a thread: the message, and no replies.
  const lone = (await s.get(`/api/slack/thread?channel=C06FERRY0FF&ts=${ferry.rows[0].ts}`)).json;
  assert.deepEqual([lone.rows.length, lone.replies, lone.rows[0].text], [1, 0, ferry.rows[0].text]);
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

test("once the workspace's address is known (a search's answer had it), a channel's and a thread's rows each carry theirs", async () => {
  const page = (await s.get("/api/slack/channel?id=C01HARB0UR")).json;
  assert.equal(page.rows[0].permalink, `https://quay.slack.com/archives/C01HARB0UR/p${THREAD_TS.replace(".", "")}`);
  const thread = (await s.get(`/api/slack/thread?channel=C01HARB0UR&ts=${THREAD_TS}`)).json;
  assert.equal(thread.rows[0].permalink, page.rows[0].permalink, "the message the thread hangs from");
  assert.equal(thread.rows[1].permalink, `https://quay.slack.com/archives/C01HARB0UR/p${thread.rows[1].ts.replace(".", "")}?thread_ts=${THREAD_TS}&cid=C01HARB0UR`, "a reply's names its thread");
});

test("a sign-in that isn't offered the list of your channels: the status says which access it lacks and where to add it, and the rest still reads", async () => {
  const fewer = await startHttpMcp({ bare: true });
  slackStandIn(fewer);
  fewer.tools.splice(fewer.tools.findIndex((t: any) => t.name === "slack_list_user_channels"), 1);
  const dir = enterSandbox("routes-slackmcp-fewer");
  writeFileSync(join(dir, "camp/mcp.json"), JSON.stringify({ servers: { slack: { url: fewer.url, agents: [] } } }));
  const f = await startRouteServer(dir, { SLACK_MCP_TEST_HOST: new URL(fewer.url).host });
  try {
    const status = (await f.get("/api/slack/status")).json;
    assert.equal(status.state, "connected");
    assert.match(status.noChannels, /doesn't offer this sign-in the list of your channels \(slack_list_user_channels\)\. It needs channels:read, groups:read, im:read and mpim:read: .*User Token Scopes.*camp\/mcp\.json.*sign in again on its card in Settings → Connectors\./);
    const list = await f.get("/api/slack/channels");
    assert.equal(list.status, 400, list.text); // (something to fix, not Slack's refusal)
    assert.match(list.json.error, /has no tool named slack_list_user_channels/);
    assert.equal((await f.get("/api/slack/channel?id=C01HARB0UR")).json.rows.length, 3);
    assert.equal((await f.get("/api/slack/search?q=lamp")).json.rows.length, 2);
  } finally { fewer.close(); }
  assert.equal((await s.get("/api/slack/status")).json.noChannels, undefined, "a sign-in that has it says nothing of it");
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
  assert.match(readFileSync(join(camp, long.json.path), "utf8"), /\(Left out: \d+ replies of the thread's 140, from before those above\. slack's slack_read_thread tool reads the rest: \{channel_id: "C01HARB0UR", message_ts: "1773400000\.000100"\}\.\)\n$/);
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

// A message sent the way the page sends one: the thread attached first, then the send that carries its file.
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const linked = async (conversation: string) => {
  for (let i = 0; i < 100; i++) { const r = await s.get(`/api/slack/linked?conversation=${conversation}`); if (r.status !== 404) return r; await sleep(50); } // (its first run is on record a moment after the send)
  throw new Error(`${conversation} never showed up`);
};
const OREN = "1773516062.237219"; // the harbour thread's newest reply
const inHistory = async (conversation: string) => (await s.get("/api/state")).json.history.conversations.find((c: any) => c.id === conversation);

test("a message sent with a thread links it to the conversation the send made; what's new is asked once in five minutes; its new replies are brought in and readTo moves on", async () => {
  const file = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: THREAD_TS });
  assert.equal(file.status, 200, file.text);
  const sent = await s.post("/api/send", { text: "@quartermaster what did they decide about the tide tables?", attachments: [{ kind: "file", name: file.json.name, path: file.json.path }] });
  assert.equal(sent.status, 200, sent.text);
  const conversation = sent.json.thread;
  const got = await linked(conversation);
  assert.deepEqual(got.json.threads.map((l: any) => [l.channel, l.ts, l.name, l.readTo, l.title, l.permalink]),
    [["C01HARB0UR", THREAD_TS, "harbour", OREN, "Do we still print the tide tables for the ferry office? Asking before I order p…", "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319"]], "(its address from the workspace an earlier link taught)");
  assert.deepEqual((await inHistory(conversation)).slack.map((l: any) => l.readTo), [OREN]);
  // Nothing new yet: one call, then answered from memory.
  const before = calls().length;
  const at = `conversation=${conversation}&channel=C01HARB0UR&ts=${THREAD_TS}`;
  const none = await s.get(`/api/slack/new?${at}`);
  assert.deepEqual([none.status, none.json.new, slack.seen.calls.at(-1).args.oldest], [200, 0, OREN]);
  later.push({ ts: "1773520000.000100", from: "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)", time: "2026-03-14 15:26:40 EST", said: ["Printed one. It is on the board by the slip."] });
  assert.equal((await s.get(`/api/slack/new?${at}`)).json.new, 0);
  assert.equal(calls().length, before + 1);
  assert.equal((await s.get(`/api/slack/new?${at}&now=1`)).json.new, 1);
  // Brought in: only what came after, and the send moves readTo on.
  const since = await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: THREAD_TS, since: OREN });
  assert.deepEqual([since.status, since.json.replies, since.json.cut], [200, 1, false]);
  const text = readFileSync(join(camp, since.json.path), "utf8");
  assert.match(text, /^1 reply since Mar 14, 2026, [^\n]* in a Slack thread in #harbour, read when the message was sent\./);
  assert.ok(text.includes("Printed one.") && !text.includes("It comes up a lot."), text);
  for (let i = 0; i < 200 && (await s.get("/api/state")).json.running?.length; i++) await sleep(50); // (a reply goes once its run has ended)
  const run = (await inHistory(conversation)).expeditions.at(-1);
  const reply = await s.post("/api/send", { text: "and now?", replyTo: run, attachments: [{ kind: "file", name: since.json.name, path: since.json.path }] });
  assert.equal(reply.status, 200, reply.text);
  assert.deepEqual([reply.json.thread, (await linked(conversation)).json.threads.map((l: any) => l.readTo)], [conversation, ["1773520000.000100"]]);
  assert.equal((await s.get(`/api/slack/new?${at}`)).json.new, 0, "asked afresh, from where it has now been read to");
  // Link from the panel, by a run of the conversation; then unlink.
  const more = await s.post("/api/slack/link", { replyTo: run, channel: "C02LAMPR00M", ts: LONE_TS, name: "lamp-room", text: "The rota is up" });
  assert.deepEqual([more.status, more.json.threads.map((l: any) => [l.name, l.title, l.readTo])], [200, [["harbour", "Do we still print the tide tables for the ferry office? Asking before I order p…", "1773520000.000100"], ["lamp-room", "The rota is up", undefined]]]);
  const fewer = await s.post("/api/slack/unlink", { conversation, channel: "C01HARB0UR", ts: THREAD_TS });
  assert.deepEqual(fewer.json.threads.map((l: any) => l.name), ["lamp-room"]);
  later.length = 0;
});

test("a conversation not started yet: a thread sent to be linked alone is linked by its first message", async () => {
  const sent = await s.post("/api/send", { text: "@quartermaster keep an eye on the rota thread", slack: [{ channel: "C02LAMPR00M", ts: LONE_TS, name: "lamp-room", text: "The rota is up" }] });
  assert.equal(sent.status, 200, sent.text);
  assert.deepEqual((await linked(sent.json.thread)).json.threads.map((l: any) => [l.channel, l.title, l.readTo]), [["C02LAMPR00M", "The rota is up", undefined]]);
});

test("the linked-thread routes are behind the key, refuse what isn't a thread or a conversation, and none of that asks Slack", async () => {
  const before = calls().length;
  for (const path of ["/api/slack/linked?conversation=x", `/api/slack/new?conversation=x&channel=C01HARB0UR&ts=${THREAD_TS}`]) assert.deepEqual([(await s.get(path, null)).status, (await s.get(path, null)).json], [401, GATE], path);
  for (const path of ["/api/slack/link", "/api/slack/unlink"]) assert.equal((await s.post(path, { conversation: "x", channel: "C01HARB0UR", ts: THREAD_TS }, null)).status, 401, path);
  assert.equal((await s.get("/api/slack/linked?conversation=no-such-one")).status, 404);
  assert.equal((await s.get(`/api/slack/new?conversation=no-such-one&channel=C01HARB0UR&ts=${THREAD_TS}`)).status, 404);
  assert.equal((await s.get("/api/slack/new?conversation=x&channel=general&ts=1")).status, 400);
  assert.equal((await s.post("/api/slack/link", { conversation: "no-such-one", channel: "C01HARB0UR", ts: THREAD_TS })).status, 404);
  assert.equal((await s.post("/api/slack/attach", { channel: "C01HARB0UR", ts: THREAD_TS, since: "yesterday" })).status, 400);
  assert.equal(calls().length, before);
});

// ---------- Posting ----------
// An outpost whose entry lets changes through. A conversation there with the harbour thread linked,
// read to the crew as far as its newest reply.
const writing = enterSandbox("routes-slackmcp-writes");
writeFileSync(join(writing, "camp/mcp.json"), JSON.stringify({ servers: { slack: { url: slack.url, agents: [], allowWrite: true } } }));
const w = await startRouteServer(writing, { SLACK_MCP_TEST_HOST: new URL(slack.url).host });
const posts = () => (slack.seen.calls as { name: string; args: any }[]).filter((c) => c.name === "slack_send_message");
const withThread = async () => {
  const file = await w.post("/api/slack/attach", { channel: "C01HARB0UR", ts: THREAD_TS });
  assert.equal(file.status, 200, file.text);
  const sent = await w.post("/api/send", { text: "@quartermaster what did they decide about the tide tables?", attachments: [{ kind: "file", name: file.json.name, path: file.json.path }] });
  assert.equal(sent.status, 200, sent.text);
  for (let i = 0; i < 100; i++) { if ((await w.get(`/api/slack/linked?conversation=${sent.json.thread}`)).status !== 404) break; await sleep(50); }
  return sent.json.thread as string;
};

test("the status says a reply can be posted where the entry allows it, and that it can't with no Slack server", async () => {
  assert.deepEqual((await w.get("/api/slack/status")).json, { state: "connected", server: "slack", post: { ok: true }, draft: { ok: true } });
  const without = (await none.get("/api/slack/status")).json;
  assert.deepEqual([without.state, without.post.ok, without.post.lacks], ["none", false, "server"]);
});

test("a reply posted twice with one key (a double click) is one message in Slack; readTo moves past it and nothing counts as new", async () => {
  const conversation = await withThread();
  const before = posts().length;
  const body = JSON.stringify({ conversation, channel: "C01HARB0UR", ts: THREAD_TS, text: "Printed one. It's on the board by the slip." });
  const press = () => w.send("POST", "/api/slack/post", { body, headers: { "x-idempotency-key": "press-post-0001" } });
  const [one, two] = await Promise.all([press(), press()]);
  assert.deepEqual([one.status, two.status], [200, 200], one.text + two.text);
  assert.equal(posts().length, before + 1, "one message");
  assert.deepEqual(posts().at(-1)!.args, { channel_id: "C01HARB0UR", message: "Printed one. It's on the board by the slip.", thread_ts: THREAD_TS });
  assert.deepEqual(two.json, one.json);
  assert.equal(one.json.posted, true);
  assert.match(one.json.permalink, new RegExp(`^https://quay\\.slack\\.com/archives/C01HARB0UR/p\\d{16}\\?thread_ts=${THREAD_TS.replace(".", "\\.")}&cid=C01HARB0UR$`));
  assert.deepEqual(one.json.threads.map((l: any) => l.readTo), [one.json.ts]);
  assert.equal((await w.get(`/api/slack/new?conversation=${conversation}&channel=C01HARB0UR&ts=${THREAD_TS}`)).json.new, 0);
  // Pressed again later (a new key): that's a second reply, as asked.
  assert.equal((await w.send("POST", "/api/slack/post", { body, headers: { "x-idempotency-key": "press-post-0002" } })).status, 200);
  assert.equal(posts().length, before + 2);
  later.length = 0;
});

test("a draft is saved once for one key and a second draft in the channel is refused in plain words; what can't be posted is refused before Slack is asked", async () => {
  const conversation = await withThread();
  const at = { conversation, channel: "C01HARB0UR", ts: THREAD_TS };
  const body = JSON.stringify({ ...at, text: "A draft for later." });
  const press = () => w.send("POST", "/api/slack/draft", { body, headers: { "x-idempotency-key": "press-draft-0001" } });
  const [one, two] = await Promise.all([press(), press()]);
  assert.deepEqual([one.status, one.json, two.json], [200, { drafted: true, link: "https://app.slack.com/client/T01QUAY0000/C01HARB0UR" }, { drafted: true, link: "https://app.slack.com/client/T01QUAY0000/C01HARB0UR" }], one.text);
  const second = await w.post("/api/slack/draft", { ...at, text: "Another." });
  assert.equal(second.status, 400, second.text);
  assert.match(second.json.error, /^Slack keeps one draft for each channel, and #harbour already has one\./);

  const before = slack.seen.calls.length;
  for (const path of ["/api/slack/post", "/api/slack/draft"]) {
    assert.deepEqual([(await w.post(path, { ...at, text: "x" }, null)).status, (await w.post(path, { ...at, text: "x" }, null)).json], [401, GATE], path);
    assert.equal((await w.post(path, { ...at, text: "   " })).status, 400, path);
    assert.equal((await w.post(path, { ...at, channel: "D01D1RECT00", text: "x" })).status, 400, path);
    assert.equal((await w.post(path, { ...at, channel: "C02LAMPR00M", ts: LONE_TS, text: "x" })).status, 404, path);
    assert.equal((await w.post(path, { ...at, conversation: "no-such-one", text: "x" })).status, 404, path);
  }
  assert.equal(slack.seen.calls.length, before, "Slack was asked nothing");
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
