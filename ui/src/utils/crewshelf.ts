// A crew member's badge shelf, as their page lays it out (About.tsx). Apart from crewbadges.ts, which the
// crew bar needs on the first screen: this loads with a crew member's page.
import { CREW_BADGE_MARKS, type CrewBadgeShelfItem } from "../parts/parts.tsx";
import { isCrewBadge, type CrewBadge, type CrewBadgeId } from "../../../src/shared/crewbadges.ts";
import { BADGE_HOW, shelf } from "../../../src/shared/crewshelf.ts";
import type { AgentDetail } from "../types/camp.ts";
import { badgeName } from "./crewbadges.ts";
import { fillWords } from "./words.ts";
import { date } from "./format.ts";

// "25, 100 and 500"
const listed = (steps: readonly number[]): string => (steps.length < 2 ? steps.join("") : `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}`);
// How a badge is earned, every step of it: "Finish 25, 100 and 500 missions".
export const badgeHow = (badge: CrewBadge): string => fillWords(BADGE_HOW[badge.id as CrewBadgeId].replace("{n}", listed(badge.steps)));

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
