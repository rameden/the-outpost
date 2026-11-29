// What the Tickets page's tests and the Outpost ticket dialog's share: tickets of both kinds, a camp to
// show them in, and fetch and the clock held for each test.
import { cleanup } from "@testing-library/react";
import { vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { closeDrafting, closeTicket, loadTickets } from "../stores/tickets.store.ts";

export const mae = (key: string, title: string, status: string, more: object = {}) =>
  ({ key, title, status, criteria: [], labels: [], description: "", created: "2026-11-10T09:00:00.000Z", updated: "2026-11-10T09:00:00.000Z", ...more });
export const MAE = [mae("MAE-2", "Tidy the settings page", "todo", { priority: "high", project: "p1", criteria: ["Every page has a heading"] }), mae("MAE-1", "Write the tour", "doing")];
export const jira = (key: string, summary: string, group: string, status: string) =>
  ({ key, summary, group, status, type: "Story", priority: "High", assignee: "Ryley", labels: [], project: "MP", updated: "2026-11-09T10:00:00.000Z", url: `https://team.atlassian.net/browse/${key}`, epic: null });
export const JIRA = [jira("MP-544", "Open button on file citations", "doing", "In Progress"), jira("MP-601", "Fix the nav", "todo", "To Do")];

export const calls: string[] = [];
export async function setUp() {
  // The page says how long a ticket's been quiet, so the clock is held still (only Date: waitFor keeps its timers).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T09:00:00.000Z"));
  calls.length = 0;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    if (url === "/api/tickets") return new Response(JSON.stringify({ tickets: MAE }));
    return new Response(JSON.stringify({ jql: "", saved: "", tickets: JIRA, more: false }));
  }));
  await loadTickets();
}
export function tearDown() { cleanup(); closeTicket(); closeDrafting(); vi.unstubAllGlobals(); vi.useRealTimers(); }

export const S = (connected: boolean) => ({ jira: connected ? { connected: true, siteUrl: "https://team.atlassian.net", filter: "assignee = currentUser()" } : undefined,
  history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "Web app" }], conversations: [] } }) as unknown as CampState;
