// New Year's scene (../scene.ts says what a pack is): confetti that piles up along the bottom of the
// window, two crate barricades in it once it's deep, and the dwarves (visitors/dwarves.ts) who sweep
// it up, build a party stage in it with the year in lights, and get up to one thing after another
// until a fireworks finale brings the stage down (at midnight, if it's standing then) and they build
// it again. The top bar's Sweep calls them out with brooms; Blow blows the lot off the window's edge.
import { FORT_COLUMNS, fortSpots, forts } from "../drift.ts";
import { DWARF, DWARVES } from "../../visitors/dwarves.ts";
import type { Pack } from "../scene.ts";
// Its looks, loaded with it (scenes/packs.ts): the confetti, its stage, and what the dwarves get up to.
import "../../styles/newyear.css";
import "../../styles/newyear-stage.css";
import "../../styles/newyear-party.css";
import "../../styles/newyear-contest.css";
import "../../styles/newyear-balldrop.css";
import { CONFETTI_ANGELS } from "./angels.tsx";
import { BALL_DROP } from "./balldrop.tsx";
import { STAGE } from "./build.ts";
import { FINALE } from "./finale.tsx";
import { BALLOONS } from "./balloons.tsx";
import { CONGA } from "./conga.tsx";
import { DANCE_OFF } from "./danceoff.tsx";
import { POPPERS } from "./poppers.tsx";
import { SPARKLERS } from "./sparklers.tsx";
import { TOAST } from "./toast.tsx";
import { CHAMPAGNE_TOWER } from "./tower.tsx";

// A barricade of party crates, facing right (turned round for the one on the right): two crates on
// two, slats and a ribbon. Its bottom row sits a pixel down in the confetti.
const CRATES = ["..XXXX....", "..XllX....", "XXXXXXXXX.", "XlXXlXXlX.", "XXXXXXXXXX", "XlXXlXXXlX"];

// How deep it may get: it's a two-day party, so plenty from the start (and out of season, by hand, the same).
const DEPTH = 0.7;

export const NEW_YEAR: Pack = {
  id: "newyear",
  kept: "camp-confetti",
  cast: DWARVES,
  look: DWARF,
  clearJob: "sweep-up",
  depth: () => DEPTH,
  cap: false,
  flecks: ["#e0409a", "#35c4c9", "#ffd84a", "#7d48c4", "#5cc96b", "#ff8a3d"],
  bank: { kept: "camp-confettibank", rows: [3, 6], kick: { up: 0.3, along: 0.45, sink: 0.11, sway: 1.5 } }, // (confetti on the message box: flicked up, and straight down again)
  goes: "blow",
  words: {
    what: "confetti",
    clear: "Sweep", clearing: "Sweeping…", clearTitle: "Sweep: call the dwarves out to sweep the confetti up", clearingTitle: "The dwarves are out sweeping up",
    away: "Blow", goingAway: "Blowing…", awayTitle: "Blow: blow the confetti away", goingAwayTitle: "The confetti's blowing away", awayNone: "No confetti to blow away",
  },
  forts: {
    shape: CRATES,
    cells: { X: "ny-crate", l: "ny-crate-line" },
    columns: FORT_COLUMNS,
    spots: fortSpots,
    standing: forts,
  },
  // The stage's building isn't one of these: it comes first, whenever there's none; the toast is on it
  // while it stands, and the finale is how it comes down again.
  build: STAGE,
  activities: [POPPERS, CONFETTI_ANGELS, BALLOONS, DANCE_OFF, CONGA, SPARKLERS, TOAST, CHAMPAGNE_TOWER, FINALE, BALL_DROP],
};
