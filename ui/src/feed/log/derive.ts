// What the log works out from the feed's own items, with nothing drawn: how a row stands,
// the word for a tool call, the files a run wrote, the steps nobody has been sent on yet, and a
// waiting plan's text as numbered rows. Only what the feed already holds: no counts or results the
// server doesn't send.

import { sortOf, summarize } from "../condense.ts";
import { stepState, type FeedNode, type FileNode, type PlanNode, type PlanStep, type QuestNode, type StepState, type ToolNode } from "../reducer.ts";

// How a row stands. past: work that's over and has no outcome of its own (a stretch of the lead's own calls).
export type RowState = "queued" | "working" | "waiting" | "done" | "failed" | "stopped" | "past";

// An approval or a question nobody has answered yet.
const waitsOnYou = (n: FeedNode) => n.kind === "ask" && n.outcome === null;

// A quest that's out is working, or waiting while something in it needs your answer; one whose
// run ended with it still out was cut short.
export function questState(quest: QuestNode): RowState {
  if (quest.status === null) return quest.ended ? "stopped" : quest.nodes.some(waitsOnYou) ? "waiting" : "working";
  if (quest.status === "done") return "done";
  return /stop|interrupt|cancel/.test(quest.status) ? "stopped" : "failed";
}

// A plan's step, as a row's state.
const OF_STEP: Record<StepState, RowState> = { todo: "queued", out: "working", done: "done", failed: "failed", stopped: "stopped" };
export const rowStateOf = (state: StepState): RowState => OF_STEP[state];

// The seconds between two times the feed kept, or nothing when either is missing or unreadable.
export function secondsBetween(from: string | undefined, to: string | number | undefined): number | undefined {
  if (!from || to === undefined) return undefined;
  const s = (new Date(to).getTime() - new Date(from).getTime()) / 1000;
  return Number.isFinite(s) ? Math.max(0, s) : undefined;
}

// The verb an action line opens with, from what sort of call it was (condense.ts).
const VERB: Record<ReturnType<typeof sortOf>, string> = { read: "read", search: "search", list: "list", edit: "edit", command: "run", web: "web", other: "tool" };
export const verbOf = (tool: string): string => VERB[sortOf(tool)];

// What a step that's out is doing, from what it holds so far: the last thing it said (its first
// line, as plain words), what its calls add up to, how many there were, and the newest call.
// Nothing said and nothing called yet: null.
export type Doing = { note?: string; sum: string; count: number; tool?: ToolNode };
const NOTE_MAX = 200;
const plain = (text: string) => (text.split("\n").find((l) => l.trim()) ?? "").replace(/[#*`>|]/g, "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
export function doingOf(nodes: FeedNode[]): Doing | null {
  const tools = nodes.filter((n): n is ToolNode => n.kind === "tool");
  const said = nodes.findLast((n) => n.kind === "msg" && n.text.trim());
  const note = said?.kind === "msg" ? plain(said.text) : "";
  if (!tools.length && !note) return null;
  return { ...(note ? { note } : {}), sum: tools.length ? summarize(tools).text : "", count: tools.length, tool: tools.at(-1) };
}

// Every file a run wrote, its quests' included, once each in the order first written. A file
// written again keeps its latest size, and stays "created" if this run made it.
export function filesOf(nodes: FeedNode[]): FileNode[] {
  const byPath = new Map<string, FileNode>();
  const walk = (list: FeedNode[]) => {
    for (const n of list) {
      if (n.kind === "quest") walk(n.nodes);
      else if (n.kind === "file") byPath.set(n.path, byPath.get(n.path)?.change === "created" ? { ...n, change: "created" } : n);
    }
  };
  walk(nodes);
  return [...byPath.values()];
}

// The steps nobody has been sent on: they have no row of their own in the log until someone is.
export function unsent(plan: PlanNode): { step: PlanStep; state: StepState }[] {
  return plan.steps.filter((s) => s.quests.length === 0).map((step) => ({ step, state: stepState(step, plan.ended) }));
}

// A plan as it was written, read as numbered rows: a line that starts "1." or "2)" opens a row,
// and the lines under it are that row's own. What comes before the first row, and a paragraph
// after the last, stay as text. Nothing numbered: null, and the plan is shown as it was written.
export type PlanRow = { n: string; text: string; more: string[] };
export function planRows(body: string): { before: string; rows: PlanRow[]; after: string } | null {
  const before: string[] = [], after: string[] = [], rows: PlanRow[] = [];
  let gap = false; // a blank line since the last row's text
  for (const line of body.split("\n")) {
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*\S)\s*$/);
    if (numbered) { rows.push({ n: numbered[1], text: numbered[2], more: [] }); gap = false; after.length = 0; continue; }
    if (!line.trim()) { gap = true; continue; }
    if (!rows.length) before.push(line.trim());
    else if (after.length || (gap && !/^\s/.test(line))) after.push(line.trim());
    else rows.at(-1)!.more.push(line.trim());
  }
  return rows.length ? { before: before.join("\n"), rows, after: after.join("\n") } : null;
}
