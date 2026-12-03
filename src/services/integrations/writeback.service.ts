// Write-back to whichever tracker a conversation's ticket is in: Jira (jira.service.ts) or Linear
// (linear.service.ts). Both write at the same moments, each only when you've turned that tracker's
// write-back and that moment of it on; this picks the one the ticket belongs to.

import { writeBack, writesAt, type WriteEvent } from "./jira.service.js";
import { linearWriteBack, linearWritesAt } from "./linear.service.js";

// A conversation's ticket in another tracker: at most one of these is set.
export type TicketRef = { jira?: string; linear?: string };
type Write = (event: WriteEvent, key: string | undefined, detail?: { branch?: string; url?: string }) => Promise<string | null>;
export type Tracker = { who: "Jira" | "Linear"; key: string; writesAt: (event: WriteEvent) => boolean; write: Write };

export function trackerOf(ref: TicketRef | undefined): Tracker | null {
  if (ref?.jira) return { who: "Jira", key: ref.jira, writesAt, write: writeBack };
  if (ref?.linear) return { who: "Linear", key: ref.linear, writesAt: linearWritesAt, write: linearWriteBack };
  return null;
}

// What was written, in a line for you, with whose it was; or null when nothing was.
export async function writeBackTo(event: WriteEvent, ref: TicketRef | undefined, detail: { branch?: string; url?: string } = {}): Promise<{ who: Tracker["who"]; text: string } | null> {
  const t = trackerOf(ref);
  if (!t) return null;
  const text = await t.write(event, t.key, detail);
  return text ? { who: t.who, text } : null;
}
