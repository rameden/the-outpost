// Today's standup state, kept in this browser for the calendar day: who has spoken
// and the parking lot. Resets automatically on a new day.
// Who has spoken is one round of the standup: it also starts again once the view has been
// closed for ROUND_LAPSE_MS, so a later look doesn't carry over an earlier round.

import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";

export type ParkingTopic = {
  id: string;
  text: string;
  by: string;
};

export type StandupDayState = {
  day: string;
  spoken: string[]; // Jira accountIds who have spoken today
  lot: ParkingTopic[];
};

// How long the view can be closed before the round (who has spoken) starts again.
export const ROUND_LAPSE_MS = 30 * 60 * 1000;

const STORAGE_KEY = "camp-standup-day";

export function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function emptyStandupDay(now = new Date()): StandupDayState {
  return { day: todayKey(now), spoken: [], lot: [] };
}

function parseTopic(raw: unknown, idx: number): ParkingTopic | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const text = typeof r.text === "string" ? r.text.trim() : "";
  if (!text) return null;
  const by = typeof r.by === "string" && r.by.trim() ? r.by.trim() : "the team";
  const id = typeof r.id === "string" && r.id ? r.id : `topic-${idx}`;
  return { id, text, by };
}

export function loadStandupDay(now = new Date()): StandupDayState {
  const today = todayKey(now);
  const raw = storeGet(STORAGE_KEY);
  if (!raw) return emptyStandupDay(now);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyStandupDay(now);
    const obj = parsed as Record<string, unknown>;
    if (obj.day !== today) return emptyStandupDay(now);

    const spoken = Array.isArray(obj.spoken)
      ? [...new Set(obj.spoken.filter((s): s is string => typeof s === "string" && s.length > 0))]
      : [];

    const lot: ParkingTopic[] = [];
    if (Array.isArray(obj.lot)) {
      obj.lot.forEach((item, idx) => {
        const t = parseTopic(item, idx);
        if (t) lot.push(t);
      });
    }

    // `seen` is when the view last saved; legacy clock fields (`secs`, `total`) are ignored.
    const seen = typeof obj.seen === "number" && Number.isFinite(obj.seen) ? obj.seen : null;
    const lapsed = seen === null || now.getTime() - seen > ROUND_LAPSE_MS;
    if (lapsed) return { day: today, spoken: [], lot };

    return { day: today, spoken, lot };
  } catch {
    return emptyStandupDay(now);
  }
}

export function saveStandupDay(state: StandupDayState, nowMs = Date.now()): void {
  storeSet(STORAGE_KEY, JSON.stringify({ ...state, seen: nowMs }));
}

// A new round: nobody has spoken. The parking lot stays.
export function restartStandupRound(state: StandupDayState): StandupDayState {
  return { ...state, spoken: [] };
}

export function clearStandupDay(): void {
  storeRemove(STORAGE_KEY);
}

export function markPersonSpoken(state: StandupDayState, personId: string): StandupDayState {
  if (!personId || state.spoken.includes(personId)) return state;
  return { ...state, spoken: [...state.spoken, personId] };
}

