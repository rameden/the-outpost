// Winter's look for Descent: an elf on skis (the winter scene's skier, in the elves' own paint) down
// a slope of snowy pines hung with baubles, snowmen and piles of presents, past other elves out for
// a ski, through candy-cane gates, with the elves' workshop for shelter and Barnstorm's yeti
// (egg/skins/winter.ts) on your tail. Snow falls through the haze.
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";
import { ELF } from "../../visitors/elves.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });

// ---------- The rider: an elf on skis ----------
// The elves' paint (a green hat with a white bobble and a red brim, a red tunic with a white collar,
// a belt with a gold buckle, green stockings, brown boots), with red skis and grey poles; the bobble
// a shade greyer than theirs, so it shows on the haze.
const ELF_PAINT: Paint = { ...ELF.paint, W: "#d5dde8", X: "#d8382e", O: "#5b6472" };

const down: Drawing = {
  paint: ELF_PAINT,
  rows: [
    ".....W.....",
    ".....G.....",
    "....GGG....",
    "...GGGGG...",
    "..RRRRRRR..",
    "..ESKSKSE..",
    "...PSNSP...",
    ".OTTCCCTTO.",
    ".OTTTTTTTO.",
    ".O.BBYBB.O.",
    ".O.LLLLL.O.",
    "...LL.LL...",
    "...FF.FF...",
    "...XX.XX...",
    "...XX.XX...",
  ],
};
const slight: Drawing = {
  paint: ELF_PAINT,
  rows: [
    ".....W.....",
    ".....G.....",
    "....GGG....",
    "...GGGGG...",
    "..RRRRRRR..",
    "..ESSKSKE..",
    "...PSSNP...",
    ".OTTCCCTTO.",
    ".OTTTTTTT.O",
    "..OBBYBB..O",
    "...LLLLL...",
    "...LL.LL...",
    "...FF.FF...",
    "....XX.XX..",
    ".....XX.XX.",
  ],
};
const steep: Drawing = {
  paint: ELF_PAINT,
  rows: [
    "......W....",
    "......G....",
    ".....GGG...",
    "....GGGGG..",
    "...RRRRRRR.",
    "...ESSKSKE.",
    "....PSSNP..",
    "..OTTCCCT..",
    "..OTTTTTT.O",
    "..O.BBYB..O",
    "....LLLL...",
    "...LL.LL...",
    "...FF.FF...",
    "XX..XX.....",
    "..XX..XX...",
    "....XX..XX.",
  ],
};
// Side on, the hat flopping out behind and the ski tips turned up in front.
const across: Drawing = {
  paint: ELF_PAINT,
  rows: [
    "...W.......",
    "...GG......",
    "....GGG....",
    "....GGGG...",
    "...RRRRRR..",
    "...ESSKS...",
    "....SSSN...",
    "...TCCCT...",
    "...TTTT.O..",
    "...TTTTT.O.",
    "...BBYB..O.",
    "...LLLL..O.",
    "...LL.LL.O.",
    "..FF...FFOX",
    "XXXXXXXXXX.",
  ],
};
// Down in a heap: skis crossed behind, the hat squashed down, arms and poles everywhere.
const tumble: Drawing = {
  paint: ELF_PAINT,
  rows: [
    "X....W....X",
    ".X..GGG..X.",
    "..X.RRR.X..",
    "...XSKSX...",
    "..TTXCXTT..",
    ".OTTTXTTTO.",
    "O.TTXTXTT.O",
    "...XLLLX...",
    "..X.L.L.X..",
    ".X.F...F.X.",
    "X.........X",
  ],
};
// In the air off a ramp with no trick on: skis level, arms out for balance.
const air: Drawing = {
  paint: ELF_PAINT,
  rows: [
    ".....W.....",
    ".....G.....",
    "....GGG....",
    "...GGGGG...",
    "..RRRRRRR..",
    "..ESKSKSE..",
    "...PSNSP...",
    "STTTCCCTTTS",
    "O..TTTTT..O",
    "O..BBYBB..O",
    "...LLLL....",
    "...LL.LL...",
    "..FF...FF..",
    "XXXXXXXXXXX",
  ],
};
// From behind: the hat, the back of a brown head, the belt with no buckle.
const back: Drawing = {
  paint: ELF_PAINT,
  rows: [
    ".....W.....",
    ".....G.....",
    "....GGG....",
    "...GGGGG...",
    "..RRRRRRR..",
    "..EFFFFFE..",
    "...FFFFF...",
    ".OTTCCCTTO.",
    ".OTTTTTTTO.",
    ".O.BBBBB.O.",
    ".O.LLLLL.O.",
    "...LL.LL...",
    "...FF.FF...",
    "...XX.XX...",
    "...XX.XX...",
  ],
};
// A grab: tucked up, the front hand down on the ski.
const grab: Drawing = {
  paint: ELF_PAINT,
  rows: [
    "...........",
    ".....W.....",
    ".....G.....",
    "....GGG....",
    "...GGGGG...",
    "..RRRRRRR..",
    "...ESKSKE..",
    "....PSNP...",
    "..TTCCC....",
    "OOTTTTTTT..",
    "..LLLLLTT..",
    "..LL..LLT..",
    "..FF...FTS.",
    "XXXXXXXXXXX",
  ],
};
// Another elf out for a ski: side on, in the winter scene's second skier's blue tunic and green skis.
const skier: Drawing = { rows: across.rows, paint: { ...ELF_PAINT, T: "#3b6ea8", X: "#2f8f4a" } };

