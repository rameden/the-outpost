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

// name: what the Guild calls it. how: how it's earned, with {n} for the step's count. Both are
// written with the pack's words as {tokens} ({quests}, {Camp}…), filled when they're shown.
// steps: the counts, lowest first.
export type CrewBadge = { id: string; name: string; counts: BadgeCount; steps: readonly number[]; how: string };

export const CREW_BADGES = [
  { id: "first", name: "First Steps", counts: "finished", steps: [1], how: "Finish {a quest}" },
  { id: "veteran", name: "Veteran", counts: "finished", steps: [25, 100, 500], how: "Finish {n} {quests}" },
  { id: "roll", name: "On a Roll", counts: "best", steps: [5, 10, 25], how: "Finish {n} {quests} in a row" },
  { id: "secondwind", name: "Second Wind", counts: "second", steps: [1, 10, 50], how: "Be sent back by a failed check and finish the fix, {n} times" },
  { id: "longmarch", name: "Long March", counts: "long", steps: [1, 10, 50], how: "Finish {n} {quests} that ran half an hour or more" },
  { id: "nightwatch", name: "Night Watch", counts: "jobs", steps: [5, 25, 100], how: "Finish {n} runs of a scheduled job" },
  { id: "travelled", name: "Well Travelled", counts: "projects", steps: [3, 6, 12], how: "Finish {quests} in {n} different projects" },
  { id: "bythebook", name: "By the Book", counts: "skilled", steps: [10, 50, 250], how: "Open a skill on {n} finished {quests}" },
  { id: "favourite", name: "{Camp} Favourite", counts: "ups", steps: [5, 25, 100], how: "Be rated up by you {n} times" },
  { id: "company", name: "Full Company", counts: "company", steps: [1, 10, 50], how: `Take part in {n} finished {expeditions} that sent out ${COMPANY} or more of the {crew}` },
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
