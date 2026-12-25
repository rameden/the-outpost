// Crew badges: the marks a crew member earns from finished work, and what each takes.
//
// A badge is earned once and kept (stores/crewbadges.store.ts). Most have three steps: the same
// badge at a higher count. Every one is counted from records the camp already keeps
// (services/crew/badgecount.service.ts), so earning one asks no model anything, and none of it is
// ever shown to the crew.
//
// These are not the page's count badges (the dot on the inbox, a button's count): in code this
// feature is always "crew badge".
//
// Pure data, no imports: the server and the page both read it.

// What is counted for a crew member, each from the quest log but the last (your ratings).
//   finished  quests they finished (a quest sent back by a failed check and fixed is one)
//   best      the most they have finished in a row
//   second    quests a failed check sent back that they then finished
//   long      finished quests that ran LONG_SECONDS or more
//   jobs      finished runs of a scheduled job
//   projects  different projects they have finished a quest in
//   skilled   finished quests on which they opened a skill
//   company   finished expeditions that sent out COMPANY or more of the crew, which they were part of
//   ups       runs of theirs you rated up by hand
export const BADGE_COUNTS = ["finished", "best", "second", "long", "jobs", "projects", "skilled", "company", "ups"] as const;
export type BadgeCount = (typeof BADGE_COUNTS)[number];

export const LONG_SECONDS = 30 * 60; // a long quest: half an hour
export const COMPANY = 4;            // a full company: this many of the crew sent out on one expedition

// name: what the Guild calls it, written with the pack's words as {tokens} ({Camp}…), filled when
// it's shown. steps: the counts, lowest first. (How each is earned, in a sentence, is said only on a
// crew member's shelf: BADGE_HOW in crewshelf.ts.)
export type CrewBadge = { id: string; name: string; counts: BadgeCount; steps: readonly number[] };

export const CREW_BADGES = [
  { id: "first", name: "First Steps", counts: "finished", steps: [1] },
  { id: "veteran", name: "Veteran", counts: "finished", steps: [25, 100, 500] },
  { id: "roll", name: "On a Roll", counts: "best", steps: [5, 10, 25] },
  { id: "secondwind", name: "Second Wind", counts: "second", steps: [1, 10, 50] },
  { id: "longmarch", name: "Long March", counts: "long", steps: [1, 10, 50] },
  { id: "nightwatch", name: "Night Watch", counts: "jobs", steps: [5, 25, 100] },
  { id: "travelled", name: "Well Travelled", counts: "projects", steps: [3, 6, 12] },
  { id: "bythebook", name: "By the Book", counts: "skilled", steps: [10, 50, 250] },
  { id: "favourite", name: "{Camp} Favourite", counts: "ups", steps: [5, 25, 100] },
  { id: "company", name: "Full Company", counts: "company", steps: [1, 10, 50] },
] as const satisfies readonly CrewBadge[];

export type CrewBadgeId = (typeof CREW_BADGES)[number]["id"];
export const isCrewBadge = (id: unknown): id is CrewBadgeId => CREW_BADGES.some((b) => b.id === id);
export const crewBadge = (id: CrewBadgeId): CrewBadge => CREW_BADGES.find((b) => b.id === id)!;

// The step a count has reached: 0 for none yet, 1 for the first, up to the badge's last.
export const stepReached = (badge: CrewBadge, count: number): number => badge.steps.filter((n) => count >= n).length;
// What the next step takes, or nothing once the last is reached.
export const nextStep = (badge: CrewBadge, count: number): number | undefined => badge.steps.find((n) => count < n);
// A step as it's written after the name: "II". A badge with one step has none.
export const stepMark = (badge: CrewBadge, step: number): string => (badge.steps.length > 1 ? ["", "I", "II", "III"][step] ?? String(step) : "");

// Where badges show (Settings → Appearance, kept for the outpost): everywhere; on the crew's cards
// and pages only, with no line in the conversation and no dot on a ring; or nowhere. They're
// counted all the same, so switching them on later has the whole history.
export const BADGES_SHOWN = ["on", "quiet", "off"] as const;
export type BadgesShown = (typeof BADGES_SHOWN)[number];

// What the page is told of one crew member's badges (the camp's state, by crew id).
//   earned  each badge they have, at the highest step reached, in the order of CREW_BADGES
//   newest  the badge earned last
//   streak  finished in a row now, and `best` the most ever
//   fresh   one of them hasn't been in front of you yet (never said under "quiet")
export type MemberBadgesShown = { earned: { badge: CrewBadgeId; step: number }[]; newest?: CrewBadgeId; streak: number; best: number; fresh?: true };
export type CrewBadgesShown = { shown: BadgesShown; members: Record<string, MemberBadgesShown> };
