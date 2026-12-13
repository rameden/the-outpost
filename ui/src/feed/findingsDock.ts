// Where the findings dock and the "new messages" button get what they say: the reviews in a
// conversation (each crew message that ends with a ```findings block), what became of them
// later in it, and who has said what since you scrolled up to read.

import { parseFindings, type Finding } from "./Findings.tsx";
import { findNodes, type ExpNode, type FeedNode, type MsgNode } from "./reducer.ts";
import { findingKey, type Handled } from "../stores/findings.store.ts";

// handedTo: someone the crew set to work on the review after it (the lead reading it and sending
// the Engineer to fix it, say), so its findings are being seen to without you.
// taken: what became of each finding the crew took on, by findingKey: one a later request or
// mid-run message names by its title (a fix request sent from the review or the dock, or typed
// out), or every one of them when the review was handed on.
export type Review = { id: string; who: string; emoji: string; findings: Finding[]; handedTo?: string; taken: ReadonlyMap<string, Taken> };

// A finding the crew took on: asked for by name, or handed on with its review; and how far it has
// got. going: the work on it is still under way. fixed: a crew member sent to fix it came back
// done, a later review by the same reviewer no longer lists it, or the run that was asked to fix it
// finished. stopped: that run ended without finishing.
export type Taken = { by: "asked" | "handed"; state: "going" | "fixed" | "stopped" };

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

// Every line of these runs in the order it came (a run, then what's in it; a quest, then what it
// did), with the run it's part of and where it falls.
type Line = { n: FeedNode; run?: ExpNode; at: number };
function inOrder(nodes: FeedNode[], run?: ExpNode, out: Line[] = []): Line[] {
  for (const n of nodes) {
    const here = n.kind === "exp" ? n : run;
    out.push({ n, run: here, at: out.length });
    if (n.kind === "exp" || n.kind === "quest") inOrder(n.nodes, here, out);
  }
  return out;
}

// A quest that takes a review on: someone else's, sent to fix it or to look at what it found.
const takesOn = (brief: string, reviewer: string) => /\b(review|finding|fix)/i.test(brief) || brief.includes(reviewer);

// The id a finding's title opens with, when the reviewer numbered them ("R1 — Malformed stream
// events…" is R1), and the ids a request or a brief names: each one written out, and every one in
// a range ("R1 - R6", "R2 to R4").
const idOf = (title: string) => { const m = /^\s*([A-Za-z]{1,4})-?(\d{1,3})\b/.exec(title); return m ? `${m[1].toUpperCase()}${+m[2]}` : null; };
function idsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\w-])([A-Za-z]{1,4})-?(\d{1,3})\b(?:\s*(?:-|–|—|to|through)\s*(?:\1-?)?(\d{1,3})\b)?/gi)) {
    const from = +m[2], to = m[3] !== undefined && +m[3] > from ? +m[3] : from;
    for (let n = from; n <= to; n++) out.add(`${m[1].toUpperCase()}${n}`);
  }
  return out;
}

