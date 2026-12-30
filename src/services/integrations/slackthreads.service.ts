// A conversation's linked Slack threads: which threads were referenced in it, how far each has been
// read to the crew, and whether anything has been said in one since. The record itself is kept
// with the rest of what you change about a conversation (camp/conversations.json:
// conversations.service.ts); this is what links, unlinks, looks and brings in.
//
// A thread is linked three ways:
//   - a message that carries it is sent. POST /api/slack/attach reads the thread and saves it as
//     an upload, and remembers here which thread that file is and how far it read (attached);
//     the send then links it to the conversation the message went to (linkSent, called from
//     send.service.ts) and moves readTo on. Both halves are the server's, so a page that closes
//     after sending misses nothing, and a conversation that only exists once its first message is
//     sent is linked by that send. What's remembered between the two is in memory: an attach
//     whose send never comes links nothing.
//   - "Link to this conversation" in the Slack panel (link): nothing is read to the crew, so
//     there's no readTo. In a conversation not started yet the page sends it with the first
//     message instead ({ slack: [...] } on the send), and linkSent links it then.
//   - the conversation began in Slack, through the gateway (via: "slack"): its own thread is
//     looked up in the gateway's record once (linkedIn) and linked, when it's in a channel. A
//     direct message with the app is not: direct messages are read nowhere here.
//
// What's new (fresh): one read of the thread from readTo on, asked for when a conversation is
// opened or from the chip's menu, never on a timer, and answered from memory when it was asked in
// the last five minutes unless you asked yourself. Slack counts every one of these.
//
// A conversation filed under a project that doesn't use Slack's server (heldFrom) links nothing,
// looks at nothing and brings nothing in. Unlinking always works.

import { isSlackChannel, isSlackDirect, isSlackTs, NO_DIRECT, parseSlackLink } from "../../shared/slacklinks.js";
import { slackTitle } from "../../shared/slackmrkdwn.js";
import { turnsOf } from "../../stores/threads.store.js";
import { fixable } from "../../utils/errors.js";
import { refuse } from "../../utils/http.js";
import { linkSlack, projectOf, slackLinks, slackLooked, unlinkSlack, type SlackLinked } from "../projects/conversations.service.js";
import type { Attachment } from "../run/attachments.service.js";
import { slackPlaceOf } from "./slack.service.js";
import { heldFrom } from "./slackattach.service.js";
import { slackPermalink, thread, type NotNow } from "./slackmcp.service.js";

