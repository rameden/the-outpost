// Slack as the page reads it (slackmcp.service.ts): whether it can be read at all, your channels,
// a channel's messages, a thread and a search, each one call to Slack's MCP server, made as you.
// Every one answers 200 with { rows, next? }, with { raw, next? } when what Slack said couldn't be
// read into rows (the page shows it as it came), or with { not, say } when Slack isn't connected
// or wants signing in to. A wait Slack asked for is a 429 with a Retry-After; anything it refused
// is a 502 in its words.
//
// POST /api/slack is not one of these: that's the gateway's settings (connectors.routes.ts).

import type http from "node:http";
import { channelMessages, findChannels, myChannels, search, slackStatus, thread, type NotNow } from "../services/integrations/slackmcp.service.js";
import { isSlackChannel, isSlackTs } from "../shared/slacklinks.js";
import { fixableOr, refuse, send } from "../utils/http.js";
import { get, type Route } from "./router.js";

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
const fails = { fails: fixableOr(502) };

export const slackmcpRoutes: Route[] = [
  // { state: "none" | "signin" | "error" | "connected", server?, say? }. It asks Slack nothing.
  get("/api/slack/status", async ({ res }) => send(res, 200, await slackStatus()), fails),

  // The channels you're in (?prefix= for those whose name starts with it), or with ?q=, channels
  // found by name or what they're about, yours or not. ?cursor= for the next page.
  get("/api/slack/channels", async ({ res, url }) => {
    const q = word(url, "q"), o = { cursor: word(url, "cursor"), signal: untilGone(res) };
    return answer(res, q ? await findChannels(q, o) : await myChannels({ ...o, prefix: word(url, "prefix") }));
  }, fails),

  // A channel's messages (?id=), newest first; ?cursor= for older ones.
  get("/api/slack/channel", async ({ res, url }) =>
    answer(res, await channelMessages(channelOf(url, "id")!, { cursor: word(url, "cursor"), signal: untilGone(res) })), fails),

  // A thread (?channel=&ts=, the ts of the message it hangs from): that message, then its replies.
  get("/api/slack/thread", async ({ res, url }) => {
    const channel = channelOf(url, "channel")!, ts = word(url, "ts");
    if (!isSlackTs(ts)) throw refuse(400, `"ts" isn't a Slack message's ts`);
    return answer(res, await thread(channel, ts, { cursor: word(url, "cursor"), signal: untilGone(res) }));
  }, fails),

  // Messages by their words (?q=, Slack's own modifiers allowed: from:, before:…), in one channel
  // with ?channel=.
  get("/api/slack/search", async ({ res, url }) =>
    answer(res, await search(word(url, "q") ?? "", { channel: channelOf(url, "channel", false), cursor: word(url, "cursor"), signal: untilGone(res) })), fails),
];
