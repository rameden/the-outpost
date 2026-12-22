// A stand-in for the camp's answer to GET /api/conversation, for the tests of a long conversation
// read a part at a time: a conversation of `total` runs, each your ask and one answer, cut the way
// the camp cuts it (conversationPart in src/services/projects/conversations.service.ts): the newest
// `last` runs with any earlier run that's still open, or the `last` runs before a run.
import type { CampEvent } from "../types/camp.ts";
import type { PartAnswer } from "./past.ts";

export const runId = (i: number) => `r${i}`;
// open: the runs still going (no end yet). asks: runs with a question waiting, by its id.
// most: the most runs this camp sends at once, whatever is asked (the camp sends fewer when runs are large).
export type Shape = { thread?: string; open?: number[]; asks?: Record<number, string>; say?: (i: number) => string; most?: number };

export function runEvents(i: number, shape: Shape = {}): CampEvent[] {
  const id = runId(i), base = { time: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), seq: 0, expeditionId: id };
  const going = shape.open?.includes(i);
  return [
    { ...base, type: "expedition_start", id, task: `Ask ${i}`, source: "user", thread: shape.thread ?? "c1" },
    ...(shape.asks?.[i] ? [{ ...base, type: "ask", id: shape.asks[i], kind: "shell", title: "Run a command?", body: "ls" }] : []),
    ...(going ? [] : [
      { ...base, type: "text", who: "Quartermaster", emoji: "🧭", depth: 0, text: shape.say?.(i) ?? `Answer ${i}` },
      { ...base, type: "expedition_end", id, status: "done", text: "" },
    ]),
  ] as CampEvent[];
}

export function partOf(total: number, ask: { last?: number; before?: string }, shape: Shape = {}): PartAnswer | undefined {
  const end = ask.before === undefined ? total : Number(ask.before.slice(1));
  if (!(end >= 0 && end <= total)) return undefined;
  const from = Math.max(0, end - Math.min(ask.last ?? 30, shape.most ?? Infinity));
  const at = [...(ask.before === undefined ? (shape.open ?? []).filter((i) => i < from) : []), ...Array.from({ length: end - from }, (_, k) => from + k)];
  return {
    events: at.flatMap((i) => runEvents(i, shape)),
    runs: at.map((i) => ({ id: runId(i), at: i, ...(i > 0 && !at.includes(i - 1) ? { prev: runId(i - 1) } : {}) })),
    total, inRepo: false,
  };
}

// The same, from the address the page asked: /api/conversation?id=…&last=…&before=…
export function answerTo(url: string, total: number, shape: Shape = {}): PartAnswer | undefined {
  const q = new URL(url, "http://x").searchParams;
  if (!q.has("last") && !q.has("before")) return { events: Array.from({ length: total }, (_, i) => runEvents(i, shape)).flat() };
  return partOf(total, { last: Number(q.get("last")) || undefined, before: q.get("before") ?? undefined }, shape);
}