type At = { channel: string; ts: string };
const same = (a: At) => (b: At) => a.channel === b.channel && a.ts === b.ts;
const cleanName = (name: unknown) => (typeof name === "string" ? name.replace(/^#/, "").replace(/[^\w.\-]/g, "").slice(0, 80) : "") || undefined;
// A message's address, written out again from what the link was read as, when it's this thread's.
function addressOf(a: At, raw: unknown): string | undefined {
  const link = typeof raw === "string" ? parseSlackLink(raw) : null;
  if (!link?.ts || link.host === "app.slack.com" || link.channel !== a.channel || (link.threadTs ?? link.ts) !== a.ts) return undefined;
  return `https://${link.host}/archives/${a.channel}/p${a.ts.replace(".", "")}`;
}

// ---------- Attached, and not sent yet ----------
// By the upload's path: the thread that file is, and how far it read. Dropped when its message is
// sent, after a day, or when there are too many.
const WAIT_MS = 24 * 60 * 60_000, WAIT_MOST = 200;
type Read = Omit<SlackLinked, "linked">;
const waiting = new Map<string, { at: number; link: Read }>();
export function attached(path: string, link: Read) {
  waiting.set(path, { at: Date.now(), link });
  for (const [p, w] of waiting) { if (waiting.size <= WAIT_MOST && Date.now() - w.at < WAIT_MS) break; waiting.delete(p); }
}

// A message was sent in this conversation: link each Slack thread it carried, moving readTo on to
// what was read, and each one sent with it to be linked alone (also: the page's { channel, ts,
// permalink?, name?, text? } list, for a conversation that didn't exist until now). Never throws:
// a link that can't be made doesn't cost the message.
export function linkSent(conversation: string, attachments: Attachment[], also?: unknown): void {
  try {
    const carried = attachments.flatMap((a) => { const w = a.path ? waiting.get(a.path) : undefined; if (w) waiting.delete(a.path!); return w && Date.now() - w.at < WAIT_MS ? [w.link] : []; });
    const alone = (Array.isArray(also) ? also.slice(0, 10) : []).flatMap((a) => { const l = asked(a); return l ? [l] : []; });
    if (!carried.length && !alone.length) return;
    if (heldFrom(projectOf(conversation).id)) return;
    for (const l of [...carried, ...alone]) linkSlack(conversation, l);
  } catch (e) { console.warn(`A Slack thread wasn't linked to its conversation: ${(e as Error)?.message ?? e}`); }
}

// A thread as the page names it, to be linked without reading it: its place, and what the page
// already had of it (its channel's name, its address, the text of the message it hangs from).
function asked(a: any): Read | undefined {
  if (!a || typeof a !== "object" || !isSlackChannel(a.channel) || !isSlackTs(a.ts) || isSlackDirect(a.channel)) return undefined;
  const at = { channel: a.channel, ts: a.ts }, name = cleanName(a.name), title = typeof a.text === "string" ? slackTitle(a.text) : "";
  const permalink = addressOf(at, a.permalink) ?? slackPermalink(at.channel, at.ts);
  return { ...at, ...(name ? { name } : {}), ...(permalink ? { permalink } : {}), ...(title ? { title } : {}) };
}

// ---------- From the page ----------
function known(conversation: string) {
  if (!conversation || !turnsOf(conversation).length) throw refuse(404, "That conversation can't be found.");
}
// Why nothing of Slack's is linked, looked at or brought in for this conversation, if so.
const heldIn = (conversation: string) => heldFrom(projectOf(conversation).id);

// A conversation's linked threads, each with its address when one is known or can be written from
// the workspace's. The first time it's asked of a conversation that began in Slack, its own thread
// is linked (a channel's) or noted as looked for (a direct message's). It asks Slack nothing.
export function linkedIn(conversation: string): { threads: SlackLinked[]; held?: string } {
  known(conversation);
  const held = heldIn(conversation);
  let { threads, looked, via } = slackLinks(conversation);
  if (!looked && via === "slack" && !held) {
    const place = slackPlaceOf(conversation);
    if (place && isSlackChannel(place.channel) && isSlackTs(place.thread) && !isSlackDirect(place.channel)) linkSlack(conversation, { channel: place.channel, ts: place.thread, gateway: true });
    else slackLooked(conversation);
    threads = slackLinks(conversation).threads;
  }
  return { threads: threads.map((l) => { const permalink = l.permalink ?? slackPermalink(l.channel, l.ts); return permalink ? { ...l, permalink } : l; }), ...(held ? { held } : {}) };
}

// "Link to this conversation": nothing is read, here or to the crew.
export function link(conversation: string, a: unknown): { threads: SlackLinked[] } {
  known(conversation);
  const o = a as At;
  if (!isSlackChannel(o?.channel) || !isSlackTs(o?.ts)) throw refuse(400, "That isn't a Slack thread: it needs a channel's id and a message's ts.");
  if (isSlackDirect(o.channel)) throw refuse(400, NO_DIRECT.replace("read into a message", "linked to a conversation"));
  const held = heldIn(conversation);
  if (held) throw refuse(403, held.replace("goes into a message here", "is linked to a conversation here"));
  if (!linkSlack(conversation, asked(a)!)) throw refuse(409, "This conversation has as many linked Slack threads as it can hold. Unlink one first.");
  return { threads: linkedIn(conversation).threads };
}

export function unlink(conversation: string, at: At): { threads: SlackLinked[] } {
  unlinkSlack(conversation, at.channel, at.ts);
  return { threads: slackLinks(conversation).threads };
}

// ---------- What's new ----------
// new: how many replies there are after readTo (more: at least; Slack had another page of them).
// replies: the thread's total, for one nothing of which has been read to the crew. at: when Slack
// was asked.
export type Fresh = { new?: number; more?: boolean; replies?: number; at: number };
const CHECK_MS = 5 * 60_000, CHECK_MOST = 500;
const checked = new Map<string, Fresh>();

// What was counted for a thread is let go (slackpost.service.ts: a reply was just posted to it).
export function forgetFresh(conversation: string, at: At) {
  for (const key of checked.keys()) if (key.startsWith(`${conversation}\n${at.channel}\n${at.ts}\n`)) checked.delete(key);
}

// One read of a linked thread: what has been said in it since readTo. Answered from memory when
// it was asked in the last five minutes, unless `now` (you asked from the chip's menu). What it
// learns of the thread (its channel's name, its title) is filled in on the link. A wait Slack
// asked for is handed back; a thread Slack won't read is thrown in its words, and says so plainly
// for the gateway's own thread, which the bot may see where you don't.
export async function fresh(conversation: string, at: At, o: { now?: boolean; signal?: AbortSignal } = {}): Promise<Fresh | NotNow> {
  known(conversation);
  const linked = slackLinks(conversation).threads.find(same(at));
  if (!linked) throw refuse(404, "That Slack thread isn't linked to this conversation.");
  const held = heldIn(conversation);
  if (held) throw refuse(403, held.replace("goes into a message here", "is read for a conversation here"));
  const key = `${conversation}\n${at.channel}\n${at.ts}\n${linked.readTo ?? ""}`;
  const had = checked.get(key);
  if (had && !o.now && Date.now() - had.at < CHECK_MS) return had;
  let got: Awaited<ReturnType<typeof thread>>;
  try { got = await thread(at.channel, at.ts, { signal: o.signal, ...(linked.readTo ? { oldest: linked.readTo } : {}) }); }
  catch (e) {
    if (!linked.gateway) throw e;
    throw fixable(`This is the thread the conversation began in, as the outpost's Slack app sees it. Slack's server, signed in as you, couldn't read it: ${(e as Error)?.message ?? e}`);
  }
  if ("not" in got) {
    if (got.not === "yet") return got;
    throw fixable(got.say);
  }
  if ("raw" in got) throw fixable("Slack's answer for this thread wasn't laid out as expected, so what's new in it can't be counted.");
  const first = got.rows[0]?.ts === at.ts ? got.rows[0] : undefined;
  const title = first ? slackTitle(first.text, (id) => got.rows.find((m) => m.user.id === id)?.user.name) : "";
  if ((!linked.name && got.channel.name) || (!linked.title && title)) linkSlack(conversation, { ...at, name: got.channel.name, ...(title ? { title } : {}) });
  const answer: Fresh = linked.readTo
    ? { new: got.rows.filter((m) => m.ts !== at.ts && Number(m.ts) > Number(linked.readTo)).length, ...(got.next ? { more: true } : {}), at: Date.now() }
    : { replies: got.replies, at: Date.now() };
  checked.delete(key); checked.set(key, answer);
  if (checked.size > CHECK_MOST) checked.delete(checked.keys().next().value!);
  return answer;
}
