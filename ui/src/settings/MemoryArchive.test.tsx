// A place's archived notes on the Memory page: a closed fold that asks only when opened, each
// line with its dates and why, and Restore, which puts it back among the notes.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryLines } from "./MemoryLines.tsx";
import { about, scout, scribe } from "./memory.fixtures.ts";
import type { ArchivedNote, CampState, MemoryPlace } from "../types/camp.ts";

const stale: ArchivedNote[] = [
  { text: "Release notes go in CHANGES.md", date: "2026-09-14", archived: "2026-11-30T03:00:00Z", why: "Unused for 45 days" },
  { text: "Draft in Markdown", archived: "2026-11-02", why: "Unused for 45 days" },
];
const calls: { path: string; method: string; body?: any }[] = [];
let archive: ArchivedNote[] = [];
let restoreAnswer: () => Response = () => new Response(JSON.stringify({ ok: true, restored: "Draft in Markdown" }));
beforeEach(() => {
  calls.length = 0; archive = [...stale];
  restoreAnswer = () => new Response(JSON.stringify({ ok: true, restored: "Draft in Markdown" }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path.startsWith("/api/memory/archived")) return new Response(JSON.stringify({ where: "agent:scribe", lines: archive }));
    if (path === "/api/memory/restore") return restoreAnswer();
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withCount = (scribeArchived?: number, scoutArchived?: number) => ({
  memory: [about, { ...scribe, archived: scribeArchived } as MemoryPlace, { ...scout, archived: scoutArchived } as MemoryPlace], memoryProposals: [],
  characters: [{ id: "scribe", name: "Scribe" }, { id: "scout", name: "Scout" }], history: { projects: [], conversations: [] },
}) as unknown as CampState;
const place = (name: string) => within(screen.getByRole("region", { name }));

test("closed by default, with its count, and nothing asked for until it's opened", () => {
  render(<MemoryLines S={withCount(2)} refresh={vi.fn()} />);
  const fold = place("Scribe's memory").getByRole("button", { name: "Archived (2)" });
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  expect(place("Scribe's memory").queryByRole("list", { name: "Archived notes" })).toBeNull();
  expect(calls.filter((c) => c.path.startsWith("/api/memory/archived"))).toEqual([]);
});

test("opened: each line with its own date and when and why it was archived, month first", async () => {
  render(<MemoryLines S={withCount(2)} refresh={vi.fn()} />);
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }));
  const list = await place("Scribe's memory").findByRole("list", { name: "Archived notes" });
  expect(calls.find((c) => c.path.startsWith("/api/memory/archived"))).toEqual({ path: "/api/memory/archived?where=agent%3Ascribe", method: "GET", body: undefined });
  const rows = within(list).getAllByRole("listitem").map((li) => li.textContent);
  expect(rows[0]).toMatch(/^Release notes go in CHANGES\.md09\/14\/2026archived 11\/(29|30)\/2026Unused for 45 days/);
  expect(rows[1]).toMatch(/^Draft in Markdownarchived 11\/02\/2026Unused for 45 daysRestore$/);
  expect(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }).getAttribute("aria-expanded")).toBe("true");
  // Closed and opened again: not asked for twice.
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }));
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }));
  expect(calls.filter((c) => c.path.startsWith("/api/memory/archived"))).toHaveLength(1);
});

test("an empty archive shows no fold; without a count, one that turns out empty goes away", async () => {
  render(<MemoryLines S={withCount(undefined, 0)} refresh={vi.fn()} />);
  expect(place("Scout's memory").queryByRole("button", { name: /^Archived/ })).toBeNull();
  archive = [];
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived" }));
  await waitFor(() => expect(place("Scribe's memory").queryByRole("button", { name: /^Archived/ })).toBeNull());
});

test("restore: the route is called, the line leaves the archive, and the notes are fetched again", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={withCount(2)} refresh={refresh} />);
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }));
  fireEvent.click(await place("Scribe's memory").findByRole("button", { name: "Restore: Draft in Markdown" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ path: "/api/memory/restore", method: "POST", body: { where: "agent:scribe", text: "Draft in Markdown" } });
  expect(place("Scribe's memory").queryByRole("button", { name: "Restore: Draft in Markdown" })).toBeNull();
  expect(place("Scribe's memory").getByRole("button", { name: "Archived (1)" })).toBeTruthy();
});

test("a failed restore says why and leaves the line where it was", async () => {
  const refresh = vi.fn();
  restoreAnswer = () => new Response(JSON.stringify({ error: "That note is no longer in the archive." }), { status: 404 });
  render(<MemoryLines S={withCount(2)} refresh={refresh} />);
  fireEvent.click(place("Scribe's memory").getByRole("button", { name: "Archived (2)" }));
  fireEvent.click(await place("Scribe's memory").findByRole("button", { name: "Restore: Draft in Markdown" }));
  expect((await place("Scribe's memory").findByRole("alert")).textContent).toBe('Couldn\'t restore "Draft in Markdown": That note is no longer in the archive.');
  expect(refresh).not.toHaveBeenCalled();
  expect((place("Scribe's memory").getByRole("button", { name: "Restore: Draft in Markdown" }) as HTMLButtonElement).disabled).toBe(false);
  expect(place("Scribe's memory").getByRole("button", { name: "Archived (2)" })).toBeTruthy();
});
