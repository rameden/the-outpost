// Halloween's look for Descent: the spooks' pumpkin-head (visitors/spooks.ts, in its own paint) on a
// wooden sled, down a slope of dead trees, gravestones and bubbling cauldrons, past a little ghost out
// on skis, through gates hung with orange and purple pennants, with a crypt for shelter and a great
// sheet of a ghost on your tail. A few bats flit down through the haze.
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";
import { SPOOKS } from "../../visitors/spooks.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });

// ---------- The rider: a pumpkin-head on a sled ----------
// The spooks' jack (a green stalk, an orange pumpkin with a face cut in it, a ragged purple coat with
// one gold button, dusky trousers, brown boots), on a sled of pale boards with dark iron runners.
const JACK = SPOOKS.looks.find((l) => l.name === "jack")?.paint ?? {};
const RIDER: Paint = {
  G: "#4c8a3c", O: "#f08a1c", o: "#c96a12", K: "#3a1a05", V: "#7d48c4", Y: "#ffd84a", T: "#4b3a78", N: "#8a5a2b",
  ...JACK,
  E: "#b07a44", e: "#7a4e26", R: "#2e2a36", // the sled's boards, their shadow, the runners
};

// Face on, sat on the sled, gloved hands gripping its sides.
const down: Drawing = {
  paint: RIDER,
  rows: [
    ".....G.....",
    "...OOOOO...",
    "..OOOOOOO..",
    "..OKOOOKO..",
    "..OOOOOOO..",
    "..OKOKOKO..",
    "...ooooo...",
    ".VVVVVVVVV.",
    "VVVVVYVVVVV",
    "VT.TTTTT.TV",
    "N.NN...NN.N",
    "EEEEEEEEEEE",
    "EeEeEeEeEeE",
    ".R.......R.",
    "RR.......RR",
  ],
};
// Turned a little: the sled's front swung round to the right.
const slight: Drawing = {
  paint: RIDER,
  rows: [
    ".....G.....",
    "...OOOOO...",
    "..OOOOOOO..",
    "..OOKOOOK..",
    "..OOOOOOO..",
    "..OOKOKOK..",
    "...ooooo...",
    ".VVVVVVVVV.",
    "VVVVVVYVVVV",
    "V.TTTTTT.TV",
    "N..NN..NN.N",
    "EEEEEEEEEEE",
    ".EeEeEeEeEE",
    "..R......RR",
    "RRR.......R",
  ],
};
const steep: Drawing = {
  paint: RIDER,
  rows: [
    "......G....",
    "....OOOOO..",
    "...OOOOOOO.",
    "...OOOKOOK.",
    "...OOOOOOO.",
    "...OOOKOKK.",
    "....ooooo..",
    "..VVVVVVVV.",
    ".VVVVVVYVVV",
    ".V.TTTTTTNN",
    "..NN..NNEEE",
    "EEEEEEEEEe.",
    "EeEeEeEeE..",
    ".R....R.R..",
    "RRRRRRRR...",
  ],
};
// Side on, sat with the legs out front, the runners curling up at the nose.
const across: Drawing = {
  paint: RIDER,
  rows: [
    "....G......",
    "..OOOOO....",
    ".OOOOOOO...",
    ".OOOOOKO...",
    ".OOOOOOO...",
    ".OOOOKOK...",
    "..ooooo....",
    ".VVVVVV....",
    ".VVVVVVVV..",
    ".VVVVVVVVN.",
    ".TTTTTTTNN.",
    "EEEEEEEEEER",
    "eEeEeEeEeR.",
    ".R...R..R..",
    "RRRRRRRRR..",
  ],
};
// Down in a heap: the sled over on its back, runners up, the pumpkin rolled off it.
const tumble: Drawing = {
  paint: RIDER,
  rows: [
    "R.........R",
    ".RRRRRRRRR.",
    ".R.R...R.R.",
    "EEEEEEEEEEE",
    "eEeEeEeEeEe",
    "..N.G...NN.",
    ".NOOOOOV...",
    "VVOKOKOOVV.",
    ".VOOOOOOV..",
    "..OKKKOO.T.",
    "...ooooo.TT",
  ],
};
// In the air off a ramp: the sled level under, arms flung out.
const air: Drawing = {
  paint: RIDER,
  rows: [
    ".....G.....",
    "...OOOOO...",
    "..OOOOOOO..",
    "..OKOOOKO..",
    "..OOOOOOO..",
    "..OKOKOKO..",
    "...ooooo...",
    "VVVVVVVVVVV",
    "N..VVYVV..N",
    "...TTTTT...",
    "..NN...NN..",
    "EEEEEEEEEEE",
    "EeEeEeEeEeE",
    "RR.......RR",
  ],
};
// From behind: the back of the pumpkin, no face, and the coat's back.
const back: Drawing = {
  paint: RIDER,
  rows: [
    ".....G.....",
    "...OOOOO...",
    "..OoOOOoO..",
    "..OoOOOoO..",
    "..OoOOOoO..",
    "..OoOOOoO..",
    "...ooooo...",
    ".VVVVVVVVV.",
    "VVVVVVVVVVV",
    "VT.TTTTT.TV",
    "N.NN...NN.N",
    "EEEEEEEEEEE",
    "EeEeEeEeEeE",
    ".R.......R.",
    "RR.......RR",
  ],
};
// A grab: tucked up, one hand down on the sled's side.
const grab: Drawing = {
  paint: RIDER,
  rows: [
    "...........",
    ".....G.....",
    "...OOOOO...",
    "..OOOOOOO..",
    "..OKOOOKO..",
    "..OOOOOOO..",
    "..OKOKOKO..",
    "...ooooo...",
    "VVVVVVVV...",
    "N..VVYVVV..",
    "...TTTTVV..",
    "..NN..NNN..",
    "EEEEEEEEEEE",
    "EeEeEeEeEeE",
    "RR.......RR",
  ],
};

