// Today's standup state, kept in this browser for the calendar day: who has spoken,
// the clocks (total and per person), and the parking lot. Resets automatically on a new day.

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

    return { day: today, spoken, secs, total, lot };
  } catch {
    return emptyStandupDay(now);
  }
}

export function saveStandupDay(state: StandupDayState): void {
  storeSet(STORAGE_KEY, JSON.stringify(state));
}

export function clearStandupDay(): void {
  storeRemove(STORAGE_KEY);
}

export function markPersonSpoken(state: StandupDayState, personId: string): StandupDayState {
  if (!personId || state.spoken.includes(personId)) return state;
  return { ...state, spoken: [...state.spoken, personId] };
}

export function tickStandupClocks(state: StandupDayState, currentPersonId: string | null): StandupDayState {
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
