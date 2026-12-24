// Crew badges, kept up with the outpost's own records: the quest log and your ratings counted
// (badgecount.service.ts), and what's earned written down (stores/crewbadges.store.ts).
//
// The log is gone over once and then only the lines added since are, as questtally.service.ts does
// it, so keeping up costs the same however long the log is. A log that's anything but the last one
// with lines added at its end is counted again from its first line, and so is everything when the
// crew changes, since whose an older line is goes by the name on it.
//
// The first count here finds a log with history in it: what that history earned is kept as already
// seen, so nothing is announced for work done before badges were counted.
//
// The server keeps this going (startCrewBadges). Nothing here is part of a run: a count that fails
// says so once and is made again at the next line.

import { allQuests, type QuestEntry } from "../../stores/questlog.store.js";
import { readLedger, writeLedger, type BadgeLedger, type KeptBadge } from "../../stores/crewbadges.store.js";
import { allFeedback } from "../memory/feedback.service.js";
import { onEvent } from "../run/events.service.js";
import { CREW, CREW_IDS, findCrew, isBuiltIn, onCrewChange, takesQuests } from "./crew.service.js";
import { say } from "./words.service.js";
import { addLines, counted, countReport, formatCountReport, handleIn, newTally, type BadgeTally, type CountOptions, type CountReport, type Who } from "./badgecount.service.js";
import type { BadgeCount } from "../../shared/crewbadges.js";

// Whose a line is. A line logged since runs were stamped carries the crew member's handle, and is
// theirs alone: someone else who has since taken the name doesn't get it. An older line has only
// the name they went by that day, and is found as a level's lines are.
export const whoseLine: Who = (q) => {
  const id = handleIn(q.run);
  if (id) return CREW[id] && takesQuests(id) ? id : undefined;
  return findCrew(q.character)?.id; // (a rating names its crew member by handle, which finds them too)
};

let live: { tally: BadgeTally; rows: number; first?: QuestEntry; last?: QuestEntry; since: string } | undefined;
onCrewChange(() => { live = undefined; });

const sinceOf = (ledger: BadgeLedger): NonNullable<CountOptions["since"]> => (id) => { const s = ledger.members[id]?.since; return s ? Date.parse(s) : undefined; };
// (The tally is only good for the `since` it was counted under.)
const sinceKey = (ledger: BadgeLedger) => Object.entries(ledger.members).flatMap(([id, m]) => (m.since ? [`${id}@${m.since}`] : [])).sort().join();

function broughtUpTo(all: readonly QuestEntry[], ledger: BadgeLedger): BadgeTally {
  const key = sinceKey(ledger);
  const goesOn = live && live.since === key && all.length >= live.rows && (live.rows === 0 || (all[0] === live.first && all[live.rows - 1] === live.last));
  const t = goesOn ? live!.tally : newTally();
  const from = goesOn ? live!.rows : 0;
  live = undefined; // (a line that throws half way leaves nothing half counted)
  addLines(t, all.slice(from), { who: whoseLine, since: sinceOf(ledger) });
  live = { tally: t, rows: all.length, first: all[0], last: all.at(-1), since: key };
  return t;
}

export type MemberBadges = { counts: Record<BadgeCount, number>; streak: number; earned: KeptBadge[] };
// fresh: what this count found newly earned (never anything from the first count of a log's history).
export type CrewBadgesNow = { members: Record<string, MemberBadges>; fresh: { id: string; badge: string; step: number }[] };

// Everyone's badges as they now stand, with anything newly earned written down.
// all: the whole log, as allQuests() gives it.
export function crewBadges(all: readonly QuestEntry[] = allQuests(), now = Date.now()): CrewBadgesNow {
  const kept = readLedger();
  const first = kept === null;
  const ledger: BadgeLedger = kept ?? { members: {}, past: [] };
  let changed = first; // (the first count is written even with nothing earned, so the next one isn't a first)
  // The camp's own crew has grown into a handle that someone you added had: theirs is put aside.
  for (const [id, m] of Object.entries(ledger.members)) {
    if (!m.custom || !isBuiltIn(id)) continue;
    const until = new Date(now).toISOString();
    ledger.past.push({ ...m, id, until });
    ledger.members[id] = { since: until, earned: [] };
    changed = true;
  }
  const options: CountOptions = { who: whoseLine, since: sinceOf(ledger) };
  const count = counted(broughtUpTo(all, ledger), allFeedback(), options);
  const fresh: CrewBadgesNow["fresh"] = [];
  for (const [id, c] of count) {
    const m = (ledger.members[id] ??= { ...(CREW[id]?.custom ? { custom: true as const } : {}), earned: [] });
    for (const e of c.earned) {
      if (m.earned.some((k) => k.badge === e.badge && k.step === e.step)) continue;
      m.earned.push({ ...e, ...(first ? { seen: true as const } : {}) });
      if (!first) fresh.push({ id, badge: e.badge, step: e.step });
      changed = true;
    }
  }
  if (changed) writeLedger(ledger);
  const members: Record<string, MemberBadges> = {};
  for (const id of CREW_IDS) {
    if (!takesQuests(id)) continue;
    const c = count.get(id);
    if (!c && !ledger.members[id]?.earned.length) continue;
    members[id] = { counts: c?.counts ?? ZERO(), streak: c?.streak ?? 0, earned: ledger.members[id]?.earned ?? [] };
  }
  return { members, fresh };
}
const ZERO = (): Record<BadgeCount, number> => ({ finished: 0, best: 0, second: 0, long: 0, jobs: 0, projects: 0, skilled: 0, company: 0, ups: 0 });

// The same, where a failure mustn't reach whoever asked: said once on the terminal, and null.
let said = "";
export function keepCrewBadges(): CrewBadgesNow | null {
  try {
    const now = crewBadges();
    said = "";
    return now;
  } catch (err) {
    const why = (err as Error)?.message ?? String(err);
    if (why !== said) { said = why; console.error(`⚠️  ${say("{Crew} badges couldn't be counted")}: ${why}`); }
    return null;
  }
}

// What the log comes to with nothing kept and nothing read from what's kept: scripts/badges-count.ts.
export function dryCount(all: readonly QuestEntry[] = allQuests()): CountReport {
  const options = { who: whoseLine, name: (id: string) => CREW[id]?.name ?? id, say };
  return countReport(addLines(newTally(), all, options), allFeedback(), options);
}
// The same, written out in the pack's words.
export const dryCountText = (all: readonly QuestEntry[] = allQuests()): string => formatCountReport(dryCount(all), say);

// Counted as the outpost starts, and again a moment after each line is added to the log.
let stop: (() => void) | undefined;
export function startCrewBadges() {
  if (stop) return;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    if (soon) return;
    soon = setTimeout(() => { soon = undefined; keepCrewBadges(); }, 500);
    soon.unref?.();
  };
  const off = onEvent((e) => { if (e.type === "changed" && e.what === "log") later(); });
  stop = () => { off(); if (soon) clearTimeout(soon); soon = undefined; stop = undefined; };
  later();
}
export function stopCrewBadges() { stop?.(); }
