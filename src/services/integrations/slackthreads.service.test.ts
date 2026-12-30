// A conversation's linked Slack threads: linked by the send that carries one, by the panel's Link,
// and for a conversation that began in Slack from the gateway's record; what's new in one, asked
// at most once in five minutes; its new replies brought in; and none of it for a confidential
// project that doesn't use Slack's server. Slack's server is the stand-in (slackmcp.fixtures.ts).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import { LONE_TS, slackStandIn, THREAD_TS } from "./slackmcp.fixtures.ts";

enterSandbox("slackthreads");
const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const slack = await startHttpMcp({ bare: true });
const added = slackStandIn(slack);
process.env.SLACK_MCP_TEST_HOST = new URL(slack.url).host;
writeFileSync("camp/mcp.json", JSON.stringify({ servers: { slack: { url: slack.url, agents: ["scout"] } } }));
const { threadText } = await import("./slackattach.service.ts");
const T = await import("./slackthreads.service.ts");
const { forgetWorkspace } = await import("./slackmcp.service.ts");
const { closeConnectors } = await import("./mcp.service.ts");
const c = await import("../projects/conversations.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { GATEWAY_PATH } = await import("./gateway.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { await closeConnectors(); rl.close(); await slack.close(); });

const careful = c.addProject("Careful work").id;
c.updateProject(careful, { settings: { web: "careful" } });
const talk = (thread: string, project?: string) => {
  recordTurn({ thread, expedition: thread, agent: "quartermaster", direct: false, task: "Look at the tide tables", reply: "Looked.", status: "done" });
  if (project) c.fileConversation(thread, project);
  return thread;
};
const calls = () => (slack.seen.calls as { name: string; args: any }[]);
const fenced = (text: string) => {
  const tag = text.match(/<(connector-[0-9a-f]{16})>/)?.[1];
  assert.ok(tag, text.slice(0, 300));
  return text.slice(text.indexOf(`<${tag}>\n`) + tag!.length + 3, text.indexOf(`\n</${tag}>`));
};
const HARBOUR = { channel: "C01HARB0UR", ts: THREAD_TS };
const INES = "1773509646.833009", OREN = "1773516062.237219"; // the thread's second-newest and newest replies
const TITLE = "Do we still print the tide tables for the ferry office? Asking before I order p…"; // (cut at 80 characters)
const linksOf = (thread: string) => c.slackLinks(thread).threads;
const status = async (run: () => unknown) => { try { await run(); return 200; } catch (e: any) { return e.status ?? (e.fixable ? 400 : 500); } };

test("a sent message that carries a thread links it to its conversation, read as far as its newest reply; one never sent links nothing", async () => {
  const a = talk("a");
  const got = await threadText(HARBOUR);
  assert.ok(!("not" in got));
  assert.deepEqual([got.readTo, got.title, got.permalink], [OREN, TITLE, undefined]);
  T.attached("camp/uploads/b1/slack-harbour.md", { ...HARBOUR, name: got.name, title: got.title, readTo: got.readTo });
  T.attached("camp/uploads/b2/slack-other.md", { channel: "C02LAMPR00M", ts: LONE_TS, readTo: LONE_TS });
  assert.deepEqual(linksOf(a), [], "attached, and not sent yet");
  T.linkSent(a, [{ kind: "file", name: "notes.txt", path: "camp/uploads/b1/notes.txt" }, { kind: "file", name: "slack-harbour.md", path: "camp/uploads/b1/slack-harbour.md" }]);
  const [one, ...rest] = linksOf(a);
  assert.deepEqual(rest, []);
  assert.deepEqual({ ...one, linked: "" }, { ...HARBOUR, name: "harbour", title: got.title, readTo: OREN, linked: "" });
  assert.ok(!Number.isNaN(Date.parse(one.linked)));
  assert.deepEqual(c.history().conversations.find((x) => x.id === a)?.slack, [one], "the page has it with the conversation");
  // The same file sent again (a retry) links nothing more, and a second conversation isn't given it.
  T.linkSent(talk("a2"), [{ kind: "file", name: "slack-harbour.md", path: "camp/uploads/b1/slack-harbour.md" }]);
  assert.deepEqual(linksOf("a2"), []);
});

