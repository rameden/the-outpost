// Retro Arcade's look for Descent: the arcade's little boxy robot (visitors/sprites.ts) on a board,
// down a slope of stacked neon blocks, riveted blocks and tokens on stands, past the tiny knight out
// for a ride, through pixel gates and over stepped pixel ramps, with a glowing save point to shelter
// in and the Glitch on your tail: a block of static that eats the screen, torn and flickering. Pixels
// drift down through the haze. Everything is outlined in ink, since neon on near-white fades.
// (All of it drawn for this: nobody's game, nobody's blocks or coins.)
//
// Only pictures and words: every hitbox is slope.ts's, whatever's drawn. (What a look must hold, and
// the sizes it can't change, are in ../looks.ts and its test.) Only types come from ../looks.ts,
// since it imports this file.

import type { Drawing, Look, Paint } from "../looks.ts";

const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });

// The arcade's neon (egg/skins/arcade.ts and visitors/sprites.ts) and its ink.
const CYAN = "#2ef2ff", PINK = "#ff3df0", GREEN = "#39ff8a", YELLOW = "#fff23a", VIOLET = "#8f6bff", ORANGE = "#ff9a1f";
const INK = "#14181f";

// ---------- The rider: the arcade's robot on a board ----------
// The bot's own paint (a bulb on its antenna, a cyan head with green eyes and a speaker for a mouth,
// a magenta chest with its lights), in an ink outline, on an orange board.
const BOT: Paint = {
  K: INK, Y: YELLOW, C: CYAN, E: GREEN, M: "#12a9c4", P: PINK, G: GREEN, X: ORANGE, x: "#c46a00",
};
// Its head, looking down the slope, a little to the right, or right across.
const HEAD = [
  ".....Y.....",
  ".....K.....",
  "...KKKKK...",
  "..KCCCCCK..",
  "..KCECECK..",
  "..KCCMCCK..",
  "...KKKKK...",
];
const HEAD_RIGHT = [
  "......Y....",
  "......K....",
  "...KKKKK...",
  "..KCCCCCK..",
  "..KCCECEK..",
  "..KCCCMCK..",
  "...KKKKK...",
];
// Its chest, arms out a little for balance.
const CHEST = [
  ".KKPPPPPKK.",
  "KCKPYGYPKCK",
  "KCKPPPPPKCK",
  ".K.KKKKK.K.",
];
const bot = (head: readonly string[], body: readonly string[], feet: readonly string[]): Drawing => ({ paint: BOT, rows: [...head, ...body, ...feet] });

// Straight down, the board nose on; then turning across, the board longer and tilted till it's side on.
const down = bot(HEAD, CHEST, [
  "...KCKCK...",
  "..KXXXXXK..",
  "..KxxxxxK..",
  "...KKKKK...",
]);
const slight = bot(HEAD_RIGHT, CHEST, [
  "...KCKCK...",
  "..KXXXXXXK.",
  "..KxxxxxxXK",
  "...KKKKKKK.",
]);
const steep = bot(HEAD_RIGHT, CHEST, [
  "...KCKCK...",
  ".KXXXXXXXK.",
  "..KKxxxxxXK",
  "....KKKKKK.",
]);
const across = bot(HEAD_RIGHT, [
  "...KPPPK...",
  "..KPPYGPK..",
  "..KPPPPPKCK",
  "...KKKKK.K.",
], [
  "...KCKCK...",
  "KXXXXXXXXXK",
  "KxxxxxxxxxK",
  ".KKKKKKKKK.",
]);
// Down in a heap: the board crossed behind, the head knocked sideways, the bulb flung off.
const tumble: Drawing = {
  paint: BOT,
  rows: [
    "Y........KK",
    ".K.....KXXK",
    "..KKKKKXXK.",
    ".KCCCCKXK..",
    ".KCECEXK...",
    ".KCCMXKCK..",
    "..KKXPPKCK.",
    ".KXKPYGPK..",
    "KXK.KPPPK..",
    "KK..KCKCK..",
    "....KK.KK..",
  ],
};
// In the air off a ramp: arms flung out, the board level under it.
const air = bot(HEAD, [
  "KKKPPPPPKKK",
  "CCKPYGYPKCC",
  "KK.PPPPP.KK",
  "...KKKKK...",
], [
  "...KCKCK...",
  "KXXXXXXXXXK",
  "KxxxxxxxxxK",
  ".KKKKKKKKK.",
]);
// From behind: the back of its head with a vent, a back panel where its lights were.
const back = bot([
  ".....Y.....",
  ".....K.....",
  "...KKKKK...",
  "..KCCCCCK..",
  "..KCKKKCK..",
  "..KCCCCCK..",
  "...KKKKK...",
], [
  ".KKPPPPPKK.",
  "KCKPKKKPKCK",
  "KCKPPPPPKCK",
  ".K.KKKKK.K.",
], [
  "...KCKCK...",
  "..KXXXXXK..",
  "..KxxxxxK..",
  "...KKKKK...",
]);
// A grab: tucked up, the front hand down on the board's nose.
const grab: Drawing = {
  paint: BOT,
  rows: [
    "......Y....",
    "......K....",
    "...KKKKK...",
    "..KCCCCCK..",
    "..KCCECEK..",
    "..KCCCMCK..",
    "...KKKKK...",
    ".KKPPPPPK..",
    "KCKPYGYPKK.",
    ".K.KPPPPKCK",
    "...KCKCK.CK",
    "KXXXXXXXXCK",
    "KxxxxxxxxxK",
    ".KKKKKKKKK.",
  ],
};

