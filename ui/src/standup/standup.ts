// Pure rules for the Standup view (no React): row ordering, days in status, blocked,
// needs work, Done cut-off, column colours, names, and route navigation.

import { date, weekday } from "../../../src/shared/dates.ts";
import { setPersonGroup, type StandupGroup, type StandupGroupsState } from "../stores/standup.store.ts";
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

// ---------- Team groups: contiguous runs, grouped shuffle, and group-safe manual reorder ----------

export const UNGROUPED_LABEL = "Ungrouped";

export type RouteGroupRun = {
  id: string | null; // null = Ungrouped bucket
  name: string;
  color: number | null; // palette index 0..GROUP_PALETTE_SIZE-1, or null for Ungrouped
  locked: boolean; // true when this named group has its position locked on shuffle
  start: number; // inclusive index into people
  end: number;   // inclusive index into people
  people: StandupPerson[];
};

function groupLookup(groupsState: StandupGroupsState): Map<string, StandupGroup> {
  const map = new Map<string, StandupGroup>();
  for (const g of groupsState.groups) map.set(g.id, g);
  return map;
}

export function personGroup(
  personId: string,
  groupsState: StandupGroupsState,
  byId: ReadonlyMap<string, StandupGroup> = groupLookup(groupsState),
): StandupGroup | null {
  const gId = groupsState.members[personId];
  if (!gId) return null;
  return byId.get(gId) ?? null;
}

// True when at least one visible person on the route belongs to an existing group.
export function hasGroupedPeople(
  people: readonly StandupPerson[],
  groupsState: StandupGroupsState,
): boolean {
  if (groupsState.groups.length === 0) return false;
  const byId = groupLookup(groupsState);
  return people.some((p) => personGroup(p.id, groupsState, byId) !== null);
}

// Reorder visible people so each named group forms one contiguous run (ordered by each group's
// first appearance in `people`) and all ungrouped visible people sit together after unpinned groups
// (preserving Ungrouped ahead of trailing pinned groups that already sit after it).
// Never mutates input; returns an identical copy when nobody on the route is grouped.
export function orderPeopleByGroups(
  people: readonly StandupPerson[],
  groupsState: StandupGroupsState,
): StandupPerson[] {
  if (people.length <= 1 || groupsState.groups.length === 0) return [...people];
  const byId = groupLookup(groupsState);
  const groupOrder: string[] = [];
  const groupFirstIndex = new Map<string, number>();
  const buckets = new Map<string, StandupPerson[]>();
  const ungrouped: StandupPerson[] = [];
  let firstUngroupedIndex = -1;

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const g = personGroup(p.id, groupsState, byId);
    if (!g) {
      if (firstUngroupedIndex < 0) firstUngroupedIndex = i;
      ungrouped.push(p);
      continue;
    }
    let list = buckets.get(g.id);
    if (!list) {
      list = [];
      buckets.set(g.id, list);
      groupOrder.push(g.id);
      groupFirstIndex.set(g.id, i);
    }
    list.push(p);
  }

  if (groupOrder.length === 0) return [...people];

  let split = groupOrder.length;
  if (firstUngroupedIndex >= 0) {
    while (split > 0) {
      const gId = groupOrder[split - 1];
      const g = byId.get(gId);
      const firstIdx = groupFirstIndex.get(gId) ?? -1;
      if (!g?.pinLast || firstIdx < firstUngroupedIndex) break;
      split--;
    }
  }

  const out: StandupPerson[] = [];
  for (let i = 0; i < split; i++) {
    const list = buckets.get(groupOrder[i]);
    if (list) out.push(...list);
  }
  out.push(...ungrouped);
  for (let i = split; i < groupOrder.length; i++) {
    const list = buckets.get(groupOrder[i]);
    if (list) out.push(...list);
  }
  return out;
}

