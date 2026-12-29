// Slack's links: which message, thread or channel a link points at.
//
//   https://<workspace>.slack.com/archives/C…/p1712345678901234
//   https://<workspace>.slack.com/archives/C…/p1712345678901234?thread_ts=1712345678.901234&cid=C…
//   https://<workspace>.slack.com/archives/C…
//   https://app.slack.com/client/T…/C…
//   https://app.slack.com/client/T…/C…/thread/C…-1712345678.901234
//
// A message's link names it by `p` and its ts without the dot: ten digits of seconds, then six. A
// reply's link adds `thread_ts`, the ts of the message the thread hangs from. Anything else on
// slack.com (a file, a canvas, a person, the app's other pages) isn't one of these and is left alone.
//
// Pure, and in shared/ because the message box reads a pasted link with it too. slackLines is what
// a request says of a link that was only typed (buildRequest in attachments.service.ts).

// ts: the message. threadTs: the thread it's in (its own ts when it's the one the thread hangs from).
export type SlackLink = { url: string; host: string; channel: string; ts?: string; threadTs?: string };

const CHANNEL = /^[CGD][A-Z0-9]{4,20}$/;
const TEAM = /^[TE][A-Z0-9]{4,20}$/;
const TS = /^\d{10}\.\d{6}$/;
// A workspace's own address, an Enterprise Grid one's included. (app.slack.com is read apart.)
const WORKSPACE = /^[a-z0-9][a-z0-9-]{0,62}(\.enterprise)?\.slack\.com$/;

// A thread's ts in a Slack link or tool call, when it is one.
export const isSlackTs = (ts: unknown): ts is string => typeof ts === "string" && TS.test(ts);
export const isSlackChannel = (id: unknown): id is string => typeof id === "string" && CHANNEL.test(id);
// A direct message's id starts with D. Nothing reads one into a message, or points the crew at one.
export const isSlackDirect = (id: string): boolean => id.startsWith("D");
export const NO_DIRECT = "A direct message isn't read into a message.";

export function parseSlackLink(raw: string): SlackLink | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.port || u.username || u.password) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "app.slack.com") {
    const [client, team, channel, thread, at, ...rest] = parts;
    if (client !== "client" || !TEAM.test(team ?? "") || !CHANNEL.test(channel ?? "")) return null;
    if (thread === undefined) return { url: u.href, host, channel };
    const ts = at?.startsWith(`${channel}-`) ? at.slice(channel.length + 1) : "";
    return thread === "thread" && TS.test(ts) && !rest.length ? { url: u.href, host, channel, ts, threadTs: ts } : null;
  }
  if (!WORKSPACE.test(host)) return null;
  const [archives, channel, p, ...rest] = parts;
  if (archives !== "archives" || !CHANNEL.test(channel ?? "") || rest.length) return null;
  if (p === undefined) return { url: u.href, host, channel };
  const m = /^p(\d{10})(\d{6})$/.exec(p);
  if (!m) return null;
  const threadTs = u.searchParams.get("thread_ts");
  return { url: u.href, host, channel, ts: `${m[1]}.${m[2]}`, ...(isSlackTs(threadTs) ? { threadTs } : {}) };
}

// Every Slack link in a piece of text that points at a message, a thread or a channel, once each,
// in order.
export function slackLinksIn(text: string, max = 10): SlackLink[] {
  const out: SlackLink[] = [], seen = new Set<string>();
  for (const m of String(text ?? "").matchAll(/https:\/\/[a-z0-9.-]+\.slack\.com\/[^\s)\]>"'`]+/gi)) {
    const l = parseSlackLink(m[0].replace(/[.,;:!?]+$/, ""));
    const key = l && `${l.channel} ${l.threadTs ?? l.ts ?? ""}`;
    if (!l || seen.has(key!)) continue;
    seen.add(key!); out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

// Who reads a typed Slack link, and how: the name Slack's server has in camp/mcp.json, and (who)
// the crew members given it, in words, when the message isn't for one of them alone.
export type SlackReaders = { server: string; who?: string };

// The links in a text, as lines telling the crew how to read each with Slack's own tools. A link
// isn't fetched, here or by them: Slack's pages want a sign-in. Nothing when nobody the message
// reaches has Slack's server (readers left out).
export function slackLines(text: string, readers?: SlackReaders | null): string[] {
  if (!readers) return [];
  const by = readers.who ? `${readers.who} can read it` : "Read it";
  return slackLinksIn(text).filter((l) => !isSlackDirect(l.channel)).map((l) => {
    if (!l.ts) return `- Slack channel ${l.channel} (${l.url}). Not a page to fetch: ${by} with the ${readers.server} connector's slack_read_channel tool: {channel_id: "${l.channel}"}.`;
    const reply = l.threadTs && l.threadTs !== l.ts ? ` The link points at the reply sent at ${l.ts}.` : "";
    return `- Slack message, with the thread under it if it has one, in channel ${l.channel} (${l.url}). Not a page to fetch: ${by} with the ${readers.server} connector's slack_read_thread tool: {channel_id: "${l.channel}", message_ts: "${l.threadTs ?? l.ts}"}.${reply}`;
  });
}
