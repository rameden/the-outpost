// The two moments of ticket write-back that nobody clicks for, for a Jira ticket or a Linear issue
// (jira.service.ts and linear.service.ts have the writing itself; writeback.service.ts picks which):
//
//   - ready to look over: a run in a conversation that was started from a ticket has finished
//     cleanly and changed files. Said once per conversation: the fixes that follow don't each
//     leave a comment.
//   - merged: the pull request of a worktree that conversation worked in has been merged (the
//     pull-request watch in pulls.service.ts sees it happen).
//
// Both write only when write-back and that moment of it are on, in the camp's own fixed words. What has been said is
// kept in camp/jira-moments.json, so a restart (or the same merge seen twice) doesn't say it again.

import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { changedFiles } from "../run/checkpoints.service.js";
import { emit } from "../run/events.service.js";
import type { WriteEvent } from "./jira.service.js";
import { trackerOf, type TicketRef } from "./writeback.service.js";
import { allTurns } from "../../stores/threads.store.js";

export const MOMENTS_PATH = "camp/jira-moments.json";
const KEEP = 400;
type Said = Record<string, string>; // "<conversation>|<moment>" → when it was said

const said = (): Said => { const kept = readJsonFile(MOMENTS_PATH, {}); return kept && typeof kept === "object" && !Array.isArray(kept) ? kept as Said : {}; };
function note(conversation: string, event: WriteEvent) {
  const all = Object.entries({ ...said(), [`${conversation}|${event}`]: new Date().toISOString() });
  writeJsonAtomic(MOMENTS_PATH, Object.fromEntries(all.slice(-KEEP)));
}
// write: in place of the tracker's own writing (a test's).
type Write = (event: WriteEvent, key: string | undefined, detail?: { branch?: string; url?: string }) => Promise<string | null>;
// The ticket a conversation is working on: a Jira key on its own, or which tracker it's in.
const refOf = (ticket: string | TicketRef | undefined): TicketRef | undefined => (typeof ticket === "string" ? { jira: ticket } : ticket);
// The moments being said right now. Two looks can find the same moment while the first is still
// waiting on the tracker (two merged pull requests of one conversation, seen in one look): the
// second finds it here and says nothing.
const saying = new Set<string>();
async function say(conversation: string, event: WriteEvent, ticket: TicketRef | undefined, detail: { branch?: string; url?: string }, run: string | undefined, write?: Write): Promise<string | null> {
  const t = trackerOf(ticket), id = `${conversation}|${event}`;
  if (!t || !t.writesAt(event) || saying.has(id) || said()[id]) return null;
  saying.add(id);
  let line: string | null;
  try { line = await (write ?? t.write)(event, t.key, detail); } finally { saying.delete(id); }
  if (!line) return null; // (nothing was tried: write-back is off, or the tracker isn't linked)
  // Said, or tried and refused: either way it isn't tried again on every run that follows.
  note(conversation, event);
  emit({ type: "notice", who: t.who, emoji: "🔖", depth: 0, text: line, ...(run ? { expeditionId: run } : {}) });
  return line;
}

// A run has ended (status: how). changed: whether it changed files (worked out from its
// checkpoint unless a test says).
export async function runFinished(run: string, status: string, o: { changed?: boolean; write?: Write } = {}): Promise<string | null> {
  if (status !== "done") return null;
  const turns = allTurns();
  const turn = turns.find((t) => t.expedition === run);
  if (!turn || turn.aside) return null;
  const mine = turns.filter((t) => t.thread === turn.thread);
  const ticket = trackerOf({ jira: mine.find((t) => t.jira)?.jira, linear: mine.find((t) => t.linear)?.linear });
  if (!ticket || !ticket.writesAt("review")) return null;
  if (!(o.changed ?? changedFiles(run, { sealedOnly: true }).length > 0)) return null;
  return say(turn.thread, "review", { [ticket.who === "Jira" ? "jira" : "linear"]: ticket.key }, { branch: Object.values(turn.workspaces ?? {})[0]?.branch }, run, o.write);
}

// A conversation's pull request has been merged. ticket: the ticket that conversation works on (a Jira key, or which tracker it's in).
export async function pullMerged(conversation: string, ticket: string | TicketRef | undefined, url: string, write?: Write): Promise<string | null> {
  return say(conversation, "merged", refOf(ticket), { url }, undefined, write);
}
