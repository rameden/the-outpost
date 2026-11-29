// Halloween: you ride a broom (seen from behind: the hat, the cloak, the bristles trailing)
// and throw candy corn; what comes at you is the night: bats, a ghost, a spider, a skull, a
// cauldron on the boil, a monster in an iron collar, and the Pumpkin King at the end.
// Everything sits the right way up whichever way it goes.

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

const BAT = mirror([
  "......D.",
  "D.....DD",
  "DD...DKK",
  "DKD.DKYK",
  "DKKDKKKK",
  "DKKKKKWK",
  "DKDKDKKK",
  "D.D.D.KK",
  "......D.",
]);

// The coffin (the carrier: head first, widest at the shoulders, a gold cross on the lid; the
// game's 17 by 41, so it's hit where it's drawn).
function coffinRows(): string[] {
  const WIDE = 17, LONG = 41, mid = 8;
  return Array.from({ length: LONG }, (_, r) => {
    const half = r <= 9 ? 4 + Math.round((r * 4) / 9) : 8 - Math.round(((r - 9) * 3) / 31);
    return Array.from({ length: WIDE }, (_, c) => {
      const d = Math.abs(c - mid);
      if (d > half) return ".";
      if (d === half || r === 0 || r === LONG - 1) return "D";
      if ((d === 0 && r >= 6 && r <= 24) || (r === 12 && d <= 3)) return "Y"; // the cross
      if (d === half - 1 || r === 1 || r === LONG - 2) return "K"; // the lid's edge
      return "B";
    }).join("");
  });
}
// A bone (the boat: 9 by 21).
const BONE_ROWS = mirror([
  ".DD..",
  "DWWD.",
  "DWWWD",
  ".DWWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  "..DWW",
  ".DWWW",
  "DWWWD",
  "DWWD.",
  ".DD..",
]);

const D = "#1c0f29";
const ORANGE = "#f08a1c", GOLD = "#ffd84a", SLIME = "#a8e04a", BONE = "#f3ecff";

