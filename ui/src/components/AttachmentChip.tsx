// One attachment, as a chip: in the composer while it waits to be sent, and on its expedition. Drawn
// with the Parts Catalog's AttachmentChip: an image as its thumbnail (big on a run's list), a link that
// opens, a file with its path on hover, a folder with how many files it has, a Slack thread with its
// channel and how many replies.

import { thumbUrl } from "../services/api.service.ts";
import { isImagePath } from "../utils/format.ts";
import type { Attached, SlackRef } from "../types/camp.ts";
import { AttachmentChip as Chip } from "../parts/parts.tsx";

// What a Slack reference's chip says after its channel: a thread and how many replies, or a message.
// (Linked only: tied to the conversation when the message goes. Brought in: its new replies alone.)
export const slackMeta = (s: SlackRef) => (s.link ? "linked when sent" : s.since ? "new replies" : s.replies ? `thread · ${s.replies} ${s.replies === 1 ? "reply" : "replies"}` : s.replies === 0 ? "message" : "");

export function AttachmentChip({ a, big, status, onRemove }: { a: Attached & { slack?: SlackRef }; big?: boolean; status?: "uploading" | "ready" | "error"; onRemove?: () => void }) {
  // A Slack thread or message: its channel, and what it is. While it's being looked up (a pasted
  // link) it says so in its own words: nothing is uploading.
  if (a.slack) {
    const looking = status === "uploading";
    return <Chip kind="url" name={a.slack.name ? `#${a.slack.name}` : a.name} href={a.slack.permalink} title={a.slack.permalink ?? (a.slack.link ? "A Slack thread, linked to the conversation when the message is sent" : "A Slack thread, read when the message is sent")}
      meta={looking ? "asking Slack…" : slackMeta(a.slack) || undefined} status={looking ? "ready" : status} onRemove={onRemove} />;
  }
  if (a.kind === "url") return <Chip kind="url" name={a.name || a.url || ""} href={a.url} title={a.url} status={status} onRemove={onRemove} />;
  if (a.path && isImagePath(a.path) && a.path.startsWith("camp/uploads/")) {
    return <Chip kind="image" name={a.name} thumb={thumbUrl(a.path)} big={big} title={a.path} status={status} onRemove={onRemove} />;
  }
  const linked = (a.path ?? "").startsWith("links/");
  const meta = a.kind === "folder" ? [a.count ? `${a.count} files` : "", linked ? "linked" : ""].filter(Boolean).join(" · ") : "";
  const kind = a.kind === "folder" ? "folder" : a.kind === "resource" ? "resource" : a.image ? "image" : "file";
  return <Chip kind={kind} name={a.name} meta={meta || undefined} title={a.path || a.name} status={status} onRemove={onRemove} />;
}
