// Talking to the camp server for the Standup view: reading the active sprint, searching
// assignable people in the board's project, saving route settings, and assigning tickets in Jira.

import { ApiError, api, newKey } from "./api.service.ts";
import type { Standup, StandupAssignConflict, StandupAssignResult, StandupPerson, StandupSettings } from "../types/camp.ts";

export type StandupSettingsPatch = {
  boardId?: number | null;
  people?: { id: string; name: string }[];
  hidden?: string[];
};

export function fetchStandup(): Promise<Standup> {
  return api<Standup>("/api/jira/standup");
}

export async function searchStandupPeople(query: string): Promise<StandupPerson[]> {
  const q = query.trim();
  const path = q ? `/api/jira/standup/people?q=${encodeURIComponent(q)}` : "/api/jira/standup/people";
  const res = await api<{ people?: StandupPerson[] }>(path);
  return Array.isArray(res?.people) ? res.people : [];
}

export function saveStandupSettings(patch: StandupSettingsPatch): Promise<StandupSettings> {
  return api<StandupSettings>("/api/jira/standup/settings", patch);
}

export function assignStandupTicket(
  key: string,
  to: string | null,
  idempotencyKey = newKey(),
): Promise<StandupAssignResult> {
  return api<StandupAssignResult>("/api/jira/standup/assign", { key, to }, { key: idempotencyKey });
}

// Undo of an assignment: put the ticket back with `to`, but only if Jira still has it with
// `expected` (who the assignment set). If someone changed it since, the camp writes nothing and
// answers 409: read that with undoConflictOf.
export function undoStandupAssign(
  key: string,
  to: string | null,
  expected: string | null,
  idempotencyKey = newKey(),
): Promise<StandupAssignResult> {
  return api<StandupAssignResult>("/api/jira/standup/assign", { key, to, expected }, { key: idempotencyKey });
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export type StandupUndoConflict = Pick<StandupAssignConflict, "error" | "current">;

// The 409 an Undo got because the ticket changed hands in Jira (who has it now: null is nobody),
// checked field by field; null for any other error.
export function undoConflictOf(err: unknown): StandupUndoConflict | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !isRecord(err.data)) return null;
  const { error, current } = err.data;
  if (typeof error !== "string") return null;
  if (current === null) return { error, current: null };
  if (!isRecord(current)) return null;
  const { id, name, initials } = current;
  if (typeof id !== "string" || !id || typeof name !== "string") return null;
  return { error, current: { id, name: name || id, initials: typeof initials === "string" ? initials : "" } };
}