// Another out on the slope: the spooks' little ghost on a pair of skis, side on, outlined in a dusky
// blue so it shows on white.
const SPOOK = SPOOKS.looks.find((l) => l.name === "ghost")?.paint ?? {};
const skier: Drawing = {
  paint: { W: "#e2e9fb", L: "#8e9dd2", K: "#2a2440", ...SPOOK, D: "#4a4f7a", X: "#c8303a", P: "#2e2a36" },
  rows: [
    "...DDDD...",
    "..DWWWWD..",
    ".DWWWWWLD.",
    ".DWWWKWKD.",
    ".DWWWKWKD.",
    ".DWWWWWLD.",
    "DWWWWWWLLD",
    ".DWWWWWLDP",
    ".DWWWWWLD.",
    ".DWDWDWLD.",
    "..D.D.D.X.",
    "XXXXXXXXX.",
  ],
};

// ---------- On the slope ----------
// A dead tree, bare and crooked, its boughs clawing up, on a patch of bare earth.
const tree: Drawing = {
  paint: { B: "#3a2f3a", b: "#5c4a52", E: "#4a3a2a", e: "#6b5338" },
  rows: [
    ".B.......B...",
    "..B..B..B..B.",
    "...B.B.B..B..",
    "B...BBB..B...",
    ".B...BB.B....",
    "..BB.BBB.....",
    "....BBB...BB.",
    ".....BB..B...",
    ".....BBBB....",
    ".....BBb.....",
    ".....BBb.....",
    ".....BBb.....",
    "....BBBbb....",
    "...BBBBBbb...",
    "..eEEEEEEEe..",
  ],
};
// A gravestone with a cross cut in it and moss at its foot, on a mound of earth. (It stands for a
// rock: its lowest rows are what you hit.)
const rock: Drawing = {
  paint: { D: "#3a3644", L: "#b4b0c0", M: "#86808f", K: "#4e4858", g: "#5a7a3a", E: "#5a4530", e: "#3e2f20" },
  rows: [
    "....DDDDDD....",
    "..DDLLLLLLDD..",
    ".DLLLLLLLLLMD.",
    ".DLLLLKLLLLMD.",
    "DLLLLLKLLLLLMD",
    "DLLLKKKKKLLLMD",
    "DLLLLLKLLLLLMD",
    "DLLLLLKLLLLLMD",
    "DLLLLLLLLLLLMD",
    "DgLLLLLLLLLgMD",
    "DggLLLLLLLggMD",
    ".EEEEEEEEEEEE.",
    "EEeEEEeEEEeEEE",
  ],
};
// A witch's cauldron (for a stump): black iron on three stubby feet, green brew bubbling over.
const stump: Drawing = {
  paint: { K: "#1c1a24", k: "#3a3644", G: "#5fd04a", g: "#3a9a30", F: "#f08a1c" },
  rows: [
    "....G...G....",
    "...GgG.GgG...",
    "..G.GGGGg.G..",
    ".KKKKKKKKKKK.",
    "KkGGgGGGgGGkK",
    ".KkkkkkkkkkK.",
    "KKkkkkkkkkkKK",
    "KKkkkkkkkkkKK",
    ".KKkkkkkkKK..",
    "..KKFFFFFKK..",
    "..K.F.F.F.K..",
  ],
};
// A mogul with a little jack-o'-lantern sat on its top.
const mogul: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", O: "#f08a1c", K: "#3a1a05", G: "#4c8a3c" },
  rows: [
    ".......G.......",
    "......OOO......",
    ".....SOKOS.....",
    "...SSWWWWBSS...",
    "..SWWWWWWWBBS..",
    ".SWWWWWWWWBBBS.",
    "SWWWWWWWWBBBBBS",
    ".SSSSSSSSSSSSS.",
  ],
};
// The gates: crooked black poles, an orange pennant with a black bat-stripe on the left one and a
// purple one on the right.
const flagLeft: Drawing = {
  paint: { D: "#2a2632", O: "#f08a1c", K: "#1c1a24", S: "#8fa6c2" },
  rows: [
    "...DD..",
    "OOOD...",
    "OKKD...",
    "OOOD...",
    ".OOD...",
    "..OD...",
    "...D...",
    "...DD..",
    "....D..",
    "...SSS.",
  ],
};
const flagRight: Drawing = {
  paint: { ...flagLeft.paint, V: "#7d48c4" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("").replace(/O/g, "V")),
};

