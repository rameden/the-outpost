// What memory's upkeep did on its own (AutoChanges), and the cards the levels touch: a fold, a merge
// of a group, a draft that lost something, a change waiting out its 24 hours.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState, Proposal } from "../types/camp.ts";
import { AutoChanges } from "./AutoChanges.tsx";
import { ProposalCard } from "./ProposalCard.tsx";
import { MemoryLines } from "./MemoryLines.tsx";
import { state } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return new Response(JSON.stringify({ ok: true })); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

type Auto = NonNullable<CampState["memoryAuto"]>;
const now = new Date().toISOString();
const auto: Auto = {
  setting: "notes+rules",
  changes: [
    { id: "c1", time: now, kind: "note-keep", level: 1, how: "auto", where: "agent:scout", name: "Scout's memory", says: 'Kept "Name the page each figure came from"', from: "review", notes: [] },
    { id: "c2", time: now, kind: "rule-add", level: 2, how: "unvetoed", where: "about", name: "Camp-wide rules", says: 'Added a rule: "Show a message before sending it"', notes: [], undone: now },
    { id: "c3", time: now, kind: "rule-add", level: 2, how: "unvetoed", where: "agent:artificer", name: "Artificer's rules", says: 'Added a rule: "Re-sign the signed-amend way"', notes: [], undone: now,
      skill: "artificer/signed-amend", skillHash: "0123456789abcdef", skillLeft: "the skill artificer/signed-amend was changed since it went in, so it was kept" },
  ],
  held: [{ id: "p9", where: "about", name: "Camp-wide rules", says: 'Added a rule: "Ask before posting"', until: new Date(Date.now() + 20 * 3_600_000).toISOString(), why: "strong evidence" }],
  breakers: [{ key: "from:crew", says: "Notes from lessons after delegated work", since: now }],
  trust: [],
};

test("the strip: each change with its undo, the held ones with stop and apply now, and the breakers with a way back", async () => {
  const refresh = vi.fn();
  render(<AutoChanges auto={auto} refresh={refresh} />);
  const strip = within(screen.getByRole("region", { name: "Changed on its own" }));
  const changes = within(strip.getByRole("list", { name: "Automatic changes" }));
  expect(changes.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    expect.stringMatching(/^Kept "Name the page each figure came from" · Scout's memory · today, .*Undo$/),
    expect.stringMatching(/^Added a rule: "Show a message before sending it" · Camp-wide rules · today, .*, after 24 hours with no veto\s*Undone$/),
    expect.stringMatching(/Undone: the skill artificer\/signed-amend was changed since it went in, so it was kept$/),
  ]);
  fireEvent.click(changes.getByRole("button", { name: 'Undo: Kept "Name the page each figure came from"' }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/auto/undo", body: { id: "c1" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());

  const held = within(strip.getByRole("list", { name: "Waiting out its 24 hours" }));
  expect(held.getByText(/applies (today|tomorrow|\d)/)).toBeTruthy();
  fireEvent.click(held.getByRole("button", { name: "Stop it" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "p9", action: "dismiss" } }));
  fireEvent.click(held.getByRole("button", { name: "Apply now" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "p9", action: "approve" } }));

  const asking = within(strip.getByRole("list", { name: "Asking again" }));
  fireEvent.click(asking.getByRole("button", { name: "Let it act on its own again" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/auto/raise", body: { key: "from:crew" } }));
});

test("the strip says how many are waiting to be seen: their day hasn't begun", () => {
  const { until: _, ...unseen } = auto.held[0];
  const { rerender } = render(<AutoChanges auto={{ ...auto, held: [auto.held[0], { ...unseen, id: "a" }, { ...unseen, id: "b" }] }} refresh={() => {}} />);
  expect(screen.getByText(/2 waiting for you to see them/)).toBeTruthy();
  rerender(<AutoChanges auto={auto} refresh={() => {}} />);
  expect(screen.queryByText(/waiting for you to see/)).toBeNull();
});

test("with nothing done on its own, there's no strip; on the Memory page it sits above what's waiting", () => {
  const { container } = render(<AutoChanges auto={{ ...auto, changes: [], held: [], breakers: [] }} refresh={() => {}} />);
  expect(container.textContent).toBe("");
  cleanup();
  render(<MemoryLines S={{ ...state(), memoryAuto: auto } as CampState} refresh={() => {}} />);
  expect(screen.getByRole("region", { name: "Changed on its own" })).toBeTruthy();
});

const fold: Proposal = { id: "f1", kind: "keep", where: "about", name: "About you", created: now, text: "Every commit gets signed, amends too: git commit -S", updates: "Every commit gets signed: use git commit -S",
  lesson: "Amends need a signature as well", lossless: { ok: true, missing: [] }, from: "crew" };
const group: Proposal = { id: "m1", kind: "merge", where: "agent:scribe", name: "Scribe's memory", created: now, lines: ["Use British spelling", "Use British spelling in docs", "British English in the changelog"],
  text: "Use British spelling everywhere", lossless: { ok: false, missing: ["CHANGELOG.md"] } };

test("a fold reads as an update to the note, and a group merge says how many lines go to how many, and what the draft lost", async () => {
  render(<ul><ProposalCard p={fold} refresh={() => {}} /><ProposalCard p={group} refresh={() => {}} /></ul>);
  const f = within(screen.getByRole("listitem", { name: "An update to a note in About you" }));
  expect(f.getByText("Update this note?")).toBeTruthy();
  expect(f.getByRole("table").querySelector(".pc-diff__code")!.textContent).toBe("Every commit gets signed: use git commit -S");
  expect(f.getByText("What was learned: Amends need a signature as well")).toBeTruthy();
  fireEvent.click(f.getByRole("button", { name: "Update it" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/proposal", body: { id: "f1", action: "approve", text: "Every commit gets signed, amends too: git commit -S" } }));

  const m = within(screen.getByRole("listitem", { name: "A merge in Scribe's memory" }));
  expect(m.getByText("Merge these 3?")).toBeTruthy();
  expect(m.getByText(/3 lines to 1/)).toBeTruthy();
  expect(m.getByRole("status").textContent).toMatch(/^The draft leaves out something the lines say: CHANGELOG\.md\./);
  // Put back in the draft, it's no longer missing.
  fireEvent.change(m.getByRole("textbox", { name: "The merged line" }), { target: { value: "Use British spelling everywhere, CHANGELOG.md included" } });
  expect(m.queryByRole("status")).toBeNull();
  expect(m.getByRole("button", { name: "Keep them all" })).toBeTruthy();
});

test("a card held for its 24 hours says when it applies, and one put to you says why", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 6, 12)); // (noon, so an hour's hold ends today whenever the test runs)
  const held: Proposal = { ...fold, id: "f2", level: 2, mark: { kind: "note-fold", lossless: true }, hold: { until: new Date(Date.now() + 3_600_000).toISOString(), why: "its source earned it" } };
  const asked: Proposal = { ...fold, id: "f3", level: 3, mark: { kind: "note-fold", lossless: false }, levelWhy: "the lossless check didn't pass" };
  render(<ul><ProposalCard p={held} refresh={() => {}} /><ProposalCard p={asked} refresh={() => {}} /></ul>);
  expect(screen.getByText(/^Applies on its own today, .* unless you turn it down \(its source earned it\)\.$/)).toBeTruthy();
  expect(screen.getByText("Put to you because the lossless check didn't pass.")).toBeTruthy();
});
