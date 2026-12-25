// Crew badges, as the page words and lays them out: a badge's name in the pack's words, the count
// on a crew card and the line a hover gains (a crew member's shelf is crewshelf.ts, which only their page loads). What's earned and counted
// comes from the camp (src/services/crew/crewbadges.service.ts); the badges themselves, and the
// order of a shelf, are src/shared/crewbadges.ts; the drawings are the Parts Catalog's.
import { CREW_BADGE_MARKS, type CrewBarMember } from "../parts/parts.tsx";
import { crewBadge, stepMark, type CrewBadge, type MemberBadgesShown } from "../../../src/shared/crewbadges.ts";
import { fillWords } from "./words.ts";

// "Veteran", and with its step "Veteran II" (a badge with one step has no numeral).
export const badgeName = (badge: CrewBadge): string => fillWords(badge.name);
export const badgeLabel = (badge: CrewBadge, step: number): string => { const mark = stepMark(badge, step); return mark ? `${badgeName(badge)} ${mark}` : badgeName(badge); };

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