// ---------- On the slope ----------
// A snowy pine with a star on top, baubles in its boughs and snow along each tier.
const tree: Drawing = {
  paint: { Y: "#f0b429", D: "#12301c", G: "#2f7a4a", W: "#ffffff", R: "#d8382e", T: "#6b4423" },
  rows: [
    "......Y......",
    ".....YYY.....",
    "......D......",
    ".....DWD.....",
    "....DWWGD....",
    "...DGGRGGD...",
    "....DWWWD....",
    "...DWWGGGD...",
    "..DGGGGYGGD..",
    "...DWWWWWD...",
    "..DWWGGGGWD..",
    ".DGRGGGGGGYD.",
    "DGGGGGGGRGGGD",
    ".DDDDDDDDDDD.",
    ".....DTD.....",
    ".....DTD.....",
  ],
};
// A snowman in a black hat and a red scarf, carrot nose to the side, outlined in steel blue so he
// shows on white. (He stands for a rock: his lowest rows are what you hit.)
const rock: Drawing = {
  paint: { K: "#14181f", D: "#5b7a99", W: "#ffffff", O: "#f08a1c", R: "#d8382e" },
  rows: [
    "....KKK....",
    "....KKK....",
    "...KKKKK...",
    "...DWWWD...",
    "..DWKWKWD..",
    "..DWWOOOO..",
    "...DWWWD...",
    "..RRRRRRR..",
    ".DWWRWWWWD.",
    "DWWWRWKWWWD",
    "DWWWWWWWWWD",
    "DWWWWWKWWWD",
    ".DWWWWWWWD.",
    "..DDDDDDD..",
  ],
};
// A pile of presents (for a stump): a red box and a blue one, a green one on top, ribboned and bowed.
const stump: Drawing = {
  paint: { D: "#16324d", R: "#d8382e", U: "#3b6ea8", G: "#2f8f4a", Y: "#ffd84a", W: "#ffffff" },
  rows: [
    "....Y.Y....",
    ".....Y.....",
    "...DDYDD...",
    "...DGYGD...",
    "...DYYYD...",
    "...DGYGD...",
    "DDDDDDDDDDD",
    "DRRYRDUUWUD",
    "DYYYYDWWWWD",
    "DRRYRDUUWUD",
    "DRRYRDUUWUD",
    "DDDDDDDDDDD",
  ],
};
// A mogul with a sprig of holly stuck in its top.
const mogul: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", G: "#2f8f4a", R: "#d8382e" },
  rows: [
    "......GRG......",
    ".....SSSSS.....",
    "...SSWWWWBSS...",
    "..SWWWWWWWBBS..",
    ".SWWWWWWWWBBBS.",
    "SWWWWWWWWBBBBBS",
    ".SSSSSSSSSSSSS.",
  ],
};
// The gates: candy canes, crooks turned in, a green flag on the left pole and a gold one on the right.
const flagLeft: Drawing = {
  paint: { R: "#d8382e", p: "#f2c4bf", G: "#2f8f4a", S: "#8fa6c2" },
  rows: [
    "...RRp.",
    "...p..R",
    "GGGR...",
    "GGGp...",
    ".GGR...",
    "..Gp...",
    "...R...",
    "...p...",
    "...R...",
    "..SSS..",
  ],
};
const flagRight: Drawing = {
  paint: { ...flagLeft.paint, Y: "#f0b429" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("").replace(/G/g, "Y")),
};

