// Autumn: you fly an owl out over the stubble fields (seen from behind: the tufted head, the wings
// out wide, the tail fanned) and fire acorns; what comes at you is the harvest turning on you:
// crows, a hawk, wasps, falling leaves, a runaway pumpkin, hay bales, a tractor, a bucket-headed
// scarecrow, and a combine harvester at the end. Everything sits the right way up whichever way it goes.

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

const D = "#3a2110";
const GOLD = "#ffd84a", RUST = "#c8541c", ORANGE = "#f08a1c", GREEN = "#4c8a3c", RED = "#d8382e", STRAW = "#e0b84a";

// The owl from behind, flying away up the page: two tufts, a round head, wings spread with their
// feathers fingered at the tips, a barred back, and a fanned tail.
const OWL_BACK = mirror([
  "......D.D",
  ".....DBBB",
  ".....BBBB",
  "D....BBLB",
  "DD..DBBBB",
  "DBDDBBLBL",
  "DBBBBBBBB",
  "DLBBBLBLB",
  ".DBBBBBBB",
  ".DLBBLBBB",
  "..DBBBBBB",
  "...DLBBBB",
  ".....BLBL",
  ".....DBBB",
  "....DDBBB",
  "....D.DDD",
]);
// ...and side-on going right (the free flight turns it to face the way it's going): the face
// disc and a hooked beak, the wing up and then down.
const OWL_UP = [
  "....BB........",
  "...BBBB.......",
  "..BBBBBB..D.D.",
  "..BBBBBBB.DDD.",
  "...BBBBBBBBLLL",
  "...BLBLBBBWKWO",
  "..DBBBBBBBBLLO",
  ".DDBLBLBBBBBB.",
  "DDD.BBBBBBBB..",
  "D.D..DDDDD....",
  "...D..Y..Y....",
];
const OWL_DOWN = [
  "..............",
  "..............",
  "............D.",
  "..........D.DD",
  "...BBBBBBBBLLL",
  "...BLBLBBBWKWO",
  "..DBBBBBBBBLLO",
  ".DDBLBLBBBBBB.",
  ".DBBBBBBBBBB..",
  "DBBBBBBBBBD...",
  "BB..DDDDD.Y..Y",
];

// A crow head-on, wings out: a yellow eye, an orange beak.
const CROW = mirror([
  "D......",
  "DD..DDD",
  "DDDDDDD",
  ".DDDKDD",
  "..DDDDD",
  "...DDDO",
  "....DDD",
  "....D.D",
]);
// A hawk: broad pale wings, a hooked beak, and talons out front.
const HAWK = mirror([
  "..D....",
  ".DBD...",
  "DBBBD.D",
  "DBLBBDB",
  "DBBBBBB",
  ".DBLBBK",
  "..DBBBO",
  "...DBBB",
  "....DYY",
  "....Y.Y",
]);
// A wasp, nose down: wings, a black and yellow stripe round it, and a sting.
const WASP = mirror(["W....", "WW..W", ".WWWW", "..KKK", "..YYY", "..KKK", "..YYY", "...KK", "....K"]);
// A maple leaf, falling and turning.
const LEAF = mirror([
  "....R",
  "..R.R",
  ".RRRR",
  "R.RRR",
  "RRRRR",
  ".RRRR",
  "..RRR",
  "...RR",
  "....N",
  "....N",
]);
const PUMPKIN = mirror([
  "....GG",
  "...DGG",
  "..DOOO",
  ".DOODO",
  "DOODOO",
  "DOOKOK",
  "DOOOOO",
  "DOKKKK",
  ".DOOOO",
  "..DOOO",
  "...DDD",
]);
const HAY = mirror([
  ".DDDDDDDD",
  "DYYYYYYYY",
  "DYBYYYYYB",
  "DYYYYYYYY",
  "DBYYYYYYY",
  "DYYYBYYYB",
  "DYYYYYYYY",
  "DYBYYYYYY",
  ".DYYYYYYY",
  "..DDDDDDD",
]);
const TRACTOR = mirror([
  "......DDD",
  ".....DKKK",
  "....DDDDD",
  "...DRRRRR",
  "..DRRRRYR",
  "DDDRRRRRR",
  "DKKDRRRRR",
  "DKKDDDDDD",
  "DKKDRRRRR",
  "DKKDRRRRR",
  "DDDDRRRRR",
  "...DDDDDD",
]);
// A scarecrow's sack face under a bucket: the bucket's the armour.
const SCARECROW = mirror([
  "...DDDDD",
  "..DSSSSS",
  ".DSSSSSS",
  ".DSSSSSS",
  "DDDDDDDD",
  "..DNNNNN",
  "..DNKNNK",
  "..DNNKKK",
  "DDDRRRRR",
  "DBDRRYRR",
  "DBDRRRRR",
  "D.DDDDDD",
]);
const APPLE = mirror([
  "....DG",
  "...DGG",
  "..DDDD",
  ".DRRRR",
  "DRLRRR",
  "DRLRRR",
  "DRRRRR",
  "DRRRRR",
  ".DRRRR",
  "..DDDD",
]);
// The combine harvester: a wide cutter bar at the front with its reel, a cab, and the chute.
const COMBINE = mirror([
  "..........DDDDDD",
  ".........DKKKKKK",
  "........DKWWKWWK",
  "........DKWWKWWK",
  ".......DDDKKKKKK",
  ".....DDDRRRRRRRR",
  "....DRRRRRRRYYYR",
  "....DRRRRRRRRRRR",
  "DDDDDDDDDDDDDDDD",
  "DYYBYYYBYYYBYYYB",
  "DBYYBYYYBYYYBYYY",
  "DYYBYYYBYYYBYYYB",
  "DDDDDDDDDDDDDDDD",
  "..DKKD....DKKD..",
  "..DKKD....DKKD..",
  "..DDDD....DDDD..",
]);

