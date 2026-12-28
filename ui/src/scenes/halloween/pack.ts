// Halloween's scene (../scene.ts says what a pack is): the night's haul of sweets, spilled from
// trick-or-treat bags, builds up along the bottom of the window in a low plum heap flecked with candy
// corn and wrappers, deeper as the week goes on, and the spooks (visitors/spooks.ts) sweep it back:
// when it's nearly full and the camp's quiet, when the top bar's Sweep calls them, and now and then
// when one comes by with a broom of its own accord. Feast has it eaten where it lies (it fades). When
// the camp's quiet the spooks build a candy cottage out of it (build.ts), and eat it again (feast.tsx).
// Nothing in it flickers. (It lands as the other drifts do, drift.ts: faster while the crew are at
// work; in a lump every half minute for less motion; kept between reloads.) The pumpkins
// (visitors/Pumpkins.tsx) sit over it in the corner.
import { seasonById } from "../../utils/seasons.ts";
import { seasonProgress } from "../../utils/snowdrift.ts";
import { JACK, SPOOKS } from "../../visitors/spooks.ts";
import type { Pack } from "../scene.ts";
import { GHOST_TRAIN } from "./ghosttrain.tsx";
import { CATAPULT } from "./catapult.tsx";
// Its looks, loaded with it (scenes/packs.ts).
import "../../styles/halloween.css";
import "../../styles/halloween-catapult.css";
import "../../styles/halloween-cottage.css";
import { COTTAGE_BUILD } from "./build.ts";
import { FEAST } from "./feast.tsx";

// The sweets' colours, scattered a pixel at a time through the heap: candy corn's orange, yellow and
// white, and a plum wrapper.
export const CANDY_COLOURS = ["#f08a1c", "#f7c948", "#fff4e0", "#a05ad6"] as const;

// How far into Halloween's week a date is, 0 to 1 (how deep the heap may get); null out of it, as
// when it's chosen by hand (then it's as deep as on its first day).
export const candyDepth = (date: Date): number | null => {
  const halloween = seasonById("halloween");
  return halloween ? seasonProgress(halloween, date) : null;
};

export const HALLOWEEN: Pack = {
  id: "halloween",
  kept: "camp-candypile",
  cast: SPOOKS,
  look: JACK,
  clearJob: "sweep",
  depth: candyDepth,
  cap: false,
  flecks: CANDY_COLOURS,
  fleckCount: 40,
  bank: { kept: "camp-candybank", rows: [3, 6], kick: { up: 0.26, along: 0.4, sink: 0.4, sway: 0, bounce: 0.45 } }, // (sweets on the message box: knocked up by the pointer, they drop and bounce)
  goes: "fade",
  words: {
    what: "sweets",
    clear: "Sweep", clearing: "Sweeping…", clearTitle: "Sweep: call the spooks out to sweep the sweets up", clearingTitle: "The spooks are out sweeping",
    clearNone: "No sweets to sweep",
    away: "Feast", goingAway: "Feasting…", awayTitle: "Feast: eat the sweets where they lie", goingAwayTitle: "The sweets are being eaten", awayNone: "No sweets to feast on",
  },
  build: COTTAGE_BUILD,
  activities: [GHOST_TRAIN, CATAPULT, FEAST],
};
