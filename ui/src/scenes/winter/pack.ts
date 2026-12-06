// Winter's scene (scene.ts says what a pack is): snow that settles into mounds with two snow forts
// in them, a cap of it on the top bar, the elves (visitors/elves.ts) who shovel it, build a castle
// in it (Castle.tsx; utils/snowcastle.ts is its shape) and get up to one thing after another until a
// siege brings the castle down and they build it again.
import { BUILD, CASTLE, CASTLE_COLUMNS, CASTLE_HOLDS, FLAG_COLUMN, WINDOWS, WINDOW_TALL, castleBase, castleSpot, roofRow, wantsBuild } from "../../utils/snowcastle.ts";
import { snowDepth } from "../../utils/snowdrift.ts";
import { FORT_COLUMNS, fortSpots, forts } from "../drift.ts";
import { ELF, ELVES } from "../../visitors/elves.ts";
import type { Pack } from "../scene.ts";
// Its looks, loaded with it (scenes/packs.ts): the castle, then what the elves get up to.
import "../../styles/snow-castle.css";
import "../../styles/snow-mounds.css";
import "../../styles/snow-contest.css";
import "../../styles/snow-siege.css";
import { CastleCrew } from "./Castle.tsx";
import { COCOA } from "./cocoa.tsx";
import { FIGHT } from "./fight.tsx";
import { SCULPTURE } from "./sculpture.tsx";
import { SIEGE } from "./siege.tsx";
import { SKATING } from "./skating.tsx";
import { SKIING } from "./skiing.tsx";
import { SLEDDING } from "./sledding.tsx";
import { SNOWMEN } from "./snowmen.tsx";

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
  words: {
    what: "snow",
    clear: "Clear", clearing: "Clearing…", clearTitle: "Clear: call the elves out to shovel the snow away", clearingTitle: "The elves are out clearing the snow",
    away: "Melt", goingAway: "Melting…", awayTitle: "Melt: melt the snow away", goingAwayTitle: "The snow is melting",
  },
  build: {
    shape: CASTLE,
    cells: { X: "snow-fort", l: "snow-fort-line", d: "snow-shade", i: "snow-ice", o: "snow-hole" },
    className: "snow-castle",
    columns: CASTLE_COLUMNS,
    rowMs: BUILD.rowMs,
    everyMs: BUILD.everyMs,
    holds: CASTLE_HOLDS,
    windows: WINDOWS,
    windowTall: WINDOW_TALL,
    flagColumn: FLAG_COLUMN,
    spot: castleSpot,
    base: castleBase,
    roofRow,
    wants: wantsBuild,
    Crew: CastleCrew,
  },
  forts: {
    shape: FORT,
    cells: { X: "snow-fort", l: "snow-fort-line" },
    columns: FORT_COLUMNS,
    spots: fortSpots,
    standing: forts,
  },
  // The castle's building isn't one of these: it comes first, whenever there's none; the siege is how it comes down again.
  activities: [FIGHT, SLEDDING, SKIING, SNOWMEN, SKATING, COCOA, SCULPTURE, SIEGE],
};
