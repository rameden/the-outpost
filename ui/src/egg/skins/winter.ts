// Winter: you drive the sleigh (seen from behind: the hat, a sack either side, gold runners)
// and throw snowballs; what comes at you is reindeer on the loose and the cold: icicles, snowflakes, a snowman, a runaway
// present, a gingerbread man, a tree in a steel pot, and a yeti at the end. Everything sits
// the right way up whichever way it goes.

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

const SNOWMAN = mirror([
  "...DDD",
  "...DKK",
  "..DDDD",
  "..DWWW",
  "..DWKW",
  "..DWWO",
  "...DDD",
  ".DDWWW",
  ".DWWWK",
  ".DWWWW",
  "..DDDD",
]);

// The toy train (the carrier: engine first, two wagons of presents behind; the game's 17 by 41,
// so it's hit where it's drawn) and the toboggan (the boat: 9 by 21).
const TRAIN = mirror([
  "......DDD",
  ".....DYYY",
  "...DDDDDD",
  "..DRRRRRR",
  "..DRRRRKK",
  "..DRRRRKK",
  "..DRRRRRR",
  "..DRRRYRR",
  "..DRRRRRR",
  ".DDDDDDDD",
  ".DGGGGGGG",
  ".DGGGGGGG",
  ".DGGGGGGG",
  ".DDDDDDDD",
  "......DKK",
  ".DDDDDDDD",
  ".DBBBBBBB",
  ".DBBBBBBB",
  ".DBGGDRRR",
  ".DBGGDRRR",
  ".DBDDDDDD",
  ".DBRRDGGG",
  ".DBRRDGGG",
  ".DBYYDGGG",
  ".DBBBBBBB",
  ".DBBBBBBB",
  ".DDDDDDDD",
  "......DKK",
  ".DDDDDDDD",
  ".DBBBBBBB",
  ".DBBBBBBB",
  ".DBGGDRRR",
  ".DBGGDRRR",
  ".DBDDDDDD",
  ".DBRRDGGG",
  ".DBRRDGGG",
  ".DBYYDGGG",
  ".DBBBBBBB",
  ".DBBBBBBB",
  ".DDDDDDDD",
  "......DRR",
]);
const TOBOGGAN = mirror([
  "..DDD",
  ".DBBB",
  "DBDDD",
  "DBKBK",
  "DBKBK",
  "DBKBK",
  "DBKBK",
  "DDDDD",
  "DRRRR",
  "DRRRR",
  "DRWWW",
  "DRWWW",
  "DRRRR",
  "DRRRR",
  "DDDDD",
  "DBKBK",
  "DBKBK",
  "DBKBK",
  "DBKBK",
  "DBKBK",
  "DDDDD",
]);

// A reindeer flying straight at you: antlers spread, ears out, front hooves tucked under
// the chest and the hind ones trailing behind.
const REINDEER = mirror([
  "A.A....",
  "AAA....",
  ".AA....",
  "..AA...",
  "..DDBBB",
  "...BBBB",
  "...BKBB",
  "...BBBB",
  "....BLN",
  "..BBBLL",
  ".BBBBBB",
  ".BBBLLL",
  ".BB.BBB",
  ".DD.D..",
]);

const D = "#16324d";
const DEER = { D: "#6b4424", A: "#c49556", B: "#9a6a3a", K: "#14181f", L: "#e6cfa6", N: "#4a2c14" };
const SNOW = { D, W: "#ffffff", K: "#14181f", O: "#f08a1c" };
const RED = "#d8382e", GOLD = "#ffd84a", GREEN = "#2f8f4a";

