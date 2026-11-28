// New Year: you fly a firework (a rocket on its stick, the fuse burning) and fire sparks; what
// comes at you is time on the wing (alarm clocks) and the party: a bow tie, corks, a glitter
// ball, an ice bucket, a brass bell, and the clock at the end, both hands on twelve.

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

// Time flies: an alarm clock on wings, both bells up, the hand on twelve.
const CLOCK = mirror([
  "....YY.D",
  "....YYYD",
  "D....YYY",
  "WD..YCCC",
  "WWDYCCCK",
  "WWWYCCCK",
  "DWWYCCCK",
  ".DD.YCCC",
  ".....YYY",
  "....D...",
]);

// The bottle (the carrier: cork first, gold foil on the neck, a cream label; the game's 17 by
// 41, so it's hit where it's drawn).
function bottleRows(): string[] {
  const WIDE = 17, LONG = 41, mid = 8;
  return Array.from({ length: LONG }, (_, r) => {
    const half = r < 16 ? 2 : r < 22 ? r - 14 : 7; // the neck, the shoulder, the body
    return Array.from({ length: WIDE }, (_, c) => {
      const d = Math.abs(c - mid);
      if (d > half) return ".";
      if (d === half || r === 0 || r === LONG - 1) return "D";
      if (r < 3) return "C"; // the cork
      if (r < 9) return "Y"; // the foil
      if (r >= 26 && r <= 35 && d <= 5) return r === 26 || r === 35 || (r === 30 && d <= 3) ? "Y" : "W"; // the label
      return c < mid ? "G" : "K";
    }).join("");
  });
}
// A firecracker, its fuse lit (the boat: 9 by 21).
const CRACKER = mirror([
  "....Y",
  "....K",
  "....K",
  "DDDDD",
  "DYYYY",
  "DDDDD",
  "DRRRR",
  "DRRRR",
  "DRRRR",
  "DYYYY",
  "DRRRR",
  "DRRRR",
  "DRRRR",
  "DYYYY",
  "DRRRR",
  "DRRRR",
  "DRRRR",
  "DYYYY",
  "DDDDD",
  "DYYYY",
  "DDDDD",
]);

const D = "#6b5410";
const GOLD = "#f1c84b", PINK = "#ff5a8a", CREAM = "#fffbe6", NIGHT = "#171a33";

