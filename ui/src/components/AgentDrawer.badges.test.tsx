// A crew member's page and their badges: the streak beside the level, the shelf on About, and the
// camp told once you've had the new ones in front of you.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { AgentDrawer, type AgentTab } from "./AgentDrawer.tsx";

const counts = { finished: 32, best: 12, second: 0, long: 0, jobs: 0, projects: 2, skilled: 0, company: 0, ups: 0 };
const BADGES = { shown: "on", streak: 7, counts, earned: [
  { badge: "first", step: 1, at: "2026-11-02T10:00:00.000Z", seen: true },
  { badge: "veteran", step: 1, at: "2026-11-20T10:00:00.000Z", seen: true },
  { badge: "roll", step: 1, at: "2026-11-03T10:00:00.000Z", seen: true },
  { badge: "roll", step: 2, at: "2026-12-01T10:00:00.000Z" },
] };
const scout = (badges: unknown) => ({ id: "scout", name: "Scout", emoji: "🔭", role: "Finds things out", personality: "Curious", handles: "Research", notFor: "Writing",
  model: "claude-sonnet-5", effort: "medium", defaultModel: "claude-sonnet-5", defaultEffort: "medium", xp: 320, overridden: false, aliases: [], tools: [], skills: [],
  stats: { runs: 40, done: 32, successRate: 80, cost: 0, guessed: 0, avgSeconds: 60, lastActive: null }, sessions: [], runs: [], badges });

let posts: { path: string; body: unknown }[] = [];
let answer: unknown = scout(BADGES);
beforeEach(() => {
  posts = []; answer = scout(BADGES);
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
    if (init?.body) { posts.push({ path, body: JSON.parse(String(init.body)) }); return Promise.resolve(new Response(JSON.stringify({ ok: true, changed: true }))); }
    return Promise.resolve(new Response(JSON.stringify(answer)));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = (tab: AgentTab) => render(<AgentDrawer agentId="scout" tab={tab} setTab={() => {}} S={null} store={createFeedStore()} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);

test("About has their shelf: what's earned with its day, then the rest as outlines, and the camp is told they've been seen", async () => {
  open("about");
  const list = await screen.findByRole("list", { name: "The Scout's badges" });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(10);
  expect(items.slice(0, 3).map((li) => li.querySelector(".pc-crewbadges__text")!.textContent)).toEqual([
    "First StepsSince 11/02/2026Finish a quest",
    "VeteranISince 11/20/2026 · 32 of 100Finish 25, 100 and 500 quests",
    "On a RollIISince 12/01/2026 · 12 of 25Finish 5, 10 and 25 quests in a row",
  ]);
  expect(items[2].querySelector(".pc-crewbadges__fresh")).toBeTruthy(); // the one that's new to you
  expect(items[0].querySelector(".pc-crewbadges__fresh")).toBeNull();
  expect(items[3].className).toContain("pc-crewbadges__item--unearned");
  expect(screen.getByText("7 in a row, best 12")).toBeTruthy(); // its own line under the shelf
  await waitFor(() => expect(posts).toEqual([{ path: "/api/crew-badges/seen", body: { id: "scout" } }]));
});

test("the head has the streak beside the level, and About counts the badges that are new until it's opened", async () => {
  const { container } = open("chat");
  await screen.findByRole("tab", { name: /About/ });
  expect(container.querySelector(".pc-drawer")!.textContent).toContain("Lv 7 · 320 XP · 7 in a row, best 12");
  expect(screen.getByRole("tab", { name: /About/ }).textContent).toBe("About 1");
  expect(posts).toEqual([]); // nothing is seen from another tab
});

test("with nothing new there's no count and nothing to tell; with badges off there's no shelf and no streak", async () => {
  answer = scout({ ...BADGES, earned: BADGES.earned.map((e) => ({ ...e, seen: true })) });
  const first = open("about");
  await screen.findByRole("list", { name: "The Scout's badges" });
  expect(screen.getByRole("tab", { name: /About/ }).textContent).toBe("About");
  expect(posts).toEqual([]);
  first.unmount();

  answer = scout(null);
  const { container } = open("about");
  await screen.findByText("Curious");
  expect(screen.queryByRole("list", { name: "The Scout's badges" })).toBeNull();
  expect(container.querySelector(".pc-drawer")!.textContent).toContain("Lv 7 · 320 XP");
  expect(container.querySelector(".pc-drawer")!.textContent).not.toContain("in a row");
});