// Contiguous group runs across the current route order (one run per consecutive span of the
// same group or Ungrouped). When `people` has been normalized with `orderPeopleByGroups`,
// every group appears once and Ungrouped sits at the end.
export function routeGroupRuns(
  people: readonly StandupPerson[],
  groupsState: StandupGroupsState,
): RouteGroupRun[] {
  if (people.length === 0) return [];
  const byId = groupLookup(groupsState);
  const runs: RouteGroupRun[] = [];

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const g = personGroup(p.id, groupsState, byId);
    const id = g ? g.id : null;
    const prev = runs[runs.length - 1];
    if (prev && prev.id === id) {
      prev.end = i;
      prev.people.push(p);
    } else {
      runs.push({
        id,
        name: g ? g.name : UNGROUPED_LABEL,
        color: g ? g.color : null,
        locked: g ? Boolean(g.pinLast) : false,
        start: i,
        end: i,
        people: [p],
      });
    }
  }
  return runs;
}

// Seedable grouped shuffle:
// - Locked groups (`pinLast: true`) stay at their current slot index in the group order.
// - Unlocked named groups shuffle across the remaining free slots (before Ungrouped).
// - Ungrouped is not lockable and sits in the last remaining free slot (after unlocked real
//   groups — so after all real groups unless trailing slot(s) are locked).
// - Members shuffle inside EVERY group (locked, unlocked, and Ungrouped).
// - Only operates on the passed visible `people` (hidden people stay hidden).
// - When nobody is assigned to a group, behaves identically to `shuffleOrder(people, random)`.
export function shuffleGroupedPeople(
  people: readonly StandupPerson[],
  groupsState: StandupGroupsState,
  random: () => number = Math.random,
): StandupPerson[] {
  if (people.length < 2) return [...people];
  if (!hasGroupedPeople(people, groupsState)) {
    return shuffleOrder(people, random);
  }

  const normalized = orderPeopleByGroups(people, groupsState);
  const runs = routeGroupRuns(normalized, groupsState);
  const slotted: (RouteGroupRun | null)[] = runs.map((r) => (r.locked ? r : null));
  const freeSlots: number[] = [];
  const unlockedNamed: RouteGroupRun[] = [];
  let ungroupedRun: RouteGroupRun | null = null;

  for (let i = 0; i < runs.length; i++) {
    if (slotted[i]) continue;
    freeSlots.push(i);
    if (runs[i].id === null) ungroupedRun = runs[i];
    else unlockedNamed.push(runs[i]);
  }

  const namedSlots = ungroupedRun ? freeSlots.slice(0, -1) : freeSlots;
  if (ungroupedRun && freeSlots.length > 0) {
    slotted[freeSlots[freeSlots.length - 1]] = ungroupedRun;
  }

  const shuffledNamed = shuffleOrder(unlockedNamed, random);
  for (let i = 0; i < namedSlots.length; i++) {
    slotted[namedSlots[i]] = shuffledNamed[i] ?? null;
  }

  const out: StandupPerson[] = [];
  for (const run of slotted) {
    if (run) out.push(...shuffleOrder(run.people, random));
  }
  return out;
}

