// New Year's look for Descent: a party dwarf on a snowboard (New Year's visitor, in its own paint,
// sparkly jacket and all) down a slope of tall clocks about to strike, ice buckets with a bottle in
// and party poppers, past other dwarves out for a ride, through balloon gates, with a party marquee
// for shelter and a giant disco ball, broken off its chain, rolling after you. Confetti falls
// through the haze.
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";
import { DWARF } from "../../visitors/dwarves.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });

// ---------- The rider: a party dwarf on a snowboard ----------
// The dwarves' paint (a pink party hat with a cyan stripe and a gold pom-pom, sunglasses, the ginger
// beard, a purple jacket with a gold button, navy trousers, grey boots), with the jacket's sparkle
// in white and gold, and a dark board with a cyan top edge. The board is seen along its length
// going straight down, and side on going across.
const RIDER: Paint = { ...DWARF.paint, W: "#ffffff", Z: "#35c4c9", X: "#262b45" };

const down: Drawing = {
  paint: RIDER,
  rows: [
    ".....Y.....",
    "....PPP....",
    "...CCCCC...",
    "..PPPPPPP..",
    "..SKKSKKS..",
    "..BBSNSBB..",
    ".JJBBBBBJW.",
    "SJWJBBBJJJS",
    "..JJJYJJW..",
    "..JYJJJJJ..",
    "...TTTTT...",
    "...TT.TT...",
    "...FFFFF...",
    "....ZXZ....",
    "....ZXZ....",
    "....XXX....",
  ],
};
const slight: Drawing = {
  paint: RIDER,
  rows: [
    ".....Y.....",
    "....PPP....",
    "...CCCCC...",
    "..PPPPPPP..",
    "..SSKKSKK..",
    "..BBSSNBB..",
    ".JJBBBBBJW.",
    "SJWJBBBJJJ.",
    "..JJJYJJWS.",
    "..JYJJJJJ..",
    "...TTTTT...",
    "...TT.TT...",
    "...FFFFF...",
    "....ZXZ....",
    ".....ZXZ...",
    "......XXX..",
  ],
};
const steep: Drawing = {
  paint: RIDER,
  rows: [
    "......Y....",
    ".....PPP...",
    "....CCCCC..",
    "...PPPPPPP.",
    "...SSKKSKK.",
    "...BBSSNBB.",
    "..JJBBBBBW.",
    ".SJWBBBJJJ.",
    "...JJYJJWS.",
    "...YJJJJJ..",
    "...TTTTT...",
    "...TT.TT...",
    "...FFFFF...",
    "....ZZXZ...",
    "......ZZXZ.",
    "........XX.",
  ],
};
// Side on, riding across: knees bent, arms out, the board's nose turned up in front.
const across: Drawing = {
  paint: RIDER,
  rows: [
    "....Y......",
    "....PPP....",
    "...CCCC....",
    "...PPPPP...",
    "....SKKK...",
    "...BBSSN...",
    "...BBBBB...",
    "..JJBBBJ...",
    "SJWJJYJJJS.",
    "...JJJJW...",
    "...YJJJJ...",
    "...TT.TT...",
    "..TT...TT..",
    "..FF...FF.Z",
    "ZZZZZZZZZZX",
    ".XXXXXXXXX.",
  ],
};
// Down in a heap: the board across them, the hat knocked crooked, arms and legs everywhere.
const tumble: Drawing = {
  paint: RIDER,
  rows: [
    "Z.....Y....",
    "XZ...PP....",
    ".XZ.CCP..F.",
    "..XZSKKS.F.",
    "..JXZBBTT..",
    ".SJWXZYJJS.",
    "S.JJJXZJJ.S",
    "...TTJXZ...",
    "..TT...XZ..",
    ".FF.....XZ.",
    "F........X.",
  ],
};
// In the air off a ramp with no trick on: the board level, arms out for balance.
const air: Drawing = {
  paint: RIDER,
  rows: [
    ".....Y.....",
    "....PPP....",
    "...CCCCC...",
    "..PPPPPPP..",
    "..SKKSKKS..",
    "..BBSNSBB..",
    "S.JBBBBBJ.S",
    "JJWJBBBJJJJ",
    "..JJJYJJW..",
    "..JYJJJJJ..",
    "...TT.TT...",
    "..FF...FF..",
    "ZZZZZZZZZZZ",
    ".XXXXXXXXX.",
  ],
};
// From behind: the back of the hat, the shades' strap, the back of a ginger head and the jacket's
// sparkle. With down and across (mirrored) it makes a spin.
const back: Drawing = {
  paint: RIDER,
  rows: [
    ".....Y.....",
    "....PPP....",
    "...CCCCC...",
    "..PPPPPPP..",
    "..BKKKKKB..",
    "..BBBBBBB..",
    ".JJBBBBBJJ.",
    "SJJJJJJWJJS",
    "..JWJJJJJ..",
    "..JJJJYJJ..",
    "...TTTTT...",
    "...TT.TT...",
    "...FFFFF...",
    "....ZXZ....",
    "....ZXZ....",
    "....XXX....",
  ],
};
// A grab: tucked up, knees in, the front hand down on the board's edge.
const grab: Drawing = {
  paint: RIDER,
  rows: [
    "...........",
    ".....Y.....",
    "....PPP....",
    "...CCCCC...",
    "..PPPPPPP..",
    "..SSKKSKK..",
    "..BBSSNBB..",
    ".JJBBBBBJ..",
    "JWJJBBJJJW.",
    "..JJJYJJJJ.",
    "..TTTTT.JJ.",
    "..TT..TTJ..",
    "..FF..FFS..",
    "ZZZZZZZZZZZ",
    ".XXXXXXXXX.",
  ],
};

