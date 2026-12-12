// Pure rules for the Standup view (no React): row ordering, days in status, blocked,
// needs work, Done cut-off, column colours, names, and route navigation.

import { date, weekday } from "../../../src/shared/dates.ts";
import type { Standup, StandupPerson, StandupTicket } from "../types/camp.ts";

export type ColumnTone = "todo" | "prog" | "qa" | "ready" | "done";
export type TicketMark = "story" | "bug" | "task";

export type PersonSummary = {
  inFlight: number;
  blocked: number;
  upNext: number;
  needsWork: boolean;
};

export type PersonRows = {
  rows: StandupTicket[];
  doneEarlier: number;
};

export type OpenWorkRow = {
  ticket: StandupTicket;
  // True when this sub-task is grouped visually directly below its parent Story in Open work.
  indented: boolean;
  // Set when this sub-task's parent is not in Open work (rendered as a top-level row with "↳ KEY").
  orphanParent: string | null;
};

const DAY_MS = 86_400_000;

// Start of the previous weekday (00:00:00 in the browser's local time; no holidays).
// Monday rolls back 3 days to Friday; Sunday rolls back 2 days to Friday; Tue–Sat roll back 1 day.
export function lastWorkingDayStart(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = d.getDay();
  const back = day === 1 ? 3 : day === 0 ? 2 : 1;
  d.setDate(d.getDate() - back);
  return d;
}

// Whether a ticket is in the Done (last) column and reached it before the last working day.
export function isDoneEarlier(ticket: StandupTicket, columnCount: number, now = new Date()): boolean {
  if (columnCount <= 1 || ticket.column !== columnCount - 1) return false;
  const ms = Date.parse(ticket.since);
  if (!Number.isFinite(ms)) return false;
  return ms < lastWorkingDayStart(now).getTime();
}

// Whole days since the ticket entered its current status (null when `since` is missing/invalid).
export function daysInStatus(since: string, now = new Date()): number | null {
  const ms = Date.parse(since);
  if (!Number.isFinite(ms)) return null;
  const diff = now.getTime() - ms;
  return diff <= 0 ? 0 : Math.floor(diff / DAY_MS);
}

// Label shown under a ticket's waypoint marker on the board track.
export function trackLabel(ticket: StandupTicket, columnCount: number, now = new Date()): string {
  if (ticket.column <= 0) return "not started";
  if (columnCount > 1 && ticket.column >= columnCount - 1) return "done";
  const d = daysInStatus(ticket.since, now);
  if (d === null) return "";
  return d === 0 ? "today" : `${d} d here`;
}

// Row sort rank: flagged first, then furthest along (in-flight columns descending), then first column, then Done.
export function rowRank(ticket: StandupTicket, columnCount: number): number {
  if (ticket.flagged) return 0;
  const last = columnCount - 1;
  if (columnCount > 1 && ticket.column >= last) return columnCount + 1;
  if (ticket.column <= 0) return columnCount;
  return last - ticket.column;
}

// A person's visible rows (excluding Done tickets older than the last working day), in standup order,
// plus how many older Done tickets were folded into the "done earlier" line.
export function personRows(
  tickets: readonly StandupTicket[],
  personId: string,
  columnCount: number,
  now = new Date(),
): PersonRows {
  const visible: StandupTicket[] = [];
  let doneEarlier = 0;
  for (const t of tickets) {
    if (t.assignee !== personId) continue;
    if (isDoneEarlier(t, columnCount, now)) {
      doneEarlier++;
      continue;
    }
    visible.push(t);
  }
  const rows = visible.toSorted((a, b) => rowRank(a, columnCount) - rowRank(b, columnCount));
  return { rows, doneEarlier };
}

// Count shown in "N done earlier this sprint": uses the browser-timezone cut-off on `tickets`,
// falling back to the server's `doneEarlier` map when older Done tickets weren't included in `tickets`.
export function doneEarlierFor(standup: Standup, personId: string, now = new Date()): number {
  const { doneEarlier } = personRows(standup.tickets, personId, standup.columns.length, now);
  if (doneEarlier > 0) return doneEarlier;
  const anyOldInSprint = standup.tickets.some((t) => isDoneEarlier(t, standup.columns.length, now));
  return anyOldInSprint ? 0 : (standup.doneEarlier[personId] ?? 0);
}

// Counts for a person's active standup work (excluding older Done tickets).
export function personSummary(
  tickets: readonly StandupTicket[],
  personId: string,
  columnCount: number,
  now = new Date(),
): PersonSummary {
  const last = columnCount - 1;
  let inFlight = 0;
  let blocked = 0;
  let upNext = 0;
  for (const t of tickets) {
    if (t.assignee !== personId) continue;
    if (isDoneEarlier(t, columnCount, now)) continue;
    if (t.flagged) blocked++;
    if (t.column === 0) upNext++;
    else if (columnCount > 1 && t.column < last) inFlight++;
  }
  return { inFlight, blocked, upNext, needsWork: upNext === 0 };
}

// "2 in flight · 1 blocked · 1 up next" (omits blocked when 0; says "nothing up next" when 0).
export function summaryLine(summary: PersonSummary): string {
  const parts: string[] = [`${summary.inFlight} in flight`];
  if (summary.blocked > 0) parts.push(`${summary.blocked} blocked`);
  parts.push(summary.upNext > 0 ? `${summary.upNext} up next` : "nothing up next");
  return parts.join(" · ");
}

