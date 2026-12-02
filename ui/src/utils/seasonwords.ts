// What the crew's comings and goings say while a decoration is on: "trudges back through the
// snow" in place of the pack's "returns to camp". Like the rest of a decoration, it's only how the
// page reads: the camp keeps and the crew reads the pack's own phrases (w("back"), w("depart")).
// None of these name a place, so they read the same whichever theme pack is on.
//
// Each run picks one by its own seed (a quest's who and start time), so a quest says the same
// thing every time it's drawn, and two quests sent together usually say different things.

import type { SeasonId } from "./seasons.ts";
import { w } from "./words.ts";

export type Going = "back" | "depart";

export const SEASON_WORDS: Record<SeasonId, Record<Going, readonly string[]>> = {
  spring: {
    back: ["wanders back through the blossom", "hops back over the puddles", "comes back smelling of rain", "comes back with a daisy behind one ear"],
    depart: ["heads out into the spring air", "skips off past the daffodils", "sets out with an umbrella, just in case", "sets off down the blossom path"],
  },
  autumn: {
    back: ["crunches back through the leaves", "comes back with a pocketful of conkers", "returns with a leaf stuck to one boot", "comes in out of the mist"],
    depart: ["kicks off through the leaves", "heads out, scarf wrapped twice", "sets off into the mist", "sets out past the apple trees"],
  },
  halloween: {
    back: ["creeps back through the fog", "returns, glancing over one shoulder", "comes back with a bag full of treats", "floats back by lantern light"],
    depart: ["slips off into the fog", "sets out with a lantern", "tiptoes out past the pumpkins", "heads out under a full moon"],
  },
  winter: {
    back: ["trudges back through the snow", "stamps the snow off and comes in", "comes back rosy-cheeked from the cold", "slides back in across the ice"],
    depart: ["bundles up and heads out", "sets off through the snow", "pulls on mittens and sets out", "heads out into the frost"],
  },
  newyear: {
    back: ["comes back in time for the countdown", "returns in a party hat", "comes back, confetti and all", "dances back in"],
    depart: ["heads out before midnight", "sets out with a sparkler", "slips out of the party", "raises a toast and heads out"],
  },
  arcade: {
    back: ["respawns", "returns with a new high score", "comes back with an extra life", "warps back in"],
    depart: ["presses start", "drops in a coin and sets off", "warps to the next level", "blasts off, player one"],
  },
};

// A small, steady hash of the seed (FNV-1a), so the same seed always lands on the same phrase.
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// The season's phrase for a coming or going, chosen by seed, or null with no decoration on (the
// caller then says the pack's own: w("back"), w("depart")).
export function seasonWord(season: SeasonId | null | undefined, going: Going, seed: string): string | null {
  const list = season ? SEASON_WORDS[season]?.[going] : undefined;
  return list?.length ? list[hash(`${going}:${seed}`) % list.length] : null;
}

// What a quest's head says after the crew member's name: the season's phrase while a decoration
// is on, else the pack's own. Out on it, they depart; once back with a report, they're back.
export const goingWord = (season: SeasonId | null | undefined, going: Going, seed: string): string =>
  seasonWord(season, going, seed) ?? w(going);
