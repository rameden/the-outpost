// The quest log added up for the page's state, which every refresh sends: what was spent, the XP, and
// when the last fortnight's expeditions finished. The log is gone over once and then only the rows
// added since are, so a refresh costs the same however long the log is.
//
// A log that's anything but the last one with rows added at its end (trimmed, replaced, written to by
// another process, or another outpost's folder) is counted again from its first row. It's told by the
// rows themselves: allQuests() hands on the same objects until it reads the file again. So is one asked
// about with the clock set back, since a row that had left a window may be in it again.
import { createHash } from "node:crypto";
import { currentName } from "../crew/crew.service.js";
import { expeditionsFinished, isSmall, questCost, type QuestEntry } from "../../stores/questlog.store.js";

const WEEK_MS = 7 * 86_400_000;
const FORTNIGHT_MS = 14 * 86_400_000;

type Row = { t: number; cost: number; character: string; small?: string; guessed?: number }; // small: which of the camp's own small jobs it was; guessed: how much of it is on a model whose price wasn't known (costs.service.ts)
type Tally = {
  rows: number; first?: QuestEntry; last?: QuestEntry; // what's been counted: how many, and the rows at either end
  at: number;                                          // when it was last asked for
  total: number;
  small: { total: number; count: number };             // how much of the total was small jobs, and how many
  guessed: number;                                     // how much of it is a guess, on lines from before 12/23/2026 (costs.service.ts)
  done: Map<string, number>;                           // quests done, by the name on the row
  week: Row[];                                         // the last seven days' rows (and any dated later), in the log's order
  finished: QuestEntry[];                              // the expeditions that finished in the last fortnight, in the log's order
  sent?: { ends: string[]; version: string };          // `finished` as it's sent, until it changes
};
let tally: Tally | undefined;

const endOf = (q: QuestEntry) => Date.parse(q.time) + (q.seconds || 0) * 1000;
const goesOn = (t: Tally, all: readonly QuestEntry[], now: number) =>
  now >= t.at && all.length >= t.rows && (t.rows === 0 || (all[0] === t.first && all[t.rows - 1] === t.last));

function broughtUpTo(all: readonly QuestEntry[], now: number): Tally {
  const t: Tally = tally && goesOn(tally, all, now) ? tally : { rows: 0, at: now, total: 0, small: { total: 0, count: 0 }, guessed: 0, done: new Map(), week: [], finished: [] };
  tally = undefined; // (a row that throws half way leaves nothing half counted)
  if (all.length > t.rows) for (const q of all.slice(t.rows)) {
    const cost = questCost(q), at = new Date(q.time).getTime();
    t.total += cost;
    const guessed = q.guessedUsd ?? 0; // (as it was counted: the model may have a price by now)
    t.guessed += guessed;
    const small = isSmall(q); // (nobody's work, so no XP in it)
    if (small) { t.small.total += cost; t.small.count++; }
    else if (q.status === "done") t.done.set(q.character, (t.done.get(q.character) ?? 0) + 1);
    if (now - at < WEEK_MS) t.week.push({ t: at, cost, character: q.character, ...(small ? { small: q.task } : {}), ...(guessed ? { guessed } : {}) });
    if (q.kind === "expedition" && q.status === "done" && endOf(q) >= now - FORTNIGHT_MS) { t.finished.push(q); t.sent = undefined; }
  }
  if (t.week.some((r) => now - r.t >= WEEK_MS)) t.week = t.week.filter((r) => now - r.t < WEEK_MS);
  if (t.finished.some((q) => endOf(q) < now - FORTNIGHT_MS)) { t.finished = t.finished.filter((q) => endOf(q) >= now - FORTNIGHT_MS); t.sent = undefined; }
  t.rows = all.length; t.first = all[0]; t.last = all.at(-1); t.at = now;
  return (tally = t);
}

// all: the whole log, as allQuests() gives it (a copy of the list does as well; copies of its rows don't).
export function questTally(all: readonly QuestEntry[], now = Date.now()) {
  const t = broughtUpTo(all, now);
  const day = new Date(now).setHours(0, 0, 0, 0);
  // Added up afresh from the few rows they cover: taking away what has left would drift.
  let today = 0, week = 0;
  const byAgent: Record<string, number> = {}; // today's, by whose calls they were (Orbit's gauge on each planet)
  const small = { today: 0, week: 0, ...t.small }, jobs = new Map<string, { what: string; count: number; cost: number; guessed: number }>();
  const guessedBy: Record<string, number> = {};
  const guessed = { today: 0, week: 0, total: t.guessed, byAgent: guessedBy }; // byAgent: today's, as below
  for (const r of t.week) {
    week += r.cost;
    if (r.guessed) { guessed.week += r.guessed; if (r.t >= day) guessed.today += r.guessed; }
    if (r.small != null) {
      small.week += r.cost;
      const j = jobs.get(r.small) ?? { what: r.small, count: 0, cost: 0, guessed: 0 };
      j.count++; j.cost += r.cost; j.guessed += r.guessed ?? 0; jobs.set(r.small, j);
    }
    if (r.t < day) continue;
    today += r.cost;
    if (r.small != null) { small.today += r.cost; continue; }
    if (r.character) { const who = currentName(r.character); byAgent[who] = (byAgent[who] ?? 0) + r.cost; if (r.guessed) guessedBy[who] = (guessedBy[who] ?? 0) + r.guessed; }
  }
  // The log keeps the name of the day, so whose it is now is asked each time: a theme or a rename changes it.
  const xp: Record<string, number> = {};
  for (const [name, n] of t.done) { const who = currentName(name); xp[who] = (xp[who] ?? 0) + n * 10; }
  if (!t.sent) {
    const ends = expeditionsFinished(t.finished, now - FORTNIGHT_MS);
    t.sent = { ends, version: createHash("sha256").update(ends.join()).digest("hex").slice(0, 12) };
  }
  return { today, week, total: t.total, small: { ...small, jobs: [...jobs.values()].sort((a, b) => b.cost - a.cost) }, guessed, byAgent, xp, finishedLately: t.sent.ends, finishedVersion: t.sent.version };
}
