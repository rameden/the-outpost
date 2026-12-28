// Autumn's scene (../scene.ts says what a pack is): the falling leaves settle in a thin layer along
// the bottom of the window, in the leaves' own colours, and the critters (visitors/critters.ts) rake
// it together into piles (Pack.gathers; drift.ts's rake): when the layer's nearly full and the camp's
// quiet, when the top bar's Rake calls them, and now and then when one comes by to rake of its own
// accord. The ground's bare where they raked, and the leaves cover it again as they go on falling;
// the piles grow with each rake, as high as the mounds Winter's snow makes (higher as the season goes
// on). Blow blows the lot, piles and all, off the window's edge. Now and then the critters build a
// harvest barn on the ground under the leaves (build.ts), and a barn dance brings it down again. (It
// lands as the other drifts do, drift.ts: faster while the crew are at work, as the leaves fall
// faster then too; in a lump every half minute for less motion; kept between reloads.)
import { seasonById } from "../../utils/seasons.ts";
import { seasonProgress } from "../../utils/snowdrift.ts";
import { CRITTERS, SQUIRREL } from "../../visitors/critters.ts";
import type { Pack } from "../scene.ts";
// Its looks, loaded with it (scenes/packs.ts).
import "../../styles/autumn.css";
import "../../styles/autumn-leafjump.css";
import { LEAFJUMP } from "./leafjump.tsx";
import "../../styles/autumn-apples.css";
import { APPLE_PICKING } from "./apples.tsx";
import "../../styles/autumn-barn.css";
import { BARN_DANCE } from "./barndance.tsx";
import { HARVEST_BARN } from "./build.ts";

// The leaves' colours (as --decor-bit-1 … 4 in styles/decorations.css, which the falling ones take),
// scattered a pixel at a time through the pile.
export const LEAF_COLOURS = ["#c8402f", "#e07a26", "#e8b23a", "#8a5a2b"] as const;

// How far into Autumn a date is, 0 to 1 (how high the piles may get); null out of season, as when it's
// chosen by hand (then the piles are as high as on its first day).
export const leafDepth = (date: Date): number | null => {
  const autumn = seasonById("autumn");
  return autumn ? seasonProgress(autumn, date) : null;
};

export const AUTUMN: Pack = {
  id: "autumn",
  kept: "camp-leafpile",
  cast: CRITTERS,
  look: SQUIRREL,
  clearJob: "rake",
  depth: leafDepth,
  cap: false,
  flecks: LEAF_COLOURS,
  fleckCount: 60,
  gathers: { rows: 2, load: 90 }, // (6 page px of leaves lying at most; a heap for each 90 pixels raked, about 9 high) // (a leaf in most of every few pixels, so it reads as leaves rather than earth)
  bank: { kept: "camp-leafbank", rows: [3, 6], kick: { up: 0.22, along: 0.35, sink: 0.06, sway: 4 } }, // (leaves on the message box, kicked up by the pointer: they flutter down)
  goes: "blow",
  words: {
    what: "leaves",
    clear: "Rake", clearing: "Raking…", clearTitle: "Rake: call the critters out to rake the leaves up", clearingTitle: "The critters are out raking", clearNone: "No leaves to rake",
    away: "Blow", goingAway: "Blowing…", awayTitle: "Blow: blow the leaves away", goingAwayTitle: "The leaves are blowing away", awayNone: "No leaves to blow away",
  },
  build: HARVEST_BARN,
  activities: [LEAFJUMP, APPLE_PICKING, BARN_DANCE],
};
