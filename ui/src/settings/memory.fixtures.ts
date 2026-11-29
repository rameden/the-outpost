// For tests of the memory lines, the cards about them and Settings → Memory: a few memories,
// two proposals, and a camp's state holding them.
import type { CampState, MemoryPlace, Proposal } from "../types/camp.ts";

export const about: MemoryPlace = { where: "about", name: "About you", kind: "about", size: 40, limit: 2500, unloaded: 0, other: 1, raw: "Call it Mira.\n- 2026-03-01 Eastern time", lines: [{ text: "Eastern time", date: "2026-03-01", loaded: true }] };
export const scribe: MemoryPlace = { where: "agent:scribe", name: "Scribe's memory", emoji: "✒️", kind: "agent", size: 5600, limit: 5000, unloaded: 2, other: 0, lines: [
  { text: "Use British spelling", date: "2026-01-02", loaded: false },
  { text: "Use British spelling in docs", date: "2026-01-05", loaded: false },
  { text: "Headings in sentence case", date: "2026-01-09", loaded: true, origin: { how: "remember", run: "r1", thread: "t1", title: "Write the release notes" } },
  { text: "No emoji in headings", date: "2026-02-03", loaded: true, pinned: true, origin: { how: "feedback" } },
] };
export const scout: MemoryPlace = { where: "agent:scout", name: "Scout's memory", emoji: "🏹", kind: "agent", size: 0, limit: 5000, unloaded: 0, other: 0, lines: [] };
export const tidy: Proposal = { id: "p1", kind: "tidy", where: "agent:scribe", name: "Scribe's memory", created: "2026-03-02T10:00:00Z", before: "- a\n- b\n- c\n- d", after: "- 2026-01-05 Use British spelling\n- 2026-01-09 Headings in sentence case" };
export const keep: Proposal = { id: "p2", kind: "keep", where: "about", name: "About you", created: "2026-03-02T11:00:00Z", text: "Wants a test with every change", run: "r9", thread: "t9", title: "Add the share button" };
export const state = (memoryProposals: Proposal[] = [], care = { tidy: true, suggest: false }) => ({ memory: [about, scribe, scout], memoryProposals, settings: { memoryCare: care } }) as unknown as CampState;
