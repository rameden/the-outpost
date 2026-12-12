// Talking to the camp server for the Standup view: reading the active sprint, searching
// assignable people in the board's project, and saving the route's people/order/hidden list.

import { api } from "./api.service.ts";
import type { Standup, StandupPerson, StandupSettings } from "../types/camp.ts";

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
