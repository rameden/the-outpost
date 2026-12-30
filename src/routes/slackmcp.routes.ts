// Slack as the page reads it (slackmcp.service.ts): whether it can be read at all, your channels,
// a channel's messages, a thread and a search, each one call to Slack's MCP server, made as you.
// Every one answers 200 with { rows, next? }, with { raw, next? } when what Slack said couldn't be
// read into rows (the page shows it as it came), or with { not, say } when Slack isn't connected
// or wants signing in to. A wait Slack asked for is a 429 with a Retry-After; anything it refused
// is a 502 in its words. A message's row has its address in Slack (permalink) once the workspace's
// is known (slackPermalink), and a list of channels says when Slack was asked for it (at).
//
// POST /api/slack/attach is a thread referenced in a message, read as the message is sent
// (slackattach.service.ts) and saved with that message's uploads, as a connector's resource is.
//
// A conversation's linked Slack threads (slackthreads.service.ts): GET /api/slack/linked lists
// them, POST /api/slack/link and /unlink change them, and GET /api/slack/new asks Slack what has
// been said in one since it was last read to the crew.
//
// POST /api/slack/post posts a reply to a linked thread as you, and POST /api/slack/draft saves
// the same text as a draft in Slack (slackpost.service.ts): only from the page's dialog, which
// shows the exact text first. Each is done once for one attempt (its x-idempotency-key).
//
// POST /api/slack is not one of these: that's the gateway's settings (connectors.routes.ts).

import type http from "node:http";
import { channelMessages, findChannels, myChannels, search, slackPermalink, slackStatus, thread, type NotNow, type Read, type SlackMessage } from "../services/integrations/slackmcp.service.js";
import { heldFrom, threadText } from "../services/integrations/slackattach.service.js";
import { attached, fresh, link, linkedIn, unlink } from "../services/integrations/slackthreads.service.js";
import { postReply, posting, saveDraft } from "../services/integrations/slackpost.service.js";
import { keyOf } from "../utils/once.js";
import { saveUpload } from "../services/run/attachments.service.js";
import { turnOf } from "../stores/threads.store.js";
import { isSlackChannel, isSlackTs } from "../shared/slacklinks.js";
import { optionalText, sent, text } from "../utils/body.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { get, post, type Route } from "./router.js";

// Ends the call to Slack when whoever asked has gone (a picker that was closed).
function untilGone(res: http.ServerResponse): AbortSignal {
  const gone = new AbortController();
  res.on("close", () => { if (!res.writableEnded) gone.abort(); });
  return gone.signal;
}
const answer = (res: http.ServerResponse, got: object) => {
  const wait = (got as NotNow).not === "yet" ? (got as NotNow).wait ?? 1 : 0;
  if (wait) res.setHeader("retry-after", String(wait));
  return send(res, wait ? 429 : 200, wait ? { error: (got as NotNow).say, wait } : got);
};
const word = (url: URL, name: string) => url.searchParams.get(name)?.trim() || undefined;
const channelOf = (url: URL, name: string, needed = true) => {
  const id = word(url, name);
  if (id === undefined && !needed) return undefined;
  if (!isSlackChannel(id)) throw refuse(400, `"${name}" isn't a Slack channel's id`);
  return id;
};
const tsOf = (ts: string | undefined) => {
  if (!isSlackTs(ts)) throw refuse(400, `"ts" isn't a Slack message's ts`);
  return ts;
};
const fails = { fails: fixableOr(502) };
// Each message with its address in Slack, when the workspace's is known. under: the thread they're in.
function addressed<R extends { channel: { id: string }; rows: SlackMessage[] }>(got: Read<R>, under?: string): object {
  if (!("rows" in got)) return got;
  return { ...got, rows: got.rows.map((m) => { const permalink = slackPermalink(got.channel.id, m.ts, under); return permalink ? { ...m, permalink } : m; }) };
}