export function addParkingTopic(state: StandupDayState, text: string, by: string): StandupDayState {
  const clean = text.trim();
  if (!clean) return state;
  const id = `lot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  return { ...state, lot: [...state.lot, { id, text: clean, by: by.trim() || "the team" }] };
}

export function removeParkingTopic(state: StandupDayState, id: string): StandupDayState {
  return { ...state, lot: state.lot.filter((t) => t.id !== id) };
}

// ---------- Per-board Parking Lot notes ----------
// Kept in this browser per Jira board (separate from the sidebar's camp/notes.json),
// persisted across calendar days so follow-ups and board notes survive between standups.

export type StandupNote = {
  id: string;
  title: string;
  text: string;
  created: string;
  updated: string;
};

const NOTES_KEY_PREFIX = "camp-standup-notes-";
const GROUPS_KEY_PREFIX = "camp-standup-groups-";
const MAX_NOTE_TITLE = 120;
const MAX_GROUP_NAME = 40;

export const GROUP_PALETTE_SIZE = 6;
export const SUGGESTED_STANDUP_GROUPS = ["Engineers", "QA", "UX", "Exec"] as const;

function boardKeySuffix(boardId: number | null | undefined): string {
  return typeof boardId === "number" && Number.isInteger(boardId) && boardId > 0
    ? String(boardId)
    : "default";
}

export function standupNotesKey(boardId: number | null | undefined): string {
  return `${NOTES_KEY_PREFIX}${boardKeySuffix(boardId)}`;
}

export function isStandupNoteEmpty(note: Pick<StandupNote, "title" | "text">): boolean {
  return !note.title.trim() && !note.text.trim();
}

function newStandupNoteId(): string {
  const bytes = new Uint8Array(6);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `sn-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function parseStandupNote(raw: unknown): StandupNote | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  if (!id) return null;
  const title = typeof r.title === "string" ? r.title.slice(0, MAX_NOTE_TITLE) : "";
  const text = typeof r.text === "string" ? r.text : "";
  if (!title.trim() && !text.trim()) return null;
  const fallback = new Date(0).toISOString();
  const created = typeof r.created === "string" && r.created ? r.created : fallback;
  const updated = typeof r.updated === "string" && r.updated ? r.updated : created;
  return { id, title, text, created, updated };
}

const newestUpdatedFirst = (a: StandupNote, b: StandupNote) => b.updated.localeCompare(a.updated);

export function loadStandupNotes(boardId: number | null | undefined): StandupNote[] {
  const raw = storeGet(standupNotesKey(boardId));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const notes: StandupNote[] = [];
    for (const item of parsed) {
      const n = parseStandupNote(item);
      if (n && !seen.has(n.id)) {
        seen.add(n.id);
        notes.push(n);
      }
    }
    return notes.toSorted(newestUpdatedFirst);
  } catch {
    return [];
  }
}

export function saveStandupNotes(boardId: number | null | undefined, notes: readonly StandupNote[]): void {
  const key = standupNotesKey(boardId);
  const kept = notes.filter((n) => !isStandupNoteEmpty(n));
  if (kept.length === 0) {
    storeRemove(key);
    return;
  }
  storeSet(key, JSON.stringify(kept));
}

export function clearStandupNotes(boardId?: number | null): void {
  storeRemove(standupNotesKey(boardId));
}

export function createStandupNote(
  notes: readonly StandupNote[],
  init: { title?: string; text?: string } = {},
  now = new Date(),
): { notes: StandupNote[]; note: StandupNote } {
  const stamp = now.toISOString();
  const note: StandupNote = {
    id: newStandupNoteId(),
    title: (init.title ?? "").slice(0, MAX_NOTE_TITLE),
    text: init.text ?? "",
    created: stamp,
    updated: stamp,
  };
  return { notes: [note, ...notes], note };
}

export function updateStandupNote(
  notes: readonly StandupNote[],
  id: string,
  change: { title?: string; text?: string },
  now = new Date(),
): StandupNote[] {
  const existing = notes.find((n) => n.id === id);
  if (!existing) return [...notes];
  const updatedNote: StandupNote = {
    ...existing,
    ...(change.title !== undefined ? { title: change.title.slice(0, MAX_NOTE_TITLE) } : {}),
    ...(change.text !== undefined ? { text: change.text } : {}),
    updated: now.toISOString(),
  };
  return [updatedNote, ...notes.filter((n) => n.id !== id)];
}

export function deleteStandupNote(notes: readonly StandupNote[], id: string): StandupNote[] {
  return notes.filter((n) => n.id !== id);
}

// ---------- Per-board Team groups ----------
// Kept in this browser per Jira board (same board-id keying as Parking Lot notes),
// one group per person; deleting a group moves its members back to Ungrouped.

export type StandupGroup = {
  id: string;
  name: string;
  color: number; // fixed palette index 0..GROUP_PALETTE_SIZE-1
  pinLast: boolean; // lock this group's position on shuffle (legacy field name kept for saved-state compatibility)
};

export type StandupGroupsState = {
  groups: StandupGroup[];
  members: Record<string, string>; // Jira accountId -> StandupGroup.id
};

export function isDefaultPinLastGroupName(name: string): boolean {
  return name.trim().toLowerCase() === "exec";
}