// ---------- The chase ----------
// A coffin lid laid on a fresh mound of earth, its foot dug in, a cross on it: the lip is its head.
const ramp: Drawing = {
  paint: { D: "#2a1c14", W: "#8a5a34", w: "#6b4426", Y: "#d8b25a", E: "#5a4530", e: "#3e2f20", S: "#8fa6c2" },
  rows: [
    ".......DDDDDDDD.......",
    "......DWWWWWWWWD......",
    ".....DWWWWYYWWWWD.....",
    "....DWWWWWYYWWWWWD....",
    "....DWWWYYYYYYWWWD....",
    "...DWWWWWWYYWWWWWWD...",
    "...DWWWWWWYYWWWWWWD...",
    "..DwwwwwwwwwwwwwwwwD..",
    ".EEDDDDDDDDDDDDDDDDEE.",
    "EEeEEEeEEEEeEEEeEEEEeE",
    "SeeeeeeeeeeeeeeeeeeeeS",
  ],
};

// The crypt, front on: a stone cross on a pediment with a round window glowing purple, a cornice of
// dentils, fluted columns at its corners and a narrow slit window each side, a jack-o'-lantern on each
// step, and the door standing open, black inside, under its lintel. The door is the middle 12 letters
// (DOOR = 24 px) of its bottom rows, the stone posts just outside them: the gap you ski into is the
// gap you see.
const hut: Drawing = {
  paint: {
    D: "#2a2632", L: "#c3bfcc", S: "#9a96a6", s: "#76717f", // outline, light stone, stone, its shadow
    V: "#7d48c4", Y: "#ffd84a", g: "#5a7a3a", // the round window's glass and glow, moss
    O: "#f08a1c", o: "#c96a12", P: "#5b5666", K: "#14111a", // the lanterns, the door posts, the dark way in
  },
  rows: [
    ".................DD.................",
    "................DLLD................",
    "..............DLLLLLLD..............",
    "................DLLD................",
    "...............DDLLDD...............",
    ".............DDSSLLSSDD.............",
    "...........DDSSSSVVSSSSDD...........",
    ".........DDSSSSSVYYVSSSSSDD.........",
    ".......DDSSSSSSSVYYVSSSSSSSDD.......",
    ".....DDSSSSSSSSSSVVSSSSSSSSSSDD.....",
    "...DDSSSSSSSSSSSSSSSSSSSSSSSSSSDD...",
    "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
    "DLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLD",
    "DsDsDsDsDsDsDsDsDsDsDsDsDsDsDsDsDsDD",
    "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD",
    ".DLsDSSSSSSDDDDDDDDDDDDDDSSSSSSDsLD.",
    ".DLsDSSSSSDDKKKKKKKKKKKKDDSSSSSDsLD.",
    ".DLsDSDKDSSPKKKKKKKKKKKKPSSDKDSDsLD.",
    ".DLsDSDKDSSPKKKKKKKKKKKKPSSDKDSDsLD.",
    ".DLsDSDKDSSPKKKKKKKKKKKKPSSDKDSDsLD.",
    ".DLsDSSSSSSPKKKKKKKKKKKKPSSSSSSDsLD.",
    ".DLsDgSSSSSPKKKKKKKKKKKKPSSSSSgDsLD.",
    "DDLsDgSOOSSPKKKKKKKKKKKKPSSOOSgDsLDD",
    "DLLLLgOYOOLPKKKKKKKKKKKKPLOOYOgLLLLD",
    "DDDDDDoooDDPKKKKKKKKKKKKPDDoooDDDDDD",
  ],
};