// Reorder visible people so named groups follow `orderedGroupIds`, preserving member order
// within each group. Ungrouped sits after unlocked groups and before any trailing locked groups
// (when at least one unlocked group precedes them, so dragging a locked group like Exec to the
// bottom places it last, while locking every group doesn't push Ungrouped to the front).
export function applyGroupOrderToPeople(
  people: readonly StandupPerson[],
  orderedGroupIds: readonly string[],
  groupsState: StandupGroupsState,
): StandupPerson[] {
  if (people.length <= 1 || groupsState.groups.length === 0) return [...people];
  const byId = groupLookup(groupsState);
  const buckets = new Map<string, StandupPerson[]>();
  const ungrouped: StandupPerson[] = [];

  for (const p of people) {
    const g = personGroup(p.id, groupsState, byId);
    if (!g) {
      ungrouped.push(p);
      continue;
    }
    const list = buckets.get(g.id);
    if (list) list.push(p);
    else buckets.set(g.id, [p]);
  }

  if (buckets.size === 0) return [...people];

  const visibleOrder: string[] = [];
  const seen = new Set<string>();
  for (const id of orderedGroupIds) {
    if (buckets.has(id) && !seen.has(id)) {
      seen.add(id);
      visibleOrder.push(id);
    }
  }
  for (const id of buckets.keys()) {
    if (!seen.has(id)) visibleOrder.push(id);
  }

  let split = visibleOrder.length;
  while (split > 0 && byId.get(visibleOrder[split - 1])?.pinLast) {
    split--;
  }
  if (split === 0) split = visibleOrder.length;

  const out: StandupPerson[] = [];
  for (let i = 0; i < split; i++) {
    const list = buckets.get(visibleOrder[i]);
    if (list) out.push(...list);
  }
  out.push(...ungrouped);
  for (let i = split; i < visibleOrder.length; i++) {
    const list = buckets.get(visibleOrder[i]);
    if (list) out.push(...list);
  }
  return out;
}

