// The Activity page: the Inbox, Usage, Stats, Automatic work and Scheduled jobs as tabs, with the
// inbox's count on its tab (the number the header and the sidebar show) and ways into Settings.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import type { InboxCount } from "../utils/inbox.ts";
import type { CampState } from "../types/camp.ts";
import { ActivityPage } from "./ActivityPage.tsx";
import { activityTabs } from "./activityTabs.ts";
import { forgetPulls } from "../panels/PullRequests.tsx";

const posts: { path: string; body: unknown }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.body) posts.push({ path, body: JSON.parse(String(init.body)) });
    if (String(path).startsWith("/api/home")) return new Response(JSON.stringify(home), { status: 200 });
    if (String(path).startsWith("/api/pulls")) return new Response(JSON.stringify(pullsRead), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetPulls(); });

const home = { name: "Ryley", today: "2026-11-16", brief: null, days: [], board: { weeks: [] }, offers: [], held: [], retros: [],
  drive: { brief: true, briefAt: "08:00", retro: true, debrief: false }, pulls: { count: 0 } };
const pull = { url: "https://github.com/o/r/pull/7", number: 7, repo: "o/r", link: "r", title: "Speed up the feed", branch: "feed-speed", draft: false,
  created: "2026-11-29T10:00:00Z", review: null, conflicts: false, failing: 1, pending: 0, says: "1 failing check", waiting: true, ready: false, conversation: "c1" };
const teamPull = { url: "https://github.com/o/r/pull/9", number: 9, repo: "o/r", link: "r", title: "Fix the login page", branch: "login-fix", author: "sam", draft: false,
  created: "2026-11-28T10:00:00Z", updated: "2026-11-30T08:00:00Z", review: null, conflicts: false, checks: "passing", askedOfYou: true, says: "your review is requested" };
const noTeam = { fetched: "", pulls: [] };
let pullsRead: object = { fetched: "2026-11-30T09:00:00Z", login: "me", pulls: [pull], team: noTeam };
const inbox = [
  { heading: "2026-11-16 08:00 · morning-brief", body: "Where things stand.", seen: false },
  { heading: "2026-11-15 09:00 · digest", body: "Two new pages.", seen: false },
  { heading: "2026-11-14 09:00 · digest", body: "Old news.", seen: true },
];
const camp = (over: object = {}) => ({
  characters: [], skills: [], connectors: [], links: [], jobs: [], inbox, parallel: 3, budgetUsd: null, runtime: "api", login: null, quests: [], spend: { today: 0, week: 0, total: 0 }, limits: [],
  settings: { questsAtOnce: 4, outpost: "Home", prWatch: true }, history: { conversations: [], projects: [] }, queued: [], running: [], memoryProposals: [], triggers: [], ...over,
}) as unknown as CampState;

function show(tab: "usage" | "stats" | "unasked" | "jobs" | "inbox" | "pulls", S = camp(), count: InboxCount = { waiting: 0, fresh: 2, total: 2 }) {
  const setTab = vi.fn(), refresh = vi.fn(), onOpenSettings = vi.fn(), setView = vi.fn(), onSeenAll = vi.fn(), onStartTicket = vi.fn();
  render(<ActivityPage S={S} store={createFeedStore()} tab={tab} setTab={setTab} refresh={refresh} onOpenSettings={onOpenSettings} setView={setView} inbox={count} onSeenAll={onSeenAll} onStartTicket={onStartTicket} />);
  return { setTab, refresh, onOpenSettings, setView, onSeenAll };
}

test("Usage shows a request and its result with their formatting, not the marks that make it", async () => {
  const quest = { time: "2026-11-16T08:00:00Z", character: "Scout", status: "done", cost: 0.1, seconds: 12, turns: 2, model: "claude-opus-5-5",
    usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, task: "## Look\n- read **the nav** and `src/nav.ts`", result: "Found *two* things" };
  show("usage", camp({ quests: [quest] }));
  const asked = (await screen.findByText("Asked")).parentElement!; // (Usage is fetched apart from the page)
  expect(asked.textContent).toBe("Asked Look\nread the nav and src/nav.ts");
  expect(asked.querySelector("strong")?.textContent).toBe("the nav");
  expect(asked.querySelector("code")?.textContent).toBe("src/nav.ts");
  const result = screen.getByText("Result").parentElement!;
  expect(result.querySelector("em")?.textContent).toBe("two");
  expect(result.textContent).not.toContain("*");
});