// The ghost: a great sheet of one, cold white outlined in dusky indigo, two black eyes and a round
// "ooo" of a mouth, floating down the slope at you face on, its ragged hem rippling. Its letters are
// lower case, so the caught scene can paint it and the pumpkin-head together.
const GHOST: Paint = {
  o: "#3b3f63", w: "#eef2fc", s: "#b9c4e6", // outline, sheet, its folds
  k: "#1a1730", m: "#2a2440", // eyes, mouth
};
// Floating, arms out low, the hem's tatters one way…
const floatA: Drawing = {
  paint: GHOST,
  rows: [
    ".......ooooooo.......",
    ".....oowwwwwwwoo.....",
    "....owwwwwwwwwwwo....",
    "...owwwwwwwwwwwwso...",
    "...owwkkkwwwkkkwso...",
    "...owkkkkkwkkkkkso...",
    "...owwkkkwwwkkkwso...",
    "..owwwwwwwwwwwwwwso..",
    "..owwwwwwmmmwwwwwso..",
    ".owwwwwwmmmmmwwwwwso.",
    "owwwwwwwmmmmmwwwwwwso",
    "owwowwwwwmmmwwwwowwso",
    "owo.owwwwwwwwwwwo.oso",
    "oo..owwwwwwwwwwso..oo",
    "....owwwwwwwwwwso....",
    "....owwwwwwwwwwso....",
    "...owwwwwwwwwwwwso...",
    "...owwswwwswwwswso...",
    "...owo.owo.owo.oso...",
    "....o...o...o...o....",
  ],
};
// …and the other, the arms lifted and the sheet a little higher.
const floatB: Drawing = {
  paint: GHOST,
  rows: [
    ".......ooooooo.......",
    ".....oowwwwwwwoo.....",
    "....owwwwwwwwwwwo....",
    "...owwwwwwwwwwwwso...",
    "...owwkkkwwwkkkwso...",
    "...owkkkkkwkkkkkso...",
    "oo.owwkkkwwwkkkwso.oo",
    "owoowwwwwwwwwwwwwsoso",
    "owwowwwwwmmmwwwwwowso",
    ".owwwwwwmmmmmwwwwwso.",
    "..owwwwwmmmmmwwwwso..",
    "...owwwwwmmmwwwwwso..",
    "...owwwwwwwwwwwwwso..",
    "....owwwwwwwwwwso....",
    "....owwwwwwwwwwso....",
    "...owwwwwwwwwwwwso...",
    "...owswwwswwwswwso...",
    "...oso.owo.owo.owo...",
    "....o...o...o...o....",
    ".....................",
  ],
};
// The pounce, when it's close: the sheet flung wide, eyes and mouth wide, rearing over you.
const pounce: Drawing = {
  paint: GHOST,
  rows: [
    ".........ooooooo.........",
    ".......oowwwwwwwoo.......",
    "......owwwwwwwwwwwo......",
    "o....owwkkkwwwkkkwso....o",
    "wo...owkkkkkwkkkkkso...ow",
    "wwo..owkkkkkwkkkkkso..oso",
    "owwo.owwkkkwwwkkkwso.osso",
    ".owwoowwwwwwwwwwwwsoowso.",
    "..owwwwwwwmmmmmwwwwwwso..",
    "...owwwwwmmmmmmmwwwwso...",
    "....owwwwmmmmmmmwwwso....",
    ".....owwwmmmmmmmwwwso....",
    ".....owwwwmmmmmwwwwso....",
    ".....owwwwwwwwwwwwwso....",
    "....owwwwwwwwwwwwwwwso...",
    "....owwswwwswwwswwwsso...",
    "....owo.owo.owo.owo.oo...",
    ".....o...o...o...o.......",
  ],
};
// Before it comes: the top of the sheet and two eyes rising behind a grave mound.
const warn: Drawing = {
  paint: { ...GHOST, E: "#5a4530", e: "#3e2f20" },
  rows: [
    "....ooooooo....",
    "...owwwwwwwso..",
    "..owkkwwwkkwso.",
    "..owkkwwwkkwso.",
    ".EEEEEEEEEEEEE.",
    "EEeEEEeEEEeEEEE",
    ".eeeeeeeeeeeee.",
  ],
};

