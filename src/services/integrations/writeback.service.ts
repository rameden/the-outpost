// Write-back to whichever tracker a conversation's ticket is in (trackers.service.ts picks it).
// Both write at the same moments, each only when you've turned that tracker's write-back and that
// moment of it on.

import type { TicketIn, TicketTracker, WriteDetail, WriteEvent } from "./tracker.service.js";
import { trackerOf } from "./trackers.service.js";

// What was written, in a line for you, with whose it was; or null when nothing was.
export async function writeBackTo(event: WriteEvent, ticket: TicketIn | undefined, detail: WriteDetail = {}): Promise<{ who: TicketTracker["name"]; text: string } | null> {
  const t = trackerOf(ticket);
  if (!t) return null;
  const text = await t.tracker.writeBack(event, t.key, detail);
  return text ? { who: t.tracker.name, text } : null;
}
