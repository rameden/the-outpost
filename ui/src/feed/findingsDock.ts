// Where the findings dock and the "new messages" button get what they say: the reviews in a
// conversation (each crew message that ends with a ```findings block), what became of them
// later in it, and who has said what since you scrolled up to read.

import { parseFindings, type Finding } from "./Findings.tsx";
import { findNodes, type FeedNode, type MsgNode } from "./reducer.ts";
import { findingKey } from "../stores/findings.store.ts";

// handedTo: someone the crew set to work on the review after it (the lead reading it and sending
// the Engineer to fix it, say), so its findings are being seen to without you.
// quoted: findings a later request or mid-run message names by their title (a fix request sent
// from the review itself, or typed out), by findingKey.
export type Review = { id: string; who: string; emoji: string; findings: Finding[]; handedTo?: string; quoted: ReadonlySet<string> };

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

// Every line of these runs in the order it came: a run, then what's in it; a quest, then what it did.
function inOrder(nodes: FeedNode[], out: FeedNode[] = []): FeedNode[] {
  for (const n of nodes) { out.push(n); if (n.kind === "exp" || n.kind === "quest") inOrder(n.nodes, out); }
  return out;
}

// A quest that takes a review on: someone else's, sent to fix it or to look at what it found.
const takesOn = (brief: string, reviewer: string) => /\b(review|finding|fix)/i.test(brief) || brief.includes(reviewer);

// Every finished review in these runs, oldest first, with what was done about it afterwards.
export function reviewsIn(nodes: FeedNode[]): Review[] {
  const lines = inOrder(nodes);
  return lines.flatMap((m, at): Review[] => {
    if (m.kind !== "msg" || m.streaming) return [];
    const findings = findingsIn(m.text);
    if (!findings?.length) return [];
    let handedTo: string | undefined;
    const quoted = new Set<string>();
    for (const n of lines.slice(at + 1)) {
      if (!handedTo && n.kind === "quest" && n.who !== m.who && takesOn(n.brief ?? "", m.who)) handedTo = n.who;
      const said = n.kind === "exp" ? n.task : n.kind === "steer" ? n.text : "";
      if (said) for (const f of findings) if (said.includes(f.title)) quoted.add(findingKey(f));
    }
    return [{ id: m.id, who: m.who, emoji: m.emoji, findings, ...(handedTo ? { handedTo } : {}), quoted }];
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
