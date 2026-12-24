// Crew badges as the page words them: names in the pack's words, the card's count, the hover line and the shelf.
import { afterEach, expect, test } from "vitest";
import { crewBadge } from "../../../src/shared/crewbadges.ts";
import { badgeLabel, badgesLine, badgesWord, cardBadges, streakLine, streakWord } from "./crewbadges.ts";
import { badgeHow, shelfItems } from "./crewshelf.ts";
import { PACKS } from "../../../src/shared/packs.ts";
import { setWords } from "./words.ts";

afterEach(() => setWords(undefined));
const STARSHIP = [{ id: "starship", words: { crew: "bridge crew", quest: "mission", quests: "missions", camp: "ship", expedition: "voyage" } }];

test("a badge's name has its step after it, and the pack's words in it", () => {
  expect(badgeLabel(crewBadge("veteran"), 2)).toBe("Veteran II");
  expect(badgeLabel(crewBadge("first"), 1)).toBe("First Steps");
  expect(badgeLabel(crewBadge("favourite"), 1)).toBe("Camp Favourite I");
  setWords("starship", STARSHIP);
  expect(badgeLabel(crewBadge("favourite"), 3)).toBe("Ship Favourite III");
});

test("how a badge is earned names every step, in the pack's words", () => {
  expect(badgeHow(crewBadge("veteran"))).toBe("Finish 25, 100 and 500 quests");
  expect(badgeHow(crewBadge("first"))).toBe("Finish a quest");
  setWords("starship", STARSHIP);
  expect(badgeHow(crewBadge("veteran"))).toBe("Finish 25, 100 and 500 missions");
  expect(badgeHow(crewBadge("company"))).toBe("Take part in 1, 10 and 50 finished voyages that sent out 4 or more of the bridge crew");
});

test("a streak is said with the best when the best was better, and not at all before a first finish", () => {
  expect(streakLine(7, 7)).toBe("7 in a row");
  expect(streakLine(2, 12)).toBe("2 in a row, best 12");
  expect(streakLine(0, 12)).toBe("0 in a row, best 12");
  expect(streakLine(0, 0)).toBe("");
});

test("a crew card counts the badges and draws the newest; a hover gains one line", () => {
  const scout = { earned: [{ badge: "first", step: 1 }, { badge: "veteran", step: 2 }, { badge: "roll", step: 1 }], newest: "veteran", streak: 7, best: 12 } as const;
  const card = cardBadges({ ...scout, earned: [...scout.earned] })!;
  expect(card.count).toBe(3);
  expect(card.label).toBe("3 badges: First Steps, Veteran II, On a Roll I");
  expect(card.mark).toBeTruthy();
  expect(badgesLine({ ...scout, earned: [...scout.earned] })).toBe("3 badges, 7 in a row, best 12");
  expect(badgesLine({ earned: [{ badge: "first", step: 1 }], streak: 1, best: 1 })).toBe("1 badge, 1 in a row");
  expect(cardBadges({ earned: [], streak: 0, best: 3 })).toBeUndefined();
  expect(badgesLine({ earned: [], streak: 0, best: 3 })).toBe("0 in a row, best 3");
  expect(cardBadges(undefined)).toBeUndefined();
  expect(badgesLine(undefined)).toBe("");
});

test("a shelf has what's earned first, each with its day, then the rest as outlines with how far along they are", () => {
  const counts = { finished: 32, best: 12, second: 0, long: 0, jobs: 0, projects: 2, skilled: 0, company: 0, ups: 0 };
  const items = shelfItems({ shown: "on", streak: 7, counts, earned: [
    { badge: "first", step: 1, at: "2026-11-02T10:00:00.000Z", seen: true },
    { badge: "veteran", step: 1, at: "2026-11-20T10:00:00.000Z", seen: true },
    { badge: "roll", step: 1, at: "2026-11-03T10:00:00.000Z", seen: true },
    { badge: "roll", step: 2, at: "2026-12-01T10:00:00.000Z" },
    { badge: "retired", step: 1, at: "2026-11-03T10:00:00.000Z" }, // (a badge this page doesn't know is left off)
  ] });
  expect(items.map((b) => b.id)).toEqual(["first", "veteran", "roll", "secondwind", "longmarch", "nightwatch", "travelled", "bythebook", "favourite", "company"]);
  expect(items.slice(0, 3).map((b) => [b.name, b.step, b.steps, b.note, b.fresh ?? false])).toEqual([
    ["First Steps", 1, 1, "Since 11/02/2026", false],
    ["Veteran", 1, 3, "Since 11/20/2026 · 32 of 100", false],
    ["On a Roll", 2, 3, "Since 12/01/2026 · 12 of 25", true],
  ]);
  expect(items[6]).toMatchObject({ id: "travelled", step: 0, note: "2 of 3", how: "Finish quests in 3, 6 and 12 different projects" });
  expect(items.slice(3).every((b) => b.step === 0 && !b.fresh)).toBe(true);
});

test("a theme pack renames every badge, its word for one and its word for a streak; one it doesn't name keeps the Guild's", () => {
  expect([badgesWord(), streakWord()]).toEqual(["Badges", "Streak"]);
  setWords("starship", PACKS as never);
  expect(badgeLabel(crewBadge("veteran"), 2)).toBe("Service Stripes II");
  expect(badgeLabel(crewBadge("favourite"), 1)).toBe("Commander's Commendation I");
  expect([badgesWord(), streakWord()]).toEqual(["Commendations", "Streak"]);
  expect(badgesLine({ earned: [{ badge: "first", step: 1 }], streak: 1, best: 1 })).toBe("1 commendation, 1 in a row");
  expect(cardBadges({ earned: [{ badge: "first", step: 1 }, { badge: "roll", step: 3 }], streak: 0, best: 25 })!.label).toBe("2 commendations: Maiden Voyage, Warp Streak III");
  setWords("arcade", PACKS as never);
  expect([badgesWord(), streakWord()]).toEqual(["Achievements", "Chain"]);
  // A pack of your own from before badges, or one that names only some.
  setWords("mine", [{ id: "mine", words: { crew: "hands", quest: "errand", quests: "errands", camp: "harbour", expedition: "trip" }, badges: { badge: "anchor", names: { veteran: "Old Salt" } } }]);
  expect(badgeLabel(crewBadge("veteran"), 1)).toBe("Old Salt I");
  expect(badgeLabel(crewBadge("favourite"), 1)).toBe("Harbour Favourite I");
  expect([badgesWord(), streakWord()]).toEqual(["Anchors", "Streak"]);
  setWords(undefined);
  expect(badgeLabel(crewBadge("veteran"), 2)).toBe("Veteran II");
});
