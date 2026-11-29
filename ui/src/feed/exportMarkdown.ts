// A conversation as a Markdown file: its title, the day it started, then each thing you asked and
// the answer you saw for it, in order. Only what the thread shows as the answer goes in (the last
// thing said at the top of each run, as ExpeditionCard picks it): the tool calls, the plan's steps
// and the quests' own talk stay out. Code is kept exactly as written, fences and all, and what was
// attached to a message is listed by name. The crew go by the names the page shows them by now.
//
// It's built from the same record the page reads a conversation back from (/api/conversation).

import { api } from "../api.ts";
import { handlesNow, nameNow } from "../format.ts";
import type { CampEvent } from "../types.ts";
import { cardsFrom } from "./conversation.ts";
import type { ExpNode, FeedNode } from "./reducer.ts";

const FENCE = /^\s*```/;
// A message that stops inside a code block (cut off, or written that way) has the block closed,
// so the next heading isn't read as more code.
function closed(text: string): string {
  const open = text.split("\n").filter((l) => FENCE.test(l)).length % 2 === 1;
  return open ? `${text.replace(/\n*$/, "")}\n\`\`\`` : text;
}

const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
};

export function conversationMarkdown(title: string, started: string, nodes: FeedNode[]): string {
  const runs = nodes.filter((n): n is ExpNode => n.kind === "exp");
  const out: string[] = [`# ${title.trim() || "Conversation"}`, ""];
  const when = day(started || runs[0]?.time || "");
  if (when) out.push(when, "");
  for (const run of runs) {
    out.push("## You", "", closed(handlesNow(run.task).trim()), "");
    if (run.attachments.length) out.push(`Attached: ${run.attachments.map((a) => a.name).join(", ")}`, "");
    const answer = run.nodes.findLast((n) => n.kind === "msg");
    if (answer?.kind === "msg" && answer.text.trim()) out.push(`## ${nameNow(answer.who)}`, "", closed(answer.text.trim()), "");
    else out.push(!run.end ? "_Still working on it._" : `_No answer: it ended as ${run.end.status.replace(/_/g, " ")}._`, "");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

// What the file is called: the title, without the characters a file name can't carry.
export const markdownName = (title: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Conversation"}.md`;

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportConversation(c: { id: string; title: string; created: string }) {
  const { events } = await api<{ events: CampEvent[] }>(`/api/conversation?id=${encodeURIComponent(c.id)}`);
  save(markdownName(c.title), conversationMarkdown(c.title, c.created, cardsFrom(events)));
}