// Another rider out on the slope: the arcade's tiny knight (visitors/sprites.ts), side on, on a green board.
const skier: Drawing = {
  paint: { K: INK, H: PINK, S: "#cfe6ff", Y: YELLOW, B: "#3b8bff", X: GREEN, x: "#1fb860" },
  rows: [
    ".....H.....",
    "....KHK....",
    "...KKKKK...",
    "..KSSSSSK..",
    "..KSSKKKK..",
    "..KSSSSSK..",
    "...KKKKK...",
    "..KYBBBYK..",
    "..KSBHBSK..",
    "...KBBBK...",
    "...KSKSK...",
    "KXXXXXXXXXK",
    "KxxxxxxxxxK",
    ".KKKKKKKKK.",
  ],
};

// ---------- On the slope ----------
// The tree: neon blocks stacked into a tree's shape, one on two on three, on a violet one for a trunk.
const tree: Drawing = {
  paint: { K: INK, W: "#ffffff", E: GREEN, e: "#1fb860", C: CYAN, c: "#12a9c4", U: VIOLET, u: "#5a3fd6" },
  rows: [
    "....KKKKK....",
    "....KWEEK....",
    "....KEEeK....",
    "....KEeeK....",
    "..KKKKKKKKK..",
    "..KWEEKWCCK..",
    "..KEEeKCCcK..",
    "..KEeeKCccK..",
    "KKKKKKKKKKKKK",
    "KWCCKWEEKWEEK",
    "KCCcKEEeKEEeK",
    "KCccKEeeKEeeK",
    "KKKKKKKKKKKKK",
    "....KWUUK....",
    "....KUUuK....",
    "....KUuuK....",
    "....KKKKK....",
  ],
};
// The rock: one big magenta block, riveted at its corners.
const rock: Drawing = {
  paint: { K: INK, W: "#ffb3f8", H: PINK, h: "#b3249f", Y: YELLOW },
  rows: [
    "KKKKKKKKKK",
    "KWWWWWWWHK",
    "KWYHHHHYhK",
    "KWHHHHHHhK",
    "KWHHHHHHhK",
    "KWYHHHHYhK",
    "KHhhhhhhhK",
    "KKKKKKKKKK",
  ],
};
// The stump: a token on a stand, cyan with a pink diamond struck in it.
const stump: Drawing = {
  paint: { K: INK, W: "#ffffff", C: CYAN, c: "#12a9c4", H: PINK, U: VIOLET, u: "#5a3fd6" },
  rows: [
    "...KKK...",
    "..KCCCK..",
    ".KCWCCcK.",
    ".KCCHCcK.",
    ".KCHHHcK.",
    ".KCCHCcK.",
    "..KCccK..",
    "...KKK...",
    "....K....",
    "..KKUKK..",
    ".KUUUUuK.",
    ".KKKKKKK.",
  ],
};
// A mogul: a hump of snow in steps, shaded cyan on its lee side.
const mogul: Drawing = {
  paint: { K: "#4a4f86", W: "#ffffff", C: "#bff6ff", c: "#7fdff0" },
  rows: [
    "......KKK......",
    "....KKWWWKK....",
    "...KWWWWWCCK...",
    "..KWWWWWWWCCK..",
    ".KWWWWWWWWCcCK.",
    "KWWWWWWWWWCccCK",
    "KKKKKKKKKKKKKKK",
  ],
};
// The gates: ink poles with a lit bulb on top, a pink pennant on the left and a cyan one on the right.
const flagLeft: Drawing = {
  paint: { K: INK, Y: YELLOW, H: PINK, h: "#b3249f", C: CYAN, c: "#12a9c4" },
  rows: [
    "...Y...",
    "KKKK...",
    "KHHK...",
    "KHhK...",
    ".KhK...",
    "..KK...",
    "...K...",
    "...K...",
    "...K...",
    "..KKK..",
  ],
};
const flagRight: Drawing = {
  paint: flagLeft.paint,
  rows: mirror(flagLeft).rows.map((r) => r.replace(/H/g, "C").replace(/h/g, "c")),
};