// ---------- What's on the slope ----------

// A tall clock, its hands a moment from midnight: a carved hood, a white face, a long case with the
// gold pendulum showing through its glass, on a plinth.
const tree: Drawing = {
  paint: { D: "#3a2214", M: "#7a4526", L: "#a8673a", W: "#fbf6ea", K: "#1b1410", R: "#d8342c", Y: "#ffd84a", G: "#c9d6e2" },
  rows: [
    "....DDD....",
    "...DLLLD...",
    "..DLMMMLD..",
    ".DDDDDDDDD.",
    ".DMWWKWWMD.",
    ".DWWWKWWWD.",
    ".DWKWKRWKD.",
    ".DWWWWWWWD.",
    ".DMWWKWWMD.",
    ".DDDDDDDDD.",
    "..DMMMMMD..",
    "..DMGGGMD..",
    "..DMGKGMD..",
    "..DMGKGMD..",
    "..DMGYGMD..",
    "..DMYYYMD..",
    "..DMGYGMD..",
    "..DMMMMMD..",
    ".DDLLLLLDD.",
    ".DMMMMMMMD.",
    "DDDDDDDDDDD",
  ],
};
// An ice bucket with a bottle in it: gold foil at the neck, cubes of ice heaped round it in a silver
// pail, and drips running down.
const rock: Drawing = {
  paint: { K: "#1d3a24", G: "#2f6b40", Y: "#ffd84a", y: "#c9a233", D: "#4a505a", S: "#c3c9d2", M: "#8a929e", I: "#e4f3fb", B: "#8fbcd8" },
  rows: [
    "......YY....",
    "......Yy....",
    ".....KGGK...",
    "..B..KGGK.B.",
    ".BIB.KGGKBIB",
    "BIIBIBGGBIIB",
    "DDDDDDDDDDDD",
    "DSSSSSSSSMMD",
    ".DSSMSSSMMD.",
    ".DSSSSSSMMD.",
    ".DSSSSSMMMD.",
    "..DDDDDDDD..",
  ],
};
// Party poppers: two little cones gone off, streamers and confetti bursting out of them.
const stump: Drawing = {
  paint: { D: "#3a2a5a", P: "#e0409a", Y: "#ffd84a", C: "#35c4c9", G: "#3fae5e", V: "#7d48c4" },
  rows: [
    "Y.C...P..",
    ".C..Y..C.",
    "P..GP.Y..",
    ".Y..C..G.",
    "..PY.CY..",
    "..DPYDV..",
    ".DPPYVVD.",
    "DPPYDVYVD",
  ],
};
// A mogul: a hump of snow shaded blue on its lee side, with confetti caught on it.
const mogul: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", P: "#e0409a", Y: "#ffd84a", C: "#35c4c9" },
  rows: [
    ".....SSSSS.....",
    "...SSWWPWBSS...",
    "..SWWYWWWWBBS..",
    ".SWWWWWWCWBBBS.",
    "SWPWWWWWWBBYBBS",
    ".SSSSSSSSSSSSS.",
  ],
};
// The gates: a balloon tied to each pole, pink on the left and gold on the right, ribbons fluttering out.
const flagLeft: Drawing = {
  paint: { D: "#2a2a2a", P: "#e0409a", p: "#b82f7c", W: "#ffd6ec", R: "#7d48c4" },
  rows: [
    ".PPP...",
    "PWPPp..",
    "PPPPp..",
    ".PPp...",
    "..pD...",
    ".R.D...",
    "R..D...",
    ".R.D...",
    "...D...",
    "...D...",
    "..DDD..",
  ],
};
const flagRight: Drawing = {
  paint: { ...flagLeft.paint, P: "#ffd84a", p: "#c9a233", W: "#fff6c8", R: "#35c4c9" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("")),
};
// Another party dwarf out on the slope: the rider side on, in a cyan hat and a gold jacket.
const skier: Drawing = { rows: across.rows, paint: { ...RIDER, P: "#35c4c9", C: "#e0409a", J: "#e0a82c", Y: "#7d48c4", X: "#8a2c5c", Z: "#e0409a" } };

