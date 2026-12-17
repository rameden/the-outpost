// The Memory page: List (the lines), Map (the constellation, drawn in the page), By member and Wiki.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { CampState, MemoryPlace } from "../types/camp.ts";
import { MemoryHome } from "./MemoryHome.tsx";

afterEach(cleanup);

const about: MemoryPlace = { where: "about", name: "About you", kind: "about", size: 10, limit: 2500, unloaded: 0, other: 0, rules: [], ruleCap: 20, raw: "", lines: [{ text: "Eastern time", loaded: true }] };
const scribe: MemoryPlace = { where: "agent:scribe", name: "Scribe's memory", kind: "agent", size: 20, limit: 5000, unloaded: 0, other: 0, rules: [], ruleCap: 20, lines: [{ text: "British spelling", loaded: true }] };
const scout: MemoryPlace = { where: "agent:scout", name: "Scout's memory", kind: "agent", size: 20, limit: 5000, unloaded: 0, other: 0, rules: [], ruleCap: 20, lines: [{ text: "Cite sources", loaded: true }] };
const site: MemoryPlace = { where: "project:site", name: "Site's notes", kind: "project", size: 20, limit: 5000, unloaded: 0, other: 0, rules: [], ruleCap: 20, lines: [{ text: "Deploys on Fridays", loaded: true }] };
const S = {
  characters: [{ id: "scout", name: "Scout" }, { id: "scribe", name: "Scribe" }],
  memory: [about, scribe, scout, site], memoryProposals: [],
  wiki: [{ section: "facts", path: "camp/wiki/facts/release-process.md", summary: "How releases go out.", updated: "2026-11-02" }],
  settings: { memoryCare: { tidy: true, suggest: false } },
} as unknown as CampState;

function show(tab: "member" | "map" | "wiki", over: { member?: string; page?: string; mapFull?: boolean } = {}) {
  const setView = vi.fn(), onMapFull = vi.fn(), onOpenConversation = vi.fn(), onOpenSettings = vi.fn();
  render(<MemoryHome S={S} tab={tab} setView={setView} refresh={vi.fn()} onMapFull={onMapFull} onOpenConversation={onOpenConversation} onOpenSettings={onOpenSettings} {...over} />);
  return { setView, onMapFull, onOpenConversation, onOpenSettings };
}

