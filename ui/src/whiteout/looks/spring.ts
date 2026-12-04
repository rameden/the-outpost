// Spring's look for Descent: a bunny (the spring visitors' own, in their paint) sliding down a grassy
// hill on a tea tray, past flower beds, wheelbarrows and puddles, with ducklings out on trays of their
// own, a plank kicker propped on flowerpots, a burrow to dive into, and an angry goose on your tail.
// Petals fall through the haze.
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";
import { BUNNIES } from "../../visitors/bunnies.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });
const visitor = (name: string): Paint => BUNNIES.looks.find((l) => l.name === name)?.paint ?? {};

// ---------- The rider: a bunny on a tea tray ----------
// The bunnies' paint (cream fur, pink in the ears and the nose, green dungarees with a yellow
// button), outlined in a warm brown so the pale fur shows on the haze, sat on a silver tray.
const BUNNY: Paint = { ...visitor("bunny"), D: "#8a735f", T: "#d3d9e0", S: "#6b7480" };

// Straight down, the tray flat under it, paws on the rim.
const down: Drawing = {
  paint: BUNNY,
  rows: [
    "..DD...DD..",
    ".DWD...DWD.",
    ".DPD...DPD.",
    ".DPD...DPD.",
    "..DWDDDWD..",
    ".DWWWWWWWD.",
    ".DWKWWWKWD.",
    ".DWWWPWWWD.",
    "..DDWWWDD..",
    ".DGGGGGGGD.",
    "DWDGGYGGDWD",
    ".DDGGGGGDD.",
    "..DWWDWWD..",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};
// A little off straight: the face turned, the tray tipped.
const slight: Drawing = {
  paint: BUNNY,
  rows: [
    "...DD...DD.",
    "..DWD..DWD.",
    "..DPD..DPD.",
    "..DPD.DPD..",
    "..DWDDDWD..",
    ".DWWWWWWWD.",
    ".DWWKWWWKD.",
    ".DWWWWWPWD.",
    "..DDWWWDD..",
    ".DGGGGGGGD.",
    "DWDGGYGGDWD",
    ".DDGGGGGDD.",
    "..DWWDWWD..",
    "STTTTTTSS..",
    ".SSSSTTTTTS",
    "......SSSS.",
  ],
};
// Steeper: the ears blown back, the tray well round.
const steep: Drawing = {
  paint: BUNNY,
  rows: [
    "...DD..DD..",
    "..DWD.DWD..",
    "..DPDDPD...",
    "...DPDPD...",
    "...DWDWDD..",
    "..DWWWWWWD.",
    "..DWWKWWKD.",
    "..DWWWWWPD.",
    "...DDWWWD..",
    "..DGGGGGGD.",
    ".DWDGYGGDWD",
    "..DDGGGGDD.",
    "...DWWDWWD.",
    "STT........",
    ".SSTTT.....",
    "...SSTTT...",
    ".....SSTTTS",
  ],
};
// Side on: the ears streaming out behind, the tray's front lip turned up.
const across: Drawing = {
  paint: BUNNY,
  rows: [
    "DD.........",
    "DWDD.......",
    "DPPWDD.....",
    ".DDPWWD....",
    "...DWWWDD..",
    "..DWWWWKWD.",
    "..DWWWWWWPD",
    "...DWWWWWD.",
    "..DGGGGGD..",
    ".DWGGYGGWD.",
    "..DGGGGGGD.",
    "..DWWDDWWDS",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};
// Down in a heap: the tray flung up behind, ears and paws everywhere.
const tumble: Drawing = {
  paint: BUNNY,
  rows: [
    "S.......DD.",
    "TS.....DWD.",
    "TTS...DPD..",
    ".TTS.DWD...",
    "..TS.DWWDD.",
    "..DDDWKWWD.",
    ".DWWDWWWPD.",
    "DWGGGGWWD..",
    ".DGGYGGDD..",
    "DWDGGGGDWD.",
    ".D.DWWD..D.",
    "...DD.DD...",
  ],
};
// In the air with no trick on: paws out for balance, the tray level under it.
const air: Drawing = {
  paint: BUNNY,
  rows: [
    "..DD...DD..",
    ".DWD...DWD.",
    ".DPD...DPD.",
    ".DPD...DPD.",
    "..DWDDDWD..",
    ".DWWWWWWWD.",
    ".DWKWWWKWD.",
    ".DWWWPWWWD.",
    "DDDDWWWDDDD",
    "WDGGGGGGGDW",
    ".DDGGYGGDD.",
    "..DGGGGGD..",
    "..DWWDWWD..",
    "...........",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};
// From behind: the backs of the ears, a round white tail, the dungarees' straps.
const back: Drawing = {
  paint: { ...BUNNY, F: "#ffffff" },
  rows: [
    "..DD...DD..",
    ".DWD...DWD.",
    ".DWD...DWD.",
    ".DWD...DWD.",
    "..DWDDDWD..",
    ".DWWWWWWWD.",
    ".DWWWWWWWD.",
    ".DWWWWWWWD.",
    "..DDWWWDD..",
    ".DGWGGGWGD.",
    "DWDGGGGGDWD",
    ".DDGDFDGDD.",
    "..DWWDWWD..",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};
// A grab: crouched low, one paw down on the tray's rim.
const grab: Drawing = {
  paint: BUNNY,
  rows: [
    "...........",
    "..DD...DD..",
    ".DWD...DWD.",
    ".DPD...DPD.",
    "..DWDDDWD..",
    ".DWWWWWWWD.",
    ".DWKWWWKWD.",
    ".DWWWPWWWD.",
    "..DDWWWDD..",
    ".DGGGGGGGDD",
    "..DGGYGGGDW",
    "..DWWDWWD.W",
    "...........",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};

// Another out for a slide: a duckling (the spring visitors' own) on a tray of its own, side on, beak
// first, outlined in a darker gold so it shows on the haze.
const skier: Drawing = {
  paint: { ...visitor("duckling"), D: "#a87a12", T: "#d3d9e0", S: "#6b7480" },
  rows: [
    ".....G.....",
    "....DYD....",
    "...DYYYD...",
    "...DYKYYD..",
    "...DYYYOOO.",
    "....DYYOD..",
    "..DDYYYYD..",
    ".DYYyYYYYD.",
    ".DYyyyyYYD.",
    "..DDDDDDD..",
    "...OO.OO..S",
    "STTTTTTTTTS",
    ".SSSSSSSSS.",
  ],
};

// ---------- On the slope ----------
// A raised flower bed (for a tree): a sunflower up the middle, tulips and a lupin either side, in a
// box of planks.
const tree: Drawing = {
  paint: {
    Y: "#f0b429", N: "#7a4a1c", G: "#3f8a3a", R: "#e0405a", P: "#ff8ac0", U: "#8a6ad8",
    B: "#5a3a1c", b: "#9a6a3a", E: "#3a2a1a",
  },
  rows: [
    "......Y......",
    ".....YNY.....",
    "....YNNNY....",
    ".....YNY.....",
    "..R...G...P..",
    ".RRR..G..PPP.",
    ".RRR..G..PPP.",
    "..G..GG...G..",
    "U.GG..G..GG..",
    "UU.G..GG.G..U",
    ".G.G.G.G.G.UU",
    "EEEEEEEEEEEGE",
    "BbbbbbbbbbbbB",
    "BBBBBBBBBBBBB",
    "BbbbbbbbbbbbB",
    "BBBBBBBBBBBBB",
  ],
};
// A wheelbarrow (for a rock): red, heaped with soil and seedlings, its wheel in front.
const rock: Drawing = {
  paint: { K: "#3a1e18", R: "#d0403a", N: "#6b4423", Q: "#4f9a4a", q: "#8fd07a", S: "#9aa3ad" },
  rows: [
    "....q.QQ.q....",
    "..NNNNNNNNNN..",
    "KKRRRRRRRRRRRK",
    "..KRRRRRRRRRK.",
    "...KRRRRRRRK..",
    "....K.KKKK.KK.",
    "....K....KSSSK",
    "...KK....KSKSK",
    "..........KKK.",
  ],
};
// A puddle (for a stump), a raindrop just landing in it.
const stump: Drawing = {
  paint: { M: "#3f6fa8", L: "#9ccbee", W: "#ffffff" },
  rows: [
    ".....M......",
    "....M.M.....",
    "..MMMMMMMM..",
    ".MLLWLLLLLM.",
    "MLLLLLLWLLLM",
    ".MLLLLLLLLM.",
    "..MMMMMMMM..",
  ],
};
// A grassy hummock with a daisy and a buttercup on top.
const mogul: Drawing = {
  paint: { G: "#3f8a3a", g: "#7ec46a", q: "#5aa84e", W: "#ffffff", Y: "#f0b429", D: "#8a735f" },
  rows: [
    "......W..Y.....",
    ".....GGGGGG....",
    "...GGgggggqGG..",
    "..GggggggggqqG.",
    ".GgggggggggqqqG",
    "GgggggggggqqqqG",
    ".GGGGGGGGGGGGG.",
  ],
};
// The gates: garden canes with bunting, pink on the left and yellow on the right.
const flagLeft: Drawing = {
  paint: { N: "#a8844a", P: "#ff8ac0", G: "#3f8a3a" },
  rows: [
    "...N...",
    "PPPN...",
    "PPPN...",
    ".PPN...",
    "..PN...",
    "...N...",
    "...N...",
    "...N...",
    "...N...",
    "..GGG..",
  ],
};
const flagRight: Drawing = {
  paint: { ...flagLeft.paint, Y: "#f0b429" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("").replace(/P/g, "Y")),
};

// ---------- The chase ----------
// A garden kicker: an old plank propped on two flowerpots, grass at its foot.
const ramp: Drawing = {
  paint: { K: "#4a2e18", b: "#b8844a", B: "#8a5e30", O: "#d07040", o: "#a8502a", G: "#3f8a3a" },
  rows: [
    "....KKKKKKKKKKKKKK....",
    "....KbbBbbbBbbbBbK....",
    "...KbbbBbbbBbbbBbbK...",
    "...KbbbBbbbBbbbBbbK...",
    "..KbbbbBbbbBbbbBbbbK..",
    "..KbbbbBbbbBbbbBbbbK..",
    ".KbbbbbBbbbBbbbBbbbbK.",
    ".KKKKKKKKKKKKKKKKKKKK.",
    ".KooooK........KooooK.",
    "..KOOK..........KOOK..",
    "GGKOOKGGGGGGGGGGKOOKGG",
  ],
};

// The burrow, front on: a grassy mound with flowers on it and a stovepipe smoking through the turf,
// a round lit window either side, a carrot planted by the way in, and the hole itself ringed with
// stones and dark inside. The door is the middle 12 letters (DOOR = 24 px) of its bottom rows, the
// stones just outside them: the gap you ski into is the gap you see.
const hut: Drawing = {
  paint: {
    G: "#2f6a2a", q: "#8fd07a", g: "#6ab45a", Q: "#3f8a3a", B: "#6b4423", // the turf, its edge and the dirt
    H: "#5b6472", h: "#3a414c", s: "#c9ced6", // the stovepipe and its smoke
    R: "#e0405a", P: "#ff8ac0", U: "#8a6ad8", Y: "#f0b429", O: "#f08a1c", // flowers, a carrot
    N: "#7a6a58", k: "#3a2a1c", K: "#1e140c", // the stones round the hole, the dark way in
    L: "#ffd27a", l: "#e8a640", // the lit windows
  },
  rows: [
    "..........................ss........",
    "...........................s........",
    "..........................s.........",
    ".............GGGGGGGGGG..HH.........",
    "...........GGGqqqqqgggGGGHH.........",
    "...........GqqqqqUqqggggGHh.........",
    ".........GqqqqRqqQqqqgggggG.........",
    ".......GqqqqqRYRqqqqqgggggggG.......",
    ".....GqqqqqqqqQqqqqqqqgggggPgG......",
    "....GqqqqqqqqqNNNNNNNNggggPYPggG....",
    "...GqqqqqqqqNNkkkkkkkkNNgggQggggG...",
    "..GqqNNqqqqNKKKKKKKKKKKKNggggNNggG..",
    ".GqqNLLNqqqNKKKKKKKKKKKKNgggNLLNggG.",
    "GqqqNlLNQqqNKKKKKKKKKKKKNgggNlLNgggG",
    "GqqqqNNqOqqNKKKKKKKKKKKKNggggNNggggG",
    "GQqQqqqqOqqNKKKKKKKKKKKKNgggggggQgQG",
    "GBBBBBBBBBBNKKKKKKKKKKKKNBBBBBBBBBBG",
  ],
};

// The goose: white, outlined in slate, an orange beak open in a hiss with a red tongue, eyes narrowed
// under cross brows, wings out, waddling down the hill at you, face on. Its letters are lower case,
// so the caught scene can paint it and the bunny together.
const GOOSE: Paint = {
  d: "#3c4654", w: "#f6f7f9", s: "#c9ced6", // outline, feathers, their shade
  k: "#14181f", o: "#f08a1c", r: "#c8283a", // eyes and brows, beak and feet, tongue
};
// Wings up, the left foot forward (mirrored, the other).
const waddle: Drawing = {
  paint: GOOSE,
  rows: [
    "dd....dddddd....",
    "dwd..dwwwwwwd...",
    "dwd..dkwwwwkd...",
    "dwwd.dwkwwkwd...",
    "dwwd.dwkwwkwd...",
    ".dwwdoooooooood.",
    ".dwwdorrrrrrod..",
    "..dwddooooood...",
    "..dwwd.dwwd.....",
    "...dwwddwwd.....",
    "....dwwwwwwd..dd",
    "....dwwwwwwwddwd",
    "...dwwwwwwwwwwwd",
    "..dsswwwwwwwwwd.",
    "...dwwwwwwwssd..",
    "....dddddddd....",
    ".....o....o.....",
    "....ooo...o.....",
    "..........oo....",
  ],
};
// Wings down, both feet planted.
const planted: Drawing = {
  paint: GOOSE,
  rows: [
    "......dddddd....",
    ".....dwwwwwwd...",
    ".....dkwwwwkd...",
    ".....dwkwwkwd...",
    ".....dwkwwkwd...",
    "....doooooooood.",
    "....dorrrrrrod..",
    ".....dooooood...",
    ".......dwwd.....",
    ".......dwwd.....",
    "....ddwwwwwwdd..",
    "...dwwwwwwwwwwd.",
    "..dwwwwwwwwwwwwd",
    ".dsswwwwwwwwwssd",
    "dssdwwwwwwwwdssd",
    "ddd.dddddddd.ddd",
    ".....o....o.....",
    "....ooo..ooo....",
    "................",
  ],
};
// The pounce: wings spread wide, neck out, beak wide open, feet kicked forward.
const pounce: Drawing = {
  paint: GOOSE,
  rows: [
    "..........dddddd..........",
    ".........dwwwwwwd.........",
    ".........dkwwwwkd.........",
    ".........dwkwwkwd.........",
    ".........dwkwwkwd.........",
    "........dooooooood........",
    "........dorrrrrrod........",
    "........dorrrrrrod........",
    ".........doooooood........",
    "..........dwwwwd..........",
    "dd........dwwwwd........dd",
    "dwdd.....dwwwwwwd.....ddwd",
    "dswwdddddwwwwwwwwdddddwwsd",
    ".dsswwwwwwwwwwwwwwwwwwssd.",
    "..dssswwwwwwwwwwwwwwsssd..",
    "...ddddswwwwwwwwwwsdddd...",
    "........dwwwwwwwwd........",
    ".........dddddddd.........",
    ".......ooo......ooo.......",
    "......ooo........ooo......",
  ],
};
// Before it comes: its head and cross eyes over a tuft of grass.
const warn: Drawing = {
  paint: { ...GOOSE, G: "#3f8a3a", g: "#7ec46a" },
  rows: [
    "....dddddd....",
    "...dkwwwwkd...",
    "...dwkwwkwd...",
    "...doooooood..",
    ".G.G.gG.G.g.G.",
    "GgGgGgGgGgGgGG",
    ".GGGGGGGGGGGG.",
  ],
};

// Caught: the goose stands over the bunny, honking with its wings up, then flapping them down; the
// bunny cowers under its tray, then peeks out.
const CAUGHT: Paint = { ...BUNNY, ...GOOSE };
const caught: Drawing[] = [
  {
    paint: CAUGHT,
    rows: [
      "dd....dddddd....dd.........",
      "dwd..dwwwwwwd..dwd.........",
      "dwd..dkwwwwkd..dwd.........",
      "dwwd.dwkwwkwd.dwwd.........",
      "dwwd.dwkwwkwd.dwwd.........",
      ".dwwdoooooooodwwd..........",
      ".dwwdorrrrrrodwwd..........",
      "..dwddoooooodwdd...........",
      "...dwd.dwwd.dwd............",
      "....ddddwwdddd.............",
      "....dwwwwwwwwd.............",
      "...dwwwwwwwwwwd............",
      "..dsswwwwwwwwssd....S......",
      "...dwwwwwwwwwwd....STTS....",
      "....dddddddddd....STTTTS...",
      ".....o.....o.....STTTTTTS..",
      "....ooo...ooo....SDGGGGDS..",
      "................DWDGYGDWD..",
      "................SSSSSSSSSS.",
    ],
  },
  {
    paint: CAUGHT,
    rows: [
      "......dddddd...............",
      ".....dwwwwwwd..............",
      ".....dkwwwwkd..............",
      ".....dwkwwkwd..............",
      ".....dwkwwkwd..............",
      "....doooooooood............",
      "....dorrrrrrod.............",
      ".....dooooood..............",
      ".......dwwd........DD..DD..",
      "....ddddwwdddd.....DPD.DPD.",
      "...dwwwwwwwwwwd....DWDDWD..",
      "..dwwwwwwwwwwwwd..DWWWWWWD.",
      ".dsswwwwwwwwwwssd.DKWWWKWD.",
      "dssdwwwwwwwwwwdssdSTTTTTTS.",
      "ddd.dddddddddd.ddSTTTTTTTTS",
      ".....o.....o.....STTTTTTTTS",
      "....ooo...ooo....SDGGGGGGDS",
      "................DWDGGYGGDWD",
      "................SSSSSSSSSSS",
    ],
  },
];

export const SPRING: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#7ec46a", "#b9e6a3", "#ffb6d0", "#fff1b8"],
  tracks: "rgba(79, 154, 74, 0.3)",
  ink: "#24401f",
  fall: { colors: ["#ffb6d0", "#e88aae", "#f4a3b8", "#f0c84a"], count: 45, speed: 30, sway: 24 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [waddle, planted, mirror(waddle), planted], pounce, warn },
  caught,
  words: { chaser: "the goose", hut: "the burrow", caught: "Honk! The goose got you!" },
};
