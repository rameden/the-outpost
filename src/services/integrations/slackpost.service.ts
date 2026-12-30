// A reply posted to a Slack thread from the page, as you: through Slack's hosted MCP server and the
// sign-in on its card (writeFrom in mcp.service.ts), never through the gateway's Slack app
// (slack.service.ts), which is a bot. And the same text saved as a draft in Slack instead.
//
// Only from the page's dialog, which shows the exact text, the channel and the thread first
// (ui/src/components/SlackPost.tsx): nothing here is called by a crew member or a run. A crew
// member's own slack_send_message is a tool call that asks you on a card (mcpToolsFor), worded by
// slackPostCard in shared/slacklinks.ts.
//
// Only into a thread linked to the conversation it's posted from (slackthreads.service.ts).
// Refused: a conversation filed under a project that doesn't use Slack's server (heldFrom: post it
// by hand), a direct message or a group one, a thread that isn't linked, and no text. Slack's
// server refuses a channel shared with another company (Slack Connect) itself, and a second draft
// in a channel that has one: each is said in plain words, with Slack's own beside them.
//
// What the two tools answer had never been seen when this was written, so nothing is expected of
// an answer but that it isn't an error: the new message's ts and address are taken when they can
// be found in it (a link to a message in this channel, a field named ts), and a draft's link the
// same way.
//
// After a post the link's readTo moves past the new message, so the chip doesn't count your own
// reply as new: but only when yours is the one reply after readTo. Replies somebody else wrote
// since, which the crew hasn't been read, would be passed over with it; then readTo stays, and the
// answer says how many there are (unread). That takes one read of the thread, and when the answer
// didn't name the new message, one of your own profile to tell which reply is yours. A link nothing of which was ever read to the crew
// has no readTo, and keeps none.

import { isSlackChannel, isSlackDirect, isSlackTs, parseSlackLink, SLACK_DRAFT_TOOL, SLACK_POST_TOOL } from "../../shared/slacklinks.js";
import { turnsOf } from "../../stores/threads.store.js";
import { mayHaveActed } from "../../tools/outcome.js";
import { fixable } from "../../utils/errors.js";
import { refuse } from "../../utils/http.js";
import { linkSlack, projectOf, slackLinks, type SlackLinked } from "../projects/conversations.service.js";
import { AnsweredNo, MayHaveGone, slackServer, writable, type ReadAnswer, type WriteAnswer } from "./mcp.service.js";
import { heldFrom } from "./slackattach.service.js";
import { change, learnWorkspace, me, slackPermalink, slackStatus, thread, type NotNow } from "./slackmcp.service.js";
import { forgetFresh, linkedIn } from "./slackthreads.service.js";

const POST_TOOL = SLACK_POST_TOOL, DRAFT_TOOL = SLACK_DRAFT_TOOL;
// Slack's server takes this many characters in one piece of text. A longer one is sent all the
// same and Slack says what it makes of it; far past it, nothing is sent.
export const SLACK_TEXT_MOST = 5_000;
const TEXT_MOST = 40_000;

type At = { channel: string; ts: string };
const same = (a: At) => (b: At) => a.channel === b.channel && a.ts === b.ts;
const NO_DIRECT_POST = "A direct message isn't posted to from here.";
const BY_HAND = "nothing from this conversation is posted to Slack from here. To post it, copy the text and post it in Slack yourself";

// Why nothing is posted from a conversation, when it's the project it's filed under that says so.
export function heldPost(conversation: string): string | undefined {
  const held = heldFrom(projectOf(conversation).id);
  return held?.replace("nothing from Slack goes into a message here", BY_HAND).replace(/ Switch it on under Connectors.*$/, "");
}

