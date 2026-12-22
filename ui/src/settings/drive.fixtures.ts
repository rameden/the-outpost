// For tests of Stats and Automatic work: a week's score, what /api/home answers, a camp's state,
// and a fetch that answers by path and notes what was asked.
import { vi } from "vitest";
import type { CampState, HomePage, WeekScore } from "../types/camp.ts";

export const week = (over: Partial<WeekScore> = {}): WeekScore => ({
  week: "2026-11-09", label: "11/09 to 11/15/2026", requests: 12, byMae: 1, conversations: 3,
  kinds: { work: 5, feedback: 3, writeup: 3, goahead: 1, question: 0, review: 0 }, operating: 58, perTicket: 10,
  crew: [{ who: "Quartermaster", runs: 9, seconds: 4000 }, { who: "Artificer", runs: 6, seconds: 3000 }], seconds: 5400, cost: 12.5, guessed: 0, finished: 96,
  prs: { opened: 2, merged: 1, rounds: 2, hoursToMerge: 72 }, ratings: { up: 1, down: 0 }, ...over,
});
export const page = (over: Partial<HomePage> = {}): HomePage => ({
  name: "Ryley", today: "2026-11-13", brief: null, days: [],
  board: { weeks: [week({ week: "2026-11-02", label: "11/02 to 11/08/2026", requests: 20, operating: 70, byMae: 0 }), week()] },
  offers: [{ key: "github-pr:web", what: "Watch your pull requests in links/web", why: "In the last two weeks: 3 times you brought a pull request's review comments to the crew yourself.",
    trigger: { name: "my-pull-requests-web", kind: "github-pr", link: "web", describe: false, project: "p1" } }],
  held: [], retros: [{ project: "p1", name: "web", week: "2026-11-09", label: "11/09 to 11/15/2026", written: "2026-11-13T20:00:00.000Z", requests: 12, heard: 4, proposed: ["Sign every commit."], skill: "scribe/release-notes" }],
  drive: { brief: true, briefAt: "08:00", retro: false, debrief: false }, pulls: { fetched: "2026-11-13T12:55:00.000Z", count: 2 }, ...over,
});
export const S = (over: Record<string, unknown> = {}) => ({
  history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "web" }], conversations: [] },
  settings: { prWatch: true }, triggers: [], ...over,
}) as unknown as CampState;
export function camp(answers: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${init.body}` : ""}`);
    const hit = Object.keys(answers).find((k) => String(url).startsWith(k));
    return new Response(JSON.stringify(hit ? answers[hit] : { error: "Not found" }), { status: hit ? 200 : 404 });
  }));
  return asked;
}