// Move a person one step up or down without breaking group contiguity.
// When groups are in use, refuses to cross a group boundary (use `moveGroupRun` to reorder groups).
export function movePersonWithinGroup(
  people: readonly StandupPerson[],
  index: number,
  delta: -1 | 1,
  groupsState: StandupGroupsState,
): StandupPerson[] {
  const target = index + delta;
  if (index < 0 || index >= people.length || target < 0 || target >= people.length) {
    return [...people];
  }
  const byId = groupLookup(groupsState);
  const fromGroup = personGroup(people[index].id, groupsState, byId)?.id ?? null;
  const toGroup = personGroup(people[target].id, groupsState, byId)?.id ?? null;
  if (fromGroup !== toGroup) return [...people];
  const next = [...people];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

// Move a whole named group run one slot earlier or later among named groups.
export function moveGroupRun(
  people: readonly StandupPerson[],
  groupId: string,
  delta: -1 | 1,
  groupsState: StandupGroupsState,
): StandupPerson[] {
  const normalized = orderPeopleByGroups(people, groupsState);
  const runs = routeGroupRuns(normalized, groupsState);
  const named = runs.filter((r): r is RouteGroupRun & { id: string } => r.id !== null).map((r) => r.id);
  const idx = named.indexOf(groupId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= named.length) return normalized;
  const reordered = [...named];
  [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
  return applyGroupOrderToPeople(normalized, reordered, groupsState);
}

// Drag-reorder a whole named group before or after another named group on the route.
export function reorderGroupRun(
  people: readonly StandupPerson[],
  groupId: string,
  targetGroupId: string,
  after: boolean,
  groupsState: StandupGroupsState,
): StandupPerson[] {
  const normalized = orderPeopleByGroups(people, groupsState);
  if (groupId === targetGroupId) return normalized;
  const runs = routeGroupRuns(normalized, groupsState);
  const named = runs.filter((r): r is RouteGroupRun & { id: string } => r.id !== null).map((r) => r.id);
  if (!named.includes(groupId)) return normalized;
  const rest = named.filter((id) => id !== groupId);
  const at = rest.indexOf(targetGroupId);
  if (at < 0) return normalized;
  const insertAt = at + (after ? 1 : 0);
  const reordered = [...rest.slice(0, insertAt), groupId, ...rest.slice(insertAt)];
  return applyGroupOrderToPeople(normalized, reordered, groupsState);
}

export type MemberDropTarget =
  | { kind: "group"; groupId: string | null }
  | { kind: "member"; personId: string; after: boolean };

// Move a member via drag-and-drop (or group assignment) onto a team (or Ungrouped) or directly
// before/after another member. Returns updated visible route order and group membership without
// mutating inputs.
export function moveMemberOnRoute(
  people: readonly StandupPerson[],
  groupsState: StandupGroupsState,
  memberId: string,
  target: MemberDropTarget,
): { people: StandupPerson[]; groupsState: StandupGroupsState } {
  const normalized = orderPeopleByGroups(people, groupsState);
  const moved = normalized.find((p) => p.id === memberId);
  if (!moved) return { people: normalized, groupsState };

  const byId = groupLookup(groupsState);
  const currentGroupId = personGroup(memberId, groupsState, byId)?.id ?? null;

  if (target.kind === "member") {
    if (target.personId === memberId) return { people: normalized, groupsState };
    const targetPerson = normalized.find((p) => p.id === target.personId);
    if (!targetPerson) return { people: normalized, groupsState };
    const targetGroupId = personGroup(target.personId, groupsState, byId)?.id ?? null;
    const nextGroups = setPersonGroup(groupsState, memberId, targetGroupId);
    const rest = normalized.filter((p) => p.id !== memberId);
    const at = rest.findIndex((p) => p.id === target.personId);
    if (at < 0) return { people: normalized, groupsState };
    const insertAt = at + (target.after ? 1 : 0);
    const inserted = [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)];
    return { people: orderPeopleByGroups(inserted, nextGroups), groupsState: nextGroups };
  }

  // target.kind === "group"
  const targetGroupId = target.groupId && byId.has(target.groupId) ? target.groupId : null;
  if (target.groupId !== null && targetGroupId === null) {
    return { people: normalized, groupsState };
  }
  if (currentGroupId === targetGroupId) {
    return { people: normalized, groupsState };
  }

  const nextGroups = setPersonGroup(groupsState, memberId, targetGroupId);
  const rest = normalized.filter((p) => p.id !== memberId);
  const restById = groupLookup(nextGroups);

  // If the target group (or Ungrouped) already has visible members, append right after the last one.
  let lastInTarget = -1;
  for (let i = 0; i < rest.length; i++) {
    const gId = personGroup(rest[i].id, nextGroups, restById)?.id ?? null;
    if (gId === targetGroupId) lastInTarget = i;
  }
  if (lastInTarget >= 0) {
    const inserted = [...rest.slice(0, lastInTarget + 1), moved, ...rest.slice(lastInTarget + 1)];
    return { people: orderPeopleByGroups(inserted, nextGroups), groupsState: nextGroups };
  }

  // Target group (or Ungrouped) had no visible members yet: place it according to groupsState.groups order.
  const restNamedOrder = routeGroupRuns(rest, nextGroups)
    .filter((r): r is RouteGroupRun & { id: string } => r.id !== null)
    .map((r) => r.id);

  if (targetGroupId === null) {
    return {
      people: applyGroupOrderToPeople([...rest, moved], restNamedOrder, nextGroups),
      groupsState: nextGroups,
    };
  }

  const groupIndex = new Map(nextGroups.groups.map((g, i) => [g.id, i]));
  const targetOrderIdx = groupIndex.get(targetGroupId) ?? nextGroups.groups.length;
  const insertPos = restNamedOrder.findIndex((id) => (groupIndex.get(id) ?? Infinity) > targetOrderIdx);
  const mergedOrder = insertPos < 0
    ? [...restNamedOrder, targetGroupId]
    : [...restNamedOrder.slice(0, insertPos), targetGroupId, ...restNamedOrder.slice(insertPos)];

  return {
    people: applyGroupOrderToPeople([...rest, moved], mergedOrder, nextGroups),
    groupsState: nextGroups,
  };
}

// Aggregate active sprint counts across all visible people (for the All view header).
export function teamSummary(
  tickets: readonly StandupTicket[],
  people: readonly StandupPerson[],
  columnCount: number,
  now = new Date(),
): PersonSummary {
  let inFlight = 0;
  let blocked = 0;
  let upNext = 0;
  for (const p of people) {
    const s = personSummary(tickets, p.id, columnCount, now);
    inFlight += s.inFlight;
    blocked += s.blocked;
    upNext += s.upNext;
  }
  return { inFlight, blocked, upNext, needsWork: false };
}