export const halloween: Skin = {
  craft: "BROOM",
  boss: "PUMPKIN KING",
  player: {
    upright: true,
    paint: { D, P: "#7a4bd6", O: ORANGE, G: "#8fcf6a", B: "#8a5a2b", Y: "#e6c15a" },
    rows: mirror([
      "........D",
      ".......DP",
      ".......DP",
      "......DPP",
      "......DOO",
      "...DDDDDD",
      ".....DGGG",
      "....DDPPP",
      "...DPPPPP",
      "..DPPPPPP",
      "...DDDDBB",
      ".....DYYY",
      "....DYYYY",
      "....DYDYY",
      "....DDDDD",
    ]),
  },
  // Candy corn, tumbling.
  shot: { spin: true, paint: { W: "#fff7e0", O: ORANGE, Y: GOLD }, rows: ["..W..", ".OOO.", ".OOO.", "YYYYY", "YYYYY"] },
  enemies: {
    // A bat swooping at you: wings spread, ears up, gold eyes, fangs out.
    scout: { upright: true, paint: { D: "#3d2a5c", K: "#7556ad", Y: GOLD, W: BONE }, rows: BAT },
    // A ghost, arms up and reaching for you.
    leader: {
      upright: true,
      paint: { D: "#4a2a6b", W: BONE, K: "#1c0f29" },
      rows: mirror([
        "....DDDD",
        "...DWWWW",
        "..DWWWWW",
        "..DWWKKW",
        "D.DWWKKW",
        "WD.DWWWW",
        "DWDDWWKK",
        ".DWWWWKK",
        "..DWWWWW",
        "..DWWWWW",
        "..DWWWWW",
        "..DWDWWD",
        "..DD.DD.",
      ]),
    },
    // A vampire bat: blood red.
    ace: { upright: true, paint: { D: "#3a0d0d", K: "#c8402f", Y: GOLD, W: BONE }, rows: BAT },
    // A cauldron on the boil.
    heavy: {
      upright: true,
      paint: { D: "#0e0a14", K: "#3b3547", L: "#6c6480", G: SLIME },
      rows: mirror([
        "...G.....G",
        ".....G..G.",
        ".DDDDDDDDD",
        "DGGGLGGGGG",
        ".DDDDDDDDD",
        ".DKKKKKKKK",
        "DKKKKKKKKK",
        "DKLKKKKKKK",
        "DKLKKKKKKK",
        "DKKKKKKKKK",
        "DKKKKKKKKK",
        ".DKKKKKKKK",
        "..DKKKKKKK",
        "...DDDDDDD",
        "..DD...DD.",
      ]),
    },
    // A spider, red-eyed.
    ferry: {
      upright: true,
      paint: { D: "#6b4f96", K: "#8463b8", R: "#ff4a3d" },
      rows: mirror([
        "..D.....",
        ".D.D.DDD",
        "D...DKKK",
        "..DDDKRK",
        ".D..DKKK",
        "D.DDDKKK",
        ".D..DKKK",
        "D..DDKKK",
        "..D.DKKK",
        ".D...DDD",
        "D.......",
      ]),
    },
    // Candy corn, point first.
    dart: {
      upright: true,
      paint: { D: "#7a3d0a", Y: GOLD, O: ORANGE, W: "#fff7e0" },
      rows: mirror(["DDDD", "DYYY", "DYYY", ".DOO", ".DOO", ".DOO", "..DW", "..DW", "...D"]),
    },
    // A skull.
    chaser: {
      upright: true,
      paint: { D: "#4a2a6b", W: BONE, K: "#1c0f29" },
      rows: mirror([".DDDD", "DWWWW", "DWWWW", "DWKKW", "DWKKW", "DWWWK", ".DWWW", ".DWDW", ".DDDD"]),
    },
    // An eyeball, bloodshot, looking at you.
    mine: {
      upright: true,
      paint: { D: "#4a2a6b", W: BONE, R: "#e2463c", G: SLIME, K: "#14181f" },
      rows: mirror(["..DDD", ".DWWW", "DWRWW", "DWWGG", "DWWGK", "DWWGG", "DWRWW", ".DWWW", "..DDD"]),
    },
    // A jack-o'-lantern.
    hauler: {
      upright: true,
      paint: { D: "#5a2a06", O: ORANGE, L: "#ffc27a", K: "#2a1203", G: "#3d7a2a" },
      rows: mirror([
        ".......DG",
        "...DDDDDD",
        "..DOOOOOO",
        ".DOOLOOOO",
        "DOOOKKOOO",
        "DOOOOKOOK",
        "DOOOOOOOO",
        "DOOKOKOKO",
        ".DOOKKKKK",
        "..DOOOOOO",
        "...DDDDDD",
      ]),
    },
    // The monster: bolts at the temples, stitches, and an iron collar for armour.
    gunship: {
      upright: true,
      bare: "#4f6b3a",
      paint: { D: "#16210f", K: "#1c1c22", G: "#8fcf6a", Y: GOLD, M: "#aab4c4", S: "#8a93a3" },
      rows: mirror([
        "..DDDDDDD",
        ".DKKKKKKK",
        ".DKKKKKKK",
        ".DGKGGKGG",
        ".DGGGGGGG",
        "DDGDDDGGG",
        "MDGGYYGGG",
        "DDGGGGGGD",
        ".DGGGGGGG",
        ".DGDGDGDG",
        ".DGGGGGGG",
        "DDDDDDDDD",
        "DSSSSSSSS",
        "DSSSSSSSS",
        ".DDDDDDDD",
      ]),
    },
    // The moon, full.
    balloon: {
      upright: true,
      paint: { D: "#8a7a3a", M: "#f6e9a8", C: "#d9c878" },
      rows: mirror([
        "...DDDD",
        "..DMMMM",
        ".DMMMCM",
        "DMMMMMM",
        "DMCCMMM",
        "DMCCMMM",
        "DMMMMMM",
        "DMMMMCM",
        "DMMMMMM",
        "DMMCMMM",
        ".DMMMMM",
        "..DMMMM",
        "...DDDD",
      ]),
    },
    // The Pumpkin King: crowned, lit from inside.
    flagship: {
      upright: true,
      paint: { D: "#5a2a06", O: ORANGE, L: "#ffc27a", K: "#2a1203", Y: GOLD },
      rows: mirror([
        "....Y...Y...Y",
        "....YY.YYY.YY",
        "....YYYYYYYYY",
        "..DDDDDDDDDDD",
        ".DOOOOOOOOOOO",
        "DOOLOOOOOOOOO",
        "DOLOOKKOOOOOO",
        "DOOOKKKKOOOOO",
        "DOOKKYYKKOOOK",
        "DOOOOOOOOOOKK",
        "DOOOOOOOOOOOO",
        "DOKOOOOOOOOOO",
        "DOKKOKKOKKOKK",
        "DOOKKKKYKKKKY",
        ".DOOKKOKKOKKO",
        "..DOOOOOOOOOO",
        "...DDDDDDDDDD",
      ]),
    },
    // A coffin, and a bone.
    carrier: { paint: { D: "#2a1608", B: "#7a5236", K: "#5a3a24", Y: GOLD }, rows: coffinRows() },
    boat: { paint: { D: "#4a2a6b", W: BONE }, rows: BONE_ROWS },
  },
  builders: "ghouls",
  // Ghouls: green about the face, purple hats with an orange band, bone-white beards.
  builder: { H: "#4a2a6b", D: ORANGE, S: "#a8d48a", K: "#14181f", N: "#7fae62", B: "#e9e4f2", T: "#33194a", F: "#14181f" },
};