export function standupGroupsKey(boardId: number | null | undefined): string {
  return `${GROUPS_KEY_PREFIX}${boardKeySuffix(boardId)}`;
}

export function emptyStandupGroups(): StandupGroupsState {
  return { groups: [], members: {} };
}

function newStandupGroupId(): string {
  const bytes = new Uint8Array(5);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `sg-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function normalizeGroupColor(raw: unknown, fallbackIndex: number): number {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < GROUP_PALETTE_SIZE) {
    return raw;
  }
  return ((fallbackIndex % GROUP_PALETTE_SIZE) + GROUP_PALETTE_SIZE) % GROUP_PALETTE_SIZE;
}

function pickNextGroupColor(groups: readonly StandupGroup[]): number {
  const used = new Set(groups.map((g) => g.color));
  for (let i = 0; i < GROUP_PALETTE_SIZE; i++) {
    if (!used.has(i)) return i;
  }
  return groups.length % GROUP_PALETTE_SIZE;
}

function pruneMembers(
  members: Record<string, string>,
  validIds: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [personId, groupId] of Object.entries(members)) {
    if (personId && validIds.has(groupId)) out[personId] = groupId;
  }
  return out;
}

export function loadStandupGroups(boardId: number | null | undefined): StandupGroupsState {
  const raw = storeGet(standupGroupsKey(boardId));
  if (!raw) return emptyStandupGroups();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return emptyStandupGroups();
    const obj = parsed as Record<string, unknown>;

    const groups: StandupGroup[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    if (Array.isArray(obj.groups)) {
      for (const item of obj.groups) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id.trim() : "";
        const name = typeof r.name === "string" ? r.name.trim().slice(0, MAX_GROUP_NAME) : "";
        if (!id || !name) continue;
        const lower = name.toLowerCase();
        if (seenIds.has(id) || seenNames.has(lower)) continue;
        seenIds.add(id);
        seenNames.add(lower);
        const pinLast = typeof r.pinLast === "boolean" ? r.pinLast : isDefaultPinLastGroupName(name);
        groups.push({ id, name, color: normalizeGroupColor(r.color, groups.length), pinLast });
      }
    }

    const members: Record<string, string> = {};
    if (obj.members && typeof obj.members === "object" && !Array.isArray(obj.members)) {
      for (const [personId, groupId] of Object.entries(obj.members as Record<string, unknown>)) {
        if (personId && typeof groupId === "string" && seenIds.has(groupId)) {
          members[personId] = groupId;
        }
      }
    }

    return { groups, members };
  } catch {
    return emptyStandupGroups();
  }
}

export function saveStandupGroups(boardId: number | null | undefined, state: StandupGroupsState): void {
  const key = standupGroupsKey(boardId);
  if (state.groups.length === 0) {
    storeRemove(key);
    return;
  }
  const validIds = new Set(state.groups.map((g) => g.id));
  const clean: StandupGroupsState = {
    groups: state.groups.map((g, i) => ({
      id: g.id,
      name: g.name.trim().slice(0, MAX_GROUP_NAME),
      color: normalizeGroupColor(g.color, i),
      pinLast: Boolean(g.pinLast),
    })),
    members: pruneMembers(state.members, validIds),
  };
  storeSet(key, JSON.stringify(clean));
}

export function clearStandupGroups(boardId?: number | null): void {
  storeRemove(standupGroupsKey(boardId));
}

export function createStandupGroup(
  state: StandupGroupsState,
  rawName: string,
  id?: string,
  pinLast?: boolean,
): { state: StandupGroupsState; group: StandupGroup | null } {
  const name = rawName.trim().slice(0, MAX_GROUP_NAME);
  if (!name) return { state, group: null };
  const lower = name.toLowerCase();
  if (state.groups.some((g) => g.name.toLowerCase() === lower)) {
    return { state, group: null };
  }
  const groupId = id && id.trim() ? id.trim() : newStandupGroupId();
  if (state.groups.some((g) => g.id === groupId)) {
    return { state, group: null };
  }
  const group: StandupGroup = {
    id: groupId,
    name,
    color: pickNextGroupColor(state.groups),
    pinLast: typeof pinLast === "boolean" ? pinLast : isDefaultPinLastGroupName(name),
  };
  return {
    state: { groups: [...state.groups, group], members: { ...state.members } },
    group,
  };
}

export function setStandupGroupPinLast(
  state: StandupGroupsState,
  groupId: string,
  pinLast: boolean,
): StandupGroupsState {
  const existing = state.groups.find((g) => g.id === groupId);
  if (!existing || existing.pinLast === pinLast) return state;
  return {
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, pinLast } : g)),
    members: { ...state.members },
  };
}

export function renameStandupGroup(
  state: StandupGroupsState,
  groupId: string,
  rawName: string,
): { state: StandupGroupsState; renamed: boolean } {
  const name = rawName.trim().slice(0, MAX_GROUP_NAME);
  if (!name) return { state, renamed: false };
  const existing = state.groups.find((g) => g.id === groupId);
  if (!existing) return { state, renamed: false };
  const lower = name.toLowerCase();
  if (state.groups.some((g) => g.id !== groupId && g.name.toLowerCase() === lower)) {
    return { state, renamed: false };
  }
  if (existing.name === name) return { state, renamed: true };
  return {
    state: {
      groups: state.groups.map((g) => (g.id === groupId ? { ...g, name } : g)),
      members: { ...state.members },
    },
    renamed: true,
  };
}

export function deleteStandupGroup(state: StandupGroupsState, groupId: string): StandupGroupsState {
  if (!state.groups.some((g) => g.id === groupId)) return state;
  const groups = state.groups.filter((g) => g.id !== groupId);
  const members: Record<string, string> = {};
  for (const [personId, gId] of Object.entries(state.members)) {
    if (gId !== groupId) members[personId] = gId;
  }
  return { groups, members };
}

export function setPersonGroup(
  state: StandupGroupsState,
  personId: string,
  groupId: string | null,
): StandupGroupsState {
  if (!personId) return state;
  const nextMembers = { ...state.members };
  if (!groupId || !state.groups.some((g) => g.id === groupId)) {
    if (!(personId in nextMembers)) return state;
    delete nextMembers[personId];
    return { groups: state.groups, members: nextMembers };
  }
  if (nextMembers[personId] === groupId) return state;
  nextMembers[personId] = groupId;
  return { groups: state.groups, members: nextMembers };
}

export function reorderStandupGroups(
  state: StandupGroupsState,
  groupId: string,
  targetGroupId: string,
  after: boolean,
): StandupGroupsState {
  if (groupId === targetGroupId) return state;
  const moved = state.groups.find((g) => g.id === groupId);
  if (!moved) return state;
  const rest = state.groups.filter((g) => g.id !== groupId);
  const at = rest.findIndex((g) => g.id === targetGroupId);
  if (at < 0) return state;
  const insertAt = at + (after ? 1 : 0);
  const next = [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)];
  if (next.every((g, i) => g.id === state.groups[i]?.id)) return state;
  return { groups: next, members: { ...state.members } };
}

export function moveStandupGroup(
  state: StandupGroupsState,
  groupId: string,
  delta: -1 | 1,
): StandupGroupsState {
  const idx = state.groups.findIndex((g) => g.id === groupId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= state.groups.length) return state;
  const next = [...state.groups];
  [next[idx], next[target]] = [next[target], next[idx]];
  return { groups: next, members: { ...state.members } };
}

// Reorder visible groups in `state.groups` to match `visibleGroupIds` while keeping
// any empty/hidden groups in their existing slot indices.
export function syncStandupGroupsOrder(
  state: StandupGroupsState,
  visibleGroupIds: readonly string[],
): StandupGroupsState {
  if (state.groups.length < 2 || visibleGroupIds.length < 2) return state;
  const visibleSet = new Set(visibleGroupIds);
  const byId = new Map(state.groups.map((g) => [g.id, g]));
  const orderedVisible = visibleGroupIds
    .map((id) => byId.get(id))
    .filter((g): g is StandupGroup => g !== undefined);
  if (orderedVisible.length < 2) return state;
  let cursor = 0;
  const next = state.groups.map((g) => (visibleSet.has(g.id) ? orderedVisible[cursor++]! : g));
  if (next.every((g, i) => g.id === state.groups[i]?.id)) return state;
  return { groups: next, members: { ...state.members } };
}
