// The crew's comings and goings while a decoration is on: a phrase of the season's, chosen by the run.
import { afterEach, expect, test } from "vitest";
import { SEASONS } from "./seasons.ts";
import { SEASON_WORDS, goingWord, seasonWord } from "./seasonwords.ts";
import { setWords } from "./words.ts";

afterEach(() => setWords(undefined));

test("every decoration has a few phrases for coming back and for setting out", () => {
  for (const s of SEASONS) {
    for (const going of ["back", "depart"] as const) {
      const list = SEASON_WORDS[s.id][going];
      expect(list.length, `${s.id} ${going}`).toBeGreaterThanOrEqual(3);
      expect(new Set(list).size).toBe(list.length);
      for (const p of list) expect(p).toMatch(/^[a-z]/); // it follows the name: "Scout trudges back…"
    }
  }
});

test("the same run always says the same thing, and different runs spread across the list", () => {
  expect(seasonWord("winter", "back", "Scout@2026-12-01T10:00:00Z")).toBe(seasonWord("winter", "back", "Scout@2026-12-01T10:00:00Z"));
  const seen = new Set(Array.from({ length: 40 }, (_, i) => seasonWord("winter", "back", `Scout@${i}`)));
  expect(seen.size).toBe(SEASON_WORDS.winter.back.length);
  for (const p of seen) expect(SEASON_WORDS.winter.back).toContain(p);
  expect(SEASON_WORDS.winter.depart).toContain(seasonWord("winter", "depart", "Scout@1"));
});

test("with no decoration on, it's the theme pack's own phrase", () => {
  expect(seasonWord(null, "back", "x")).toBeNull();
  expect(goingWord(null, "back", "x")).toBe("returns to camp");
  expect(goingWord(undefined, "depart", "x")).toBe("sets out");
  setWords("starship", [{ id: "starship", words: { crew: "crew", quest: "mission", quests: "missions", camp: "ship", expedition: "voyage", back: "returns to the ship", depart: "launches" } }]);
  expect(goingWord(null, "back", "x")).toBe("returns to the ship");
  expect(SEASON_WORDS.arcade.depart).toContain(goingWord("arcade", "depart", "x"));
});
