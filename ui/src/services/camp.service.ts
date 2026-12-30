// The page's connection to the camp: the panels' state (/api/state) and the live event stream.

import { CREW_BROWSING, PROCS_CHANGED, RUN_DONE, RUN_ENDED, sayMoment, type RunEnded, SIDE_CHANGED, WALK_CHANGED, CHECKS_CHANGED } from "./bus.service.ts";
import { askNotifyTitle } from "../feed/asks.ts";
import type { FeedStore } from "../feed/store.ts";
import { spaced } from "../utils/format.ts";
import { loadNotes } from "../stores/notes.store.ts";
import { loadTickets } from "../stores/tickets.store.ts";
import { notify } from "./notifications.service.ts";
import type { CampEvent } from "../types/camp.ts";

import { w } from "../utils/words.ts";
import { outpostName } from "../config/outpost.ts";
// "offline": the stream has been down long enough that the camp has most likely been stopped.
// The page keeps trying quietly; the header says what to do meanwhile.
export type Connection = "connecting" | "live" | "reconnecting" | "offline";

// One event from the stream: into the feed, plus what the feed itself doesn't do (pings, and
// reloading the panels when something they show has changed).
export function handleEvent(store: FeedStore, e: CampEvent, opts: { replaying: boolean; refresh: () => void }) {
  const before = store.getState();
  if (!store.apply(e)) return;
  if (e.type === "ask" && !opts.replaying) notify(`${outpostName()}: ${askNotifyTitle(e.kind, e.jira)}`, e.body);
  if (e.type === "expedition_end") {
    const started = before.open[e.id]?.started;
    if (started && Date.now() - started > 60_000 && !opts.replaying) notify(`${outpostName()}: ${w("expedition")} ${e.status === "done" ? "finished" : spaced(e.status)}`, e.text, e.status === "done" ? "done" : "fail");
    if (e.status === "done" && !opts.replaying) window.dispatchEvent(new Event(RUN_DONE));
    window.dispatchEvent(new CustomEvent<RunEnded>(RUN_ENDED, { detail: { id: e.id, status: e.status, text: e.text ?? "" } }));
    if (!opts.replaying && (e.status === "done" || e.status === "error")) sayMoment(e.status === "done" ? "done" : "failed");
  }
  // A crew member opened a page: said to the page, for the row under their step. (The Claude Code runtime names its tools mcp__camp__browser_open.)
  if (e.type === "tool" && !opts.replaying && /(^|__)browser_open$/.test(e.tool)) window.dispatchEvent(new Event(CREW_BROWSING));
  // For a decoration's visitors: an expedition set out, or a quest's work was merged back in.
  if (e.type === "expedition_start" && !opts.replaying && !e.chat) sayMoment("start");
  if (e.type === "quest_tree" && e.state === "merged" && !opts.replaying) sayMoment("merged");
  // A crew member's background process started, came up or ended: the Terminal pane's list is asked for again.
  if (e.type === "process" && !opts.replaying) window.dispatchEvent(new Event(PROCS_CHANGED));
  // "changed" includes the queue: something started, finished, or was stopped.
  if (e.type === "expedition_end" || e.type === "job" || e.type === "changed") opts.refresh();
  // A thumb, given in this tab or another: the header's count of runs to rate is one fewer.
  if (e.type === "feedback" && !opts.replaying) opts.refresh();
  // The camp changed a note itself (a ticket it was writing is done): the Notes panel reads them again.
  if (e.type === "changed" && e.what === "notes") void loadNotes();
  // A side question was asked or answered (in this tab or another): the Side panel reads its thread again.
  if (e.type === "changed" && e.what === "side") window.dispatchEvent(new Event(SIDE_CHANGED));
  // A walkthrough started building or ended: the cards that show one read where it stands again.
  if (e.type === "changed" && e.what === "walkthrough") window.dispatchEvent(new Event(WALK_CHANGED));
  // The checks a conversation is watching moved on. (A run starting or ending does it too: the button under
  // failed ones goes once the conversation has moved on.)
  if (!opts.replaying && ((e.type === "changed" && e.what === "checks") || e.type === "expedition_start" || e.type === "expedition_end")) window.dispatchEvent(new Event(CHECKS_CHANGED));
  if (e.type === "checks" && !opts.replaying) notify(`${outpostName()}: ${e.outcome === "passed" ? "checks passed" : e.outcome === "failed" ? "checks failed" : "checks"}`, e.text, e.outcome === "passed" || e.outcome === "merged" ? "done" : "fail");
  // Outpost tickets changed (filed by the crew, or moved along as their work started or merged).
  if (e.type === "changed" && e.what === "tickets") void loadTickets();
}