// ---------- Whether it can be done at all ----------
// For the dialog to say before anything is typed. ok, or why not and (lacks) which step is missing:
// the server's entry has no allowWrite, the sign-in isn't offered the tool, or the tool waits to
// be accepted on the card. It asks Slack nothing.
export type CanWrite = { ok: true } | { ok: false; why: string; lacks?: "server" | "allowWrite" | "tool" | "accept" | "project" };
export type Posting = { post: CanWrite; draft: CanWrite };
const SCOPE = "Slack's server offers a tool only to a sign-in that was granted what it needs";
async function can(tool: string, what: string, scope: string): Promise<CanWrite> {
  const server = slackServer();
  if (!server) return { ok: false, lacks: "server", why: "Slack isn't connected." };
  const status = await slackStatus();
  if (status.state !== "connected") return { ok: false, lacks: "server", why: status.say ?? "Slack's server isn't answering." };
  const no = await writable(server, tool);
  if (!no) return { ok: true };
  if (no.lacks === "allowWrite") return { ok: false, lacks: no.lacks, why: `${server}'s entry in camp/mcp.json doesn't have "allowWrite": true, so nothing is ${what} from here. Add it to the entry, then accept ${tool} on ${server}'s card in Settings → Connectors.` };
  if (no.lacks === "tool" && !/lets through/.test(no.why)) return { ok: false, lacks: no.lacks, why: `Slack's server isn't offering ${tool} to your sign-in. ${SCOPE}${scope}. Then sign in again on ${server}'s card in Settings → Connectors.` };
  return { ok: false, lacks: no.lacks, why: no.why };
}
const SEND_SCOPE = ": add chat:write to the Slack app's user token scopes and to \"oauth\": { \"scope\" } in the entry in camp/mcp.json";
const DRAFT_SCOPE = ": Slack doesn't say which scope its draft tool wants, so start with chat:write in the Slack app's user token scopes and in \"oauth\": { \"scope\" } in the entry in camp/mcp.json";
export async function posting(conversation?: string): Promise<Posting> {
  const held = conversation ? heldPost(conversation) : undefined;
  if (held) return { post: { ok: false, lacks: "project", why: held }, draft: { ok: false, lacks: "project", why: held } };
  return { post: await can(POST_TOOL, "posted", SEND_SCOPE), draft: await can(DRAFT_TOOL, "saved as a draft", DRAFT_SCOPE) };
}