// ---------- The chase ----------
// A kicker of packed snow, its lip striped like a candy cane so you see where it throws you.
const ramp: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", c: "#d8382e", p: "#f2c4bf", F: "#a9bdd6" },
  rows: [
    "....SSSSSSSSSSSSSS....",
    "....SWWWWBWWBWWWWS....",
    "...SWWWWWBWWBWWWWBS...",
    "...SWWWWWBWWBWWWWBS...",
    "..SWWWWWWBWWBWWWWBBS..",
    "..SWWWWWWBWWBWWWWBBS..",
    ".SWWWWWWWBWWBWWWWWBBS.",
    ".SccppccppccppccppccS.",
    "SFFFFFFFFFFFFFFFFFFFFS",
    "SSSSSSSSSSSSSSSSSSSSSS",
  ],
};

// The elves' workshop, front on: red boards under a roof heavy with snow, a wreath round a lit round
// window in the gable, a brick chimney with smoke, a string of coloured lights along the eaves, a lit
// window with green shutters either side, and the double doors standing open between candy-striped
// posts, dark inside. The door is the middle 12 letters (DOOR = 24 px) of its bottom rows, the
// posts just outside them: the gap you ski into is the gap you see.
const hut: Drawing = {
  paint: {
    W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", // the snow on the roof and banked at the walls
    R: "#b8322a", r: "#962820", E: "#4a1612", // the boards, their shadows, the trim
    H: "#8a4a3a", h: "#6b3528", s: "#d5dbe4", // the chimney's bricks and its smoke
    G: "#2f8f4a", Y: "#ffd84a", y: "#fff1b8", // the wreath and shutters, its bow, the light in the round window
    F: "#f3f5f8", L: "#ffd27a", l: "#e8a640", // window frames and lamplight
    c: "#d8382e", p: "#f6dcd8", K: "#1b1410", k: "#2e2219", // the door posts, the dark way in
    a: "#ff4a3d", g: "#3ddc6a", o: "#ffd84a", u: "#4aa8ff", // the lights
  },
  rows: [
    "...........................ss.......",
    "..........................ss........",
    "...........................s........",
    ".........................hhh........",
    ".................SS......HhH........",
    "...............SWWWWS....hHH........",
    ".............SWWWBBWWWS..HHh........",
    "...........SWWWBERREBWWWSHhH........",
    ".........SWWWBERRGGRREBWWWSH........",
    ".......SWWWBERRRGyyGRRREBWWWS.......",
    ".....SWWWBERRRRRGyyGRRRRREBWWWS.....",
    "...SWWWBErrrrrrrGYYGrrrrrrrEBWWWS...",
    "SSWWWBERRRRRRRRRRRRRRRRRRRRRREBWWWSS",
    "SBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBS",
    ".EaEgEoEuEaEgEoEuEaEgEoEuEaEgEoEuEE.",
    ".ErGFFFFFFGckkkkkkkkkkkkcGFFFFFFGrE.",
    ".ERGFLFLLFGpKKKKKKKKKKKKpGFLLFLFGRE.",
    ".ErGFlFllFGcKKKKKKKKKKKKcGFllFlFGrE.",
    ".ERGFFFFFFGpKKKKKKKKKKKKpGFFFFFFGRE.",
    ".ErrrrrrrrrcKKKKKKKKKKKKcrrrrrrrrrE.",
    ".BBRRRRRRRRpKKKKKKKKKKKKpRRRRRRRRBB.",
    ".BBBBBBBBBrcKKKKKKKKKKKKcrBBBBBBBBB.",
  ],
};