test("the tabs are Inbox (first, with the inbox's count), Pull requests, Usage, Stats, Automatic work and Scheduled jobs", () => {
  const { setTab } = show("usage", camp(), { waiting: 3, fresh: 2, total: 5 });
  const tabs = within(screen.getByRole("tablist", { name: "Activity" })).getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["Inbox 5", "Pull requests", "Usage", "Stats", "Automatic work", "Scheduled jobs"]);
  expect(tabs[2].getAttribute("aria-selected")).toBe("true"); // a tab chosen before is still the one shown
  fireEvent.click(tabs[5]);
  expect(setTab).toHaveBeenCalledWith("jobs");
  expect(screen.getByText(/what's waiting on you\.$/)).toBeTruthy();
  // With nothing in the inbox the tab has no number.
  expect(activityTabs().map((t) => [t.id, t.label, t.count ?? 0])).toEqual([["inbox", "Inbox", 0], ["pulls", "Pull requests", 0], ["usage", "Usage", 0], ["stats", "Stats", 0], ["unasked", "Automatic work", 0], ["jobs", "Scheduled jobs", 0]]);
  expect(activityTabs(4)[0].count).toBe(4);
});

test("Automatic work says what's on and off, and sends you to Settings to change it", async () => {
  const { onOpenSettings } = show("unasked");
  const list = await screen.findByRole("list", { name: "Automatic work" });
  expect(within(list).getAllByRole("listitem").map((l) => l.textContent).slice(0, 3)).toEqual(["Morning briefOn, at 08:00", "AI news in the briefOff", "Weekly retroOn"]);
  expect(screen.getByRole("tabpanel", { name: "Automatic work" })).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open Settings, Automatic work" }));
  expect(onOpenSettings).toHaveBeenCalledWith("automatic");
});

test("the arrow keys move along the tabs", () => {
  const { setTab } = show("usage");
  fireEvent.keyDown(screen.getByRole("tab", { name: "Usage" }), { key: "ArrowRight" });
  expect(setTab).toHaveBeenLastCalledWith("stats");
  fireEvent.keyDown(screen.getByRole("tab", { name: "Usage" }), { key: "ArrowLeft" });
  expect(setTab).toHaveBeenLastCalledWith("pulls"); // Pull requests is just before Usage now
});

test("Usage links to the limits in Settings, where they're changed", () => {
  const { onOpenSettings } = show("usage");
  expect(screen.getByText("No budget · up to 3 at once")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change limits" }));
  expect(onOpenSettings).toHaveBeenCalledWith("limits");
});

test("the Inbox tab is the Inbox: its count in a sentence, and reports that can be marked as read, one at a time or all at once", async () => {
  const { refresh } = show("inbox");
  expect(screen.getByRole("status").textContent).toBe("2 new. Everything that waits on you is listed here, and this is where you answer it.");
  expect(screen.getByRole("region", { name: "Reports" })).toBeTruthy();
  expect(screen.getByText("2 unread")).toBeTruthy();
  // Each report is headed by the job's name, not its id: the app's own name, or the id in words.
  const from = screen.getAllByText(/^(Morning brief|Digest)/).map((e) => e.textContent?.replace("New", "").trim());
  expect(from).toEqual(["Morning brief", "Digest", "Digest"]);
  expect(screen.queryByText(/morning-brief/)).toBeNull();
  const buttons = screen.getAllByRole("button", { name: "Mark as read" });
  expect(buttons).toHaveLength(2); // the read one has none
  await act(async () => { fireEvent.click(buttons[0]); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Mark all as read" })); });
  expect(posts).toEqual([
    { path: "/api/inbox/seen", body: { heading: "2026-11-16 08:00 · morning-brief" } },
    { path: "/api/inbox/seen", body: { all: true } },
  ]);
  expect(refresh).toHaveBeenCalledTimes(2);
});

test("Pull requests lists your open ones from GitHub, links each, and opens the conversation that worked on it", async () => {
  pullsRead = { fetched: "2026-11-30T09:00:00Z", login: "me", pulls: [pull], team: noTeam };
  const { setView } = show("pulls");
  const link = await screen.findByRole("link", { name: "Speed up the feed" });
  expect(link.getAttribute("href")).toBe(pull.url);
  expect(screen.getByText(/1 open pull request by me/)).toBeTruthy();
  expect(screen.getByText("1 failing check").className).toContain("pc-stamp--fail");
  fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
  expect(setView).toHaveBeenCalledWith({ kind: "conversation", id: "c1" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await act(async () => {});
  expect(posts.some((p) => p.path === "/api/pulls/check")).toBe(true);
});

test("Pull requests keeps the last list read, so coming back to the tab shows it at once", async () => {
  pullsRead = { fetched: "2026-11-30T09:00:00Z", login: "me", pulls: [pull], team: noTeam };
  show("pulls");
  await screen.findByRole("link", { name: "Speed up the feed" });
  cleanup();
  show("pulls");
  expect(screen.getByRole("link", { name: "Speed up the feed" })).toBeTruthy(); // before any answer comes back
  expect(screen.queryByText(/Asking GitHub/)).toBeNull();
});

test("Pull requests says when nothing is open, and why GitHub couldn't be read", async () => {
  pullsRead = { fetched: "", login: "", pulls: [], error: "The GitHub CLI (gh) isn't installed", team: noTeam };
  show("pulls");
  expect(await screen.findByText("Nothing open")).toBeTruthy();
  expect(screen.getByText("Nothing open from teammates")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("gh) isn't installed");
});

test("Pull requests lists teammates' open ones under yours, with who opened each and whether your review is asked for", async () => {
  pullsRead = { fetched: "2026-11-30T09:00:00Z", login: "me", pulls: [pull], team: { fetched: "2026-11-30T09:00:00Z", pulls: [teamPull] } };
  show("pulls");
  const link = await screen.findByRole("link", { name: "Fix the login page" });
  expect(link.getAttribute("href")).toBe(teamPull.url);
  expect(screen.getByText(/1 open, 1 asking for your review/)).toBeTruthy();
  expect(link.closest("li")!.textContent).toContain("sam · o/r#9");
  expect(screen.getByText("your review is requested").className).toContain("pc-stamp--wait");
});
