// A conversation is marked done when the ticket it works on closes: a Jira ticket in the done
// category, a Linear issue completed or cancelled, an Outpost ticket moved to Done. You can mark one
// done yourself, or take the mark off (conversations.service.ts: markDone); this only marks the
// ones that have never been marked either way, so it never undoes what you did.
//
// Outpost's own tickets are read from the camp's file each time. Jira and Linear are asked one
// ticket at a time, a few each round, the ones asked longest ago first, so a long list of
// conversations doesn't send a burst of calls. A tracker that isn't linked, or a call that fails,
// is passed over until the next round.

import { awaitingTicket, markDoneByTicket } from "./conversations.service.js";
import { getTicket } from "./tickets.service.js";
import { trackerOf } from "../integrations/trackers.service.js";
import type { TicketTracker } from "../integrations/tracker.service.js";
import { runningWork } from "../run/queue.service.js";

export const ASK_PER_ROUND = 15;
const asked = new Map<string, number>(); // "<tracker>:<key>" → when it was last asked

type Deps = {
  waiting?: typeof awaitingTicket;
  outpostDone?: (key: string) => boolean;
  trackerFor?: (c: { jira?: string; linear?: string }) => { tracker: Pick<TicketTracker, "id" | "key" | "connected" | "closed">; key: string } | null;
  mark?: (thread: string) => boolean;
  running?: { has(id: string): boolean };
  now?: number;
};

// One round: marks what has closed, and says which conversations it marked.
export async function markClosedTickets(d: Deps = {}): Promise<string[]> {
  const busy = d.running ?? runningWork();
  const waiting = (d.waiting ?? awaitingTicket)().filter((c) => !busy.has(c.id)); // one at work now is left until it's finished
  const outpostDone = d.outpostDone ?? ((key: string) => getTicket(key)?.status === "done");
  const trackerFor = d.trackerFor ?? trackerOf;
  const mark = d.mark ?? ((thread: string) => markDoneByTicket(thread));
  const now = d.now ?? Date.now();
  const marked: string[] = [];

  // A ticket in a tracker, with every conversation working on it (two can share one).
  const remote = new Map<string, { tracker: Pick<TicketTracker, "id" | "key" | "connected" | "closed">; key: string; threads: string[] }>();
  for (const c of waiting) {
    const at = trackerFor(c);
    if (at) {
      const id = `${at.tracker.id}:${at.key}`;
      const r = remote.get(id) ?? { ...at, threads: [] };
      r.threads.push(c.id);
      remote.set(id, r);
    } else if (c.ticket && outpostDone(c.ticket) && mark(c.id)) marked.push(c.id);
  }

  const due = [...remote.entries()]
    .filter(([, r]) => r.tracker.connected() && r.tracker.key.test(r.key))
    .sort(([a], [b]) => (asked.get(a) ?? 0) - (asked.get(b) ?? 0))
    .slice(0, ASK_PER_ROUND);
  for (const [id, r] of due) {
    asked.set(id, now);
    let closed = false;
    try { closed = await r.tracker.closed(r.key); } catch { continue; /* next round */ }
    if (closed) for (const thread of r.threads) if (mark(thread)) marked.push(thread);
  }
  // Forget the ones no conversation is waiting on any more.
  for (const id of asked.keys()) if (!remote.has(id)) asked.delete(id);
  return marked;
}

export const forgetAskedForTests = () => asked.clear();
