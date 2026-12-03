// The two moments of ticket write-back that nobody clicks for, for a Jira ticket or a Linear issue
// (jira.service.ts and linear.service.ts have the writing itself; trackers.service.ts picks which):
//
//   - ready to look over: a run in a conversation that was started from a ticket has finished
//     cleanly and changed files. Said once per conversation: the fixes that follow don't each
//     leave a comment.
//   - merged: the pull request of a worktree that conversation worked in has been merged (the
//     pull-request watch in pulls.service.ts sees it happen).
//
// Both write only when write-back and that moment of it are on, in the camp's own fixed words. What has been said is
// kept in camp/jira-moments.json, so a restart (or the same merge seen twice) doesn't say it again.
// It's noted there before the tracker is written to, and taken back if nothing was written: a stop
// between the two then leaves a moment unsaid, never said twice.

import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { changedFiles } from "../run/checkpoints.service.js";
import { emit } from "../run/events.service.js";
import type { TicketIn, WriteDetail, WriteEvent } from "./tracker.service.js";
import { trackerOf } from "./trackers.service.js";
import { allTurns } from "../../stores/threads.store.js";

export const MOMENTS_PATH = "camp/jira-moments.json";
const KEEP = 400;
type Said = Record<string, string>; // "<conversation>|<moment>" → when it was said

const said = (): Said => { const kept = readJsonFile(MOMENTS_PATH, {}); return kept && typeof kept === "object" && !Array.isArray(kept) ? kept as Said : {}; };
function note(conversation: string, event: WriteEvent) {
  const all = Object.entries({ ...said(), [`${conversation}|${event}`]: new Date().toISOString() });
  writeJsonAtomic(MOMENTS_PATH, Object.fromEntries(all.slice(-KEEP)));
}
function forget(conversation: string, event: WriteEvent) {
  const { [`${conversation}|${event}`]: _gone, ...rest } = said();
  writeJsonAtomic(MOMENTS_PATH, rest);
}
// write: in place of the tracker's own writing (a test's).
type Write = (event: WriteEvent, key: string | undefined, detail?: WriteDetail) => Promise<string | null>;
// The ticket a conversation is working on: a Jira key on its own, or which tracker it's in.
const refOf = (ticket: string | TicketIn | undefined): TicketIn | undefined => (typeof ticket === "string" ? { jira: ticket } : ticket);
// The moments being said right now. Two looks can find the same moment while the first is still
// waiting on the tracker (two merged pull requests of one conversation, seen in one look): the
// second finds it here and says nothing.
const saying = new Set<string>();
async function say(conversation: string, event: WriteEvent, ticket: TicketIn | undefined, detail: WriteDetail, run: string | undefined, write?: Write): Promise<string | null> {
  const t = trackerOf(ticket), id = `${conversation}|${event}`;
  if (!t || !t.tracker.writesAt(event) || saying.has(id) || said()[id]) return null;
  saying.add(id);
  let line: string | null = null;
  try {
    // Noted first: once the tracker has the comment, nothing that happens here can make it say it again.
    note(conversation, event);
    line = await (write ?? t.tracker.writeBack)(event, t.key, detail);
  } finally {
    // Nothing was tried (write-back is off, or the tracker isn't linked), or the writing threw: not said, so the note goes.
    // Said, or tried and refused (a line says so): either way it isn't tried again on every run that follows.
    try { if (!line) forget(conversation, event); } finally { saying.delete(id); }
  }
  if (!line) return null;
  emit({ type: "notice", who: t.tracker.name, emoji: "🔖", depth: 0, text: line, ...(run ? { expeditionId: run } : {}) });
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
  if (!ticket || !ticket.tracker.writesAt("review")) return null;
  if (!(o.changed ?? changedFiles(run, { sealedOnly: true }).length > 0)) return null;
  return say(turn.thread, "review", { [ticket.tracker.id]: ticket.key }, { branch: Object.values(turn.workspaces ?? {})[0]?.branch }, run, o.write);
}

// A conversation's pull request has been merged. ticket: the ticket that conversation works on (a Jira key, or which tracker it's in).
export async function pullMerged(conversation: string, ticket: string | TicketIn | undefined, url: string, write?: Write): Promise<string | null> {
  return say(conversation, "merged", refOf(ticket), { url }, undefined, write);
}
