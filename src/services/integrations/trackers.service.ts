// The camp's ticket trackers, in one list: Jira and Linear, each behind the same interface
// (tracker.service.ts). Whoever needs "the tracker this ticket is in" asks here, and so doesn't
// have to know there are two.
//
// Jira comes first, and the order matters in one place: a conversation works on one ticket, so
// one that somehow names a ticket in both trackers works on Jira's. Nothing here guesses a tracker
// from a key (ENG-12 could be either's): a ticket carries its tracker.

import type { Tool } from "../../tools/tools.tool.js";
import { jiraTracker } from "./jira.service.js";
import { linearTracker } from "./linear.service.js";
import type { TicketIn, TicketTracker, TrackerId } from "./tracker.service.js";

export const TRACKERS: readonly TicketTracker[] = [jiraTracker, linearTracker];
export const trackerNamed = (id: TrackerId): TicketTracker => TRACKERS.find((t) => t.id === id)!;
// The ones that are linked now.
export const connectedTrackers = (): TicketTracker[] => TRACKERS.filter((t) => t.connected());
// The crew's tools for them (each says so itself when it isn't linked).
export const trackerTools = (): Tool[] => TRACKERS.map((t) => t.tool());

// A ticket, with the tracker it's in.
export type Tracked = { tracker: TicketTracker; key: string };

// The ticket a conversation works on ({ jira } or { linear }), with its tracker.
export function trackerOf(ticket: TicketIn | undefined): Tracked | null {
  for (const tracker of TRACKERS) { const key = ticket?.[tracker.id]; if (key) return { tracker, key }; }
  return null;
}

// The one ticket among what a message named ({ jira: "APP-123" } or { linear: "ENG-12" }): each
// checked against its tracker's keys and put in capitals. A conversation works on one ticket, so
// the first tracker's wins if more than one was sent.
export function oneTicket(sent: TicketIn): TicketIn {
  for (const t of TRACKERS) {
    const key = sent[t.id]?.toUpperCase();
    if (key !== undefined && t.key.test(key)) return { [t.id]: key };
  }
  return {};
}