export const winter: Skin = {
  craft: "SLEIGH",
  boss: "YETI",
  player: {
    upright: true,
    paint: { D, R: RED, W: "#ffffff", Y: GOLD, G: GREEN, S: "#f0b98a" },
    rows: mirror([
      ".......DD",
      ".......DW",
      "......DDR",
      ".....DRRR",
      ".....DWWW",
      "..DDDDSSS",
      "..DGGDRRR",
      ".DDDDDDDD",
      ".DRRRRRRR",
      ".DRYYYYYY",
      ".DRRRRRRR",
      "..DRRRRRR",
      "..DDDDDDD",
      ".YY..Y...",
      "YYYYYYYYY",
    ]),
  },
  // A snowball, with a blue edge so it shows on a light page.
  shot: { paint: { D: "#5b7a99", K: "#dcecf7", L: "#ffffff" }, rows: [".DDD.", "DKKKD", "DKLKD", "DKKKD", ".DDD."] },
  enemies: {
    // A reindeer.
    scout: { upright: true, paint: DEER, rows: REINDEER },
    // The one out in front: bigger antlers, a red nose, and a gold harness with its bell.
    leader: {
      upright: true,
      paint: { ...DEER, R: "#ff3b30", Y: GOLD },
      rows: mirror([
        "A.A.A...",
        "AAAAA...",
        ".AAA....",
        "..AAA...",
        "...DDBBB",
        "....BBBB",
        "....BKBB",
        "....BBBB",
        ".....BLR",
        "...BBBLL",
        "..BBBBBB",
        "..YYYYYY",
        "..BBBLLY",
        "..BB.BBB",
        "..DD.D..",
      ]),
    },
    // A white one, out of the far north: frost on its antlers.
    ace: { upright: true, paint: { D: "#5b7a99", A: "#9fd8ee", B: "#bfd9ea", K: "#1c2f55", L: "#ffffff", N: "#7a4bd6" }, rows: REINDEER },
    // A present that got away: green paper, a gold ribbon and bow.
    heavy: {
      upright: true,
      paint: { D, G: GREEN, Y: GOLD },
      rows: mirror([
        "...DDD...D",
        "..DYYYD.DY",
        "..DYYYYDYY",
        "...DDYYYYY",
        "DDDDDDDDDD",
        "DGGGGGGGYY",
        "DDDDDDDDDD",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DGGGGGGYY",
        ".DDDDDDDDD",
      ]),
    },
    // A gingerbread man, iced at the cuffs.
    ferry: {
      upright: true,
      paint: { D: "#3a2110", B: "#b5713a", K: "#14181f", W: "#ffffff", R: RED },
      rows: mirror([
        ".....DDD",
        "....DBBB",
        "....DBKB",
        "....DBBW",
        ".DDDDDBB",
        "DBBBBBBR",
        "DWBBBBBB",
        ".DDDDBBR",
        "....DBBB",
        "...DBBBD",
        "...DDDD.",
      ]),
    },
    // An icicle, point first.
    dart: {
      upright: true,
      paint: { D: "#3f7fa8", I: "#9fd8ee", L: "#f1fbff" },
      rows: mirror(["DDDD", "DIIL", ".DIL", ".DIL", ".DIL", "..DL", "..DL", "...D", "...D"]),
    },
    // A snowflake.
    chaser: {
      paint: { I: "#6fb8dc", L: "#f1fbff" },
      rows: mirror(["....I", ".I..I", "..I.I", "...II", "IIIIL", "...II", "..I.I", ".I..I", "....I"]),
    },
    // A snowman in a black hat, standing where you'd rather it didn't.
    mine: { upright: true, paint: SNOW, rows: SNOWMAN },
    // A sack of toys, tied in red.
    hauler: {
      upright: true,
      paint: { D: "#3a2110", B: "#9a6a3a", R: RED },
      rows: mirror([
        "......DDD",
        ".....DRRR",
        "....DDDDD",
        "...DBBBBB",
        "..DBBBBBB",
        ".DBBBBBBB",
        "DBBBBBBBB",
        "DBBBBBBBB",
        "DBBBBBBBB",
        "DBBBBBBBB",
        ".DDDDDDDD",
      ]),
    },
    // A tree with a star on top and baubles on, in a steel pot: the pot is its armour.
    gunship: {
      upright: true,
      bare: "#6b4a2b",
      paint: { D: "#12301c", G: GREEN, Y: GOLD, R: RED, S: "#aab4c4" },
      rows: mirror([
        "........Y",
        ".......YY",
        ".......DG",
        "......DGG",
        ".....DGGR",
        "....DGGGG",
        "...DDGGGG",
        "....DGRGG",
        "...DGGGGG",
        "..DGGGGYG",
        ".DGGRGGGG",
        "DDDDDDDDD",
        "DSSSSSSSS",
        "DSSSSSSSS",
        ".DDDDDDDD",
      ]),
    },
    // A bauble: red, banded in white, on a gold hook.
    balloon: {
      upright: true,
      paint: { D: "#5c1410", R: RED, L: "#ff8f85", W: "#ffffff", Y: GOLD },
      rows: mirror([
        "......Y",
        ".....DD",
        ".....DY",
        "...DDDD",
        "..DRRRR",
        ".DRLRRR",
        "DRLRRRR",
        "DWWWWWW",
        "DRRRRRR",
        "DWWWWWW",
        "DRRRRRR",
        ".DRRRRR",
        "..DRRRR",
        "...DDDD",
      ]),
    },
    // The yeti: white fur, ice-blue eyes, a lot of teeth.
    flagship: {
      upright: true,
      paint: { D, W: "#f3f8fc", I: "#3fb4e8", L: "#9fd8ee" },
      rows: mirror([
        "....DDDDDDDDD",
        "...DWWWWWWWWW",
        "..DWWWWWWWWWW",
        "..DWWDDDWWWWW",
        "..DWWDIDWWWWW",
        "..DWWWWWWWLLL",
        ".DDWWWWWLDDDD",
        "DWWDWWWWLDWDW",
        "DWWDWWWWLLLLL",
        "DWWDWWWWWWWWW",
        "DWWDWWWWWWWWW",
        "DWWDWWWWWWWWW",
        "DWWDDWWWWWWWW",
        ".DD..DWWWWWWW",
        ".....DWWWDDDD",
        ".....DWWWD...",
        ".....DDDDD...",
      ]),
    },
    // The toy train, and a toboggan with a red blanket on it.
    carrier: { paint: { D, R: RED, G: GREEN, Y: GOLD, K: "#3b4254", B: "#9a6a3a" }, rows: TRAIN },
    boat: { paint: { D: "#3a2110", B: "#b5713a", K: "#8a5a2b", R: RED, W: "#ffffff" }, rows: TOBOGGAN },
  },
  builders: "elves",
  // Elves: green hats with a red brim, red tunics, and no beard to speak of (it's a white collar).
  builder: { H: GREEN, D: RED, S: "#f0b98a", K: "#14181f", N: "#d9866a", B: "#f3f5f8", T: "#c8402f", F: "#2a1608" },
};
