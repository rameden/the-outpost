// The Inbox card for unused notes the levels held back from the archive: the place, each note with how
// long it has gone unused, and Archive / Keep for each note and for all of them. The notes are made up.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Proposal } from "../types/camp.ts";
import { ProposalCard } from "./ProposalCard.tsx";

const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return new Response(JSON.stringify({ ok: true })); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const DAY = 86_400_000;
const ask = (more: Partial<Extract<Proposal, { kind: "archive" }>> = {}): Proposal => ({
  id: "a1", kind: "archive", where: "agent:scout", name: "Scout's memory", created: new Date(Date.now() - 2 * DAY).toISOString(),
  notes: [
    { row: "- 2026-08-01 Seed trays go on the top shelf", text: "Seed trays go on the top shelf", date: "2026-08-01", idle: 50, why: "not used in 45 days" },
    { row: "- 2026-08-03 The planting plan is in plans/beds.md", text: "The planting plan is in plans/beds.md", date: "2026-08-03", idle: 47, why: "not used in 45 days", gone: ["plans/beds.md"] },
  ],
  mark: { kind: "note-archive" }, level: 3, levelWhy: "changes on their own are off in Settings → Memory", ...more,
});

test("the card: the place, each note with how long it has gone unused, and why it was put to you", () => {
  render(<ul><ProposalCard p={ask()} refresh={() => {}} /></ul>);
  const card = within(screen.getByRole("listitem", { name: "Unused notes to archive, in Scout's memory" }));
  expect(card.getByText("Archive these 2 unused notes?")).toBeTruthy();
  expect(card.getByText("in Scout's memory")).toBeTruthy();
  const notes = within(card.getByRole("list", { name: "Notes to archive" })).getAllByRole("listitem");
  expect(notes.map((li) => li.textContent)).toEqual([
    expect.stringMatching(/^Seed trays go on the top shelfunused 52 days.*08\/01\/2026.*ArchiveKeep$/),
    expect.stringMatching(/^The planting plan is in plans\/beds\.mdunused 49 days.*names a path that is gone: plans\/beds\.md.*ArchiveKeep$/),
  ]);
  expect(card.getByText(/Put to you because changes on their own are off in Settings/)).toBeTruthy();
  expect(card.getByRole("button", { name: "Archive all 2" })).toBeTruthy();
  expect(card.getByRole("button", { name: "Keep them all" })).toBeTruthy();
});

test("Archive and Keep for one note send that note; the buttons below answer all of them", async () => {
  const refresh = vi.fn();
  render(<ul><ProposalCard p={ask()} refresh={refresh} /></ul>);
  fireEvent.click(screen.getByRole("button", { name: "Archive: Seed trays go on the top shelf" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "a1", action: "approve", note: "Seed trays go on the top shelf" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Keep: The planting plan is in plans/beds.md" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "a1", action: "dismiss", note: "The planting plan is in plans/beds.md" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: "Archive all 2" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "a1", action: "approve" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(3));
  fireEvent.click(screen.getByRole("button", { name: "Keep them all" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "a1", action: "dismiss" } }));
});

test("one note, held for its veto: says so, and when it applies", () => {
  const p = ask({ level: 2, levelWhy: "you undid or turned down two like it this week", hold: { until: new Date(Date.now() + 20 * 3_600_000).toISOString(), why: "you undid or turned down two like it this week" } });
  if (p.kind === "archive") p.notes = p.notes.slice(0, 1);
  render(<ul><ProposalCard p={p} refresh={() => {}} /></ul>);
  expect(screen.getByText("Archive this unused note?")).toBeTruthy();
  expect(screen.getByText(/Applies on its own .* unless you turn it down/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Archive it" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Keep it" })).toBeTruthy();
});