test("sent to be linked alone: in the list with no readTo, once; a direct message's and what isn't a thread are left out", () => {
  const b = talk("b");
  T.linkSent(b, [], [{ ...HARBOUR, name: "#harbour", text: "Do we still print the *tide tables*?\nSecond line", permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319?x=1" },
    { ...HARBOUR }, { channel: "D01D1RECT00", ts: LONE_TS }, { channel: "general", ts: "1" }, "nonsense"]);
  const got = linksOf(b);
  assert.equal(got.length, 1);
  assert.deepEqual({ ...got[0], linked: "" }, { ...HARBOUR, name: "harbour", permalink: "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319", title: "Do we still print the *tide tables*?", linked: "" });
});

test("Link from the panel: needs a conversation and a channel's thread; linking twice keeps one; unlink takes it off", async () => {
  const d = talk("d");
  assert.equal(await status(() => T.link("no-such-conversation", HARBOUR)), 404);
  assert.equal(await status(() => T.link(d, { channel: "D01D1RECT00", ts: LONE_TS })), 400);
  assert.equal(await status(() => T.link(d, { channel: "C01HARB0UR", ts: "yesterday" })), 400);
  const before = calls().length;
  assert.deepEqual(T.link(d, { ...HARBOUR, name: "harbour", text: "Do we still print the tide tables?" }).threads.map((l) => [l.channel, l.ts, l.title, l.readTo]), [["C01HARB0UR", THREAD_TS, "Do we still print the tide tables?", undefined]]);
  assert.equal(T.link(d, HARBOUR).threads.length, 1);
  assert.equal(T.link(d, { channel: "C02LAMPR00M", ts: LONE_TS }).threads.length, 2);
  assert.equal(calls().length, before, "linking asks Slack nothing");
  assert.deepEqual(T.unlink(d, HARBOUR).threads.map((l) => l.channel), ["C02LAMPR00M"]);
  assert.deepEqual(T.unlink(d, HARBOUR).threads.map((l) => l.channel), ["C02LAMPR00M"], "one that isn't linked: nothing changes");
});

test("what's new: counted from readTo with one read, answered from memory for five minutes unless you ask, and again once readTo moves", async () => {
  const e = talk("e");
  T.attached("camp/uploads/e1/slack.md", { ...HARBOUR, readTo: INES });
  T.linkSent(e, [{ kind: "file", name: "slack.md", path: "camp/uploads/e1/slack.md" }]);
  const before = calls().length;
  const first = await T.fresh(e, HARBOUR);
  assert.deepEqual([(first as any).new, (first as any).more], [1, undefined]);
  assert.deepEqual([calls().length - before, calls().at(-1)!.args.oldest, calls().at(-1)!.args.message_ts], [1, INES, THREAD_TS]);
  assert.deepEqual(linksOf(e).map((l) => [l.name, l.title]), [["harbour", TITLE]], "what the read said of the thread is filled in");
  // Somebody writes in the thread: the next look within five minutes doesn't see it, your own ask does.
  added.push({ ts: "1773520000.000100", from: "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)", time: "2026-03-14 15:26:40 EST", said: ["Printed one. It is on the board by the slip."] });
  assert.equal(((await T.fresh(e, HARBOUR)) as any).new, 1);
  assert.equal(calls().length - before, 1, "not asked again");
  assert.equal(((await T.fresh(e, HARBOUR, { now: true })) as any).new, 2);
  assert.equal(calls().length - before, 2);
  // Bring in new replies: the first line of what they answer, then only what came after readTo.
  const since = await threadText({ ...HARBOUR, since: INES });
  assert.ok(!("not" in since));
  assert.match(since.text, /^2 replies since Mar 14, 2026, \d+:34 [AP]M \S+ in a Slack thread in #harbour, read when the message was sent\.\n\n/);
  const inside = fenced(since.text).split("\n\n");
  assert.match(inside[0], /^The thread hangs from this message \(its first line only\):\nAda Finch, [^\n]*:\nDo we still print the tide tables/);
  assert.deepEqual(inside.slice(1).map((m) => m.split("\n")[1]), ["It comes up a lot. Nothing formal yet: one page on the notice board would do.", "Printed one. It is on the board by the slip."]);
  assert.ok(!since.text.includes("The office stopped asking"), "nothing from before readTo");
  assert.deepEqual([since.replies, since.left, since.cut, since.readTo], [2, 0, false, "1773520000.000100"]);
  // Sent: readTo moves on, and what's new is asked afresh (nothing, now).
  T.attached("camp/uploads/e2/slack.md", { ...HARBOUR, readTo: since.readTo });
  T.linkSent(e, [{ kind: "file", name: "slack.md", path: "camp/uploads/e2/slack.md" }]);
  assert.equal(linksOf(e)[0].readTo, "1773520000.000100");
  assert.equal(((await T.fresh(e, HARBOUR)) as any).new, 0);
  assert.equal(calls().length - before, 4);
  // readTo never moves back.
  T.attached("camp/uploads/e3/slack.md", { ...HARBOUR, readTo: INES });
  T.linkSent(e, [{ kind: "file", name: "slack.md", path: "camp/uploads/e3/slack.md" }]);
  assert.equal(linksOf(e)[0].readTo, "1773520000.000100");
  // With nothing after it, the text says so and readTo stays.
  const none = await threadText({ ...HARBOUR, since: "1773520000.000100" });
  assert.ok(!("not" in none));
  assert.match(none.text, /^No replies since [^\n]* in a Slack thread in #harbour/);
  assert.deepEqual([none.replies, none.readTo], [0, "1773520000.000100"]);
  assert.equal(await status(() => threadText({ ...HARBOUR, since: "yesterday" })), 400);
  added.length = 0;
});

test("a thread linked only is asked for whole: how many replies it has, and its title filled in; one that isn't linked is a 404", async () => {
  const f = talk("f");
  T.link(f, HARBOUR);
  const got = await T.fresh(f, HARBOUR);
  assert.deepEqual([(got as any).replies, (got as any).new, calls().at(-1)!.args.oldest], [4, undefined, undefined]);
  assert.equal(linksOf(f)[0].title, TITLE);
  assert.equal(await status(() => T.fresh(f, { channel: "C02LAMPR00M", ts: LONE_TS })), 404);
});

test("when Slack says to wait, the look hands the wait back, and what was known is still what's kept", async () => {
  const g = talk("g");
  T.attached("camp/uploads/g1/slack.md", { ...HARBOUR, readTo: INES });
  T.linkSent(g, [{ kind: "file", name: "slack.md", path: "camp/uploads/g1/slack.md" }]);
  slack.busy = 1;
  const told = await T.fresh(g, HARBOUR);
  assert.deepEqual([(told as any).not, (told as any).wait], ["yet", 1]);
  slack.busy = null;
  await new Promise((ok) => setTimeout(ok, 1100));
  assert.equal(((await T.fresh(g, HARBOUR)) as any).new, 1);
});

test("a thread's address: none until the workspace's is learned from a link Slack then read, and written for the others from then on", async () => {
  forgetWorkspace();
  const h = talk("h");
  T.link(h, HARBOUR);
  assert.equal(T.linkedIn(h).threads[0].permalink, undefined);
  // A link to another thread says nothing; this message's own link does.
  await threadText({ channel: "C01HARB0UR", ts: LONE_TS, permalink: `https://elsewhere.slack.com/archives/C09OTHER00/p${LONE_TS.replace(".", "")}` });
  assert.equal(T.linkedIn(h).threads[0].permalink, undefined);
  const lone = await threadText({ channel: "C01HARB0UR", ts: LONE_TS, permalink: `https://quay.slack.com/archives/C01HARB0UR/p${LONE_TS.replace(".", "")}?utm=x` });
  assert.ok(!("not" in lone));
  assert.equal(lone.permalink, `https://quay.slack.com/archives/C01HARB0UR/p${LONE_TS.replace(".", "")}`);
  assert.equal(T.linkedIn(h).threads[0].permalink, "https://quay.slack.com/archives/C01HARB0UR/p1773504415791319");
  assert.equal(linksOf(h)[0].permalink, undefined, "worked out when asked, not written to the record");
});

test("a conversation that began in Slack has its own thread linked from the gateway's record, once; a direct message with the app has none", async () => {
  const inChannel = talk("gw-channel"), direct = talk("gw-direct"), page = talk("gw-page");
  writeFileSync(GATEWAY_PATH, JSON.stringify({ [`slack:C01HARB0UR:${LONE_TS}`]: "someone-else", [`slack:C01HARB0UR:${THREAD_TS}`]: inChannel, "slack:D01D1RECT00:1773000000.000100": direct, [`discord:C01HARB0UR:${LONE_TS}`]: inChannel }));
  c.markConversationVia(inChannel, "slack");
  c.markConversationVia(direct, "slack");
  const before = calls().length;
  const got = T.linkedIn(inChannel).threads;
  assert.deepEqual(got.map((l) => [l.channel, l.ts, l.gateway, l.readTo, l.title]), [["C01HARB0UR", THREAD_TS, true, undefined, undefined]]);
  assert.deepEqual(T.linkedIn(direct).threads, []);
  assert.deepEqual(T.linkedIn(page).threads, [], "one that began in the page is looked up nowhere");
  assert.equal(calls().length, before, "the listing asks Slack nothing");
  // The first look fills in its channel and title.
  await T.fresh(inChannel, HARBOUR);
  assert.deepEqual(linksOf(inChannel).map((l) => [l.name, l.gateway, !!l.title]), [["harbour", true, true]]);
  // Unlinked, it stays unlinked: it's looked up once.
  T.unlink(inChannel, HARBOUR);
  assert.deepEqual(T.linkedIn(inChannel).threads, []);
});

test("the gateway's thread, where Slack's server can't read it as you: the look says so in plain words", async () => {
  const bot = talk("gw-bot");
  writeFileSync(GATEWAY_PATH, JSON.stringify({ [`slack:C08B0TS0NLY:${THREAD_TS}`]: bot }));
  c.markConversationVia(bot, "slack");
  assert.equal(T.linkedIn(bot).threads.length, 1);
  await assert.rejects(T.fresh(bot, { channel: "C08B0TS0NLY", ts: THREAD_TS }), /the thread the conversation began in, as the outpost's Slack app sees it\. Slack's server, signed in as you, couldn't read it: .*channel_not_found/);
});

test("a conversation in a confidential project that doesn't use Slack's server links nothing, looks at nothing and says why; unlinking still works", async () => {
  const k = talk("k");
  T.link(k, HARBOUR);
  c.moveConversation(k, careful);
  const before = calls().length;
  const listed = T.linkedIn(k);
  assert.match(listed.held ?? "", /confidential and doesn't use slack/);
  assert.equal(listed.threads.length, 1, "what was linked before is still listed, to be unlinked");
  await assert.rejects(async () => T.link(k, { channel: "C02LAMPR00M", ts: LONE_TS }), (e: any) => e.status === 403 && /nothing from Slack is linked to a conversation here/.test(e.message));
  await assert.rejects(T.fresh(k, HARBOUR), (e: any) => e.status === 403 && /nothing from Slack is read for a conversation here/.test(e.message));
  T.attached("camp/uploads/k1/slack.md", { channel: "C02LAMPR00M", ts: LONE_TS, readTo: LONE_TS });
  T.linkSent(k, [{ kind: "file", name: "slack.md", path: "camp/uploads/k1/slack.md" }], [{ channel: "C02LAMPR00M", ts: LONE_TS }]);
  assert.equal(linksOf(k).length, 1);
  // A conversation that began in Slack, filed there: its thread isn't looked up.
  const gw = talk("k-gw", careful);
  writeFileSync(GATEWAY_PATH, JSON.stringify({ [`slack:C01HARB0UR:${THREAD_TS}`]: gw }));
  c.markConversationVia(gw, "slack");
  assert.deepEqual(T.linkedIn(gw).threads, []);
  assert.equal(calls().length, before, "Slack wasn't asked");
  assert.deepEqual(T.unlink(k, HARBOUR).threads, []);
});
