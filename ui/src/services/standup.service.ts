// Talking to the camp server for the Standup view: reading the active sprint, searching
// assignable people in the board's project, saving route settings, and assigning tickets in Jira.

import { api, newKey } from "./api.service.ts";
import type { Standup, StandupAssignResult, StandupPerson, StandupSettings } from "../types/camp.ts";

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
