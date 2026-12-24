// Crew badges, as the page words and lays them out: a badge's name in the pack's words, the count
// on a crew card, the line a hover gains and a crew member's shelf. What's earned and counted
// comes from the camp (src/services/crew/crewbadges.service.ts); the badges themselves, and the
// order of a shelf, are src/shared/crewbadges.ts; the drawings are the Parts Catalog's.
import { CREW_BADGE_MARKS, type CrewBadgeShelfItem, type CrewBarMember } from "../parts/parts.tsx";
import { crewBadge, isCrewBadge, shelf, stepMark, type CrewBadge, type MemberBadgesShown } from "../../../src/shared/crewbadges.ts";
import type { AgentDetail } from "../types/camp.ts";
import { fillWords } from "./words.ts";
import { date } from "./format.ts";

// "Veteran", and with its step "Veteran II" (a badge with one step has no numeral).
export const badgeName = (badge: CrewBadge): string => fillWords(badge.name);
export const badgeLabel = (badge: CrewBadge, step: number): string => { const mark = stepMark(badge, step); return mark ? `${badgeName(badge)} ${mark}` : badgeName(badge); };

// "25, 100 and 500"
const listed = (steps: readonly number[]): string => (steps.length < 2 ? steps.join("") : `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}`);
// How a badge is earned, every step of it: "Finish 25, 100 and 500 missions".
export const badgeHow = (badge: CrewBadge): string => fillWords(badge.how.replace("{n}", listed(badge.steps)));

// "7 in a row", and the best when it was better: "2 in a row, best 12". Nothing before a first finish.
export const streakLine = (streak: number, best: number): string => (streak > 0 || best > 0 ? `${streak} in a row${best > streak ? `, best ${best}` : ""}` : "");

const count = (n: number) => `${n} ${n === 1 ? "badge" : "badges"}`;
// What a hover on a crew member gains: "4 badges, 7 in a row". Nothing when they have neither.
export function badgesLine(m: MemberBadgesShown | undefined): string {
  if (!m) return "";
  return [m.earned.length ? count(m.earned.length) : "", streakLine(m.streak, m.best)].filter(Boolean).join(", ");
}

// The count on a crew member's card: how many, the newest one's drawing, and each by name on hover.
export function cardBadges(m: MemberBadgesShown | undefined): CrewBarMember["badges"] {
  if (!m?.earned.length) return undefined;
  const newest = m.newest ?? m.earned.at(-1)!.badge;
  return { count: m.earned.length, mark: CREW_BADGE_MARKS[newest], label: `${count(m.earned.length)}: ${m.earned.map((e) => badgeLabel(crewBadge(e.badge), e.step)).join(", ")}` };
}

// A crew member's shelf: what they've earned, each with its step and the day it was earned, then the
// rest as outlines. Short of a badge's last step, how far along the next one is: "32 of 100".
export function shelfItems(badges: NonNullable<AgentDetail["badges"]>): CrewBadgeShelfItem[] {
  return shelf(badges.earned.filter((e) => isCrewBadge(e.badge)), badges.counts).map((b) => {
    const toward = b.next !== undefined ? `${Math.min(b.count, b.next)} of ${b.next}` : "";
    return {
      id: b.badge.id, name: badgeName(b.badge), mark: CREW_BADGE_MARKS[b.badge.id], step: b.step, steps: b.badge.steps.length,
      note: [b.step > 0 && b.at ? `Since ${date(b.at)}` : "", toward].filter(Boolean).join(" · ") || undefined,
      how: badgeHow(b.badge), ...(b.fresh ? { fresh: true } : {}),
    };
  });
}