test("By member comes first and there's no List: you, the crew and each project are down the left, and no wiki", () => {
  const { setView } = show("member");
  expect(within(screen.getByRole("tablist", { name: "Memory" })).getAllByRole("tab").map((t) => t.textContent)).toEqual(["By member", "Map", "Wiki"]);
  const rail = within(screen.getByRole("navigation", { name: "Where memory is kept" }));
  expect(rail.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["About you: 0 rules · 1 note", "Scout: 0 rules · 1 note", "Scribe: 0 rules · 1 note", "Site: 0 rules · 1 note"]);
  fireEvent.click(rail.getByRole("button", { name: /^About you/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member", member: "you" });
  fireEvent.click(rail.getByRole("button", { name: /^Site/ }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member", member: "project:site" });
  expect(screen.queryByRole("button", { name: /release-process/ })).toBeNull();
  cleanup();
  show("member", { member: "you" });
  expect(screen.getByRole("region", { name: "About you" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Scout's memory" })).toBeNull();
  cleanup();
  show("member", { member: "project:site" });
  expect(screen.getByRole("region", { name: "Site's notes" })).toBeTruthy();
});

test("By member: what changed on its own sits at the top, above the places", () => {
  const memoryAuto = { setting: "notes", changes: [{ id: "c1", time: new Date().toISOString(), kind: "note-keep", level: 1, how: "auto", where: "agent:scout", name: "Scout's memory", says: 'Kept "Cite sources"', notes: [] }], held: [], breakers: [], trust: [] };
  render(<MemoryHome S={{ ...S, memoryAuto } as unknown as CampState} tab="member" setView={vi.fn()} refresh={vi.fn()} onMapFull={vi.fn()} onOpenConversation={vi.fn()} onOpenSettings={vi.fn()} />);
  const strip = screen.getByRole("region", { name: "Changed on its own" });
  expect(strip.compareDocumentPosition(screen.getByRole("navigation", { name: "Where memory is kept" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("Wiki: the wiki's pages on a tab of their own, and a card opens its page", () => {
  const { setView } = show("wiki");
  expect(screen.getByRole("tab", { name: "Wiki" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.queryByRole("region", { name: "About you" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /release-process/ }));
  expect(setView).toHaveBeenCalledWith({ kind: "memory", tab: "wiki", page: "camp/wiki/facts/release-process.md" });
});

test("Map: the constellation is drawn in the page, goes over the whole page when asked, and its draft to review is on By member", async () => {
  const star = (id: string, text: string) => ({ id, where: "agent:scribe", place: "Scribe's memory", kind: "agent", text, pinned: false, recalls: 0, origin: { how: "remember", run: "r1", thread: "t1", title: "Write the release notes" } });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(
    path.startsWith("/api/memory/graph") ? { nodes: [star("m1", "British spelling"), star("m2", "British spelling in docs")], edges: [] }
      : path === "/api/memory/merge" ? { ok: true, proposal: { id: "p1", kind: "merge", text: "British spelling, in docs too" } }
      : { history: [] }))));
  const { setView, onMapFull, onOpenConversation } = show("map");
  expect(screen.getByRole("tab", { name: "Map" }).getAttribute("aria-selected")).toBe("true");
  // No way in to click any more: the map itself is here, as a part of the page (not a dialog).
  const map = await screen.findByRole("region", { name: /^Memory constellation/ });
  expect(screen.queryByRole("button", { name: "Open the map" })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(await within(map).findByRole("button", { name: /^British spelling Scribe's memory/ }));
  const panel = () => within(within(map).getByRole("complementary", { name: "The line you picked" }));
  fireEvent.click(panel().getByRole("button", { name: "Write the release notes" }));
  expect(onOpenConversation).toHaveBeenCalledWith("t1");
  fireEvent.click(panel().getByRole("button", { name: "Merge with…" }));
  fireEvent.click(panel().getByRole("button", { name: "British spelling in docs" }));
  fireEvent.click(await panel().findByRole("button", { name: "Review it" }));
  expect(setView).toHaveBeenLastCalledWith({ kind: "memory", tab: "member" });
  fireEvent.click(within(map).getByRole("button", { name: "Full screen" }));
  expect(onMapFull).toHaveBeenLastCalledWith(true);
  cleanup();

  // Over the whole page (the app holds that: /constellation opens it so) it's a dialog, and leaving it is asked of the app.
  const again = show("map", { mapFull: true });
  const over = await screen.findByRole("dialog", { name: /^Memory constellation/ });
  await waitFor(() => expect(within(over).getByRole("button", { name: "Leave full screen" })).toBeTruthy());
  fireEvent.click(within(over).getByRole("button", { name: "Leave full screen" }));
  expect(again.onMapFull).toHaveBeenLastCalledWith(false);
  vi.unstubAllGlobals();
});

test("the map is only drawn on Map: By member doesn't fetch it", () => {
  const fetched = vi.fn(async (_path: string) => new Response("{}"));
  vi.stubGlobal("fetch", fetched);
  show("member");
  expect(screen.queryByRole("region", { name: /^Memory constellation/ })).toBeNull();
  expect(fetched.mock.calls.filter(([path]) => String(path).startsWith("/api/memory/graph"))).toEqual([]);
  vi.unstubAllGlobals();
});

test("By member: one member's memory, picked from the crew down the left, and the first member when none is named", () => {
  const { setView } = show("member", { member: "scribe" });
  expect(screen.getByRole("region", { name: "Scribe's memory" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Scout's memory" })).toBeNull();
  expect(screen.queryByRole("region", { name: "About you" })).toBeNull();
  const rail = screen.getByRole("navigation", { name: "Where memory is kept" });
  expect(within(rail).getByRole("button", { name: "Scribe: 0 rules · 1 note" }).getAttribute("aria-current")).toBe("true");
  fireEvent.click(within(rail).getByRole("button", { name: "Scout: 0 rules · 1 note" }));
  expect(setView).toHaveBeenCalledWith({ kind: "memory", tab: "member", member: "scout" });
  cleanup();
  show("member");
  expect(screen.getByRole("region", { name: "Scout's memory" })).toBeTruthy();
});

test("switching to By member keeps the member you had open; Settings is a click away", () => {
  const { setView, onOpenSettings } = show("map", { member: "scribe" });
  fireEvent.click(screen.getByRole("tab", { name: "By member" }));
  expect(setView).toHaveBeenCalledWith({ kind: "memory", tab: "member", member: "scribe" });
  fireEvent.click(screen.getByRole("button", { name: /Settings/ }));
  expect(onOpenSettings).toHaveBeenCalled();
});

test("a wiki page being read takes the page, and Back returns to the Wiki tab", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "---\nsummary: x\n---\nBody" }))));
  const { setView } = show("wiki", { page: "camp/wiki/facts/release-process.md" });
  fireEvent.click(screen.getByRole("button", { name: "All pages" }));
  expect(setView).toHaveBeenCalledWith({ kind: "memory", tab: "wiki" });
  vi.unstubAllGlobals();
});

test("By member: the rail and the heading go by the crew's names now, and say what's waiting", () => {
  const renamed = { ...S, characters: [{ id: "scout", name: "Navigator", emoji: "🧭" }, { id: "scribe", name: "Comms Officer", emoji: "📡" }],
    memoryProposals: [{ id: "p1", kind: "remember", where: "agent:scout", text: "x" }] } as unknown as CampState;
  render(<MemoryHome S={renamed} tab="member" member="scout" setView={vi.fn()} refresh={vi.fn()} onMapFull={vi.fn()} onOpenConversation={vi.fn()} onOpenSettings={vi.fn()} />);
  expect(screen.getByRole("button", { name: "Navigator: 0 rules · 1 note, 1 waiting for you" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Comms Officer: 0 rules · 1 note" })).toBeTruthy();
  // The name alone: no emoji leads a crew member's name in the heading (their picture is in the rail).
  expect(screen.getByRole("heading", { name: "Navigator's memory" })).toBeTruthy();
});
