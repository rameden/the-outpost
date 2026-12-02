// Spring: you fly a bumblebee and flick petals; what comes at you is the garden's pests: an
// aphid, a ladybird, a wasp, a toad, a moth, a thorn, a crow, a burr, a slug, a snail, a raincloud, and
// the Big Crow at the end. Everything sits the right way up whichever way it goes.

import type { Skin } from "../skins.ts";
import { mirror } from "./shapes.ts";

const GOLD = "#ffd84a", PINK = "#ff9ec4", LEAF = "#5fa84a";

// The caterpillar (the carrier: head first, then four stripy segments; the game's 17 by 41, so
// it's hit where it's drawn) and a leaf on the stream (the boat: 9 by 21).
function caterpillarRows(): string[] {
  const WIDE = 17, LONG = 41, mid = 8;
  const profile = [4, 6, 7, 8, 8, 7, 6, 4]; // how far out a segment goes, row by row
  return Array.from({ length: LONG }, (_, r) => {
    const seg = Math.floor(r / 8), k = r % 8;
    if (seg > 4 || (seg === 4 && k > 0)) return ".".repeat(WIDE);
    const half = seg === 4 ? 3 : profile[k];
    return Array.from({ length: WIDE }, (_, c) => {
      const d = Math.abs(c - mid);
      if (d > half) return ".";
      if (d === half || k === 0 || k === 7) return "D";
      if (seg === 0) return (k === 3 && (d === 3 || d === 4)) ? "K" : (k === 5 && d <= 1) ? "R" : "G"; // eyes, and a mouth
      return seg % 2 ? "Y" : "G";
    }).join("");
  });
}
function leafRows(): string[] {
  const half = [0, 1, 2, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 2, 2, 1, 1, 0];
  return half.map((h, r) => Array.from({ length: 9 }, (_, c) => {
    const d = Math.abs(c - 4);
    if (d > h) return ".";
    if (d === h) return "D";
    return d === 0 && r >= 2 && r <= 18 ? "V" : "G";
  }).join(""));
}

// The bumblebee, head-on: feelers, a black and yellow stripe or two, and wings out either side.
const BEE = mirror([
  "...K.....",
  "....K....",
  ".....YYYY",
  "....YKYYY",
  "....YYYYY",
  "LLL.KKKKK",
  "LLLLYYYYY",
  "LLL.KKKKK",
  "..L.YYYYY",
  ".....KKKK",
  "......YYY",
  ".......KK",
  "........K",
]);

// The Big Crow, head-on: a shaggy black crest, a pale eye, a heavy beak, and wings drawn in.
const CROW = mirror([
  "....KKKKKK",
  "..KKKKKKKK",
  ".KKKKKKKKK",
  ".KKKWWKKKK",
  "KKKKWKKKKK",
  "KKKKKKOOOO",
  "KKKKKKOOOO",
  "KKKKKKKOOO",
  "KkKKKKKKKK",
  "KkkKKKKKKK",
  "KkkKKKKKKK",
  "KKkkKKKKKK",
  ".KKkkKKKKK",
  ".KKKKKKKKK",
  "..KKKKKKKK",
  "...KKKOKKK",
  "....O.O..O",
]);

