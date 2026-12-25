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
//
// Showing them is the page's (badgesShown is what it's told, in the camp's state). A badge that's
// newly earned gets one quiet line in the conversation of the run that earned it, and is fresh
// until you've opened that crew member's badges (sawBadges). Where they show is a setting
// (crewBadgesShown): under "quiet" and "off" nothing is said and nothing is fresh.

import { allQuests, type QuestEntry } from "../../stores/questlog.store.js";
import { readLedger, writeLedger, type BadgeLedger, type KeptBadge } from "../../stores/crewbadges.store.js";
import { allFeedback } from "../memory/feedback.service.js";
import { emit, onEvent } from "../run/events.service.js";
import { crewBadgesShown } from "../outposts/settings.service.js";
import { CREW, CREW_IDS, activePack, findCrew, isBuiltIn, onCrewChange, takesQuests } from "./crew.service.js";
import { say } from "./words.service.js";
import { many } from "./wordfill.service.js";
import { addLines, counted, countReport, formatCountReport, handleIn, newTally, type BadgeTally, type CountOptions, type CountReport, type Who } from "./badgecount.service.js";
import { CREW_BADGES, crewBadge, isCrewBadge, stepMark, type BadgeCount, type CrewBadgeId, type CrewBadgesShown, type MemberBadgesShown } from "../../shared/crewbadges.js";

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
    if (now.fresh.length) announce(now);
    return now;
  } catch (err) {
    const why = (err as Error)?.message ?? String(err);
    if (why !== said) { said = why; console.error(`⚠️  ${say("{Crew} badges couldn't be counted")}: ${why}`); }
    return null;
  }
}

// What's newly earned, said: one line for each badge (its highest new step), in the conversation of
// the run that earned it when the log says which. Under "quiet" and "off" nothing is said, and
// what was earned is kept as seen, so switching badges on later brings no backlog of dots.
// Never throws: a line that can't be said costs nobody the badge.
function announce(now: CrewBadgesNow) {
  try {
    if (crewBadgesShown() !== "on") {
      for (const id of new Set(now.fresh.map((f) => f.id))) sawBadges(id, { quietly: true });
      for (const m of Object.values(now.members)) m.earned = m.earned.map((e) => ({ ...e, seen: true as const }));
      return;
    }
    const top = new Map<string, CrewBadgesNow["fresh"][number]>();
    for (const f of now.fresh) { const k = `${f.id}|${f.badge}`; if ((top.get(k)?.step ?? 0) < f.step) top.set(k, f); }
    for (const f of top.values()) {
      const c = CREW[f.id];
      if (!c || !isCrewBadge(f.badge)) continue;
      const badge = crewBadge(f.badge), mark = stepMark(badge, f.step);
      const run = now.members[f.id]?.earned.find((e) => e.badge === f.badge && e.step === f.step)?.run;
      const expeditionId = run?.split(":")[0] || undefined;
      // (Said with what the pack that's on calls the badge: the line stays as it was said, as a line with a crew member's name of the day does.)
      const name = activePack().badges.names[f.badge];
      emit({ type: "notice", who: "Badges", emoji: "🏅", depth: 0, ...(expeditionId ? { expeditionId } : {}), text: `The ${c.name} earned ${name}${mark ? ` ${mark}` : ""}.` });
    }
  } catch (err) { console.error(`⚠️  A new badge couldn't be said: ${(err as Error)?.message ?? err}`); }
}

// You've had a crew member's badges in front of you: none of theirs is fresh any more.
// Says whether anything changed. quietly: nobody needs telling (it's part of a count).
export function sawBadges(id: string, o: { quietly?: boolean } = {}): boolean {
  const ledger = readLedger();
  const m = ledger?.members[id];
  if (!ledger || !m || m.earned.every((e) => e.seen)) return false;
  m.earned = m.earned.map((e) => ({ ...e, seen: true as const }));
  writeLedger(ledger);
  if (!o.quietly) emit({ type: "changed", what: "crew" });
  return true;
}

// What the page is told of everyone's badges: counted now, so it's never behind the log. With
// badges off, or when they can't be counted, nobody has any to show.
export function badgesShown(): CrewBadgesShown {
  const shown = crewBadgesShown();
  if (shown === "off") return { shown, members: {} };
  const now = keepCrewBadges();
  const members: Record<string, MemberBadgesShown> = {};
  for (const [id, m] of Object.entries(now?.members ?? {})) {
    const earned = CREW_BADGES.flatMap((b) => {
      const step = Math.max(0, ...m.earned.filter((e) => e.badge === b.id).map((e) => e.step));
      return step ? [{ badge: b.id as CrewBadgeId, step: Math.min(step, b.steps.length) }] : [];
    });
    const newest = [...m.earned].filter((e) => isCrewBadge(e.badge)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.step - a.step)[0]?.badge as CrewBadgeId | undefined;
    if (!earned.length && !m.streak && !m.counts.best) continue;
    members[id] = { earned, ...(newest ? { newest } : {}), streak: m.streak, best: m.counts.best,
      ...(shown === "on" && m.earned.some((e) => !e.seen) ? { fresh: true as const } : {}) };
  }
  return { shown, members };
}

