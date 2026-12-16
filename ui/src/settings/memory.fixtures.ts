// For tests of the memory lines, the cards about them and Settings → Memory: a few memories,
// their rules, a few proposals, and a camp's state holding them.
import type { CampState, MemoryPlace, Proposal, Rule, RuleProposal } from "../types/camp.ts";

export const campRule: Rule = { id: "r_camp1", place: "camp", text: "Lead with the answer", why: "It's what gets read", evidence: [], added: "2026-12-01T00:00:00Z", approvedBy: "you", history: [{ time: "2026-12-01T00:00:00Z", change: "added" }] };
export const scribeRule: Rule = { id: "r_scribe1", place: "agent:scribe", text: "Use British spelling", evidence: [], added: "2026-12-01T00:00:00Z", approvedBy: "you", history: [{ time: "2026-12-01T00:00:00Z", change: "added" }] };
// A rule change waiting: a trade at the cap, from two runs and a note, replacing two notes.
export const trade: RuleProposal = { id: "p3", kind: "rule", change: "trade", where: "agent:scribe", name: "Scribe's rules", created: "2026-12-02T10:00:00Z", place: "agent:scribe", rules: ["r_scribe1"],
  before: ["Use British spelling"], after: "Write in British English, in sentence case", why: "The docs are British", reason: "It's covered by the new one", by: "scribe",
  evidence: [{ kind: "run", ref: "r1", time: "2026-12-01T00:00:00Z", thread: "t1", title: "Write the release notes" }, { kind: "note", ref: "agent:scribe", text: "Headings in sentence case", time: "2026-12-01T00:00:00Z" }],
  replaces: [{ where: "agent:scribe", text: "Use British spelling in docs" }, { where: "agent:scribe", text: "Headings in sentence case" }] };

export const about: MemoryPlace = { where: "about", name: "About you", kind: "about", size: 40, limit: 2500, unloaded: 0, other: 1, rules: [campRule], ruleCap: 15, raw: "Call it Mira.\n- 2026-03-01 Eastern time", lines: [{ text: "Eastern time", date: "2026-03-01", loaded: true }] };
export const scribe: MemoryPlace = { where: "agent:scribe", name: "Scribe's memory", emoji: "✒️", kind: "agent", size: 5600, limit: 5000, unloaded: 2, other: 0, rules: [scribeRule], ruleCap: 20, lines: [
  { text: "Use British spelling", date: "2026-01-02", loaded: false },
  { text: "Use British spelling in docs", date: "2026-01-05", loaded: false },
  { text: "Headings in sentence case", date: "2026-01-09", loaded: true, origin: { how: "remember", run: "r1", thread: "t1", title: "Write the release notes" } },
  { text: "No emoji in headings", date: "2026-02-03", loaded: true, origin: { how: "feedback" } },
] };
export const scout: MemoryPlace = { where: "agent:scout", name: "Scout's memory", emoji: "🏹", kind: "agent", size: 0, limit: 5000, unloaded: 0, other: 0, rules: [], ruleCap: 20, lines: [] };
export const tidy: Proposal = { id: "p1", kind: "tidy", where: "agent:scribe", name: "Scribe's memory", created: "2026-03-02T10:00:00Z", before: "- a\n- b\n- c\n- d", after: "- 2026-01-05 Use British spelling\n- 2026-01-09 Headings in sentence case" };
export const keep: Proposal = { id: "p2", kind: "keep", where: "about", name: "About you", created: "2026-03-02T11:00:00Z", text: "Wants a test with every change", run: "r9", thread: "t9", title: "Add the share button" };
export const state = (memoryProposals: Proposal[] = [], care: { tidy: boolean; suggest: boolean; generalFeedback?: boolean } = { tidy: true, suggest: false }) => ({ memory: [about, scribe, scout], memoryProposals, settings: { memoryCare: care },
  characters: [{ id: "scribe", name: "Scribe" }, { id: "scout", name: "Scout" }], history: { projects: [{ id: "general", name: "General" }, { id: "web", name: "Web app" }], conversations: [] } }) as unknown as CampState;

// What a Banner says, without its glyph.
export const said = (banner: HTMLElement) => banner.querySelector(".pc-banner__body")?.textContent ?? "";

// A Diff's lines as text: each row's code cells (old, then new in the split layout) joined with " | ".
export const diffRows = (scope: HTMLElement) => [...scope.querySelectorAll(".pc-diff__table tr")].filter((r) => !r.classList.contains("pc-diff__hunk"))
  .map((r) => [...r.querySelectorAll(".pc-diff__code")].map((c) => c.textContent).join(" | "));