// Caught: the ghost holds the pumpkin-head up over its head, wailing "ooo" with the jack's arms out,
// then grinning with the jack's boots kicking and its face lit up in fright, turn and turn about.
const CAUGHT_PAINT: Paint = { ...RIDER, ...GHOST };
const caught: Drawing[] = [
  {
    paint: CAUGHT_PAINT,
    rows: [
      "..........G..........",
      "........OOOOO........",
      ".......OOOOOOO.......",
      ".......OKOOOKO.......",
      ".......OOOOOOO.......",
      ".......OKOKOKO.......",
      "........ooooo........",
      "oo..VVVVVVVVVVVVV..oo",
      "owo.....VVYVV.....owo",
      "owwo....TTTTT....owwo",
      ".owo....TT.TT....owo.",
      ".owo....NN.NN....owo.",
      ".owo..ooooooooo..owo.",
      ".owwoowwwwwwwwwoowwo.",
      "..owwwwwwwwwwwwwwwo..",
      "..owwkkkwwwwwkkkwso..",
      "..owkkkkkwwwkkkkkso..",
      "..owwkkkwwwwwkkkwso..",
      "..owwwwwwwwwwwwwwso..",
      "..owwwwwwmmmwwwwwso..",
      "..owwwwwmmmmmwwwwso..",
      "..owwwwwwmmmwwwwwso..",
      "..owwwwwwwwwwwwwwso..",
      "...owwwwwwwwwwwwso...",
      "...owwwwwwwwwwwwso...",
      "...owwswwwswwwswso...",
      "...owo.owo.owo.oso...",
      "....o...o...o...o....",
    ],
  },
  {
    paint: CAUGHT_PAINT,
    rows: [
      "..........G..........",
      "........OOOOO........",
      ".......OOOOOOO.......",
      ".......OYOOOYO.......",
      ".......OOOOOOO.......",
      ".......OYOYOYO.......",
      "........ooooo........",
      "oo......VVVVV......oo",
      "owo..VVVVVYVVVVV..owo",
      "owwo....TTTTT....owwo",
      ".owo...TT...TT...owo.",
      ".owo..NN.....NN..owo.",
      ".owo..ooooooooo..owo.",
      ".owwoowwwwwwwwwoowwo.",
      "..owwwwwwwwwwwwwwwo..",
      "..owwkkkwwwwwkkkwso..",
      "..owkkkkkwwwkkkkkso..",
      "..owwkkkwwwwwkkkwso..",
      "..owwwwwwwwwwwwwwso..",
      "..owwwwwwwwwwwwwwso..",
      "..owwmwwwwwwwwwmwso..",
      "..owwwmmmmmmmmmwwso..",
      "..owwwwwwwwwwwwwwso..",
      "...owwwwwwwwwwwwso...",
      "...owwwwwwwwwwwwso...",
      "...owswwwswwwswwso...",
      "...oso.owo.owo.owo...",
      "....o...o...o...o....",
    ],
  },
];

export const HALLOWEEN: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#ffffff", "#e6e2f0", "#f08a1c"],
  tracks: "rgba(75, 58, 120, 0.3)",
  ink: "#2a2440",
  fall: { colors: ["#2a2440", "#3b3f63", "#4b3a78"], count: 14, speed: 30, sway: 24 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [floatA, floatB, mirror(floatA), floatB], pounce, warn },
  caught,
  words: { chaser: "the ghost", hut: "the crypt", caught: "Boo! The ghost got you!" },
};