export const slackmcpRoutes: Route[] = [
  // { state: "none" | "signin" | "error" | "connected", server?, say?, noChannels?, held?, post, draft }.
  // It asks Slack nothing. noChannels: connected, but the sign-in isn't offered the list of your
  // channels, and what to change. held (with ?project=): why nothing of Slack's goes into a message
  // filed under that project. post, draft: { ok: true }, or { ok: false, why, lacks? } when a reply can't be
  // posted (or saved as a draft) from here as things stand: the entry has no allowWrite, Slack's
  // server doesn't offer the tool to your sign-in, the tool waits to be accepted on its card, or
  // (with ?conversation=) the conversation's project posts nothing to Slack.
  get("/api/slack/status", async ({ res, url }) => {
    const held = heldFrom(word(url, "project"));
    return send(res, 200, { ...(await slackStatus()), ...(held ? { held } : {}), ...(await posting(word(url, "conversation"))) });
  }, fails),

  // The channels you're in (?prefix= for those whose name starts with it), or with ?q=, channels
  // found by name or what they're about, yours or not. ?cursor= for the next page. Yours are
  // answered from memory for five minutes (at: when Slack was asked); ?now=1 asks Slack again.
  get("/api/slack/channels", async ({ res, url }) => {
    const q = word(url, "q"), o = { cursor: word(url, "cursor"), signal: untilGone(res) };
    return answer(res, q ? await findChannels(q, o) : await myChannels({ ...o, prefix: word(url, "prefix"), now: word(url, "now") === "1" }));
  }, fails),

  // A channel's messages (?id=), newest first; ?cursor= for older ones.
  get("/api/slack/channel", async ({ res, url }) =>
    answer(res, addressed(await channelMessages(channelOf(url, "id")!, { cursor: word(url, "cursor"), signal: untilGone(res) }))), fails),

  // A thread (?channel=&ts=, the ts of the message it hangs from): that message, then its replies.
  get("/api/slack/thread", async ({ res, url }) => {
    const channel = channelOf(url, "channel")!, ts = tsOf(word(url, "ts"));
    return answer(res, addressed(await thread(channel, ts, { cursor: word(url, "cursor"), signal: untilGone(res) }), ts));
  }, fails),

  // A thread referenced in a message, read as the message is sent ({ channel, ts, permalink?,
  // project?, batch? }): its text, fenced, as a file with that message's uploads. cut: it didn't
  // all fit; left: how many replies were left out. A project that doesn't use Slack's server is a
  // 403 saying so; no server, or one that wants signing in to, a 400.
  // since (a ts): only the replies after it, under the first line of the message the thread hangs
  // from: a linked thread's new replies, brought in. Once the message that carries the file is
  // sent, the thread is linked to its conversation as read that far (slackthreads.service.ts).
  post("/api/slack/attach", { channel: text, ts: text, permalink: optionalText, project: optionalText, batch: sent, since: optionalText }, async ({ res, body }) => {
    const project = body.project || undefined, held = heldFrom(project);
    if (held) throw refuse(403, held);
    const got = await threadText({ channel: body.channel, ts: body.ts, permalink: body.permalink, project, since: body.since || undefined }, { signal: untilGone(res) });
    if ("not" in got) return answer(res, got);
    const saved = saveUpload({ name: `slack-${got.name}-${body.ts}.md`, data: Buffer.from(got.text).toString("base64"), batch: typeof body.batch === "string" ? body.batch : undefined });
    attached(saved.path, { channel: body.channel, ts: body.ts, ...(got.name !== body.channel ? { name: got.name } : {}), ...(got.permalink ? { permalink: got.permalink } : {}), ...(got.title ? { title: got.title } : {}), ...(got.readTo ? { readTo: got.readTo } : {}) });
    return send(res, 200, { ...saved, replies: got.replies, left: got.left, cut: got.cut });
  }, fails),

  // A conversation's linked threads (?conversation=): { threads: [{ channel, ts, name?, permalink?,
  // title?, readTo?, linked, gateway? }], held? }. held: why nothing of Slack's is linked, looked
  // at or brought in under its project. It asks Slack nothing.
  get("/api/slack/linked", ({ res, url }) => send(res, 200, linkedIn(word(url, "conversation") ?? "")), fails),

  // Link a thread to a conversation without reading it ({ conversation, or replyTo: a run of it;
  // channel, ts, permalink?, name?, text?: the message it hangs from, for its title }) → { threads }.
  post("/api/slack/link", { conversation: optionalText, replyTo: optionalText, channel: text, ts: text, permalink: optionalText, name: optionalText, text: optionalText }, ({ res, body }) =>
    send(res, 200, link(body.conversation || turnOf(body.replyTo)?.thread || "", body)), fails),

  // Take a link off ({ conversation, channel, ts }) → { threads }. It works whatever the project.
  post("/api/slack/unlink", { conversation: text, channel: text, ts: text }, ({ res, body }) =>
    send(res, 200, unlink(body.conversation, { channel: body.channel, ts: body.ts })), fails),

  // Post a reply to a thread linked to a conversation, as you ({ conversation, channel, ts, text })
  // → { posted: true, ts?, permalink?, unread?, again?, threads }. unread: replies somebody else
  // wrote before yours that the crew hasn't been read (the chip still counts them). Refused: a
  // project that posts nothing to Slack (403), a direct message, no text (400), a thread that
  // isn't linked (404), one that may have gone through already (409), and whatever Slack refused,
  // in its words (400). One Slack gave no answer to in time may have gone through too (504). A wait Slack asked for is a 429. Not ended when the page goes: a post
  // under way is finished and put on record either way.
  post("/api/slack/post", { conversation: text, channel: text, ts: text, text }, async ({ req, res, body }) =>
    answer(res, await postReply(body.conversation, { channel: body.channel, ts: body.ts }, body.text, { key: keyOf(req.headers["x-idempotency-key"]) })), fails),

  // The same text saved as a draft in Slack, not posted → { drafted: true, link?, again? }. Slack
  // keeps one draft for each channel: a second is refused, saying so.
  post("/api/slack/draft", { conversation: text, channel: text, ts: text, text }, async ({ req, res, body }) =>
    answer(res, await saveDraft(body.conversation, { channel: body.channel, ts: body.ts }, body.text, { key: keyOf(req.headers["x-idempotency-key"]) })), fails),

  // What has been said in a linked thread since it was last read to the crew (?conversation=
  // &channel=&ts=): { new, more?, at }, or { replies, at } for one linked only. One call to Slack,
  // answered from memory when it was asked in the last five minutes, unless ?now=1 (you asked).
  get("/api/slack/new", async ({ res, url }) =>
    answer(res, await fresh(word(url, "conversation") ?? "", { channel: channelOf(url, "channel")!, ts: tsOf(word(url, "ts")) }, { now: word(url, "now") === "1", signal: untilGone(res) })), fails),

  // Messages by their words (?q=, Slack's own modifiers allowed: from:, before:…), in one channel
  // with ?channel=.
  get("/api/slack/search", async ({ res, url }) =>
    answer(res, await search(word(url, "q") ?? "", { channel: channelOf(url, "channel", false), cursor: word(url, "cursor"), signal: untilGone(res) })), fails),
];