// ---------- What an answer holds ----------
const strings = (v: unknown, out: string[] = [], depth = 0): string[] => {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object" && depth < 4) for (const x of Object.values(v)) strings(x, out, depth + 1);
  return out;
};
const objectOf = (a: ReadAnswer): Record<string, unknown> | undefined => {
  if (a.data) return a.data;
  try { const o = JSON.parse(a.text); return o && typeof o === "object" && !Array.isArray(o) ? o : undefined; } catch { return undefined; }
};
const LINK = /https:\/\/[a-z0-9.-]+\.slack\.com\/[^\s"'<>)\]]+/gi;
const linksIn = (a: ReadAnswer) => [a.text, ...strings(objectOf(a))].flatMap((t) => t.match(LINK) ?? []).flatMap((url) => { const l = parseSlackLink(url.replace(/&amp;/g, "&")); return l ? [l] : []; });

// The message a post made, as far as its answer says: its ts from a link to a message in this
// channel that isn't the one the thread hangs from, or from a field named for it; its address
// when the workspace's is known by then. Nothing found is nothing said, not a failure.
export function postedIn(answer: ReadAnswer, at: At): { ts?: string; permalink?: string } {
  const link = linksIn(answer).find((l) => l.host !== "app.slack.com" && l.channel === at.channel && l.ts && l.ts !== at.ts);
  if (link) learnWorkspace(link.url);
  const o = objectOf(answer) ?? {}, inner = (o.message && typeof o.message === "object" ? o.message : {}) as Record<string, unknown>;
  const named = [o.ts, o.message_ts, o.timestamp, inner.ts].find((v) => isSlackTs(v) && v !== at.ts) as string | undefined;
  const ts = link?.ts ?? named;
  if (!ts) return {};
  const permalink = slackPermalink(at.channel, ts, at.ts);
  return { ts, ...(permalink ? { permalink } : {}) };
}
// Where a draft was saved, when its answer names the channel in Slack's web app.
export function draftedIn(answer: ReadAnswer, at: At): string | undefined {
  const link = linksIn(answer).find((l) => l.host === "app.slack.com" && l.channel === at.channel);
  return link?.url;
}

// ---------- Posting ----------
// What must hold before anything is sent, each refusal in words for the person. The link it is
// posted to comes back.
function allowed(conversation: string, at: At, text: string): SlackLinked {
  if (!conversation || !turnsOf(conversation).length) throw refuse(404, "That conversation can't be found.");
  if (!isSlackChannel(at?.channel) || !isSlackTs(at?.ts)) throw refuse(400, "That isn't a Slack thread: it needs a channel's id and a message's ts.");
  const linked = slackLinks(conversation).threads.find(same(at));
  // (A group message's channel is named mpdm-… by Slack; its id reads like any channel's.)
  if (isSlackDirect(at.channel) || /^mpdm-/.test(linked?.name ?? "")) throw refuse(400, NO_DIRECT_POST);
  if (!text.trim()) throw refuse(400, "There's nothing to post: the text is empty.");
  if (text.length > TEXT_MOST) throw refuse(400, `That's ${text.length.toLocaleString("en-US")} characters, far more than Slack takes in a message (${SLACK_TEXT_MOST.toLocaleString("en-US")}). Shorten it first.`);
  const held = heldPost(conversation);
  if (held) throw refuse(403, held);
  if (!linked) throw refuse(404, "That Slack thread isn't linked to this conversation, and a reply is only posted to one that is.");
  return linked;
}
const place = (l: SlackLinked) => `#${l.name ?? l.channel}`;

// One of the two tools, called once. A wait Slack asked for comes back (NotNow, "yet"); anything
// else that stops it is thrown in words for the person, with Slack's own where it gave any.
async function send(tool: string, linked: SlackLinked, text: string, o: { key?: string; signal?: AbortSignal }): Promise<WriteAnswer | NotNow> {
  const drafting = tool === DRAFT_TOOL;
  const ready = await can(tool, drafting ? "saved as a draft" : "posted", drafting ? DRAFT_SCOPE : SEND_SCOPE);
  if (!ready.ok) throw fixable(ready.why);
  let got: Awaited<ReturnType<typeof change>>;
  try { got = await change(tool, { channel_id: linked.channel, message: text, thread_ts: linked.ts }, o); }
  catch (e) {
    if (e instanceof MayHaveGone) throw refuse(409, drafting ? "This draft was sent to Slack once already and no answer from Slack is on record, so it may be there: look in Slack's Drafts & sent before saving it again." : `This reply was sent to Slack once already and no answer from Slack is on record, so it may have been posted: look at the thread in ${place(linked)} before posting it again.`);
    // No answer in time, or the connection went under it: Slack may have taken it all the same. A 504,
    // which the page holds on to as it does no answer at all, so the same attempt pressed again is the
    // 409 above and not a second post.
    if (!(e instanceof AnsweredNo) && mayHaveActed(e)) throw refuse(504, drafting ? "Slack didn't answer in time, so the draft may have been saved all the same: look in Slack's Drafts & sent before saving it again." : `Slack didn't answer in time, so this reply may have been posted all the same: look at the thread in ${place(linked)} before posting it again.`);
    if (!(e instanceof AnsweredNo)) throw e;
    if (drafting && /attached_draft_exists|draft already exists/i.test(e.said)) throw fixable(`Slack keeps one draft for each channel, and ${place(linked)} already has one. Send or delete that draft in Slack (Drafts & sent), then save this one again. Slack said: ${e.said}`);
    throw fixable(`Slack didn't ${drafting ? "save the draft" : "post it"}. It said: ${e.said}`);
  }
  if ("not" in got && got.not !== "yet") throw fixable(got.say);
  return got;
}

// unread: replies somebody else wrote before yours that the crew hasn't been read, so readTo
// stayed where it was. again: this attempt had gone through already, and wasn't sent twice.
export type Posted = { posted: true; ts?: string; permalink?: string; unread?: number; again?: true; threads: SlackLinked[] };
export async function postReply(conversation: string, at: At, text: string, o: { key?: string; signal?: AbortSignal } = {}): Promise<Posted | NotNow> {
  const linked = allowed(conversation, at, text);
  const got = await send(POST_TOOL, linked, text.trim(), o);
  if ("not" in got) return got;
  let found = postedIn(got, at), unread: number | undefined;
  forgetFresh(conversation, at);
  // Bookkeeping from here on: the reply is posted whatever becomes of it.
  if (linked.readTo) {
    try {
      const after = await thread(at.channel, at.ts, { oldest: linked.readTo, signal: o.signal });
      if ("rows" in after) {
        const later = after.rows.filter((m) => m.ts !== at.ts && Number(m.ts) > Number(linked.readTo));
        // The answer didn't name the new message: it's the newest one in the thread that is yours.
        if (!found.ts && later.length) {
          const who = await me({ signal: o.signal }), mine = "rows" in who ? [...later].reverse().find((m) => m.user.id === who.rows[0]?.id)?.ts : undefined;
          const permalink = mine ? slackPermalink(at.channel, mine, at.ts) : undefined;
          if (mine) found = { ts: mine, ...(permalink ? { permalink } : {}) };
        }
        const mine = found.ts, others = later.filter((m) => !mine || Number(m.ts) < Number(mine)).length;
        // (With more after readTo than one page holds, it's only sure when yours is on the page.)
        if (mine && !others && (!after.next || later.some((m) => m.ts === mine))) linkSlack(conversation, { ...at, readTo: mine });
        else if (others) unread = others;
      }
    } catch { /* readTo stays: the chip counts your reply until the thread is next brought in */ }
  }
  return { posted: true, ...found, ...(unread ? { unread } : {}), ...("again" in got && got.again ? { again: true as const } : {}), threads: linkedIn(conversation).threads };
}

// link: the channel in Slack's web app, where the draft is, when the answer gave it.
export type Drafted = { drafted: true; link?: string; again?: true };
export async function saveDraft(conversation: string, at: At, text: string, o: { key?: string; signal?: AbortSignal } = {}): Promise<Drafted | NotNow> {
  const linked = allowed(conversation, at, text);
  const got = await send(DRAFT_TOOL, linked, text.trim(), o);
  if ("not" in got) return got;
  const link = draftedIn(got, at);
  return { drafted: true, ...(link ? { link } : {}), ...("again" in got && got.again ? { again: true as const } : {}) };
}