// ---------- The chase ----------

// A stage step to ride up: boards rising toward you, bunting strung along its lip so you see where
// it throws you, and its face shaded under the lip.
const ramp: Drawing = {
  paint: { D: "#3a2214", L: "#c08a52", l: "#a06d3c", M: "#7a4f2a", K: "#1f2433", P: "#e0409a", Y: "#ffd84a", C: "#35c4c9", V: "#7d48c4" },
  rows: [
    "....DDDDDDDDDDDDDD....",
    "....DLLLLlLLLLlLLD....",
    "...DLLLLLlLLLLlLLLD...",
    "...DllllllllllllllD...",
    "..DLLLLLLlLLLLlLLLLD..",
    "..DLLLLLLlLLLLlLLLLD..",
    ".DllllllllllllllllllD.",
    ".KKKKKKKKKKKKKKKKKKKK.",
    ".DPPPYYYCCCVVVPPPYYYD.",
    "DMMPMMYMMCMMVMMPMMYMMD",
    "DMMMMMMMMMMMMMMMMMMMMD",
    "DDDDDDDDDDDDDDDDDDDDDD",
  ],
};

// A party marquee, front on: a striped tent with a gold pennant on its pole, a scalloped valance hung
// with fairy lights, and its flaps tied back from the door, dark inside, so the way in is plain. The
// door is the middle 12 letters (DOOR = 24 px) of its bottom rows, its gold poles just outside them:
// the gap you ski into is the gap you see.
const hut: Drawing = {
  paint: {
    o: "#4a2a5a", R: "#e0409a", W: "#ffffff", A: "#5a5f6b", Y: "#ffd84a", // outline, the stripes, the pole, the gold
    "1": "#35c4c9", "2": "#ffd84a", "3": "#3fae5e", // the fairy lights
    P: "#b82f7c", F: "#c9a233", K: "#1b1410", // the tied-back flaps, the door poles, the dark way in
  },
  rows: [
    ".................AAYYYY.............",
    ".................AAYYY..............",
    ".................AAY................",
    "...............ooRRoo...............",
    ".............oWRWRRWRWo.............",
    "...........oWRRWRRRRWRRWo...........",
    ".........oWWRRWWRRRRWWRRWWo.........",
    ".......oWWRRRWWRRRRRRWWRRRWWo.......",
    ".....oWWWRRRWWWRRRRRRWWWRRRWWWo.....",
    "...oWWWRRRRWWWRRRRRRRRWWWRRRRWWWo...",
    ".oWWWWRRRRWWWWRRRRRRRRWWWWRRRRWWWWo.",
    "oYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYo",
    ".YoYoYoYoYoYoYoYoYYoYoYoYoYoYoYoYoY.",
    ".o1.2.3.1.2.3.1.2..2.1.3.2.1.3.2.1o.",
    ".oWWRRWWPPPFKKKKKKKKKKKKFPPPWWRRWWo.",
    ".oWWRRWWRPPFKKKKKKKKKKKKFPPRWWRRWWo.",
    ".oWWRRWWRRPFKKKKKKKKKKKKFPRRWWRRWWo.",
    ".oWWRRWWRRWFKKKKKKKKKKKKFWRRWWRRWWo.",
    ".oWWRRWWRRWFKKKKKKKKKKKKFWRRWWRRWWo.",
    ".oWWRRWWRRWFKKKKKKKKKKKKFWRRWWRRWWo.",
    ".oWWRRWWRRWFKKKKKKKKKKKKFWRRWWRRWWo.",
    ".oooooooooFFKKKKKKKKKKKKFFooooooooo.",
  ],
};