// The yeti: Barnstorm's (egg/skins/winter.ts), white fur outlined in navy, ice-blue eyes and a lot of
// teeth, bounding down the slope at you, face on. Its letters are lower case, so the caught scene
// can paint it and the elf together.
const YETI: Paint = {
  d: "#16324d", w: "#f3f8fc", s: "#c4d9ec", // outline, fur, the shag
  i: "#3fb4e8", j: "#9fd8ee", m: "#1c2f55", t: "#ffffff", // eyes, lips, mouth, teeth
};
// Mid-bound, one arm flung up and a foot off the snow (mirrored, the other way about).
const bound: Drawing = {
  paint: YETI,
  rows: [
    "d.dd.................",
    "dwwd.................",
    "dwwd.ddddddddddd.....",
    "dwwddwwwwwwwwwwwd....",
    "dwsdwwwwwwwwwwwwwd...",
    "dwwwwwdddwwwdddwwd...",
    "dwwwwwdidwwwdidwwd...",
    "...dwwwwwwwwwwwwwdwww",
    "...dwwwjjjjjjjwwwdwww",
    "...dwwjmtmtmtmjwwdwwd",
    "...dwwjmmmmmmmjwwdwwd",
    "...dwwjmtmtmtmjwwdwwd",
    "...dwwwjjjjjjjwwwdwsd",
    "...dwwwwwwwwwwwwwdwwd",
    "...dswwwwwwwwwwwsd.dd",
    "...dwswwwwwwwwwswd...",
    "....dwwwwwwwwwwwd....",
    ".....dwwwd.dwwwd.....",
    ".....dwwwd.ddddd.....",
    ".....ddddd...........",
  ],
};
// Landed between bounds: both feet down, arms low.
const landed: Drawing = {
  paint: YETI,
  rows: [
    ".....ddddddddddd.....",
    "....dwwwwwwwwwwwd....",
    "...dwwwwwwwwwwwwwd...",
    "...dwwdddwwwdddwwd...",
    "...dwwdidwwwdidwwd...",
    "dwwwwwwwwwwwwwwwwwwwd",
    "dwwwwwwjjjjjjjwwwwwwd",
    "dwwdwwjmtmtmtmjwwdwwd",
    "dwwdwwjmmmmmmmjwwdwwd",
    "dwwdwwjmtmtmtmjwwdwwd",
    "dwsdwwwjjjjjjjwwwdswd",
    "dwwdwwwwwwwwwwwwwdwwd",
    "d.ddswwwwwwwwwwwsdd.d",
    "...dwswwwwwwwwwswd...",
    "....dwwwwwwwwwwwd....",
    ".....dwwwd.dwwwd.....",
    ".....dwwwd.dwwwd.....",
    ".....ddddd.ddddd.....",
  ],
};
// The pounce, when it's close: arms flung wide, mouth wide, feet kicked out.
const pounce: Drawing = {
  paint: YETI,
  rows: [
    ".......ddddddddddd.......",
    "......dwwwwwwwwwwwd......",
    ".....dwwwwwwwwwwwwwd.....",
    ".....dwwdddwwwdddwwd.....",
    "d.d..dwwdidwwwdidwwd..d.d",
    "ddddddwwwwwwwwwwwwwdddddd",
    "dwwwwwwwjjjjjjjjjwwwwwwwd",
    "dwwswdwjmtmtmtmtmjwdwswwd",
    "ddddddwjmmmmmmmmmjwdddddd",
    ".....dwjmmmmmmmmmjwd.....",
    ".....dwjmtmtmtmtmjwd.....",
    ".....dwwjjjjjjjjjwwd.....",
    ".....dwwwwwwwwwwwwwd.....",
    ".....dswwwwwwwwwwwsd.....",
    ".....dwswwwwwwwwwswd.....",
    "......dwwwwwwwwwwwd......",
    ".....dwwwd.....dwwwd.....",
    "....dwwwd.......dwwwd....",
    "....dddd.........dddd....",
  ],
};
// Before it comes: the top of its head and two eyes over a drift.
const warn: Drawing = {
  paint: { ...YETI, W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2" },
  rows: [
    "....ddddddd....",
    "...dwwwwwwwd...",
    "..dwdddwdddwd..",
    "..dwdidwdidwd..",
    ".SSWWWWWWWWWSS.",
    "SWWWWWWWWWWWBBS",
    ".SSSSSSSSSSSSS.",
  ],
};

// Caught: the yeti holds the elf up over its head, roaring with the elf's arms out, then grinning
// with the elf's skis kicking, turn and turn about.
const CAUGHT_PAINT: Paint = { ...ELF_PAINT, ...YETI };
const caught: Drawing[] = [
  {
    paint: CAUGHT_PAINT,
    rows: [
      "..........W..........",
      "..........G..........",
      ".........GGG.........",
      "........GGGGG........",
      ".......RRRRRRR.......",
      ".......ESKSKSE.......",
      "d.dd....PSNSP....dd.d",
      "dwwdSTTTTCCCTTTTSdwwd",
      "dwwd....TTTTT....dwwd",
      "dwwd....BBYBB....dwwd",
      "dwwd....LLLLL....dwwd",
      "dwwd....LL.LL....dwwd",
      "dwwd....FF.FF....dwwd",
      "dwwd...XX...XX...dwwd",
      "dwwd.dXXdddddXXd.dwwd",
      "dwwddwwwwwwwwwwwddwwd",
      "dwwdwwwwwwwwwwwwwdwwd",
      "dwwdwwdddwwwdddwwdwwd",
      "dwsdwwdidwwwdidwwdswd",
      "dwwwwwwwwwwwwwwwwwwwd",
      "dwwwwwjjjjjjjjjwwwwwd",
      "...dwjmtmtmtmtmjwd...",
      "...dwjmmmmmmmmmjwd...",
      "...dwjmmmmmmmmmjwd...",
      "...dwjmtmtmtmtmjwd...",
      "...dwwwwwwwwwwwwwd...",
      "...dswwwwwwwwwwwsd...",
      "...dwswwwwwwwwwswd...",
      "....dwwwwwwwwwwwd....",
      ".....dwwwd.dwwwd.....",
      ".....dwwwd.dwwwd.....",
      ".....ddddd.ddddd.....",
    ],
  },
  {
    paint: CAUGHT_PAINT,
    rows: [
      "..........W..........",
      "..........G..........",
      ".........GGG.........",
      "........GGGGG........",
      ".......RRRRRRR.......",
      ".......ESKSKSE.......",
      "d.dd....PSNSP....dd.d",
      "dwwdSTTTTCCCTTTTSdwwd",
      "dwwd....TTTTT....dwwd",
      "dwwd....BBYBB....dwwd",
      "dwwd....LLLLL....dwwd",
      "dwwd...LL...LL...dwwd",
      "dwwd..FF.....FF..dwwd",
      "dwwd.XX.......XX.dwwd",
      "dwwdXX.........XXdwwd",
      "dwwd.ddddddddddd.dwwd",
      "dwwddwwwwwwwwwwwddwwd",
      "dwwdwwwwwwwwwwwwwdwwd",
      "dwwdwwdddwwwdddwwdwwd",
      "dwsdwwdidwwwdidwwdswd",
      "dwwwwwwwwwwwwwwwwwwwd",
      "dwwwwwwwwwwwwwwwwwwwd",
      "...dwwjjjjjjjjjwwd...",
      "...dwwjtttttttjwwd...",
      "...dwwwjjjjjjjwwwd...",
      "...dwwwwwwwwwwwwwd...",
      "...dwwwwwwwwwwwwwd...",
      "...dswwwwwwwwwwwsd...",
      "...dwswwwwwwwwwswd...",
      "....dwwwwwwwwwwwd....",
      ".....dwwwd.dwwwd.....",
      ".....dwwwd.dwwwd.....",
      ".....ddddd.ddddd.....",
    ],
  },
];

export const WINTER: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#ffffff", "#d6e9f5", "#9fd8ee"],
  tracks: "rgba(63, 120, 168, 0.32)",
  ink: "#16324d",
  fall: { colors: ["#a9c8e6", "#c4daee", "#8fb4d8", "#ffffff"], count: 70, speed: 42, sway: 14 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [bound, landed, mirror(bound), landed], pounce, warn },
  caught,
  words: { chaser: "the yeti", hut: "the elves' workshop", caught: "The yeti got you!" },
};