// Every finished review in these runs, oldest first, with what was done about it afterwards.
export function reviewsIn(nodes: FeedNode[]): Review[] {
  const lines = inOrder(nodes);
  return lines.flatMap(({ n: m, at }): Review[] => {
    if (m.kind !== "msg" || m.streaming) return [];
    const findings = findingsIn(m.text);
    if (!findings?.length) return [];
    const keys = findings.map(findingKey);
    const ids = findings.map((f) => idOf(f.title));
    const numbered = new Set(ids.filter((id): id is string => !!id));
    // The findings of this review a text names by id, by where they are in it.
    const namedIn = (text: string) => {
      if (numbered.size < 2 || !text) return new Set<number>(); // one title that happens to open like an id isn't numbering
      const said = idsIn(text);
      return new Set(ids.flatMap((id, i) => (id && said.has(id) ? [i] : [])));
    };
    const later = lines.slice(at + 1);
    // Who was sent to fix it or look at it, and the reviews the same reviewer wrote after it.
    const fixers = later.filter((l) => l.n.kind === "quest" && l.n.who !== m.who && takesOn(l.n.brief ?? "", m.who));
    const names = new Map(fixers.map((q) => [q, namedIn(q.n.kind === "quest" ? q.n.brief ?? "" : "")]));
    // Of these, the ones that speak for finding i: those whose brief names it, when any of them
    // names findings by id (the Engineer sent to "fix R1 and R5" hasn't taken on R7); all of them
    // when none does.
    const speakFor = (qs: Line[], i: number) => (qs.some((q) => names.get(q)!.size) ? qs.filter((q) => names.get(q)!.has(i)) : qs);
    const again = later.flatMap(({ n, at }) => {
      const found = n.kind === "msg" && !n.streaming && n.who === m.who ? findingsIn(n.text) : null;
      return found ? [{ at, keys: new Set(found.map(findingKey)) }] : [];
    });
    // Where each finding was last asked for by name: its title, or its id.
    const asked = new Map<string, Line>();
    let firstAsk = Infinity;
    for (const l of later) {
      const said = l.n.kind === "exp" ? l.n.task : l.n.kind === "steer" ? l.n.text : "";
      if (!said) continue;
      const byId = namedIn(said);
      findings.forEach((f, i) => { if (said.includes(f.title) || byId.has(i)) { asked.set(keys[i], l); firstAsk = Math.min(firstAsk, l.at); } });
    }
    // Handed on: someone sent to fix it before any of it was asked for by name. (One sent
    // after a request is carrying out that request, not taking on the findings left out of it.)
    const handers = fixers.filter((q) => q.at < firstAsk);
    const handed = handers[0];
    const taken = new Map<string, Taken>();
    keys.forEach((key, i) => {
      const named = asked.get(key);
      const from = named ?? speakFor(handers, i)[0];
      if (!from) return;
      const fixed = speakFor(fixers.filter((q) => q.at >= from.at), i).some((q) => q.n.kind === "quest" && q.n.status === "done")
        || again.some((r) => r.at > from.at && !r.keys.has(key))
        || from.run?.end?.status === "done";
      taken.set(key, { by: named ? "asked" : "handed", state: fixed ? "fixed" : from.run?.end ? "stopped" : "going" });
    });
    return [{ id: m.id, who: m.who, emoji: m.emoji, findings, ...(handed?.n.kind === "quest" ? { handedTo: handed.n.who } : {}), taken }];
  });
}

// What's become of each finding the crew took on or you sent, by findingKey, listed under the first
// review it's in. label: "sent", "with Engineer", "fixed" or "stopped". busy: it's being fixed
// right now (sent or taken on while something in the conversation is running) or already fixed, so
// it can't be sent to be fixed again, from the dock or from the review; a stopped one can.
export type FindingNow = { label: string; fixed: boolean; busy: boolean };
export function findingsNow(reviews: Review[], handled: Readonly<Record<string, Handled>>, running: boolean): Map<string, FindingNow> {
  const out = new Map<string, FindingNow>();
  const listed = new Set<string>();
  for (const r of reviews) {
    for (const f of r.findings) {
      const key = findingKey(f);
      if (listed.has(key)) continue;
      listed.add(key);
      const how = handled[key];
      const crew = r.taken.get(key);
      const state = crew?.state ?? (how === "sent" ? "going" : null);
      if (!state) continue;
      const label = state !== "going" ? state : how === "sent" || crew?.by === "asked" ? "sent" : `with ${r.handedTo}`;
      out.set(key, { label, fixed: state === "fixed", busy: state === "fixed" || (state === "going" && running) });
    }
  }
  return out;
}

// The runs in these cards that haven't ended.
export const runningIn = (nodes: FeedNode[]) => new Set(nodes.flatMap((n) => (n.kind === "exp" && !n.end ? [n.expId] : [])));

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