// The disco ball, broken off its chain and rolling down after you: mirror tiles in silver and slate
// with pink, cyan and gold catching the light, outlined so it shows on white, sparkling as it goes.
// Its frames turn the tiles round as it rolls, and it bounces a little between them. Its letters are
// lower case, so the caught scene can paint it and the rider together.
const BALL: Paint = {
  o: "#3b3f52", g: "#6b7186", w: "#f4f6fb", s: "#b9c0cf", d: "#848ba0", // outline, the grout, the tiles
  p: "#e0409a", c: "#35c4c9", y: "#ffc83a", h: "#c9cdd8", // the coloured light, the glints, its shadow
};
const roll0: Drawing = {
  paint: BALL,
  rows: [
    ".........g..........",
    ".........g..........",
    "..y.....oooo........",
    ".yyy..oowwgwoo......",
    "..y.ooggggggggoo....",
    "....owwgyygssgpo.p.p",
    "...ogwwgyygssgppo.y.",
    "...oggggggggggggop.p",
    "..owgwwgssgssgccgo..",
    "..owgwsgssgssgccgo..",
    "..oggggggggggggggo..",
    "..owgppgssgsdgddgo..",
    "...ogppgssgddgddo...",
    "...oggggggggggggo...",
    "....occgddgddgdo....",
    "....oocgddgddgoo....",
    "......ooggggoo......",
    "........oooo........",
    "....................",
    "....hhhhhhhhhhhh....",
  ],
};
const roll1: Drawing = {
  paint: BALL,
  rows: [
    ".........g..........",
    "........oooo....p.p.",
    "......oowgwwoo...y..",
    "....ooggggggggoop.p.",
    "..y.owgyygwsgppo....",
    ".yyywwgyygssgppgo...",
    "..yoggggggggggggo...",
    "..ogwwgwsgssgccgdo..",
    "..ogwwgssgssgccgdo..",
    "..oggggggggggggggo..",
    "..ogppgssgssgddgdo..",
    "...oppgssgsdgddgo...",
    "...oggggggggggggo...",
    "....ocgsdgddgddo....",
    "....oogddgddgdoo....",
    "......ooggggoo......",
    "........oooo........",
    "....................",
    "....................",
    "......hhhhhhhh......",
  ],
};
const roll2: Drawing = {
  paint: BALL,
  rows: [
    ".........g..........",
    ".........g..........",
    "..y.....oooo........",
    ".yyy..oogwwgoo......",
    "..y.ooggggggggoo....",
    "....ogyygwwgppgo.p.p",
    "...owgyygwsgppgso.y.",
    "...oggggggggggggop.p",
    "..owwgwwgssgccgsdo..",
    "..owwgssgssgccgddo..",
    "..oggggggggggggggo..",
    "..oppgssgssgddgddo..",
    "...opgssgssgddgdo...",
    "...oggggggggggggo...",
    "....ogssgddgddgo....",
    "....oosdgddgddoo....",
    "......ooggggoo......",
    "........oooo........",
    "....................",
    "....hhhhhhhhhhhh....",
  ],
};
// The pounce, when it's close: a great bounce, high off the snow, throwing sparkles every way.
const pounce: Drawing = {
  paint: BALL,
  rows: [
    ".........oooo.........",
    ".......oowgwwoo.......",
    ".....ooggggggggoo.....",
    "y....owgyygwsgppo....y",
    ".y..owwgyygssgppgo..y.",
    "..y.oggggggggggggo.y..",
    "...ogwwgwsgssgccgdo...",
    "...ogwwgssgssgccgdo...",
    "...oggggggggggggggo...",
    "...ogppgssgssgddgdo...",
    "....oppgssgsdgddgo....",
    "....oggggggggggggo.p.p",
    "..y..ocgsdgddgddo...y.",
    ".yyy.oogddgddgdoo..p.p",
    "..y....ooggggoo.......",
    ".........oooo.........",
    "......................",
    ".......g......g.......",
    ".........g..g.........",
    "..........gg..........",
    "......................",
    "......................",
    "......................",
    ".........hhhh.........",
  ],
};
// Before it comes: the top of the ball over a drift, catching the light.
const warn: Drawing = {
  paint: { ...BALL, W: "#ffffff", H: "#8fa6c2" },
  rows: [
    ".y....oooo......",
    "....oowwgwoo....",
    "..ooggggggggoo..",
    "..owwgyygssgpo..",
    ".oHHHgyygssHHHo.",
    "HWWWWHHHHHHWWWWH",
    "HHHHHHHHHHHHHHHH",
  ],
};

