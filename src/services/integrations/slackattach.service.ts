// A Slack thread (or one message) referenced in a message to the crew: read when the message is
// sent, written out as plain text and handed over between connectorData's tags, the way a
// connector's resource is (mcpcontext.service.ts). The read is the page's, made as you
// (slackmcp.service.ts), so whoever the message goes to gets the thread whether or not they're
// given Slack's server.
//
// A confidential project that doesn't use Slack's server (allowedIn in mcp.service.ts, for its
// entry: Off never does, Careful only where the entry or the project says so) takes nothing of
// Slack's this way either: usedIn says so for the page, and attachThread refuses.
//
// As much goes as a resource's would (RESOURCE_MAX_CHARS): the message the thread hangs from and
// its newest replies, as many as fit. What was left out is said under it, with the tool that reads
// the rest. One call to Slack, as everywhere else: a thread longer than one page of replies is
// read as its newest page, never paged through.

import { slackDate, slackPlain } from "../../shared/slackmrkdwn.js";
import { isSlackChannel, isSlackDirect, isSlackTs, NO_DIRECT, parseSlackLink } from "../../shared/slacklinks.js";
import { fixable } from "../../utils/errors.js";
import { trustedIn, webAccessOf } from "../run/webaccess.service.js";
import { connectorData, slackGiven, slackServer } from "./mcp.service.js";
import { RESOURCE_MAX_CHARS } from "./mcpcontext.service.js";
import { thread, type NotNow, type SlackMessage } from "./slackmcp.service.js";

// Why nothing of Slack's goes into a message filed under this project, or undefined when it may
// (or there's no Slack server at all, which is said elsewhere).
export function heldFrom(project: string | undefined): string | undefined {
  const server = slackServer();
  if (!server || slackGiven(webAccessOf(project), trustedIn(project))) return undefined;
  return webAccessOf(project) === "off"
    ? "This project's Web access is Off, so nothing from Slack goes into a message here."
    : `This project is confidential and doesn't use ${server}, so nothing from Slack goes into a message here. Switch it on under Connectors in the project's settings to change that.`;
}

const WHEN: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
const when = (ts: string) => slackDate(ts)?.toLocaleString("en-US", WHEN) ?? ts;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

// One message as the crew reads it: who and when on a line, then what they wrote, in plain words.
function written(m: SlackMessage, names: (id: string) => string | undefined, linked: boolean): string {
  const also = (m.also ?? []).map((l) => `(${l})`);
  return [`${m.user.name}, ${when(m.ts)}${linked ? " (the message the link points at)" : ""}:`, slackPlain(m.text, names) || "(no text)", ...also].join("\n");
}

export type ThreadText = { text: string; name: string; channel: string; replies: number; left: number; cut: boolean };
type Asked = { channel: string; ts: string; permalink?: string; project?: string };

// The thread a message hangs from (ts: that message's), for the crew. `left` is how many of its
// replies aren't in the text. A thread Slack's answer couldn't be read into goes as it came.
// Thrown, each in words for the person: no Slack server, one that wants signing in to, a project
// that doesn't use it. A wait Slack asked for is handed back (NotNow) for the route to answer.
export async function threadText(a: Asked, o: { signal?: AbortSignal } = {}): Promise<ThreadText | NotNow> {
  if (!isSlackChannel(a.channel) || !isSlackTs(a.ts)) throw fixable("That isn't a Slack message: it needs a channel's id and a message's ts.");
  if (isSlackDirect(a.channel)) throw fixable(NO_DIRECT);
  const held = heldFrom(a.project);
  if (held) throw Object.assign(fixable(held), { held: true });
  const got = await thread(a.channel, a.ts, o);
  if ("not" in got) {
    if (got.not === "yet") return got;
    throw fixable(got.say);
  }
  const given = slackGiven(webAccessOf(a.project), trustedIn(a.project))!;
  const link = a.permalink ? parseSlackLink(a.permalink) : null;
  const at = link && link.channel === a.channel && (link.threadTs ?? link.ts) === a.ts ? link : null; // (a link to somewhere else says nothing about this thread)
  // Its address, written out again from what the link was read as: nothing else a link carried goes
  // outside the fence. (One into the app, which has no such address, is left out.)
  const where = at?.ts && at.host !== "app.slack.com" ? ` https://${at.host}/archives/${at.channel}/p${at.ts.replace(".", "")}${at.ts !== a.ts ? `?thread_ts=${a.ts}&cid=${at.channel}` : ""}` : "";
  const reads = `${given.server}'s slack_read_thread tool reads`;
  const args = `{channel_id: "${a.channel}", message_ts: "${a.ts}"}`;

  if ("raw" in got) {
    const cut = got.raw.length > RESOURCE_MAX_CHARS;
    const note = cut ? `\n\n(Cut short: Slack's answer is ${got.raw.length.toLocaleString("en-US")} characters, and this is the first ${RESOURCE_MAX_CHARS.toLocaleString("en-US")}. ${reads} the thread: ${args}.)` : "";
    const text = `A Slack thread in channel ${a.channel}, read when the message was sent, in Slack's own layout.${where}\n\n${connectorData(given.from, (cut ? got.raw.slice(0, RESOURCE_MAX_CHARS) : got.raw) || "(empty)")}${note}\n`;
    return { text, name: a.channel, channel: a.channel, replies: 0, left: 0, cut };
  }

  const [first, ...replies] = got.rows;
  const known = new Map(got.rows.map((m) => [m.user.id, m.user.name]));
  const names = (id: string) => known.get(id);
  const linkedTs = at?.ts && at.ts !== a.ts ? at.ts : undefined;
  let head = written(first, names, false);
  const headCut = head.length > RESOURCE_MAX_CHARS;
  if (headCut) head = `${head.slice(0, RESOURCE_MAX_CHARS)}…`;
  // The newest replies, as many as fit after the first message, then put back oldest first.
  const kept: string[] = [];
  let room = RESOURCE_MAX_CHARS - head.length;
  for (const m of [...replies].reverse()) {
    const one = written(m, names, m.ts === linkedTs);
    if (one.length + 2 > room) break;
    kept.unshift(one); room -= one.length + 2;
  }
  const total = Math.max(got.replies, replies.length), left = total - kept.length;
  const gap = left > 0 && kept.length ? [`(${count(left, "earlier reply", "earlier replies")} left out here)`] : [];
  const body = [head, ...gap, ...kept].join("\n\n");
  const what = total ? `A Slack thread in #${got.channel.name} (${count(total, "reply", "replies")})` : `A Slack message in #${got.channel.name}`;
  const note = left > 0 || headCut
    ? `\n\n(${[headCut ? "The first message is cut short." : "", left > 0 ? `Left out: ${left === total ? `all ${count(total, "reply", "replies")}` : `${count(left, "reply", "replies")} of the thread's ${total.toLocaleString("en-US")}, from before those above`}.` : ""].filter(Boolean).join(" ")} ${reads} the rest: ${args}.)`
    : "";
  const text = `${what}, read when the message was sent.${where}\n\n${connectorData(given.from, body)}${note}\n`;
  return { text, name: got.channel.name, channel: a.channel, replies: total, left, cut: left > 0 || headCut };
}