// ---------- The chase ----------
// A kicker built in steps of light cyan blocks, chevrons pointing up its face and a yellow lip.
const ramp: Drawing = {
  paint: { K: INK, Y: YELLOW, W: "#ffffff", C: "#bff6ff", c: "#7fdff0", H: PINK },
  rows: [
    "......KKKKKKKKKK......",
    "......KYYYYYYYYK......",
    "....KKKCCCCCCCCKKK....",
    "....KWWCCCHHCCCWWK....",
    "..KKKCCCCHCCHCCCCKKK..",
    "..KWWCCCHCCCCHCCCWWK..",
    "KKKCCCCHCCHHCCHCCCCKKK",
    "KWWCCCCCCHCCHCCCCCCWWK",
    "KccccccccccccccccccccK",
    "KKKKKKKKKKKKKKKKKKKKKK",
  ],
};

// The save point: a booth of violet blocks under a stepped pink roof, a screen glowing either side,
// a yellow light along the eaves, and over it all a glowing crystal turning in a haze of sparks. Its
// door stands open between two cyan posts, dark inside: the middle 12 letters (DOOR = 24 px) of its
// bottom rows, the posts just outside them, so the gap you ski into is the gap you see. Drawn as its
// left half and that half mirrored.
const SAVE_HALF = [
  ".............Y...K",
  "................KY",
  ".............g.KYW",
  "..............KYYY",
  "..........g....Kyy",
  "................Ky",
  ".................K",
  "............KKKKKK",
  ".........KKKHHHHHH",
  "......KKKHHHHHHHHH",
  "...KKKHHHHHHHHHHHH",
  "KKKKKKKKKKKKKKKKKK",
  "KYYYYYYYYYYYYYYYYY",
  "KUUUUUUUUUUCCCCCCC",
  "KUKKKKKKKUUCDDDDDD",
  "KUKCWCCCKUUCDDDDDD",
  "KUKCCCCCKUUCDDDDDD",
  "KUKCCCcCKUUCDDDDDD",
  "KUKKKKKKKUUCDDDDDD",
  "KUUUUUUUUUUCDDDDDD",
  "KuuuuuuuuuuCDDDDDD",
  "KKKKKKKKKKKCDDDDDD",
];
const hut: Drawing = {
  paint: {
    K: INK, Y: YELLOW, y: "#d6bf00", W: "#ffffff", g: "#ffe066", // ink, the crystal and its sparks
    H: PINK, U: VIOLET, u: "#5a3fd6", C: CYAN, c: "#12a9c4", D: "#1a1d2e", // roof, walls, screens and posts, the way in
  },
  rows: SAVE_HALF.map((h) => h + [...h].reverse().join("")),
};

// The Glitch: a block of static, torn and flickering, with two pink eyes and a jagged mouth, coming
// down the slope at you face on. Its letters are lower case, so the caught scene can paint it and
// the bot together. Each frame is the same block in fresh static, torn across in different rows, a
// slice slipped sideways with its colours split cyan and pink at the ends.
const GLITCH: Paint = {
  k: INK, w: "#f4f6fa", s: "#b9c0cc", g: "#7d8594", a: "#3a3f4a", // the outline and its static
  h: PINK, c: CYAN, e: GREEN, // its eyes, and the colours split off a tear
};
// The static's grain: the same every load, so the frames don't change from one run to the next.
function grain(x: number, y: number, seed: number): number {
  let n = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed + 7, 2147483629);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
