// Where the findings dock and the "new messages" button get what they say: the reviews in a
// conversation (each crew message that ends with a ```findings block), and who has said what
// since you scrolled up to read.

import { parseFindings, type Finding } from "./Findings.tsx";
import { findNodes, type FeedNode, type MsgNode } from "./reducer.ts";

export type Review = { id: string; who: string; emoji: string; findings: Finding[] };

// The findings blocks in a message, run together. (A block still coming in isn't counted until it's closed.)
export function findingsIn(text: string): Finding[] | null {
  if (!text.includes("```findings")) return null;
  let out: Finding[] | null = null;
  for (const m of text.matchAll(/^[ \t]*```findings[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm)) {
    const found = parseFindings(m[1]);
    if (found) out = [...(out ?? []), ...found];
  }
  return out;
}

// Every finished review in these runs, oldest first.
export function reviewsIn(nodes: FeedNode[]): Review[] {
  return findNodes(nodes, "msg").flatMap((m) => {
    if (m.streaming) return [];
    const findings = findingsIn(m.text);
    return findings?.length ? [{ id: m.id, who: m.who, emoji: m.emoji, findings }] : [];
  });
}

// What came in after `seen` (the messages there were when you scrolled up), one line per crew
// member in the order they spoke: how many findings they sent, or that they said something.
export type Arrival = { who: string; findings: number; blockers: number };
export function arrivals(nodes: FeedNode[], seen: ReadonlySet<string>): Arrival[] {
  const out = new Map<string, Arrival>();
  for (const m of findNodes(nodes, "msg") as MsgNode[]) {
    if (seen.has(m.id) || !m.text.trim()) continue;
    const a = out.get(m.who) ?? { who: m.who, findings: 0, blockers: 0 };
    const found = m.streaming ? null : findingsIn(m.text);
    if (found) { a.findings += found.length; a.blockers += found.filter((f) => f.severity === "blocker").length; }
    out.delete(m.who); // the one who spoke last goes last
    out.set(m.who, a);
  }
  return [...out.values()];
}

export const messageIds = (nodes: FeedNode[]) => new Set(findNodes(nodes, "msg").map((m) => m.id));