export const spring: Skin = {
  craft: "BUMBLEBEE",
  boss: "BIG CROW",
  player: {
    upright: true,
    paint: { K: "#2a2118", Y: GOLD, L: "#8fd3ea" },
    rows: BEE,
    trail: [GOLD, "#ffffff", PINK], // pollen and petals, not exhaust
  },
  // A petal, edged in a deeper pink so it shows on a pale page.
  shot: { spin: true, paint: { D: "#d9648f", H: PINK }, rows: ["..D..", ".DHD.", "DHHHD", ".DHD.", "..D.."] },
  enemies: {
    // An aphid: small, green and everywhere.
    scout: { upright: true, paint: { D: "#2f6b2a", G: "#8fd45a", K: "#14181f" }, rows: mirror(["...DD", "..DGG", ".DGKG", ".DGGG", "..DGG", "D.D.D"]) },
    // A ladybird, spots and all.
    leader: {
      upright: true,
      paint: { D: "#5a1410", R: "#e2463c", K: "#1c1c22" },
      rows: mirror(["..DDD", ".DKKK", "DDRRK", "DRRRK", "DRKRK", "DRRRK", "DRRKK", ".DRRK", "..DDD"]),
    },
    // A wasp: striped, wings up, and cross.
    ace: {
      upright: true,
      paint: { K: "#1e1a14", Y: "#ffd23a", L: "#c8e6f5" },
      rows: mirror(["..K..", "...K.", "..YYY", ".YKYY", "..YYY", "LLKKK", "LLYYY", "LLKKK", "..YYY", "..KKK", "...YY", "....K"]),
    },
    // A toad, sat heavily with its eyes on top.
    heavy: {
      upright: true,
      paint: { D: "#274d1c", G: "#6fb04a", L: "#d9e6a8", W: "#f6f3e4", K: "#14181f" },
      rows: mirror(["..DDDD", ".DWKGG", "DGGGGG", "DGGGGG", "DKKKKK", "DGGLLL", "DGLLLL", ".DGLLL", ".DGLLL", "DD.DDD"]),
    },
    // A moth, with eyes on its wings.
    ferry: {
      upright: true,
      paint: { D: "#4a3420", N: "#c9a074", n: "#8a6a44", Y: GOLD, K: "#14181f" },
      rows: mirror(["..K.K", "...KK", "D.DNK", "DNNNN", "DNYKN", "DNnNN", "DNNNK", ".DNNK", "..DDK"]),
    },
    // A thorn, point first.
    dart: { upright: true, paint: { D: "#2f4a1a", G: "#6fb04a", K: "#8a5a2b" }, rows: mirror(["DDDD", "DGGG", "DGGG", ".DGG", ".DGG", "..DK", "..DK", "...D", "...D"]) },
    // A crow, wings spread, beak out.
    chaser: {
      upright: true,
      paint: { K: "#1c1c22", k: "#4a4a58", W: "#f6f3e4", O: "#f08a1c" },
      rows: mirror(["....KK", "...KKK", "..KWKK", "KKKKOO", "kKKKKK", "kkKKKK", ".kKKKK", "..KKKK", "...K.K"]),
    },
    // A burr: a ball of hooks.
    mine: {
      upright: true,
      paint: { D: "#5a3a18", N: "#9a6a30", n: "#c99a58" },
      rows: mirror(["N.N.N", ".NDDN", "NDnNN", ".DNND", "NDNNN", ".DNND", "NDNnN", ".NDDN", "N.N.N"]),
    },
    // A slug, long and shiny, with horns out in front.
    hauler: {
      upright: true,
      paint: { D: "#5a4a1a", S: "#c9b258", L: "#ecdc8a", K: "#14181f" },
      rows: mirror(["D.D.D", ".D.D.", "DDDDD", "DSKSK", "DSSSS", "DSLSS", "DSSSS", "DSSLS", "DSSSS", ".DSSS", "..DDD"]),
    },
    // A snail, its shell the armour; turned away, it's only a dull brown.
    gunship: {
      upright: true,
      bare: "#6b5a3a",
      paint: { D: "#3a2a14", G: "#a8c46a", K: "#14181f", S: "#d9884a", L: "#f2b27a" },
      rows: mirror([
        "..D.D",
        "..DGD",
        ".DGKG",
        ".DGGG",
        "DDSSS",
        "DSSLS",
        "DSLSS",
        "DSSLS",
        "DSSSL",
        "DDSSS",
        "DGDDD",
        "DGGGG",
        ".DDDD",
      ]),
    },
    // A raincloud, grey and low, shedding.
    balloon: {
      upright: true,
      paint: { D: "#5a6678", C: "#c3ccd8", L: "#e6ebf2", M: "#6fb4e0" },
      rows: mirror([
        "...DDDD",
        "..DCCCC",
        ".DCCLLC",
        "DDCLCCC",
        "DCCCCCC",
        "DCCCCCC",
        ".DDDDDD",
        "..M.M.M",
        ".M.M.M.",
        "..M.M.M",
      ]),
    },
    // The Big Crow.
    flagship: { upright: true, paint: { K: "#1c1c22", k: "#4a4a58", W: "#f6f3e4", O: "#f08a1c" }, rows: CROW },
    // A caterpillar, and a leaf.
    carrier: { paint: { D: "#2a4a1a", G: "#8fd45a", Y: GOLD, K: "#14181f", R: "#e2463c" }, rows: caterpillarRows() },
    boat: { paint: { D: "#2f6b2a", G: LEAF, V: "#3d7a2c" }, rows: leafRows() },
  },
  builders: "rabbits",
  // Rabbits: soft grey fur, pink in their ears, green dungarees.
  builder: { H: "#d9cfc2", D: "#f0a6b8", S: "#f3ece4", K: "#14181f", N: "#e37a8f", B: "#f3ece4", T: "#3f8a54", F: "#6b4a2a" },
  crew: {
    frames: [
      [".HH...HH.", ".HD...DH.", ".HD...DH.", "..HHHHH..", "..SKSKS..", "..SSNSS..", "HTTTTTTTH", ".TTBBBTT.", ".TT...TT.", ".FF...FF."],
      [".HH...HH.", ".HD...DH.", ".HD...DH.", "..HHHHH..", "..SKSKS..", "..SSNSS..", "HTTTTTTTH", ".TTBBBTT.", "..TT.TT..", "..FF.FF.."],
    ],
    // Ducking: ears laid back, crouched on its feet.
    duck: [".HHHHHHH.", "HHHHHHHHH", ".SKSSSKS.", ".SSSNSSS.", "HTTTTTTTH", ".TTBBBTT.", ".FF...FF."],
  },
  quotes: {
    wrecked: ["Not the tulips!", "My seedlings!", "Who trod on the bed?", "That was a good patch!", "Pests! Pests everywhere!"],
    miss: ["Careful with the carrots!", "That nearly got my ears!", "Watch the whiskers!", "Close one. Twitch.", "Is that a petal?"],
    mate: ["He's down a burrow!", "Fetch the watering can!", "He ate the wrong leaf.", "Who's covering his rows?", "That was my brother!"],
    arrive: ["Right, what needs digging?", "Where's the broken bit?", "Spring's here. So are we.", "Nose to the grindstone.", "Pass the trowel."],
    done: ["Good as new. Hop hop.", "Fixed! Lovely.", "Tidy as a lawn.", "That'll grow back stronger.", "Done and dusted. Pollen-dusted."],
    leave: ["Carrot break!", "Off to the clover.", "That'll do. Hop on.", "Home to the burrow.", "Lunch is on the lawn."],
    tea: ["Ahh, nettle tea.", "Two sugars. And clover.", "Biscuit? Carrot biscuit.", "Not till I've finished this.", "Ears down. Cup up."],
  },
};
