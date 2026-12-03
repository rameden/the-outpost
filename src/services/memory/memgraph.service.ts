// The memory, as a map: every remembered line a point, joined to the lines it's like and the lines
// it's used with. It's what the Constellation (ui/src/constellation/) draws.
//
// Nothing is stored for this. A line is who it is by the place it lives in and its words (norm, in
// memlog.store.ts), its origin comes from memory-log.jsonl, how often it was used from recall-log.jsonl
// (recalllog.store.ts), and the joins are worked out when asked:
//
//   alike      two lines share enough of their words (alike, in memfit.service.ts), or mean much
//              the same in different words (meaning.service.ts: the small model on this machine,
//              where it's on and the lines have been through it). Each line keeps its three
//              strongest, so one common subject doesn't tie the map in a knot.
//   together   two lines were used in the same run, at least twice.
//
// It also lists the runs that used a line that's still on the map, newest first, each with the
// lines it used: the Constellation's sidebar shows the map one run (or a few) at a time from that.
//
// buildGraph and whyOf are pure: they're given the places, the recalls and a way to name a run's
// conversation. memoryGraph and memoryWhy at the bottom hand them the camp's own.

import { createHash } from "node:crypto";
import { history } from "../projects/conversations.service.js";
import { memoryOverview, nameOf } from "./keeping.service.js";
import { alikeWords, wordsOf } from "./memfit.service.js";
import { cosine } from "./embedder.service.js";
import { AKIN_AT, vectorOf } from "./meaning.service.js";
import { norm, type KeptHow, type KeptSource, type Where } from "../../stores/memlog.store.js";
import { readRecalls, type Recall, type RecallHow } from "../../stores/recalllog.store.js";
import { allTurns } from "../../stores/threads.store.js";

type Kind = "agent" | "project" | "about";
// What the builder needs of a place (keeping.service.ts's MemoryPlace has all of it).
export type GraphPlace = { where: Where; name: string; kind: Kind; emoji?: string;
  lines: { text: string; date?: string; pinned?: boolean; origin?: { how: KeptHow; run?: string; thread?: string; title?: string; source?: KeptSource } }[] };

export type GraphNode = {
  id: string; where: Where; place: string; kind: Kind; emoji?: string;
  text: string; date?: string; pinned: boolean; origin?: GraphPlace["lines"][number]["origin"];
  recalls: number; lastRecalled?: string;       // how many times it was used, and when last
  lastThread?: { id: string; title?: string };  // the conversation it was last used in, when that's known
};
export type GraphEdge = { a: string; b: string; kind: "alike" | "together"; weight: number };
// A run that used memory: when it last did, the lines it used that are still on the map (their ids), and its conversation when that's known.
export type GraphRun = { id: string; time: string; lines: string[]; thread?: { id: string; title?: string } };
// since: when the recall log's oldest entry is from (nothing before that is known).
// runs: newest first, and left out when no run has used a line that's on the map.
export type MemoryGraph = { nodes: GraphNode[]; edges: GraphEdge[]; since?: string; runs?: GraphRun[] };
export type Why = { time: string; how: RecallHow; score?: number; run?: string; thread?: string; title?: string };
type ThreadOf = (run: string) => { id: string; title?: string } | undefined;

// Two lines are joined as alike from here up. Tried against a real camp's memory (61 lines in 5
// places): real notes are long and rarely repeat each other's words, so 0.5 joined one pair and
// 0.4 two, and the map had no lines on it. At 0.3 there were 13, most of them ones a person would
// call the same subject (two notes on signing commits, two on where writes are allowed). At 0.25
// there were 32, and most only shared a project's name and a common verb.
export const ALIKE_AT = 0.3;
const ALIKE_EACH = 3;      // the strongest alike joins a line keeps
const TOGETHER_AT = 2;     // runs two lines must share to be joined as used together
const TOGETHER_EACH = 4;   // the strongest of those a line keeps
export const RUNS_MOST = 100; // the newest runs that are listed
const RUN_LINES = 40;      // lines of one run that are paired up (a run that used more says little about any two of them)

export const nodeId = (where: Where, line: string) => "m" + createHash("sha1").update(`${where}\n${norm(line)}`).digest("hex").slice(0, 12);
const pairKey = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

// The strongest first, each kept only while neither end has its fill.
function strongest(found: GraphEdge[], each: number): GraphEdge[] {
  const has = new Map<string, number>();
  const kept: GraphEdge[] = [];
  for (const e of [...found].sort((x, y) => y.weight - x.weight || pairKey(x.a, x.b).localeCompare(pairKey(y.a, y.b)))) {
    if ((has.get(e.a) ?? 0) >= each || (has.get(e.b) ?? 0) >= each) continue;
    has.set(e.a, (has.get(e.a) ?? 0) + 1);
    has.set(e.b, (has.get(e.b) ?? 0) + 1);
    kept.push(e);
  }
  return kept;
}