// One crew member's, for their page: every step as kept (with its date) and what's counted now,
// which is what their shelf is laid out from (shelf, in shared/crewshelf.ts). Null with badges off.
export function memberBadges(id: string): { shown: Exclude<CrewBadgesShown["shown"], "off">; earned: KeptBadge[]; counts: Record<BadgeCount, number>; streak: number } | null {
  const shown = crewBadgesShown();
  if (shown === "off" || !CREW[id] || !takesQuests(id)) return null;
  const m = keepCrewBadges()?.members[id];
  const earned = (m?.earned ?? []).map((e) => (shown === "quiet" ? { ...e, seen: true as const } : e));
  return { shown, earned, counts: m?.counts ?? ZERO(), streak: m?.streak ?? 0 };
}

// What was earned in a stretch of time (after `from`, up to and including `to`), oldest first, as
// the weekly review lists it: who, and the badge as the pack that's on calls it. Read from what's
// kept, so it costs nothing. Nothing with badges off.
export type EarnedLine = { id: string; who: string; badge: string; at: number };
export function earnedBetween(from: number, to: number): EarnedLine[] {
  if (crewBadgesShown() === "off") return [];
  const out: EarnedLine[] = [];
  for (const [id, m] of Object.entries(readLedger()?.members ?? {})) {
    const c = CREW[id];
    if (!c) continue; // (someone who has left: their badges are kept, and not listed)
    for (const e of m.earned) {
      const at = Date.parse(e.at);
      if (!isCrewBadge(e.badge) || !(at > from && at <= to)) continue;
      const mark = stepMark(crewBadge(e.badge), e.step);
      out.push({ id, who: c.name, badge: `${activePack().badges.names[e.badge]}${mark ? ` ${mark}` : ""}`, at });
    }
  }
  return out.sort((a, b) => a.at - b.at || a.who.localeCompare(b.who) || a.badge.localeCompare(b.badge));
}

// Everyone's badges as a few lines of text, for /badges in the terminal and from a chat app: each
// crew member's badges by name, and their streak. Counted now.
export function badgesText(): string {
  const word = activePack().badges.badge;
  if (crewBadgesShown() === "off") return say(`{Crew} ${many(word)} are switched off (Settings → Appearance). They're still counted, so switching them on has the whole history.`);
  const now = badgesShown();
  const names = activePack().badges.names;
  const lines = CREW_IDS.flatMap((id) => {
    const m = now.members[id];
    if (!m) return [];
    const has = m.earned.map((e) => { const mark = stepMark(crewBadge(e.badge), e.step); return `${names[e.badge]}${mark ? ` ${mark}` : ""}`; });
    const streak = m.streak > 0 || m.best > 0 ? `${m.streak} in a row${m.best > m.streak ? `, best ${m.best}` : ""}` : "";
    return [`${CREW[id].name}: ${[has.join(", ") || `no ${many(word)} yet`, streak].filter(Boolean).join(" · ")}`];
  });
  return lines.length ? lines.join("\n") : say(`Nobody has earned ${word === "badge" ? "a badge" : `one of the ${many(word)}`} yet: the first comes with the first finished {quest}.`);
}

// What the log comes to with nothing kept and nothing read from what's kept: scripts/badges-count.ts.
export function dryCount(all: readonly QuestEntry[] = allQuests()): CountReport {
  const options = { who: whoseLine, name: (id: string) => CREW[id]?.name ?? id, say };
  return countReport(addLines(newTally(), all, options), allFeedback(), options);
}
// The same, written out in the pack's words.
export const dryCountText = (all: readonly QuestEntry[] = allQuests()): string => formatCountReport(dryCount(all), say);

// Counted as the outpost starts, and again a moment after each line is added to the log or a run is rated.
let stop: (() => void) | undefined;
export function startCrewBadges() {
  if (stop) return;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    if (soon) return;
    soon = setTimeout(() => { soon = undefined; keepCrewBadges(); }, 500);
    soon.unref?.();
  };
  const off = onEvent((e) => { if ((e.type === "changed" && e.what === "log") || e.type === "feedback") later(); });
  stop = () => { off(); if (soon) clearTimeout(soon); soon = undefined; stop = undefined; };
  later();
}
export function stopCrewBadges() { stop?.(); }