export const newyear: Skin = {
  craft: "ROCKET",
  boss: "MIDNIGHT",
  player: {
    flicker: "F",
    paint: { D, R: PINK, Y: GOLD, B: "#3f6fd8", W: CREAM, K: "#8a5a2b", F: "#ff9f3f" },
    rows: mirror([
      "........D",
      ".......DR",
      "......DRR",
      ".....DRRR",
      ".....DDDD",
      ".....DYYY",
      ".....DBBB",
      ".....DYYW",
      ".....DBBB",
      "...DDDYYY",
      "..DRRDYYY",
      ".DRRRDDDD",
      ".DDDD..DK",
      ".....FFFK",
      "......FFK",
    ]),
  },
  // A spark, tumbling.
  shot: { spin: true, paint: { Y: GOLD, W: CREAM }, rows: ["..Y..", ".YWY.", "YWWWY", ".YWY.", "..Y.."] },
  enemies: {
    // A winged alarm clock, coming straight at you.
    scout: { upright: true, paint: { D, Y: GOLD, C: CREAM, K: NIGHT, W: "#dfe6f2" }, rows: CLOCK },
    // The big one: a wider face, pink bells and gold wings.
    leader: {
      upright: true,
      paint: { D, Y: GOLD, C: CREAM, K: NIGHT, W: "#ffe9a3", P: PINK },
      rows: mirror([
        ".....PPPD",
        "....PPPPD",
        "D....YYYY",
        "WD..YCCCC",
        "WWDYCCCCK",
        "WWWYCCCCK",
        "WWWYCCCCK",
        "DWWYCCCCC",
        ".DD.YCCCC",
        ".....YYYY",
        "....D..D.",
      ]),
    },
    // The fancy one: blue and silver.
    ace: { upright: true, paint: { D: "#1c2f55", Y: "#3f6fd8", C: "#dfe6f2", K: "#1c2f55", W: "#9fb8ee" }, rows: CLOCK },
    // A glitter ball on its chain.
    heavy: {
      upright: true,
      paint: { D: "#4a5266", S: "#aab4c4", L: "#e8eef7", W: "#ffffff", K: "#8a93a3" },
      rows: mirror([
        ".........K",
        ".........K",
        "......DDDD",
        "....DDLSLS",
        "...DLSLSLS",
        "..DLSLSWSL",
        ".DLSLSWWLS",
        ".DSLSLSLSL",
        ".DLSLSLSLS",
        ".DSLSLSLSL",
        ".DLSLSLSLS",
        "..DLSLSLSL",
        "...DLSLSLS",
        "....DDSLSL",
        "......DDDD",
      ]),
    },
    // A bow tie.
    ferry: {
      upright: true,
      paint: { D: "#5c1430", R: PINK, L: "#ffb3c9" },
      rows: mirror([
        "DD......",
        "DRDD....",
        "DRRRDD..",
        "DRRRRRDD",
        "DRRLRRDR",
        "DRRRRRDR",
        "DRRRRRDR",
        "DRRRRRDD",
        "DRRRDD..",
        "DRDD....",
        "DD......",
      ]),
    },
    // A cork.
    dart: {
      upright: true,
      paint: { D: "#6b4a2b", C: "#d9b27c" },
      rows: mirror([".DDD", "DCCC", "DCCC", "DCCC", ".DCC", ".DCC", ".DCC", ".DCC", ".DDD"]),
    },
    // A star off a sparkler.
    chaser: {
      paint: { Y: GOLD, W: CREAM },
      rows: mirror(["....Y", "....Y", "...YY", "YYYYY", ".YYWY", "..YYY", "..YYY", ".YYY.", ".Y..."]),
    },
    // A firework shell, the fuse lit.
    mine: {
      upright: true,
      paint: { D, K: "#2a2f52", L: "#5a6196", Y: GOLD, F: "#8a5a2b" },
      rows: mirror(["....Y", "....F", "..DDD", ".DKKK", "DKLKK", "DKLKK", "DKKKK", "DKKKK", ".DKKK", "..DDD"]),
    },
    // An ice bucket, two bottles in it.
    hauler: {
      upright: true,
      paint: { D: "#3b4254", Y: GOLD, G: "#2f6b3f", L: "#ffffff", I: "#c3ccda" },
      rows: mirror([
        ".....DDD.",
        ".....DYD.",
        ".....DGD.",
        "DDDDDDDDD",
        "DLIIIIIII",
        "DLIIIIIII",
        ".DLIIIIII",
        ".DLIIIIII",
        ".DLIIIIII",
        "..DIIIIII",
        "..DDDDDDD",
      ]),
    },
    // A brass bell: the steel rim is its armour.
    gunship: {
      upright: true,
      bare: "#8a6d1a",
      paint: { D, Y: GOLD, L: "#fff1b8", S: "#aab4c4", K: "#3b4254" },
      rows: mirror([
        ".......DD",
        "......DDY",
        ".....DYYY",
        "....DYYYY",
        "....DYLYY",
        "...DYYLYY",
        "...DYYLYY",
        "...DYYYYY",
        "..DYYYYYY",
        "..DYYYYYY",
        ".DYYYYYYY",
        "DDDDDDDDD",
        "DSSSSSSSS",
        ".DDDDDDDD",
        "......DKK",
      ]),
    },
    // A party balloon on its string.
    balloon: {
      upright: true,
      paint: { D: "#5c1430", P: PINK, L: "#ffb3c9", K: CREAM },
      rows: mirror([
        "...DDD",
        "..DPPP",
        ".DPLPP",
        "DPLPPP",
        "DPLPPP",
        "DPPPPP",
        "DPPPPP",
        ".DPPPP",
        ".DPPPP",
        "..DPPP",
        "...DDP",
        "....DD",
        ".....K",
        ".....K",
        ".....K",
      ]),
    },
    // The clock, a minute from striking: a gold case, both hands straight up.
    flagship: {
      upright: true,
      paint: { D, Y: GOLD, W: CREAM, K: NIGHT, R: "#d8382e" },
      rows: mirror([
        "......DDDDDDD",
        "....DDYYYYYYY",
        "...DYYWWWWWWK",
        "..DYWWWWWWWWK",
        ".DYWWWWWWWWWW",
        ".DYWWWWWWWWWR",
        "DYWWWWWWWWWWR",
        "DYWWWWWWWWWWR",
        "DYWKKWWWWWWWK",
        "DYWWWWWWWWWWW",
        "DYWWWWWWWWWWW",
        ".DYWWWWWWWWWW",
        ".DYWWWWWWWWWW",
        "..DYWWWWWWWWK",
        "...DYYWWWWWWK",
        "....DDYYYYYYY",
        "......DDDDDDD",
      ]),
    },
    // A bottle of champagne, and a firecracker.
    carrier: { paint: { D: "#12301c", G: "#2f6b3f", K: "#1f4a2b", Y: GOLD, W: CREAM, C: "#d9b27c" }, rows: bottleRows() },
    boat: { paint: { D, R: PINK, Y: GOLD, K: "#8a5a2b" }, rows: CRACKER },
  },
  builders: "revellers",
  // Revellers: black hats with a gold band, dinner jackets.
  builder: { H: "#14181f", D: GOLD, S: "#f0b98a", K: "#14181f", N: "#d9866a", B: "#8a5a2b", T: NIGHT, F: "#14181f" },
};
