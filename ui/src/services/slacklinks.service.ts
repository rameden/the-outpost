// A conversation's linked Slack threads, through the outpost (src/routes/slackmcp.routes.ts): the
// list, linking and unlinking one, asking Slack what has been said in one since it was last read
// to the crew, and a reply posted to one as you, or saved as a draft in Slack. Only the heading's
// chips (components/SlackLinks.tsx), the Post to Slack dialog (components/SlackPost.tsx) and the
// Slack view (slack/SlackView.tsx) ask, so this is fetched with them.

import { ApiError, api, errorText } from "./api.service.ts";
import { sendOnce } from "./sendonce.service.ts";
import type { SlackDrafted, SlackLinked, SlackPosted, SlackPosting, SlackRef } from "../types/camp.ts";

// held: why nothing of Slack's is looked at or brought in under the conversation's project.
export type Linked = { threads: SlackLinked[]; held?: string };
// new: replies after what the crew has read (more: at least that many). replies: the thread's
// total, for one linked only. trouble: why Slack couldn't be asked, in words.
export type SlackNews = { new?: number; more?: boolean; replies?: number; trouble?: string };

const SLACK_MS = 70_000; // (Slack ends a call that takes over a minute, and the outpost passes that on)
const at = (conversation: string, l: Pick<SlackLinked, "channel" | "ts">) => `conversation=${encodeURIComponent(conversation)}&channel=${l.channel}&ts=${l.ts}`;

export const slackLinked = (conversation: string) => api<Linked>(`/api/slack/linked?conversation=${encodeURIComponent(conversation)}`);
// A thread tied to a conversation without being read to anyone. It asks Slack nothing; text: the message it hangs from, for its title.
export const linkSlack = (conversation: string, ref: Pick<SlackRef, "channel" | "ts" | "permalink" | "name" | "text">) =>
  api<Linked>("/api/slack/link", { conversation, channel: ref.channel, ts: ref.ts, permalink: ref.permalink, name: ref.name, text: ref.text });
export const unlinkSlack = (conversation: string, l: Pick<SlackLinked, "channel" | "ts">) => api<Linked>("/api/slack/unlink", { conversation, channel: l.channel, ts: l.ts });

// Never throws: what can't be asked is the answer's trouble. now: you asked, so Slack is asked
// whatever was learned in the last five minutes. waited: Slack said to come back later.
export async function slackNews(conversation: string, l: Pick<SlackLinked, "channel" | "ts">, now = false): Promise<SlackNews & { waited?: boolean }> {
  try {
    const got = await api<SlackNews & { not?: string; say?: string }>(`/api/slack/new?${at(conversation, l)}${now ? "&now=1" : ""}`, undefined, { timeoutMs: SLACK_MS });
    return got.not ? { trouble: got.say ?? "Slack can't be read right now." } : got;
  } catch (e) {
    return { trouble: errorText(e), ...(e instanceof ApiError && e.status === 429 ? { waited: true } : {}) };
  }
}

// Whether a reply can be posted, or saved as a draft, from this conversation as things stand, and
// why not when it can't. It asks Slack nothing.
export const slackPosting = (conversation: string) => api<SlackPosting>(`/api/slack/status?conversation=${encodeURIComponent(conversation)}`);

// A reply to a linked thread, as you; or the same text saved as a draft in Slack, not posted. Each
// press is one attempt (sendonce.service.ts), so a double click posts one message. They throw what
// the outpost or Slack refused with, in words to show beside the text.
type Reply = { conversation: string; channel: string; ts: string; text: string };
export const postToSlack = (r: Reply) => sendOnce<SlackPosted>("/api/slack/post", r, { timeoutMs: SLACK_MS });
export const draftToSlack = (r: Reply) => sendOnce<SlackDrafted>("/api/slack/draft", r, { timeoutMs: SLACK_MS });
