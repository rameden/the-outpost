// A long day's feed, built through the reducer from the events the camp sends: finished runs in a
// few conversations (a plan, three quests that each read and edit, a review with findings now and
// then, an approval), and the last few runs still out with a crew member streaming in each. What the
// delta bench (delta.bench.ts) and the identity tests (reducer.test.ts) work on.
import type { CampEvent } from "../types/camp.ts";
import { applyEvent, emptyFeed, type FeedNode, type FeedState } from "./reducer.ts";

type Body = CampEvent extends infer E ? (E extends CampEvent ? Omit<E, "seq" | "time"> : never) : never;

const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const crew = [
  { who: "Scout", emoji: "🔭", depth: 1 },
  { who: "Artificer", emoji: "🔨", depth: 1 },
  { who: "Warden", emoji: "🛡️", depth: 1 },
];
const review = (r: number) => `Looked over the change.\n\n\`\`\`findings\n${JSON.stringify([
  { title: `Null check missing in run ${r}`, severity: "blocker", file: "src/a.ts", line: 12 },
  { title: `Name reads oddly in run ${r}`, severity: "nit", file: "src/b.ts", line: 3 },
])}\n\`\`\``;
const para = "The change keeps the old behaviour for a reply that arrives whole and only touches the streaming path. ";

// One run's events. open: leave it running, with each quest still out (to stream into).
function runEvents(r: number, thread: string, open: boolean, reviewed: boolean): Body[] {
  const id = `r${r}`;
  const out: Body[] = [
    { type: "expedition_start", id, task: `Task ${r}: tidy the ${thread} module`, source: "user", thread } as Body,
    { type: "text", ...qm, text: `Plan for run ${r}. ${para}`, expeditionId: id },
    { type: "ask", id: `ask${r}`, kind: "plan", title: "🗺️ The plan", body: "1. Read\n2. Change\n3. Review", expeditionId: id },
    { type: "answered", id: `ask${r}`, answer: "" },
    { type: "plan", steps: [{ n: 1, text: "Read" }, { n: 2, text: "Change" }, { n: 3, text: "Review" }], expeditionId: id },
  ];
  crew.forEach((c, i) => {
    const questId = `q${i}`;
    out.push({ type: "dispatch", ...c, questId, expeditionId: id, step: i + 1, brief: i === 2 ? "Review the change" : `Step ${i + 1}` } as Body);
    for (let t = 0; t < 4; t++) out.push({ type: "tool", ...c, tool: t % 2 ? "read_file" : "grep", input: `src/mod${r}/f${t}.ts`, questId, expeditionId: id });
    if (!open) {
      out.push({ type: "text", ...c, text: i === 2 && reviewed ? review(r) : `${para}${para}`, questId, expeditionId: id });
      out.push({ type: "return", ...c, status: "done", questId, expeditionId: id } as Body);
    }
  });
  if (!open) {
    out.push({ type: "text", ...qm, text: `Done with run ${r}. ${para}`, expeditionId: id });
    out.push({ type: "expedition_end", id, status: "done", text: "Done", changed: 2 } as Body);
  }
  return out;
}

export type LongFeed = { state: FeedState; nodes: number; streams: { who: string; emoji: string; depth: number; questId: string; expeditionId: string }[] };

// About `target` nodes in all (a finished run is 23), in `threads` conversations, with `streaming`
// runs still out, each with its three quests partway into a reply: the newest runs, or with
// `first` the oldest (a long run that others started and finished after).
export function longFeed(target: number, { threads = 6, streaming = 3, first = false } = {}): LongFeed {
  const runs = Math.max(streaming + 1, Math.round(target / 23));
  let s = emptyFeed, seq = 0;
  const apply = (b: Body) => { seq++; s = applyEvent(s, { ...b, seq, time: new Date(Date.UTC(2026, 11, 11, 9, 0, seq)).toISOString() } as CampEvent); };
  const streams: LongFeed["streams"] = [];
  for (let r = 0; r < runs; r++) {
    const open = first ? r < streaming : r >= runs - streaming;
    runEvents(r, `c${r % threads}`, open, Math.floor(r / threads) % 3 === 0).forEach(apply); // a review in every third run of a conversation
    if (open) crew.forEach((c, i) => streams.push({ ...c, questId: `q${i}`, expeditionId: `r${r}` }));
  }
  // Each stream has started its reply.
  for (const st of streams) apply({ type: "text_delta", ...st, delta: para } as Body);
  return { state: s, nodes: countNodes(s.items), streams };
}

export function countNodes(nodes: FeedNode[]): number {
  let n = 0;
  for (const x of nodes) n += 1 + (x.kind === "exp" || x.kind === "quest" ? countNodes(x.nodes) : 0);
  return n;
}