const fuzz = (x: number, y: number, seed: number) => {
  const v = grain(x, y, seed);
  return v < 0.3 ? "w" : v < 0.62 ? "s" : v < 0.88 ? "g" : "a";
};
type Tear = { row: number; shift: number };
// A grid of letters, w wide and h tall, all nothing.
const blank = (w: number, h: number): string[][] => Array.from({ length: h }, () => Array<string>(w).fill("."));
// Static over the cells from left to right on rows top to bottom, its edges ragged and outlined.
function fill(grid: string[][], left: number, right: number, top: number, bottom: number, seed: number, rag = 1): void {
  for (let y = top; y <= bottom; y++) {
    const l = left + (grain(0, y, seed + 11) < 0.35 ? rag : 0), r = right - (grain(1, y, seed + 13) < 0.35 ? rag : 0);
    for (let x = l; x <= r; x++) {
      const edge = x === l || x === r || y === top || y === bottom;
      grid[y][x] = edge && grain(x, y, seed + 5) < 0.85 ? "k" : fuzz(x, y, seed);
    }
  }
}
// Two eyes (a pink 2 by 2 in an ink frame) centred at row y, gap apart.
function eyes(grid: string[][], cx: number, y: number, gap: number): void {
  for (const ex of [cx - gap - 4, cx + gap]) {
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) grid[y + dy][ex + dx] = dy % 3 === 0 || dx % 3 === 0 ? "k" : "h";
  }
}
// A jagged mouth: an ink zigzag with green teeth, wide from cx - half to cx + half, open rows deep.
function mouth(grid: string[][], cx: number, y: number, half: number, open: number): void {
  for (let x = cx - half; x < cx + half; x++) {
    for (let dy = 0; dy < open; dy++) grid[y + dy][x] = "k";
    grid[y + ((x - cx + half) % 2)][x] = "e";
  }
}
// Tear rows: slide each sideways, the leading end turned cyan and the trailing end pink.
function tear(grid: string[][], tears: readonly Tear[]): void {
  for (const { row, shift } of tears) {
    const src = grid[row], w = src.length;
    const out = Array.from({ length: w }, (_, x) => src[x - shift] ?? ".");
    const lit = out.map((ch, x) => (ch !== "." ? x : -1)).filter((x) => x >= 0);
    if (lit.length) {
      const lead = shift > 0 ? lit[lit.length - 1] : lit[0], trail = shift > 0 ? lit[0] : lit[lit.length - 1];
      out[lead] = "c";
      out[trail] = "h";
    }
    grid[row] = out;
  }
}
const done = (grid: string[][], paint: Paint = GLITCH): Drawing => ({ paint, rows: grid.map((r) => r.join("")) });

// A running frame: the block in its static for this seed, torn across where it's told.
function glitch(seed: number, tears: readonly Tear[], open = 2): Drawing {
  const W = 20, H = 18, grid = blank(W, H);
  fill(grid, 2, W - 3, 1, H - 1, seed);
  eyes(grid, W / 2, 4, 1);
  mouth(grid, W / 2, 11, 5, open);
  tear(grid, tears);
  return done(grid);
}
// The lunge, when it's close: bigger, its edges flung wide, its mouth gaping, half its rows torn.
function lungeFrame(): Drawing {
  const W = 26, H = 20, grid = blank(W, H);
  fill(grid, 2, W - 3, 1, H - 1, 41, 2);
  eyes(grid, W / 2, 3, 2);
  mouth(grid, W / 2, 9, 7, 5);
  tear(grid, [{ row: 2, shift: 2 }, { row: 8, shift: -2 }, { row: 15, shift: 2 }, { row: 17, shift: -1 }]);
  return done(grid);
}
const run = [
  glitch(1, [{ row: 3, shift: 1 }, { row: 14, shift: -2 }]),
  glitch(2, [{ row: 7, shift: -2 }, { row: 16, shift: 1 }], 3),
  glitch(3, [{ row: 2, shift: -1 }, { row: 10, shift: 2 }]),
];
const pounce = lungeFrame();
// Before it comes: a band of static at the top of the screen, two pink eyes in it.
const warn: Drawing = (() => {
  const grid = blank(16, 7);
  fill(grid, 1, 14, 0, 6, 9);
  eyes(grid, 8, 1, 1);
  tear(grid, [{ row: 5, shift: 1 }]);
  return done(grid);
})();

// Caught: the static rises up over the bot, tearing it as it goes, till only the bulb on its antenna
// shows over the top; then it starts again from its feet.
const CAUGHT_PAINT: Paint = { ...BOT, ...GLITCH };
function swallowed(top: number, seed: number, tears: readonly Tear[]): Drawing {
  const W = 23, H = 20, grid = blank(W, H), x0 = 6, y0 = H - down.rows.length;
  down.rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== ".") grid[y0 + y][x0 + x] = ch; }));
  fill(grid, 1, W - 2, top, H - 1, seed, 1);
  if (H - top >= 8) eyes(grid, Math.floor(W / 2) + 1, top + 2, 2);
  tear(grid, tears);
  return done(grid, CAUGHT_PAINT);
}
const caught = [
  swallowed(15, 21, [{ row: 9, shift: 1 }, { row: 16, shift: -1 }]),
  swallowed(10, 22, [{ row: 7, shift: -2 }, { row: 12, shift: 1 }]),
  swallowed(7, 23, [{ row: 9, shift: 2 }, { row: 15, shift: -1 }]),
];

export const ARCADE: Look | null = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: [CYAN, PINK, YELLOW, GREEN, "#ffffff"],
  tracks: "rgba(143, 107, 255, 0.32)",
  ink: INK,
  fall: { colors: [CYAN, PINK, YELLOW, GREEN, VIOLET], count: 60, speed: 30, sway: 6 },
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run, pounce, warn },
  caught,
  words: { chaser: "the Glitch", hut: "the save point", caught: "The Glitch ate you!" },
};
