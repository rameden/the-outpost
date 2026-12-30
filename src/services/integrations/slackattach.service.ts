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
// since: only what was said in the thread after that ts (a linked thread's new replies, brought in:
// slackthreads.service.ts). The message the thread hangs from goes as its first line alone, for
// context, then the replies after `since`, the earliest first and as many as fit, so the next
// time carries on from the last one that went.
//
// As much goes as a resource's would (RESOURCE_MAX_CHARS): the message the thread hangs from and
// its newest replies, as many as fit. What was left out is said under it, with the tool that reads
// the rest. One call to Slack, as everywhere else: a thread longer than one page of replies is
// read as its newest page, never paged through.

import { slackDate, slackPlain, slackTitle } from "../../shared/slackmrkdwn.js";
import { isSlackChannel, isSlackDirect, isSlackTs, NO_DIRECT, parseSlackLink } from "../../shared/slacklinks.js";
import { fixable } from "../../utils/errors.js";
import { trustedIn, webAccessOf } from "../run/webaccess.service.js";
import { connectorData, slackGiven, slackServer } from "./mcp.service.js";
import { RESOURCE_MAX_CHARS } from "./mcpcontext.service.js";
import { learnWorkspace, slackPermalink, thread, type NotNow, type SlackMessage } from "./slackmcp.service.js";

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

// readTo: the ts of the newest message of the thread that is in the text (none when Slack's answer
// couldn't be read into rows). title: the first line of the message it hangs from. permalink: its
// address, when the link that came with it was this thread's.
export type ThreadText = { text: string; name: string; channel: string; replies: number; left: number; cut: boolean; readTo?: string; title?: string; permalink?: string };
type Asked = { channel: string; ts: string; permalink?: string; project?: string; since?: string };

// The thread a message hangs from (ts: that message's), for the crew. `left` is how many of its
// replies aren't in the text. A thread Slack's answer couldn't be read into goes as it came.
// Thrown, each in words for the person: no Slack server, one that wants signing in to, a project
// that doesn't use it. A wait Slack asked for is handed back (NotNow) for the route to answer.
export async function threadText(a: Asked, o: { signal?: AbortSignal } = {}): Promise<ThreadText | NotNow> {
  if (!isSlackChannel(a.channel) || !isSlackTs(a.ts)) throw fixable("That isn't a Slack message: it needs a channel's id and a message's ts.");
  if (a.since !== undefined && !isSlackTs(a.since)) throw fixable("\"since\" isn't a Slack message's ts.");
  if (isSlackDirect(a.channel)) throw fixable(NO_DIRECT);
  const held = heldFrom(a.project);
  if (held) throw Object.assign(fixable(held), { held: true });
  const got = await thread(a.channel, a.ts, { ...o, ...(a.since ? { oldest: a.since } : {}) });
  if ("not" in got) {
    if (got.not === "yet") return got;
    throw fixable(got.say);
  }
  const given = slackGiven(webAccessOf(a.project), trustedIn(a.project))!;
  const link = a.permalink ? parseSlackLink(a.permalink) : null;
  const at = link && link.channel === a.channel && (link.threadTs ?? link.ts) === a.ts ? link : null; // (a link to somewhere else says nothing about this thread)
  // Its address, written out again from what the link was read as: nothing else a link carried goes
  // outside the fence. (One into the app, which has no such address, is left out.) Slack read the
  // thread, so the link's workspace is the one signed in to: its address is kept for the others.
  if (at) learnWorkspace(at.url);
  const where = at?.ts && at.host !== "app.slack.com" ? ` https://${at.host}/archives/${at.channel}/p${at.ts.replace(".", "")}${at.ts !== a.ts ? `?thread_ts=${a.ts}&cid=${at.channel}` : ""}` : "";
  // (The thread's own address, for its link on the conversation: from the workspace's, once known.)
  const address = slackPermalink(a.channel, a.ts);
  const permalink = address ? { permalink: address } : {};
  const reads = `${given.server}'s slack_read_thread tool reads`;
  const args = `{channel_id: "${a.channel}", message_ts: "${a.ts}"}`;
  const since = a.since ? ` since ${when(a.since)}` : "";

  if ("raw" in got) {
    const cut = got.raw.length > RESOURCE_MAX_CHARS;
    const note = cut ? `\n\n(Cut short: Slack's answer is ${got.raw.length.toLocaleString("en-US")} characters, and this is the first ${RESOURCE_MAX_CHARS.toLocaleString("en-US")}. ${reads} the thread: ${args}.)` : "";
    const text = `${a.since ? `Replies${since} in a Slack thread` : "A Slack thread"} in channel ${a.channel}, read when the message was sent, in Slack's own layout.${where}\n\n${connectorData(given.from, (cut ? got.raw.slice(0, RESOURCE_MAX_CHARS) : got.raw) || "(empty)")}${note}\n`;
    return { text, name: a.channel, channel: a.channel, replies: 0, left: 0, cut, ...permalink };
  }

  const [first, ...replies] = got.rows;
  const known = new Map(got.rows.map((m) => [m.user.id, m.user.name]));
  const names = (id: string) => known.get(id);
  const title = first.ts === a.ts ? slackTitle(first.text, names) : "";
  const about = { name: got.channel.name, channel: a.channel, ...(title ? { title } : {}), ...permalink };
  const linkedTs = at?.ts && at.ts !== a.ts ? at.ts : undefined;

  if (a.since) {
    // What came after `since`: the earliest first, as many as fit under the line of what they answer.
    const after = (first.ts === a.ts ? replies : got.rows).filter((m) => Number(m.ts) > Number(a.since));
    const head = first.ts === a.ts ? `The thread hangs from this message (its first line only):\n${first.user.name}, ${when(first.ts)}:\n${slackTitle(first.text, names, 400) || "(no text)"}` : "";
    const kept: SlackMessage[] = [], body: string[] = head ? [head] : [];
    let room = RESOURCE_MAX_CHARS - head.length;
    for (const m of after) {
      const one = written(m, names, m.ts === linkedTs);
      if (one.length + 2 > room) break;
      kept.push(m); body.push(one); room -= one.length + 2;
    }
    const left = after.length - kept.length, more = !!got.next;
    const from = kept.at(-1)?.ts ?? a.since;
    const note = left > 0 || more
      ? `\n\n(${[left > 0 ? `Left out: ${count(left, "later reply", "later replies")} that didn't fit.` : "", more ? "Slack has more after these." : ""].filter(Boolean).join(" ")} ${reads} them: {channel_id: "${a.channel}", message_ts: "${a.ts}", oldest: "${from}"}.)`
      : "";
    const what = after.length ? `${count(kept.length, "reply", "replies")}${since} in a Slack thread in #${got.channel.name}` : `No replies${since} in a Slack thread in #${got.channel.name}`;
    const text = `${what[0].toUpperCase()}${what.slice(1)}, read when the message was sent.${where}\n\n${connectorData(given.from, body.join("\n\n") || "(nothing)")}${note}\n`;
    return { text, ...about, replies: kept.length, left, cut: left > 0 || more, readTo: from };
  }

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
  // (The newest reply is in the text whenever any is: they're kept from the newest back.)
  return { text, ...about, replies: total, left, cut: left > 0 || headCut, readTo: kept.length ? replies.at(-1)!.ts : first.ts };
}
