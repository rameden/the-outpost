// A crew member's badge shelf, laid out: what they've earned first, then the rest, each with how far
// along its next step is. Apart from crewbadges.ts so the page's first load, which needs only the
// badges' names for a crew card, doesn't carry it: only a crew member's page lays a shelf out.
//
// Pure, no imports but the badges themselves: the server's tests and the page both read it.
import { COMPANY, CREW_BADGES, type BadgeCount, type CrewBadge, type CrewBadgeId } from "./crewbadges.js";

// How each badge is earned, in a sentence, with {n} for the steps' counts and the pack's words as
// {tokens} ({quests}, {crew}…), filled when it's shown.
export const BADGE_HOW: Record<CrewBadgeId, string> = {
  first: "Finish {a quest}",
  veteran: "Finish {n} {quests}",
  roll: "Finish {n} {quests} in a row",
  secondwind: "Be sent back by a failed check and finish the fix, {n} times",
  longmarch: "Finish {n} {quests} that ran half an hour or more",
  nightwatch: "Finish {n} runs of a scheduled job",
  travelled: "Finish {quests} in {n} different projects",
  bythebook: "Open a skill on {n} finished {quests}",
  favourite: "Be rated up by you {n} times",
  company: `Take part in {n} finished {expeditions} that sent out ${COMPANY} or more of the {crew}`,
};

// One badge on a crew member's shelf: the step reached (0: not yet), when that step was earned,
// and, short of the last step, how far along the next one is.
export type ShelfBadge = { badge: CrewBadge; step: number; at?: string; fresh?: true; count: number; next?: number };
// A crew member's shelf: what they've earned first, in the order of CREW_BADGES, then the rest.
// earned: as kept (every step, each with its date). counts: as counted now.
export function shelf(earned: readonly { badge: string; step: number; at: string; seen?: true }[], counts: Partial<Record<BadgeCount, number>>): ShelfBadge[] {
  const all = CREW_BADGES.map((badge): ShelfBadge => {
    const mine = earned.filter((e) => e.badge === badge.id).sort((a, b) => b.step - a.step);
    const top = mine[0];
    const count = counts[badge.counts] ?? 0;
    const step = Math.min(top?.step ?? 0, badge.steps.length);
    const next = badge.steps[step]; // (by the step that's kept, not the count: a badge is never taken back, and its next step is the one after)
    return { badge, step, ...(top ? { at: top.at } : {}), ...(mine.some((e) => !e.seen) ? { fresh: true as const } : {}), count, ...(next !== undefined ? { next } : {}) };
  });
  return [...all.filter((b) => b.step > 0), ...all.filter((b) => b.step === 0)];
}