// Semantic colour tone for any board column index, without hard-coding 5 columns.
export function columnTone(index: number, columns: readonly { name: string }[]): ColumnTone {
  const n = columns.length;
  if (n <= 1 || index <= 0) return "todo";
  if (index >= n - 1) return "done";
  const name = columns[index]?.name ?? "";
  if (/\b(qa|test|testing|review|verify|verification)\b/i.test(name)) return "qa";
  if (/\b(ready|deploy|deployment|release|stage|staging)\b/i.test(name)) return "ready";
  if (/\b(progress|doing|active|dev|build)\b/i.test(name)) return "prog";
  const middleCount = n - 2;
  const middleIdx = index - 1;
  if (middleCount === 1) return "prog";
  if (middleCount === 2) return middleIdx === 0 ? "prog" : "ready";
  const tones: ColumnTone[] = ["prog", "qa", "ready"];
  return tones[Math.min(tones.length - 1, Math.floor((middleIdx * tones.length) / middleCount))];
}

// Visual mark for a Jira issue type: story (green square), bug (red diamond), task (info square).
export function ticketMark(type: string): TicketMark {
  if (/bug|defect|incident/i.test(type)) return "bug";
  if (/story|feature|epic/i.test(type)) return "story";
  return "task";
}

// Open work rows grouped for display: sub-tasks whose parent is also in Open work appear as
// indented rows directly beneath their parent (preserving relative order); sub-tasks whose parent
// is not in Open work stay as normal top-level rows with an orphanParent key hint.
export function openWorkRows(tickets: readonly StandupTicket[], epic = "All"): OpenWorkRow[] {
  const unassigned = tickets.filter((t) => t.assignee === null);
  const unassignedByKey = new Map<string, StandupTicket>();
  for (const t of unassigned) unassignedByKey.set(t.key, t);

  const isAttachedChild = (t: StandupTicket): boolean => {
    if (!t.parent || t.parent === t.key) return false;
    const parent = unassignedByKey.get(t.parent);
    if (!parent) return false;
    return !parent.parent || parent.parent === parent.key || !unassignedByKey.has(parent.parent);
  };

  const childrenByParent = new Map<string, StandupTicket[]>();
  const topLevel: StandupTicket[] = [];
  for (const t of unassigned) {
    if (isAttachedChild(t)) {
      const parentKey = t.parent!;
      const list = childrenByParent.get(parentKey);
      if (list) list.push(t);
      else childrenByParent.set(parentKey, [t]);
    } else {
      topLevel.push(t);
    }
  }

  const rows: OpenWorkRow[] = [];
  for (const t of topLevel) {
    if (epic !== "All" && (t.parent || t.epic?.name !== epic)) continue;
    rows.push({
      ticket: t,
      indented: false,
      orphanParent: t.parent && t.parent !== t.key ? t.parent : null,
    });
    const children = childrenByParent.get(t.key);
    if (children) {
      for (const child of children) {
        rows.push({ ticket: child, indented: true, orphanParent: null });
      }
    }
  }
  return rows;
}

// Unassigned tickets in the sprint in visual order, optionally filtered by epic name ("All" = unfiltered).
export function openWorkTickets(tickets: readonly StandupTicket[], epic = "All"): StandupTicket[] {
  return openWorkRows(tickets, epic).map((r) => r.ticket);
}

// Distinct epic names present in the sprint's open work (excluding sub-tasks), in first-seen order, preceded by "All".
export function openWorkEpics(tickets: readonly StandupTicket[]): string[] {
  const seen = new Set<string>();
  const epics: string[] = ["All"];
  for (const t of tickets) {
    if (t.assignee !== null || t.parent || !t.epic?.name) continue;
    if (!seen.has(t.epic.name)) {
      seen.add(t.epic.name);
      epics.push(t.epic.name);
    }
  }
  return epics;
}

// Short label for a person in tight spaces (route stop, Prev/Next buttons, Open work button):
// first name if unique on the route, otherwise "First L.".
export function shortName(person: StandupPerson, people: readonly StandupPerson[]): string {
  const parts = person.name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return person.name.trim() || person.initials;
  const first = parts[0];
  const dup = people.some((other) => other.id !== person.id && other.name.trim().split(/\s+/)[0]?.toLowerCase() === first.toLowerCase());
  if (!dup) return first;
  const lastInitial = Array.from(parts[parts.length - 1])[0]?.toUpperCase() ?? "";
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

// Clock display as MM:SS.
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

// Month-first header date: "Fri 12/11/2026".
export function formatStandupDate(now = new Date()): string {
  return `${weekday(now, true)} ${date(now)}`;
}

// Relative age since Jira was last read.
export function formatReadAge(readAtMs: number | null, nowMs = Date.now()): string {
  if (readAtMs === null) return "";
  const mins = Math.max(0, Math.floor((nowMs - readAtMs) / 60_000));
  if (mins === 0) return "Read from Jira just now";
  return `Read from Jira ${mins} min ago`;
}

export const FOCUS_REFRESH_MS = 60_000;

// Whether the last Jira read is over a minute old and should refresh when returning to the window.
export function isReadStale(readAtMs: number | null, nowMs = Date.now()): boolean {
  return readAtMs !== null && nowMs - readAtMs > FOCUS_REFRESH_MS;
}

// Next/previous stop index (clamped to [0, peopleCount], where peopleCount is the parking lot).
export function clampStop(index: number, peopleCount: number): number {
  return Math.max(0, Math.min(peopleCount, index));
}

// Person colour slot (0..6, mapping to the crew's seven palette tokens).
export function colorSlot(index: number): number {
  return ((index % 7) + 7) % 7;
}

// Safe external ticket URL check.
export function safeHttpUrl(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

// Fisher-Yates shuffle returning a new array without mutating input.
// Accepts an injectable random source (returning [0, 1)) so callers and tests can seed it.
export function shuffleOrder<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const raw = random();
    const r = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1 - Number.EPSILON) : 0;
    const j = Math.floor(r * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