// meant: a line's vector, where meaning is known (two lines that close by it are joined too).
export function buildGraph(places: GraphPlace[], recalls: readonly Recall[], threadOf: ThreadOf = () => undefined, meant?: (text: string) => Float32Array | undefined): MemoryGraph {
  // How often each line was used, when last, and in which conversation (the log is oldest first).
  const used = new Map<string, { n: number; last: string; thread?: { id: string; title?: string } }>();
  const runs = new Map<string, Set<string>>();
  const ranAt = new Map<string, string>(); // when each run last used a line
  for (const r of recalls) {
    const id = nodeId(r.where, r.key);
    const u = used.get(id) ?? { n: 0, last: r.time };
    u.n++;
    if (r.time >= u.last) u.last = r.time;
    const thread = r.run ? threadOf(r.run) : undefined;
    if (thread) u.thread = thread;
    used.set(id, u);
    if (r.run) {
      runs.set(r.run, (runs.get(r.run) ?? new Set()).add(id));
      if (r.time >= (ranAt.get(r.run) ?? "")) ranAt.set(r.run, r.time);
    }
  }

  const nodes: GraphNode[] = [];
  const seen = new Set<string>();
  for (const p of places) {
    for (const l of p.lines) {
      const id = nodeId(p.where, l.text);
      if (seen.has(id)) continue; // the same words twice in one place are one line here, as they are everywhere else
      seen.add(id);
      const u = used.get(id);
      nodes.push({ id, where: p.where, place: p.name, kind: p.kind, ...(p.emoji ? { emoji: p.emoji } : {}), text: l.text, ...(l.date ? { date: l.date } : {}), pinned: !!l.pinned,
        ...(l.origin ? { origin: l.origin } : {}), recalls: u?.n ?? 0, ...(u ? { lastRecalled: u.last } : {}), ...(u?.thread ? { lastThread: u.thread } : {}) });
    }
  }

  const words = nodes.map((n) => wordsOf(n.text));
  const means = meant ? nodes.map((n) => meant(n.text)) : [];
  const alike: GraphEdge[] = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const shared = alikeWords(words[i], words[j]);
    const near = means[i] && means[j] ? cosine(means[i]!, means[j]!) : 0;
    // Alike by either: the stronger of the two is the join's weight.
    const weight = Math.max(shared >= ALIKE_AT ? shared : 0, near >= AKIN_AT ? near : 0);
    if (weight > 0) alike.push({ a: nodes[i].id, b: nodes[j].id, kind: "alike", weight: Math.round(weight * 100) / 100 });
  }

  const shared = new Map<string, number>();
  for (const ids of runs.values()) {
    const here = [...ids].filter((id) => seen.has(id)).sort().slice(0, RUN_LINES);
    for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) shared.set(pairKey(here[i], here[j]), (shared.get(pairKey(here[i], here[j])) ?? 0) + 1);
  }
  const together: GraphEdge[] = [...shared].filter(([, n]) => n >= TOGETHER_AT).map(([k, n]) => { const [a, b] = k.split(" "); return { a, b, kind: "together", weight: n }; });

  // The runs, newest first, each with its lines in the map's own order. A run whose lines have all gone since isn't listed.
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const listed: GraphRun[] = [...runs].map(([id, ids]) => {
    const thread = threadOf(id);
    return { id, time: ranAt.get(id)!, lines: [...ids].filter((l) => seen.has(l)).sort((x, y) => order.get(x)! - order.get(y)!), ...(thread ? { thread } : {}) };
  }).filter((r) => r.lines.length).sort((x, y) => y.time.localeCompare(x.time) || x.id.localeCompare(y.id)).slice(0, RUNS_MOST);

  return { nodes, edges: [...strongest(alike, ALIKE_EACH), ...strongest(together, TOGETHER_EACH)], ...(recalls.length ? { since: recalls[0].time } : {}), ...(listed.length ? { runs: listed } : {}) };
}

// One line's recalls, newest first: when, how, how well it matched, and in which conversation.
export function whyOf(recalls: readonly Recall[], where: Where, line: string, threadOf: ThreadOf = () => undefined, most = 200): Why[] {
  const key = norm(line);
  const out: Why[] = [];
  for (let i = recalls.length - 1; i >= 0 && out.length < most; i--) {
    const r = recalls[i];
    if (r.where !== where || r.key !== key) continue;
    const thread = r.run ? threadOf(r.run) : undefined;
    out.push({ time: r.time, how: r.how, ...(r.score !== undefined ? { score: r.score } : {}), ...(r.run ? { run: r.run } : {}), ...(thread ? { thread: thread.id, ...(thread.title ? { title: thread.title } : {}) } : {}) });
  }
  return out.sort((a, b) => b.time.localeCompare(a.time));
}

// ---------- The camp's own ----------
// A run's conversation, by the run's id.
function threads(): ThreadOf {
  const titles = new Map(history().conversations.map((c) => [c.id, c.title]));
  const of = new Map(allTurns().map((t) => [t.expedition, t.thread]));
  return (run) => { const id = of.get(run); return id ? { id, ...(titles.get(id) ? { title: titles.get(id) } : {}) } : undefined; };
}
export const memoryGraph = (): MemoryGraph => buildGraph(memoryOverview(), readRecalls(), threads(), vectorOf());
// Throws ("There's no such memory.") for a place that isn't one.
export function memoryWhy(where: Where, line: string): Why[] {
  nameOf(where);
  return whyOf(readRecalls(), where, line, threads());
}
