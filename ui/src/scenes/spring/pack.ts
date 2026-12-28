// Spring's scene (../scene.ts says what a pack is): the petals on the breeze settle along the bottom of
// the window in soft pink mounds, deeper as the season goes on, flecked with the falling petals' own
// colours, and the bunnies (visitors/bunnies.ts) sweep them back: when the pile's nearly full and the
// camp's quiet, when the top bar's Sweep calls them, and now and then when one comes by to sweep of
// its own accord. Blow lets the breeze take the lot off the window's edge. When the camp's quiet they
// put up a glass greenhouse in it (build.ts), until it blooms and comes apart into petals (bloom.tsx).
// (It lands as the other drifts do, drift.ts: faster while the crew are at work; in a lump every half
// minute for less motion; kept between reloads.)
import { seasonById } from "../../utils/seasons.ts";
import { seasonProgress } from "../../utils/snowdrift.ts";
import { BUNNIES, BUNNY } from "../../visitors/bunnies.ts";
import type { Pack } from "../scene.ts";
// Its looks, loaded with it (scenes/packs.ts).
import "../../styles/spring.css";
import "../../styles/spring-maypole.css";
import { MAYPOLE } from "./maypole.tsx";
import "../../styles/spring-greenhouse.css";
import { BLOOM } from "./bloom.tsx";
import { GREENHOUSE_BUILD } from "./build.ts";
import { REGATTA } from "./regatta.tsx";

// The falling petals' colours (as --decor-bit-1 … 4 in styles/decorations.css), scattered a pixel at
// a time through the pile.
export const PETAL_COLOURS = ["#f4a6c4", "#fbe3ee", "#f7d64a", "#b9e3a0"] as const;

// How far into Spring a date is, 0 to 1 (how deep the pile may get); null out of season, as when it's
// chosen by hand (then the pile is as deep as on its first day).
export const petalDepth = (date: Date): number | null => {
  const spring = seasonById("spring");
  return spring ? seasonProgress(spring, date) : null;
};

export const SPRING: Pack = {
  id: "spring",
  kept: "camp-petalpile",
  cast: BUNNIES,
  look: BUNNY,
  clearJob: "sweep",
  depth: petalDepth,
  cap: false,
  flecks: PETAL_COLOURS,
  fleckCount: 40, // (petals scattered through it, fewer than Autumn's leaves, so it reads as soft)
  bank: { kept: "camp-petalbank", rows: [2, 5], kick: { up: 0.16, along: 0.25, sink: 0.035, sway: 6 } }, // (petals on the message box: a puff, and they settle slowly)
  goes: "blow",
  words: {
    what: "petals",
    clear: "Sweep", clearing: "Sweeping…", clearTitle: "Sweep: call the bunnies out to sweep the petals up", clearingTitle: "The bunnies are out sweeping",
    clearNone: "No petals to sweep",
    away: "Blow", goingAway: "Blowing…", awayTitle: "Blow: let the breeze take the petals away", goingAwayTitle: "The petals are blowing away", awayNone: "No petals to blow away",
  },
  build: GREENHOUSE_BUILD,
  activities: [MAYPOLE, REGATTA, BLOOM],
};
