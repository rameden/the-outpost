// When a remembered line was actually used.
//
//   camp/recall-log.jsonl   one line each time a memory line bore on the request a prompt was
//                           built for ("relevant"), or came back from the recall tool ("recall"):
//                           { time, where, key, how, score?, run? }
//
// where is the place the line lives in ("agent:<id>", "project:<id>", "about") and key is the line
// by its words alone (norm, in memlog.store.ts): the same way memory-log.jsonl finds a line's origin.
// A line that is in a prompt only because it's pinned or among the newest is not written down:
// that would be every line on every prompt, and would say nothing about which ones earn their keep.
//
// The same line is written once per run, and nothing here ever throws: a prompt is never held up for
// the sake of this log. The file keeps its newest RECALL_MAX entries, and of the older ones the first
// (when the log began) and the last use of each line the newest don't name, for a year (carried.ts):
// the note archive goes by both (notearchive.service.ts), however quickly a busy outpost fills this.
//
// To read it: readRecalls() (everything, oldest first) and recallsOf(where, line) (one line's,
// newest first). It depends only on memlog.store.ts, rules.store.ts, memfit.service.ts and atomic.ts.

import { existsSync, statSync } from "node:fs";
import { appendLine, readJsonl } from "../utils/atomic.js";
import { ownCount } from "../utils/carried.js";
import { carriedOver, trimLog } from "./archive.store.js";
import { fitMemory, parseEntry, type Meaning } from "../services/memory/memfit.service.js";
import { aboutRoom, norm, readAbout, type Where } from "./memlog.store.js";
import { rulesBlock } from "./rules.store.js";
import { campFile } from "../config/paths.js";

export type RecallHow = "relevant" | "recall";
export type Recall = { time: string; where: Where; key: string; how: RecallHow; score?: number; run?: string; agent?: string; carried?: true };

export const RECALL_LOG = campFile("recall-log.jsonl");
export const RECALL_MAX = 5000;  // entries kept: the oldest make way
const CARRY_DAYS = 365;          // how long an older line's last use is kept past that
const SLACK = 500;               // how far past that the file may grow before it's cut back (so it isn't rewritten on every prompt)

// One (line, run, crew member) is written once. Without a run to go by (the terminal camp), once a day.
const once = (r: Pick<Recall, "time" | "where" | "key" | "run" | "agent">) => `${r.run ?? `day:${r.time.slice(0, 10)}`}\n${r.where}\n${r.key}${r.agent ? `\n${r.agent}` : ""}`;

const cutRecalls = carriedOver<Recall>((own) => (own > RECALL_MAX + SLACK ? RECALL_MAX : null), (r) => `${r.where}\n${r.key}`, { days: CARRY_DAYS });

type Loaded = { stamp: string; list: Recall[]; seen: Set<string> };
let cache: Loaded | null = null;
const stampOf = () => { const st = statSync(RECALL_LOG); return `${process.cwd()}|${st.mtimeMs}:${st.size}`; };
function load(): Loaded {
  if (!existsSync(RECALL_LOG)) return (cache = { stamp: `${process.cwd()}|none`, list: [], seen: new Set() });
  const stamp = stampOf();
  if (cache?.stamp === stamp) return cache;
  const list = readJsonl<Recall>(RECALL_LOG).filter((r) => r && typeof r.key === "string" && typeof r.where === "string" && typeof r.time === "string");
  return (cache = { stamp, list, seen: new Set(list.map(once)) });
}

// Every recall on record, oldest first. Empty if there's none, or the file can't be read.
export function readRecalls(): readonly Recall[] {
  try { return load().list; } catch { return []; }
}
// One line's recalls, newest first. line: the line as written, or its text alone.
export function recallsOf(where: Where, line: string): Recall[] {
  const key = norm(line);
  return readRecalls().filter((r) => r.where === where && r.key === key).reverse();
}

// Write down that these lines of one place were used. Never throws.
// agent: the crew member whose prompt or recall it was, where that's known.
export function logRecalls(where: Where, lines: { text: string; score?: number }[], how: RecallHow, run?: string, agent?: string): void {
  try {
    if (!lines.length) return;
    const have = load();
    const time = new Date().toISOString();
    const fresh: Recall[] = [];
    for (const l of lines) {
      const key = norm(String(l.text ?? ""));
      const r: Recall = { time, where, key, how, ...(typeof l.score === "number" && isFinite(l.score) ? { score: Math.round(l.score * 100) / 100 } : {}), ...(run ? { run } : {}), ...(agent ? { agent } : {}) };
      if (!key || have.seen.has(once(r))) continue;
      have.seen.add(once(r));
      fresh.push(r);
    }
    if (!fresh.length) return;
    have.list.push(...fresh);
    // Added first, in one write; then, past the slack, the oldest make way under the log's lock
    // (trimLog), from the file as it is then and only once they're in the archive. What's cut is
    // chosen by carried.ts: the first line the log had and each line's last use stay, marked carried.
    appendLine(RECALL_LOG, fresh.map((r) => JSON.stringify(r)).join("\n"));
    cache = { stamp: stampOf(), list: have.list, seen: have.seen };
    // Too big is the log's own lines, here and where it's cut: the carried ones stay through every
    // cut, and counting them would have the whole log read again at each recall once there are many.
    if (ownCount(have.list) > RECALL_MAX + SLACK && trimLog(RECALL_LOG, "recall", cutRecalls)) cache = null;
  } catch { cache = null; /* a recall that isn't written down is no loss */ }
}

// After a memory was fitted to a prompt (fitMemory): write down the lines that bore on the request.
// text: the memory as it was fitted. Lines there only for being pinned or new aren't in fit.relevant.
export function logRelevant(where: Where, text: string, fit: { relevant: Map<number, number> }, run?: string, agent?: string): void {
  try {
    if (!fit.relevant.size) return;
    const rows = text.split("\n");
    const lines = [...fit.relevant].flatMap(([i, score]) => (parseEntry(rows[i] ?? "") ? [{ text: rows[i], score }] : []));
    logRecalls(where, lines, "relevant", run, agent);
  } catch { /* never in a prompt's way */ }
}
// The note about you is fitted to aboutRoom(campRules) (aboutBlock in memlog.store.ts): log only
// the relevant lines that actually fit in that room, not ones dropped for length.
export function logAboutRelevant(task: string, run?: string, meaning?: Meaning, room?: number): void {
  try {
    const text = readAbout();
    if (!text || !task) return;
    const limit = room ?? aboutRoom(rulesBlock({}).room.camp);
    logRelevant("about", text, fitMemory(text, limit, task, meaning), run);
  } catch { /* never in a prompt's way */ }
}
