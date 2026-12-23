// Winter's scene (scene.ts says what a pack is): snow that settles into mounds with two snow forts
// in them, a cap of it on the top bar, the elves (visitors/elves.ts) who shovel it, build an igloo
// camp in it (Igloo.tsx; utils/igloo.ts is its shape) and get up to one thing after another until a
// housewarming brings the igloo down and they build it again. A bank of it lies on the Composer's
// box too, for the pointer to roll into a snowball (Bank.tsx). The igloo, the toboggan run and the tree
// raising each come round once every 5 to 10 minutes; the rest as they're picked.
import { BUILD, FLAG_COLUMN, IGLOO, IGLOO_COLUMNS, IGLOO_HOLDS, WINDOWS, WINDOW_TALL, iglooBase, iglooSpot, roofRow, wantsBuild } from "../../utils/igloo.ts";
import { snowDepth } from "../../utils/snowdrift.ts";
import { FORT_COLUMNS, fortSpots, forts } from "../drift.ts";
import { ELF, ELVES } from "../../visitors/elves.ts";
import type { Pack } from "../scene.ts";
// Its looks, loaded with it (scenes/packs.ts): the igloo camp, then what the elves get up to.
import "../../styles/snow-igloo.css";
import "../../styles/snow-mounds.css";
import "../../styles/snow-contest.css";
import "../../styles/snow-cocoa.css";
import { COCOA } from "./cocoa.tsx";
import { FIGHT } from "./fight.tsx";
import { HOUSEWARMING } from "./housewarming.tsx";
import { IglooCrew } from "./Igloo.tsx";
import { SCULPTURE } from "./sculpture.tsx";
import { SKATING } from "./skating.tsx";
import { SKIING } from "./skiing.tsx";
import { SLEDDING } from "./sledding.tsx";
import { SNOWMEN } from "./snowmen.tsx";
import { TOBOGGAN } from "./toboggan.tsx";
import { TREE } from "./tree.tsx";

// A snow fort, facing right (turned round for the one on the right): its wall, battlements on top
// with the light on them, and the joints between the blocks. Its bottom row sits a pixel down in the snow.
const FORT = ["l.ll.ll.ll", "XXXXXXXXXX", "XXlXXXXlXX", "XXXXXXXXXX", "XXXXlXXXXl", "XXXXXXXXXX"];

export const WINTER: Pack = {
  id: "winter",
  kept: "camp-snowpack",
  cast: ELVES,
  look: ELF,
  clearJob: "shovel",
  depth: snowDepth,
  cap: true,
  bank: { kept: "camp-snowbank", rows: [2, 6], ball: 6 },
  words: {
    what: "snow",
    clear: "Clear", clearing: "Clearing…", clearTitle: "Clear: call the elves out to shovel the snow away", clearingTitle: "The elves are out clearing the snow",
    away: "Melt", goingAway: "Melting…", awayTitle: "Melt: melt the snow away", goingAwayTitle: "The snow is melting",
  },
  build: {
    shape: IGLOO,
    cells: { X: "snow-fort", l: "snow-fort-line", d: "snow-shade", i: "snow-ice", o: "snow-hole", w: "snow-glow", p: "snow-pipe" },
    className: "snow-igloo",
    columns: IGLOO_COLUMNS,
    rowMs: BUILD.rowMs,
    everyMs: BUILD.everyMs,
    holds: IGLOO_HOLDS,
    windows: WINDOWS,
    windowTall: WINDOW_TALL,
    flagColumn: FLAG_COLUMN,
    spot: iglooSpot,
    base: iglooBase,
    roofRow,
    wants: wantsBuild,
    Crew: IglooCrew,
  },
  forts: {
    shape: FORT,
    cells: { X: "snow-fort", l: "snow-fort-line" },
    columns: FORT_COLUMNS,
    spots: fortSpots,
    standing: forts,
  },
  // The igloo's building isn't one of these: it comes first, whenever there's none; the housewarming is how it comes down again.
  activities: [FIGHT, SLEDDING, SKIING, SNOWMEN, SKATING, COCOA, SCULPTURE, TOBOGGAN, TREE, HOUSEWARMING],
};