// Caught: the ball has rolled right over the dwarf and stopped on top of it, flat on its board
// underneath, only its head, its boots and a waving hand showing and its party hat knocked off, the ball
// sparkling smugly and rocking a little, turn and turn about.
const CAUGHT: Paint = { ...RIDER, ...BALL };
const caught: Drawing[] = [
  {
    paint: CAUGHT,
    rows: [
      "..y.......................",
      ".yyy.......oooo.......p.p.",
      "..y......oowwgwoo......y..",
      ".......ooggggggggoo...p.p.",
      ".......owwgyygssgpo.......",
      "......ogwwgyygssgppo......",
      "......oggggggggggggo......",
      ".....owgwwgssgssgccgo.....",
      ".....owgwsgssgssgccgo.....",
      ".....oggggggggggggggo.....",
      "..Y..owgppgssgsdgddgo.....",
      ".PPP..ogppgssgddgddo......",
      "CCCP..oggggggggggggo......",
      "..S....occgddgddgdo.......",
      "..JS...oocgddgddgoo..FF...",
      "...JJ....ooggggoo....FF...",
      ".BKKSJJWJJJooooJJTTTTT....",
      "BBBB.ZZZZZZZZZZZZZZZZZZZZX",
      ".BB...XXXXXXXXXXXXXXXXXX..",
      ".....hhhhhhhhhhhhhhhh.....",
    ],
  },
  {
    paint: CAUGHT,
    rows: [
      "p.p.......................",
      ".y.........oooo........y..",
      "p.p......oogwwgoo.....yyy.",
      ".......ooggggggggoo....y..",
      ".......ogyygwwgppgo.......",
      "......owgyygwsgppgso......",
      "......oggggggggggggo......",
      ".....owwgwwgssgccgsdo.....",
      ".....owwgssgssgccgddo.....",
      ".....oggggggggggggggo.....",
      ".Y...oppgssgssgddgddo.....",
      ".PP...opgssgssgddgdo......",
      "CCPP..oggggggggggggo......",
      "...S...ogssgddgddgo.......",
      "...JS..oosdgddgddoo...FF..",
      "...JJ....ooggggoo....FF...",
      ".BKKSJJWJJJooooJJTTTTT....",
      "BBBB.ZZZZZZZZZZZZZZZZZZZZX",
      ".BB...XXXXXXXXXXXXXXXXXX..",
      ".....hhhhhhhhhhhhhhhh.....",
    ],
  },
];

export const NEWYEAR: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#ffffff", "#e0409a", "#ffd84a", "#35c4c9"],
  tracks: "rgba(110, 90, 160, 0.3)",
  ink: "#2a1f3d",
  fall: { colors: ["#e0409a", "#ffd84a", "#35c4c9", "#7d48c4", "#3fae5e"], count: 80, speed: 46, sway: 18 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [roll0, roll1, roll2, roll1], pounce, warn },
  caught,
  words: { chaser: "the disco ball", hut: "the party marquee", caught: "The disco ball rolled right over you!" },
};
