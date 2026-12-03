// The camp's ticket trackers, in one list: Jira and Linear, each behind the same interface
// (tracker.service.ts). Whoever needs "the tracker this ticket is in" asks here, and so doesn't
// have to know there are two.
//
// Jira comes first, and the order matters in one place: a key such as ENG-12 could be either's,
// and a conversation that somehow names a ticket in both works on Jira's.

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

// Which tracker a link points into, and at which ticket: a Jira ticket's address, a Linear issue's.
// null for anything else (another site's or workspace's, a board, a project).
export function trackerOfLink(link: string): Tracked | null {
  for (const tracker of TRACKERS) { const key = tracker.keyOf(link); if (key) return { tracker, key }; }
  return null;
}

// Which tracker a key belongs to, as far as a key can say. Some say outright (MY_APP-12 is only
// ever Jira's, E-12 only ever Linear's); one that could be either's is the linked tracker's when
// only one of them is linked, and otherwise Jira's. null: no tracker's key looks like that.
export function trackerOfKey(key: string): TicketTracker | null {
  const k = String(key ?? "").trim().toUpperCase();
  const could = TRACKERS.filter((t) => t.key.test(k));
  return could.find((t) => t.connected()) ?? could[0] ?? null;
}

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
