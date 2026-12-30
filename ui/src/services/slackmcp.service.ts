// Slack as the page reads it, through the outpost (src/routes/slackmcp.routes.ts): whether it can
// be read, your channels, a channel's messages, a thread, a search, and a thread read into a
// message as it's sent. Not the gateway's settings (components/Slack.tsx).
//
// A read never throws: it answers rows, the text as it came (raw), that Slack isn't connected or
// wants signing in to (not), how long Slack said to wait (wait), or what went wrong (failed).

import { ApiError, api, errorText } from "./api.service.ts";
import type { SlackChannel, SlackHit, SlackMessage, SlackRef, SlackStatus, Uploaded } from "../types/camp.ts";

// held: why nothing of Slack's goes into a message filed under the project that was asked about.
export type SlackState = SlackStatus & { held?: string };
export type SlackGot<R> = (R & { next?: string }) | { raw: string; next?: string } | { not: "connected" | "signedIn"; say: string } | { wait: number; say: string } | { failed: string };
type Named = { id: string; name: string };
export type ChannelPage = { channel: Named; rows: SlackMessage[] };
export type ThreadPage = ChannelPage & { replies: number };

// Slack ends a call that takes over a minute, and the outpost passes that on: wait as long.
const SLACK_MS = 70_000;
const q = (o: Record<string, string | undefined>) => {
  const said = Object.entries(o).filter((e): e is [string, string] => !!e[1]).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  return said ? `?${said}` : "";
};
async function read<R>(path: string): Promise<SlackGot<R>> {
  try { return await api<SlackGot<R>>(path, undefined, { timeoutMs: SLACK_MS }); }
  catch (e) {
    if (e instanceof ApiError && e.status === 429) return { wait: Number((e.data as { wait?: unknown } | undefined)?.wait) || 30, say: e.message };
    return { failed: errorText(e) };
  }
}

export const slackState = (project?: string) => api<SlackState>(`/api/slack/status${q({ project })}`);
// at: when Slack was asked for them, which the outpost answers from memory for five minutes. now: ask Slack again.
export const slackChannels = (o: { prefix?: string; cursor?: string; now?: boolean } = {}) => read<{ rows: SlackChannel[]; at?: number }>(`/api/slack/channels${q({ prefix: o.prefix, cursor: o.cursor, now: o.now ? "1" : undefined })}`);
export const slackChannel = (id: string, cursor?: string) => read<ChannelPage>(`/api/slack/channel${q({ id, cursor })}`);
export const slackThread = (channel: string, ts: string, cursor?: string) => read<ThreadPage>(`/api/slack/thread${q({ channel, ts, cursor })}`);
export const slackSearch = (words: string, o: { channel?: string; cursor?: string } = {}) => read<{ rows: SlackHit[] }>(`/api/slack/search${q({ q: words, ...o })}`);

// A thread referenced in a message, read as the message goes: a file with that message's uploads.
// This one throws what the outpost refused it with, as a connector's resource does.
export const attachSlackThread = (ref: SlackRef, project: string | undefined, batch: string | undefined) =>
  api<Uploaded & { batch: string; cut: boolean; left: number; replies: number }>("/api/slack/attach", { channel: ref.channel, ts: ref.ts, permalink: ref.permalink, project, batch, since: ref.since }, { timeoutMs: SLACK_MS });