export const autumn: Skin = {
  craft: "OWL",
  boss: "COMBINE HARVESTER",
  player: {
    upright: true,
    paint: { D, B: "#9a6a3a", L: "#e6cfa6", W: "#ffffff", K: "#14181f", O: ORANGE, Y: GOLD },
    rows: OWL_BACK,
    side: [OWL_UP, OWL_DOWN],
    trail: [ORANGE, RUST, GOLD], // falling leaves, not exhaust
  },
  // An acorn, with a darker edge so it shows on a light page.
  shot: { paint: { D: "#5a3a1a", N: "#b5713a", K: "#8a5a2b" }, rows: ["..D..", ".DDD.", "NNNNN", ".NKN.", "..N.."] },
  enemies: {
    // A crow.
    scout: { upright: true, paint: { D: "#2b2b3a", K: GOLD, O: ORANGE }, rows: CROW },
    // The big one at the front of the flock: a bit of wheat in its beak.
    leader: {
      upright: true,
      paint: { D: "#1c1c2a", K: GOLD, O: ORANGE, Y: STRAW },
      rows: mirror([
        "D.......",
        "DD...DDD",
        "DDD.DDDD",
        "DDDDDDDD",
        ".DDDDKDD",
        "..DDDDDD",
        "...DDDDO",
        "....DDDY",
        "....DDDY",
        "....D.DY",
      ]),
    },
    // A hawk.
    ace: { upright: true, paint: { D: "#4a2c14", B: "#9a6a3a", L: "#e6cfa6", K: "#14181f", O: ORANGE, Y: GOLD }, rows: HAWK },
    // A tractor, coming straight at you.
    heavy: { upright: true, paint: { D: "#5c1410", R: RED, K: "#2a2a30", Y: GOLD }, rows: TRACTOR },
    // A hay bale, tied with twine.
    ferry: { upright: true, paint: { D: "#7a5a1a", Y: STRAW, B: "#b08a2e" }, rows: HAY },
    // A wasp.
    dart: { upright: true, paint: { W: "#dcecf7", K: "#14181f", Y: GOLD }, rows: WASP },
    // A leaf, falling.
    chaser: { paint: { R: RUST, N: "#7a4a22" }, rows: LEAF },
    // A pumpkin, rolled out where you'd rather it wasn't.
    mine: { upright: true, paint: { D: "#7a3a05", G: GREEN, O: ORANGE, K: "#7a3a05" }, rows: PUMPKIN },
    // A bale on a wagon, tied up in blue twine.
    hauler: { upright: true, paint: { D: "#7a5a1a", Y: STRAW, B: "#3b6ea8" }, rows: HAY },
    // A scarecrow in a tin bucket: the bucket is its armour.
    gunship: {
      upright: true,
      bare: "#6b4a2b",
      paint: { D, S: "#aab4c4", N: "#c9a46a", K: "#14181f", R: "#3b6ea8", B: "#8a5a2b", Y: STRAW },
      rows: SCARECROW,
    },
    // An apple, shiny.
    balloon: { upright: true, paint: { D: "#5c1410", R: RED, L: "#ff8f85", G: GREEN }, rows: APPLE },
    // The combine harvester.
    flagship: { upright: true, paint: { D: "#3a2110", K: "#3b4254", W: "#9fd8ee", R: GREEN, Y: GOLD, B: "#b08a2e" }, rows: COMBINE },
    // A tractor with its trailers, and a flat-bed with a load of leaves: the game's own shapes, in harvest colours.
    carrier: { paint: { D: "#3a2110", H: GREEN, K: "#2a2a30", W: "#e6cfa6", I: STRAW, Y: GOLD, T: "#8a5a2b" } },
    boat: { paint: { D: "#3a2110", H: RUST, K: "#2a2a30", I: STRAW, Y: GOLD, T: "#8a5a2b" } },
  },
  builders: "farmhands",
  // Farmhands: straw hats, blue overalls, a red neckerchief's worth of beard.
  builder: { H: STRAW, D: "#b08a2e", S: "#f0b98a", K: "#14181f", N: "#d9866a", B: "#8a5a2b", T: "#3b6ea8", F: "#4a3220" },
};
