// Today's standup state, kept in this browser for the calendar day: who has spoken,
// the clocks (total and per person), and the parking lot. Resets automatically on a new day.
// Who has spoken and the clocks are one round of the standup: they also start again once the
// view has been closed for ROUND_LAPSE_MS, so a later look doesn't open on an earlier one's ticks.

import { storeGet, storeRemove, storeSet } from "../services/api.service.ts";

export type ParkingTopic = {
  id: string;
  text: string;
  by: string;
};

export type StandupDayState = {
  day: string;
  spoken: string[]; // Jira accountIds who have spoken today
  secs: Record<string, number>; // elapsed seconds per person accountId
  total: number; // total elapsed seconds
  lot: ParkingTopic[];
};

// How long the view can be closed before the round (who has spoken, the clocks) starts again.
export const ROUND_LAPSE_MS = 30 * 60 * 1000;

const STORAGE_KEY = "camp-standup-day";

export function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function emptyStandupDay(now = new Date()): StandupDayState {
  return { day: todayKey(now), spoken: [], secs: {}, total: 0, lot: [] };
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

    const secs: Record<string, number> = {};
    if (obj.secs && typeof obj.secs === "object" && !Array.isArray(obj.secs)) {
      for (const [k, v] of Object.entries(obj.secs as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) secs[k] = Math.floor(v);
      }
    }

    const total = typeof obj.total === "number" && Number.isFinite(obj.total) && obj.total >= 0
      ? Math.floor(obj.total)
      : 0;

    const lot: ParkingTopic[] = [];
    if (Array.isArray(obj.lot)) {
      obj.lot.forEach((item, idx) => {
        const t = parseTopic(item, idx);
        if (t) lot.push(t);
      });
    }

    // `seen` is when the view last saved, which it does every second while it's open.
    const seen = typeof obj.seen === "number" && Number.isFinite(obj.seen) ? obj.seen : null;
    const lapsed = seen === null || now.getTime() - seen > ROUND_LAPSE_MS;
    if (lapsed) return { day: today, spoken: [], secs: {}, total: 0, lot };

    return { day: today, spoken, secs, total, lot };
  } catch {
    return emptyStandupDay(now);
  }
}

export function saveStandupDay(state: StandupDayState, nowMs = Date.now()): void {
  storeSet(STORAGE_KEY, JSON.stringify({ ...state, seen: nowMs }));
}

// A new round: nobody has spoken and the clocks are at zero. The parking lot stays.
export function restartStandupRound(state: StandupDayState): StandupDayState {
  return { ...state, spoken: [], secs: {}, total: 0 };
}

export function clearStandupDay(): void {
  storeRemove(STORAGE_KEY);
}

export function markPersonSpoken(state: StandupDayState, personId: string): StandupDayState {
  if (!personId || state.spoken.includes(personId)) return state;
  return { ...state, spoken: [...state.spoken, personId] };
}

export function tickStandupClocks(
  state: StandupDayState,
  currentPersonId: string | null,
  now = new Date(),
): StandupDayState {
  // A view left open past midnight starts the new day's state.
  if (state.day !== todayKey(now)) return emptyStandupDay(now);
  const secs = currentPersonId
    ? { ...state.secs, [currentPersonId]: (state.secs[currentPersonId] ?? 0) + 1 }
    : state.secs;
  return { ...state, total: state.total + 1, secs };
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
const MAX_NOTE_TITLE = 120;

export function standupNotesKey(boardId: number | null | undefined): string {
  const suffix = typeof boardId === "number" && Number.isInteger(boardId) && boardId > 0
    ? String(boardId)
    : "default";
  return `${NOTES_KEY_PREFIX}${suffix}`;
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
