// A conversation's linked Slack threads, through the outpost (src/routes/slackmcp.routes.ts): the
// list, unlinking one, and asking Slack what has been said in one since it was last read to the
// crew. Only the heading's chips ask (components/SlackLinks.tsx), so this is fetched with them.

import { ApiError, api, errorText } from "./api.service.ts";
import type { SlackLinked } from "../types/camp.ts";

// held: why nothing of Slack's is looked at or brought in under the conversation's project.
export type Linked = { threads: SlackLinked[]; held?: string };
// new: replies after what the crew has read (more: at least that many). replies: the thread's
// total, for one linked only. trouble: why Slack couldn't be asked, in words.
export type SlackNews = { new?: number; more?: boolean; replies?: number; trouble?: string };

const SLACK_MS = 70_000; // (Slack ends a call that takes over a minute, and the outpost passes that on)
const at = (conversation: string, l: Pick<SlackLinked, "channel" | "ts">) => `conversation=${encodeURIComponent(conversation)}&channel=${l.channel}&ts=${l.ts}`;

export const slackLinked = (conversation: string) => api<Linked>(`/api/slack/linked?conversation=${encodeURIComponent(conversation)}`);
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
