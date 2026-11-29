// Where a ticket stands, said honestly: how long it's been quiet, whether it's yours to move or
// waiting on someone else, and whether a conversation here names it. Pure, so the page (Home,
// the Tickets page) and the brief (brief.service.ts) say the same thing from the same rules.

import { DAY_MS } from "../utils/time.js";

// A ticket that isn't done and hasn't changed in this many days is called quiet.
export const QUIET_DAYS = 30;

// "quiet for 5 months": how long a ticket that isn't done has gone unchanged, once that's
// QUIET_DAYS or more (null: it's changed lately, it's done, or there's no date to go by).
export function quietFor(updated: string | null | undefined, done: boolean, now: Date | number = Date.now()): string | null {
  if (done || !updated) return null;
  const at = new Date(updated).getTime();
  if (Number.isNaN(at)) return null;
  const days = Math.floor((new Date(now).getTime() - at) / DAY_MS);
  if (days < QUIET_DAYS) return null;
  const years = Math.floor(days / 365), months = Math.floor(days / 30);
  const span = years >= 1 ? (years === 1 ? "a year" : `${years} years`) : months <= 1 ? "a month" : `${months} months`;
  return `quiet for ${span}`;
}

// Statuses that mean the ticket is with someone else now: in review, in QA or testing, ready to
// deploy, waiting on a reply. Jira's own status categories are only to do, in progress and done
// (review and QA are "in progress" there), so these are told apart by the status's name. The one
// list of them: add a workflow's own wording here.
export const WAITING_ON_OTHERS: RegExp[] = [
  /\breview/i, /\bQA\b/i, /\btest/i, /\bverif/i, /\bvalidat/i, /\bapprov/i, /\bsign[- ]?off\b/i, /\bUAT\b/i,
  /\bdeploy/i, /\brelease/i, /\bstaging\b/i, /\bmerge/i, /\bready for\b/i,
  /\bblocked\b/i, /\bon hold\b/i, /\bwaiting\b/i, /\bawaiting\b/i, /\bpending\b/i, /\bfeedback\b/i,
];
// Is a ticket that isn't done waiting on someone else? (A done one is neither: it's left out.)
export const waitsOnOthers = (status: string | null | undefined): boolean => !!status && WAITING_ON_OTHERS.some((r) => r.test(status));

// Does this text name the ticket's key, as a whole key (MP-544, mp-544; not MP-5440 or XMP-544)?
export function namesKey(text: string | null | undefined, key: string): boolean {
  if (!text || !key) return false;
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${k}(?![0-9])`, "i").test(text);
}
