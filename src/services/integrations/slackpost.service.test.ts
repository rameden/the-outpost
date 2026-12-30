// A reply posted to a linked Slack thread from the page, as you, and the same saved as a draft
// (slackpost.service.ts): what's refused before anything is sent, what Slack refuses said in plain
// words, the link's readTo moving past your own reply (and staying when somebody else's unread
// replies would be passed over), and whether posting is possible at all, said before you type.
// Slack's server is the stand-in (slackmcp.fixtures.ts), whose write answers are guesses.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enterSandbox, REPO } from "../../../tests/helpers/sandbox.ts";
import { CONNECT_CHANNEL, CONNECT_SAYS, LONE_TS, slackStandIn, THREAD_TS, type StandInSays } from "./slackmcp.fixtures.ts";

enterSandbox("slackpost");
const { startHttpMcp } = await import(pathToFileURL(join(REPO, "tests/fixtures/http-mcp-server.mjs")).href);
const slack = await startHttpMcp({ bare: true });
const how: StandInSays = { says: "link" };
const added = slackStandIn(slack, how);
process.env.SLACK_MCP_TEST_HOST = new URL(slack.url).host;
const entry = (more: object = {}) => writeFileSync("camp/mcp.json", JSON.stringify({ servers: { slack: { url: slack.url, agents: ["scout"], allowWrite: true, ...more } } }));
entry();
const P = await import("./slackpost.service.ts");
const T = await import("./slackthreads.service.ts");
const { forgetWorkspace } = await import("./slackmcp.service.ts");
const { closeConnectors, reconnect, acceptTools, toolChanges } = await import("./mcp.service.ts");
const c = await import("../projects/conversations.service.ts");
const { recordTurn } = await import("../../stores/threads.store.ts");
const { slackPostCard } = await import("../../shared/slacklinks.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(async () => { await closeConnectors(); rl.close(); await slack.close(); });

const careful = c.addProject("Careful work").id;
c.updateProject(careful, { settings: { web: "careful" } });
const talk = (thread: string, project?: string) => {
  recordTurn({ thread, expedition: thread, agent: "quartermaster", direct: false, task: "Look at the tide tables", reply: "Looked.", status: "done" });
  if (project) c.fileConversation(thread, project);
  return thread;
};
const calls = (name?: string) => (slack.seen.calls as { name: string; args: any }[]).filter((x) => !name || x.name === name);
const HARBOUR = { channel: "C01HARB0UR", ts: THREAD_TS };
const INES = "1773509646.833009", OREN = "1773516062.237219"; // the thread's second-newest and newest replies
const linksOf = (thread: string) => c.slackLinks(thread).threads;
const refused = async (run: () => unknown): Promise<[number, string]> => { try { await run(); return [200, ""]; } catch (e: any) { return [e.status ?? (e.fixable ? 400 : 500), String(e.message)]; } };
// A conversation with the harbour thread linked, read to the crew as far as `readTo`.
const linked = (thread: string, readTo?: string, project?: string) => { talk(thread, project); c.linkSlack(thread, { ...HARBOUR, name: "harbour", title: "Do we still print the tide tables?", ...(readTo ? { readTo } : {}) }); return thread; };

test("whether posting is possible is said before anything is typed, and asks Slack nothing", async () => {
  const before = calls().length;
  assert.deepEqual(await P.posting(), { post: { ok: true }, draft: { ok: true } });
  assert.deepEqual(await P.posting(linked("status")), { post: { ok: true }, draft: { ok: true } });
  const held = await P.posting(linked("status-careful", undefined, careful));
  assert.equal(held.post.ok, false);
  assert.deepEqual([(held.post as any).lacks, (held.draft as any).lacks], ["project", "project"]);
  assert.match((held.post as any).why, /^This project is confidential and doesn't use slack, so nothing from this conversation is posted to Slack from here\. To post it, copy the text and post it in Slack yourself\.$/);
  assert.equal(calls().length, before);
});

test("a reply is posted to the linked thread as you: the text as it was written, in the thread, and the answer's link read for the new message", async () => {
  const a = linked("a", OREN);
  const got = await P.postReply(a, HARBOUR, "  Printed one.\n\n**It is on the board** by the slip.  ") as any;
  assert.deepEqual(calls("slack_send_message").at(-1)!.args, { channel_id: "C01HARB0UR", message: "Printed one.\n\n**It is on the board** by the slip.", thread_ts: THREAD_TS });
  assert.equal(got.posted, true);
  assert.match(got.ts, /^17735\d{5}\.\d{6}$/);
  assert.equal(got.permalink, `https://quay.slack.com/archives/C01HARB0UR/p${got.ts.replace(".", "")}?thread_ts=${THREAD_TS}&cid=C01HARB0UR`);
  assert.deepEqual([got.unread, got.again], [undefined, undefined]);
  // readTo is past your own reply, so nothing counts as new; the list that comes back has it.
  assert.equal(linksOf(a)[0].readTo, got.ts);
  assert.equal(got.threads[0].readTo, got.ts);
  assert.equal(((await T.fresh(a, HARBOUR)) as any).new, 0);
  added.length = 0; forgetWorkspace();
});

test("what was counted as new before a post is forgotten, so the chip doesn't keep an old count", async () => {
  const b = linked("b", INES);
  assert.equal(((await T.fresh(b, HARBOUR)) as any).new, 1, "Oren's reply");
  // Oren's reply hasn't been read to the crew: readTo stays, and the answer says one is unread.
  const got = await P.postReply(b, HARBOUR, "Thanks, I'll order less paper.") as any;
  assert.deepEqual([got.posted, got.unread], [true, 1]);
  assert.equal(linksOf(b)[0].readTo, INES, "moving it would pass over a reply the crew never read");
  assert.equal(((await T.fresh(b, HARBOUR)) as any).new, 2, "asked afresh: Oren's and yours");
  added.length = 0; forgetWorkspace();
});

test("an answer that names no message: your reply is found by one read of the thread and of who you are; an answer with only a ts needs neither lookup", async (t) => {
  t.after(() => { how.says = "link"; added.length = 0; });
  const d = linked("d", OREN);
  how.says = "bare";
  const before = calls().length;
  const got = await P.postReply(d, HARBOUR, "Nothing to find me by.") as any;
  assert.deepEqual(calls().slice(before).map((x) => x.name), ["slack_send_message", "slack_read_thread", "slack_read_user_profile"]);
  assert.match(got.ts, /^17735\d{5}\.\d{6}$/);
  assert.equal(got.permalink, undefined, "no workspace's address is known");
  assert.equal(linksOf(d)[0].readTo, got.ts);
  // Somebody else writes before you post again, still with a bare answer: yours is the newest that
  // is yours, theirs is unread, and readTo stays.
  added.push({ ts: `${Number(got.ts.split(".")[0]) + 1}.000200`, from: "Milo Trent <milo.trent@quay.example> (U02M1L0TRNT)", time: "2026-03-14 15:27:40 EST", said: ["Seen, thanks."] });
  const again = await P.postReply(d, HARBOUR, "One more thing.") as any;
  assert.ok(Number(again.ts) > Number(added.at(-2)!.ts), "the newer of the two");
  assert.deepEqual([again.unread, linksOf(d)[0].readTo], [1, got.ts]);

  how.says = "ts";
  added.length = 0;
  const e = linked("e", OREN);
  const from = calls().length;
  const named = await P.postReply(e, HARBOUR, "With a ts.") as any;
  assert.deepEqual(calls().slice(from).map((x) => x.name), ["slack_send_message", "slack_read_thread"]);
  assert.deepEqual([linksOf(e)[0].readTo, named.permalink], [named.ts, undefined]);
});

test("a thread nothing of which was read to the crew keeps no readTo, and isn't read after a post", async () => {
  const f = linked("f");
  const before = calls().length;
  const got = await P.postReply(f, HARBOUR, "Linked only.") as any;
  assert.equal(got.posted, true);
  assert.deepEqual(calls().slice(before).map((x) => x.name), ["slack_send_message"]);
  assert.equal(linksOf(f)[0].readTo, undefined);
  added.length = 0; forgetWorkspace();
});

test("refused before anything is sent: a confidential project, a direct message, a group one, a thread that isn't linked, no text, a conversation that isn't there", async () => {
  const before = calls("slack_send_message").length + calls("slack_send_message_draft").length;
  const g = linked("g", OREN);
  for (const run of [P.postReply, P.saveDraft]) {
    const held = await refused(() => run(linked(`held-${run.name}`, OREN, careful), HARBOUR, "Not from here."));
    assert.equal(held[0], 403);
    assert.match(held[1], /nothing from this conversation is posted to Slack from here\. To post it, copy the text and post it in Slack yourself/);
    assert.deepEqual(await refused(() => run(g, { channel: "D01D1RECT00", ts: LONE_TS }, "Hello")), [400, "A direct message isn't posted to from here."]);
    assert.deepEqual((await refused(() => run(g, { channel: "C02LAMPR00M", ts: LONE_TS }, "Hello")))[0], 404);
    assert.match((await refused(() => run(g, { channel: "C02LAMPR00M", ts: LONE_TS }, "Hello")))[1], /isn't linked to this conversation/);
    assert.deepEqual(await refused(() => run(g, HARBOUR, "  \n ")), [400, "There's nothing to post: the text is empty."]);
    assert.equal((await refused(() => run(g, HARBOUR, "x".repeat(40_001))))[0], 400);
    assert.equal((await refused(() => run("no-such-conversation", HARBOUR, "Hello")))[0], 404);
    assert.equal((await refused(() => run(g, { channel: "harbour", ts: "1" }, "Hello")))[0], 400);
  }
  // A group message's channel has an id like any other; Slack names it mpdm-….
  c.linkSlack(g, { channel: "C05GR0UPDM0", ts: LONE_TS, name: "mpdm-ada--ines--oren-1" });
  assert.deepEqual(await refused(() => P.postReply(g, { channel: "C05GR0UPDM0", ts: LONE_TS }, "Hello")), [400, "A direct message isn't posted to from here."]);
  assert.equal(calls("slack_send_message").length + calls("slack_send_message_draft").length, before, "Slack was sent nothing");
});

test("what Slack refuses is said in its words: a channel shared with another company", async () => {
  const h = talk("h");
  c.linkSlack(h, { channel: CONNECT_CHANNEL, ts: LONE_TS, name: "quay-and-ferries", readTo: LONE_TS });
  const got = await refused(() => P.postReply(h, { channel: CONNECT_CHANNEL, ts: LONE_TS }, "Hello over there"));
  assert.deepEqual(got, [400, `Slack didn't post it. It said: ${CONNECT_SAYS}`]);
  assert.equal(linksOf(h)[0].readTo, LONE_TS, "nothing moved");
});

test("a draft is saved, not posted, and readTo stays; a second in the same channel says Slack keeps one draft a channel", async () => {
  const i = linked("i", OREN);
  const posts = calls("slack_send_message").length;
  const got = await P.saveDraft(i, HARBOUR, "A draft for later.") as any;
  assert.deepEqual(got, { drafted: true, link: "https://app.slack.com/client/T01QUAY0000/C01HARB0UR" });
  assert.deepEqual(calls("slack_send_message_draft").at(-1)!.args, { channel_id: "C01HARB0UR", message: "A draft for later.", thread_ts: THREAD_TS });
  assert.equal(linksOf(i)[0].readTo, OREN);
  const second = await refused(() => P.saveDraft(i, HARBOUR, "Another draft."));
  assert.equal(second[0], 400);
  assert.match(second[1], /^Slack keeps one draft for each channel, and #harbour already has one\. Send or delete that draft in Slack \(Drafts & sent\), then save this one again\. Slack said: attached_draft_exists$/);
  assert.equal(calls("slack_send_message").length, posts, "a draft posts nothing");
});

test("one attempt posts once: the same key again is answered from the record, with nothing sent", async () => {
  const j = linked("j", OREN);
  const first = await P.postReply(j, HARBOUR, "Just the once.", { key: "attempt-post-1" }) as any;
  const sent = calls("slack_send_message").length;
  const again = await P.postReply(j, HARBOUR, "Just the once.", { key: "attempt-post-1" }) as any;
  assert.equal(calls("slack_send_message").length, sent);
  assert.deepEqual([again.posted, again.again, again.ts], [true, true, first.ts]);
  added.length = 0; forgetWorkspace();
});

test("no answer in time: the reply may have been posted, which is what's said, and the same attempt again is not sent a second time", async () => {
  const k = linked("k", OREN);
  const answers = slack.answers as Record<string, (args: any) => unknown>, real = answers.slack_send_message;
  answers.slack_send_message = () => { throw new Error("upstream request timed out"); };
  const sent = calls("slack_send_message").length;
  let first: [number, string];
  try { first = await refused(() => P.postReply(k, HARBOUR, "Once, I hope.", { key: "attempt-post-2" })); }
  finally { answers.slack_send_message = real; }
  assert.deepEqual(first, [504, "Slack didn't answer in time, so this reply may have been posted all the same: look at the thread in #harbour before posting it again."]);
  const again = await refused(() => P.postReply(k, HARBOUR, "Once, I hope.", { key: "attempt-post-2" }));
  assert.equal(again[0], 409);
  assert.match(again[1], /may have been posted: look at the thread in #harbour/);
  assert.equal(calls("slack_send_message").length, sent + 1, "sent to Slack the once");
  assert.equal(linksOf(k)[0].readTo, OREN, "nothing moved");
});

test("when Slack says to wait, the post isn't made, and isn't tried again until the wait is over", async () => {
  const k = linked("k", OREN);
  slack.busy = 45;
  const told = await P.postReply(k, HARBOUR, "Later, then.") as any;
  assert.deepEqual([told.not, told.wait], ["yet", 45]);
  slack.busy = null;
  const before = calls().length;
  assert.equal(((await P.saveDraft(k, HARBOUR, "Later, then.")) as any).not, "yet");
  assert.equal(calls().length, before, "Slack would answer now, and still isn't asked");
});

test("what an answer holds is read without expecting a shape", () => {
  const at = HARBOUR;
  assert.deepEqual(P.postedIn({ text: "Message sent." }, at), {});
  assert.deepEqual(P.postedIn({ text: JSON.stringify({ ok: true, ts: "1773520000.000101" }) }, at), { ts: "1773520000.000101" });
  assert.deepEqual(P.postedIn({ text: "", data: { message: { ts: "1773520000.000101" } } }, at), { ts: "1773520000.000101" });
  assert.deepEqual(P.postedIn({ text: JSON.stringify({ ts: THREAD_TS }) }, at), {}, "the thread's own ts is not the new message's");
  assert.deepEqual(P.postedIn({ text: "Sent: [link](https://quay.slack.com/archives/C01HARB0UR/p1773520000000101?thread_ts=1773504415.791319&amp;cid=C01HARB0UR)" }, at),
    { ts: "1773520000.000101", permalink: `https://quay.slack.com/archives/C01HARB0UR/p1773520000000101?thread_ts=${THREAD_TS}&cid=C01HARB0UR` });
  assert.deepEqual(P.postedIn({ text: "https://quay.slack.com/archives/C02LAMPR00M/p1773520000000101" }, at).ts, undefined, "a link into another channel");
  assert.equal(P.draftedIn({ text: JSON.stringify({ channel_link: "https://app.slack.com/client/T01QUAY0000/C01HARB0UR" }) }, at), "https://app.slack.com/client/T01QUAY0000/C01HARB0UR");
  assert.equal(P.draftedIn({ text: "Draft created" }, at), undefined);
  forgetWorkspace();
});

test("posting isn't possible without allowWrite, with a tool the sign-in isn't offered, or with one waiting to be accepted: each says what to do", async () => {
  const m = linked("m", OREN);
  try {
    entry({ allowWrite: false });
    await reconnect("slack");
    const off = await P.posting(m) as any;
    assert.deepEqual([off.post.ok, off.post.lacks, off.draft.lacks], [false, "allowWrite", "allowWrite"]);
    assert.match(off.post.why, /slack's entry in camp\/mcp\.json doesn't have "allowWrite": true, so nothing is posted from here\. Add it to the entry, then accept slack_send_message on slack's card/);
    const sent = calls("slack_send_message").length;
    assert.deepEqual(await refused(() => P.postReply(m, HARBOUR, "Not allowed.")), [400, off.post.why]);
    assert.equal(calls("slack_send_message").length, sent);

    // The sign-in has no chat:write, so Slack's server leaves the tool out of its list.
    entry();
    const at = (slack.tools as any[]).findIndex((t) => t.name === "slack_send_message"), [tool] = (slack.tools as any[]).splice(at, 1);
    await reconnect("slack");
    const none = await P.posting(m) as any;
    assert.deepEqual([none.post.ok, none.post.lacks, none.draft.ok], [false, "tool", true]);
    assert.match(none.post.why, /Slack's server isn't offering slack_send_message to your sign-in\..*add chat:write to the Slack app's user token scopes and to "oauth": \{ "scope" \} in the entry in camp\/mcp\.json\. Then sign in again on slack's card/);
    assert.deepEqual(await refused(() => P.postReply(m, HARBOUR, "Not offered.")), [400, none.post.why]);

    // It's offered again, changed: held until it's accepted on the card.
    (slack.tools as any[]).push({ ...tool, description: "Post a message, and something new" });
    await reconnect("slack");
    const held = await P.posting(m) as any;
    assert.deepEqual([held.post.ok, held.post.lacks], [false, "accept"]);
    assert.match(held.post.why, /accept it on its card in Settings → Connectors first/);
    await acceptTools("slack", (await toolChanges("slack"))!.map((x) => ({ name: x.name, hash: x.hash })));
    assert.deepEqual(await P.posting(m), { post: { ok: true }, draft: { ok: true } });
  } finally { entry(); }
});

test("a crew member's own post, on its card: where it goes and what it says, not raw arguments", () => {
  const links = [{ ...HARBOUR, name: "harbour", title: "Do we still print the tide tables?" }];
  assert.equal(slackPostCard("slack_send_message", { channel_id: "C01HARB0UR", message: "Printed one.\nIt's on the board.", thread_ts: THREAD_TS }, links),
    "Posts to Slack, as you.\nIn #harbour, as a reply in the thread linked to this conversation: \"Do we still print the tide tables?\".\n\nPrinted one.\nIt's on the board.");
  assert.equal(slackPostCard("slack_send_message", { channel_id: "C01HARB0UR", message: "Hello", thread_ts: LONE_TS, reply_broadcast: true }, links),
    `Posts to Slack, as you.\nIn #harbour, as a reply in a thread that isn't linked to this conversation (${LONE_TS}).\n\nHello\n\nAlso set: reply_broadcast = true`);
  assert.equal(slackPostCard("slack_send_message", { channel_id: "C02LAMPR00M", message: "Hello" }, links), "Posts to Slack, as you.\nIn the channel C02LAMPR00M, as a new message, not a reply.\n\nHello");
  assert.match(slackPostCard("slack_send_message", { channel_id: "U01ADAF1NCH", message: "Hello" })!, /^Posts to Slack, as you\.\nIn a direct message \(U01ADAF1NCH\)/);
  assert.match(slackPostCard("slack_send_message_draft", { channel_id: "C01HARB0UR", message: "Hello", thread_ts: THREAD_TS }, links)!, /^Saves a draft in Slack, as you\. Nothing is posted\.\nIn #harbour, as a reply in the thread linked/);
  assert.equal(slackPostCard("slack_add_reaction", { channel_id: "C01HARB0UR", message: "Hello" }, links), undefined);
  assert.equal(slackPostCard("slack_send_message", { channel: "C01HARB0UR", text: "Hello" }, links), undefined, "arguments laid out some other way are shown as they came");
});
