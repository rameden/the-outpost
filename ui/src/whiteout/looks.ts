// What Descent looks like: the pictures, kept apart from the rules (slope.ts), as egg/skins.ts is
// for Barnstorm. A look only changes the pictures and the colours of the snow it throws up: a
// tree is the same size to hit whatever it's drawn as, since the hitboxes are slope.ts's KINDS.
//
// Every picture is rows of letters, each letter a colour in its paint and a dot nothing, as the
// decorations' visitors are drawn (visitors/visit.ts), at PIXEL screen px to a letter. Each is
// stood on the bottom of its hitbox and centred across it, so its lowest rows are what you hit:
// a pine's trunk and lowest boughs, the whole of a rock. The rider is drawn facing right (or
// straight down) and mirrored for the left; so is the other skier, by the way they're drifting.
//
// The camp's own look is here; each decoration (utils/seasons.ts) has a file of its own under looks/,
// named for its id, exporting its Look, or null while it isn't drawn yet (it then gets the camp's).
// A look's file imports only types from here, since this file imports it.

import type { Drawing, Paint } from "../visitors/visit.ts";
import type { SeasonId } from "../utils/seasons.ts";
import { ARCADE } from "./looks/arcade.ts";
import { AUTUMN } from "./looks/autumn.ts";
import { HALLOWEEN } from "./looks/halloween.ts";
import { NEWYEAR } from "./looks/newyear.ts";
import { SPRING } from "./looks/spring.ts";
import { WINTER } from "./looks/winter.ts";

export type { Drawing, Paint };
export const PIXEL = 2; // screen px to a letter

// What falls through the haze: `count` flecks of PIXEL or twice that across, in turn through
// `colors`, falling about `speed` px a second and swaying `sway` px either way as they go.
export type Fall = { colors: readonly string[]; count: number; speed: number; sway: number };

export type Look = {
  // The rider by angle, by steps off straight down: down (0), slight (1), steep (2) and across (3),
  // each facing right; the left is the same mirrored.
  rider: { down: Drawing; slight: Drawing; steep: Drawing; across: Drawing };
  tumble: Drawing; // the rider down in a heap, turned round and round while they tumble
  // What's on the slope. A pair of flags is two poles, each its own picture.
  tree: Drawing; rock: Drawing; stump: Drawing; mogul: Drawing;
  flagLeft: Drawing; flagRight: Drawing;
  skier: Drawing; // someone else out on the slope, facing right (mirrored when they drift left)
  spray: readonly string[]; // the snow thrown up by a crash or a bump
  tracks: string; // the lines your skis leave
  ink: string; // the call-outs over the haze ("+50", "100 m"): dark, to read on near-white
  fall: Fall | null; // what falls through the haze while you ski (the decoration's snow, petals…), or nothing
  // The chase (part 2).
  ramp: Drawing; // a kicker: ridden onto from above, it throws you into the air
  hut: Drawing; // somewhere to shelter, its door the middle DOOR px of its bottom rows
  poses: {
    air: Drawing; // in the air with no trick on, skis level
    back: Drawing; // seen from behind: with down and across (and across mirrored), the frames of a spin
    grab: Drawing; // a hand on a ski
    // A flip is the air pose turned round (the canvas turns it), so it has no picture of its own.
  };
  chaser: {
    run: readonly Drawing[]; // its running frames, coming down the slope toward you, played in turn
    pounce: Drawing; // the leap, when it's close
    warn: Drawing; // small, at the top edge before it comes in
  };
  caught: readonly Drawing[]; // the caught scene, looped where the rider was
  words: { chaser: string; hut: string; caught: string }; // the look's own names, for the canvas to say
};

// ---------- The camp's own look ----------
// A skier in the camp's amber, with navy trousers and dark skis.
const RIDER_PAINT: Paint = { H: "#9e5c0c", S: "#f0c49a", G: "#262b38", J: "#e08a2c", P: "#2d3a5a", O: "#6b7280", K: "#1f2433" };

const down: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "...SGGGS...",
    "....SSS....",
    "..JJJJJJJ..",
    ".OJJJJJJJO.",
    ".OJJJJJJJO.",
    ".O.JJJJJ.O.",
    ".O.PPPPP.O.",
    "...PP.PP...",
    "...KK.KK...",
    "...KK.KK...",
    "...KK.KK...",
  ],
};
const slight: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "...SSGGG...",
    "....SSS....",
    "..JJJJJJJ..",
    ".OJJJJJJJO.",
    ".OJJJJJJJ.O",
    "..OJJJJJ..O",
    "...PPPPP...",
    "...PP.PP...",
    "...KK.KK...",
    "....KK.KK..",
    ".....KK.KK.",
  ],
};
const steep: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "....SSGGG..",
    "....SSS....",
    "...JJJJJJ..",
    "..OJJJJJJ..",
    "..OJJJJJJ.O",
    "..O.JJJJ..O",
    "....PPPP...",
    "...PP.PP...",
    "KK..KK.....",
    "..KK..KK...",
    "....KK..KK.",
  ],
};
const across: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "....SSGG...",
    "....SSS....",
    "...JJJJ....",
    "...JJJJJ...",
    "...JJJJ.O..",
    "...JJJJ..O.",
    "...PPPP..O.",
    "...PP.PP.O.",
    "..PP...PPO.",
    "KKKKKKKKKKK",
  ],
};
// Down in a heap: skis crossed behind, arms and legs everywhere.
const tumble: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "K....H....K",
    ".K..HHH..K.",
    "..K.SSS.K..",
    "...KSGSK...",
    "..JJKJKJJ..",
    ".OJJJKJJJO.",
    "O.JJKJKJJ.O",
    "...KPPPK...",
    "..K.P.P.K..",
    ".K.......K.",
    "K.........K",
  ],
};

// A pine: three tiers of boughs on a short trunk.
const tree: Drawing = {
  paint: { D: "#1c4d2f", G: "#2f7a4a", g: "#4a9e62", T: "#6b4423" },
  rows: [
    "......D......",
    ".....DGD.....",
    "....DGgGD....",
    "...DGgGGGD...",
    "....DGGGD....",
    "...DGGgGGD...",
    "..DGgGGGgGD..",
    "...DGGGGGD...",
    "..DGgGGGGGD..",
    ".DGGGGGgGGGD.",
    "DGGgGGGGGgGGD",
    ".DDDDDDDDDDD.",
    ".....DTD.....",
    ".....DTD.....",
  ],
};
const rock: Drawing = {
  paint: { D: "#4a505a", L: "#c3c9d2", M: "#8a929e" },
  rows: [
    "...DDDD...",
    "..DLLLMD..",
    ".DLLLMMMD.",
    "DLLMMMMMMD",
    "DMMMMMMMDD",
    ".DDDDDDDD.",
  ],
};
// A stump, sawn flat: rings on its top.
const stump: Drawing = {
  paint: { D: "#3d2814", R: "#d2ad72", r: "#a37b45", B: "#7a5230" },
  rows: [
    ".DDDDD.",
    "DRrRrRD",
    "DBRRRBD",
    "DBBBBBD",
    "DDDDDDD",
  ],
};
// A mogul: a hump of snow, shaded blue on its lee side so it shows on white.
const mogul: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2" },
  rows: [
    ".....SSSSS.....",
    "...SSWWWWBSS...",
    "..SWWWWWWWBBS..",
    ".SWWWWWWWWBBBS.",
    "SWWWWWWWWBBBBBS",
    ".SSSSSSSSSSSSS.",
  ],
};
// The flags: a red one on the left pole of a pair and a blue one on the right, each flying outward.
const flagLeft: Drawing = {
  paint: { D: "#2a2a2a", R: "#d8342c" },
  rows: [
    "...D...",
    "RRRD...",
    "RRRD...",
    ".RRD...",
    "..RD...",
    "...D...",
    "...D...",
    "...D...",
    "..DDD..",
  ],
};
const flagRight: Drawing = {
  paint: { D: "#2a2a2a", U: "#2c5fd8" },
  rows: flagLeft.rows.map((r) => [...r].reverse().join("").replace(/R/g, "U")),
};
// Someone else out on the slope: the rider's shape side-on, in a green jacket and hat.
const skier: Drawing = { rows: across.rows, paint: { ...RIDER_PAINT, H: "#1f6f50", J: "#3aa57a", P: "#3a3f4a" } };

// ---------- The chase (part 2) ----------

// A kicker: a wedge of packed snow rising toward you, worn with the tracks of those who rode it before,
// its lip dyed blue so you see where it throws you and its face shaded under the lip, so it shows on
// white (as the mogul is) and doesn't read as a mogul.
const ramp: Drawing = {
  paint: { W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", D: "#4f7fc0", F: "#a9bdd6" },
  rows: [
    "....SSSSSSSSSSSSSS....",
    "....SWWWWBWWBWWWWS....",
    "...SWWWWWBWWBWWWWBS...",
    "...SWWWWWBWWBWWWWBS...",
    "..SWWWWWWBWWBWWWWBBS..",
    "..SWWWWWWBWWBWWWWBBS..",
    ".SWWWWWWWBWWBWWWWWBBS.",
    ".SDDDDDDDDDDDDDDDDDDS.",
    "SFFFFFFFFFFFFFFFFFFFFS",
    "SSSSSSSSSSSSSSSSSSSSSS",
  ],
};

// A log cabin, front on: a gable of logs with a round window under a roof heavy with snow, a stone
// chimney with a wisp of smoke, a lit window either side and the door standing open between them,
// dark inside, so the way in is plain. The door is the middle 12 letters (DOOR = 24 px) of its
// bottom rows, its frame just outside them: the gap you ski into is the gap you see.
const hut: Drawing = {
  paint: {
    W: "#ffffff", B: "#c8d6e8", S: "#8fa6c2", // the snow on the roof and banked at the walls
    L: "#8a5a32", l: "#6e4526", E: "#4a2c16", R: "#c79a64", // the logs, their shadows, the ends of them
    C: "#7d838f", c: "#5a606b", s: "#d5dbe4", // the chimney's stones and its smoke
    Y: "#ffd27a", y: "#e8a640", F: "#3a2412", K: "#1b1410", k: "#2e2219", // lamplight, frames, the dark way in
  },
  rows: [
    "...........................ss.......",
    "..........................ss........",
    "...........................s........",
    ".........................ccc........",
    ".................SS......CcC........",
    "...............SWWWWS....cCC........",
    ".............SWWWBBWWWS..CCc........",
    "...........SWWWBEllEBWWWSCcC........",
    ".........SWWWBELLFFLLEBWWWSC........",
    ".......SWWWBElllFYYFlllEBWWWS.......",
    ".....SWWWBELLLLLYFFYLLLLLEBWWWS.....",
    "...SWWWBElllllllFYYFlllllllEBWWWS...",
    "SSWWWBELLLLLLLLLLFFLLLLLLLLLLEBWWWSS",
    "SBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBS",
    ".EEEEEEEEEEFFFFFFFFFFFFFFEEEEEEEEEE.",
    ".EllFFFFFFlFkkkkkkkkkkkkFlFFFFFFllE.",
    ".RLLFYFYYFLFKKKKKKKKKKKKFLFYFYYFLLR.",
    ".EllFyFyyFlFKKKKKKKKKKKKFlFyFyyFllE.",
    ".RLLFFFFFFLFKKKKKKKKKKKKFLFFFFFFLLR.",
    ".ElllllllllFKKKKKKKKKKKKFlllllllllE.",
    ".BBLLLLLLLLFKKKKKKKKKKKKFLLLLLLLLBB.",
    ".BBBBBBBBBlFKKKKKKKKKKKKFlBBBBBBBBB.",
  ],
};

// The rider's poses in the air, in their paint and size, facing right as the rest do.
// Off a ramp with no trick on: skis level, arms out for balance.
const air: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "....SSGG...",
    "....SSS....",
    "SJJJJJJJJJS",
    "O..JJJJJ..O",
    "O..JJJJ...O",
    "...PPPP....",
    "...PP.PP...",
    "..PP...PP..",
    "KKKKKKKKKKK",
  ],
};
// From behind: the back of the hat, the goggles' strap. With down and across (mirrored) it makes a spin.
const back: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "....HHH....",
    "...HHHHH...",
    "...GGGGG...",
    "....HHH....",
    "..JJJJJJJ..",
    ".OJJJJJJJO.",
    ".OJJJJJJJO.",
    ".O.JJJJJ.O.",
    ".O.PPPPP.O.",
    "...PP.PP...",
    "...KK.KK...",
    "...KK.KK...",
    "...KK.KK...",
  ],
};
// A grab: tucked up, the front hand down on the ski.
const grab: Drawing = {
  paint: RIDER_PAINT,
  rows: [
    "...........",
    "...........",
    "....HHH....",
    "...HHHHH...",
    "....SSGG...",
    "...JJSS....",
    "..JJJJJJ...",
    "OOJJJJJJJ..",
    "..PPPPPJJ..",
    "..PP..PPJ..",
    "..PP...PJS.",
    "KKKKKKKKKKK",
  ],
};

// The snow beast: a shaggy, round thing of white and pale-blue fur, outlined in slate so it shows on
// white, with a dark face, amber eyes, a red mouth full of little teeth and two horns that curl out
// and up. It bounds down the slope toward you, so it's drawn face on. Its letters are lower case,
// so the caught scene can paint it and the rider together.
const BEAST_PAINT: Paint = {
  o: "#4f6688", w: "#f6faff", b: "#c9dbef", s: "#9db6d4", // outline, fur, its arms' fur, the shag
  f: "#3b4a68", e: "#ffc43a", m: "#6e1f2e", t: "#ffffff", c: "#262c3a", // face, eyes, mouth, teeth, claws
  n: "#e3d3b4", h: "#8f7a5a", // horns
};
// Mid-bound, one arm flung up and one foot off the snow (mirrored, the other way about).
const bound: Drawing = {
  paint: BEAST_PAINT,
  rows: [
    "hn................nh",
    "hnn..............nnh",
    ".hnn..o.oo.oo.o.nnh.",
    "..hnnowwwwwwwwonnh..",
    "...howwwwwwwwwwoh...",
    "c.cowffffffffffwo...",
    "obbowfeeffffeefwo...",
    "obbowfecffffcefwo...",
    "obowwffmmmmmmffwwo..",
    ".owwwwfmtmmtmfwwwwo.",
    "..owwwwffffffwwwwbo.",
    "..owswwwwwwwwwwswbo.",
    "..owwwswwwwwwswwwbbo",
    "..owwwwwwwwwwwwwwobc",
    "..owwswwwwwwwwswwocc",
    "...owowwowwowwowo...",
    "....owwwo..owwo.....",
    "....occco..owwo.....",
    "...........occco....",
  ],
};
// Landed between bounds: crouched a little, both feet down, arms low.
const landed: Drawing = {
  paint: BEAST_PAINT,
  rows: [
    "....................",
    "hn................nh",
    "hnn..............nnh",
    ".hnn..o.oo.oo.o.nnh.",
    "..hnnowwwwwwwwonnh..",
    "...howwwwwwwwwwoh...",
    "...owffffffffffwo...",
    "...owfeeffffeefwo...",
    "...owfecffffcefwo...",
    "..owwffmmmmmmffwwo..",
    ".owwwwfmtmmtmfwwwwo.",
    "obowwwwffffffwwwwobo",
    "obowswwwwwwwwwwswobo",
    "obowwwswwwwwwswwwobo",
    "ccowwwwwwwwwwwwwwocc",
    "c.owwswwwwwwwwswwo.c",
    "...owowwowwowwowo...",
    "....owwwo..owwwo....",
    "....occco..occco....",
  ],
};
// The leap, when it's close: arms flung wide, mouth wide, hind feet kicked out.
const pounce: Drawing = {
  paint: BEAST_PAINT,
  rows: [
    "..hn................nh..",
    "..hnn..............nnh..",
    "...hnn..o.oo.oo.o.nnh...",
    "....hnnowwwwwwwwonnh....",
    ".....howwwwwwwwwwoh.....",
    ".....owffffffffffwo.....",
    "c....owfeeffffeefwo....c",
    "cc...owfecffffcefwo...cc",
    ".cb.owwfmmmmmmmmfwwo.bc.",
    ".bbbowwfmtmmmmtmfwwobbb.",
    "..bbbwwwfmmmmmmfwwwbbb..",
    "...obwwwwffffffwwwwbo...",
    "....owwswwwwwwwwswwo....",
    "....owwwwwwwwwwwwwwo....",
    ".....owwswwwwwwswwo.....",
    ".....owwowwowwowwwo.....",
    "....owwo........owwo....",
    "...occo..........occo...",
  ],
};
// Before it comes: the top of its head, its horns and two eyes over a drift.
const warn: Drawing = {
  paint: { ...BEAST_PAINT, W: "#ffffff", d: "#c8d6e8", D: "#8fa6c2" },
  rows: [
    "..hn......nh..",
    "...hn....nh...",
    "...offffffo...",
    "..ofeffffefo..",
    ".DDWWWWWWWWDD.",
    "DWWWWWWWWWWddD",
    ".DDDDDDDDDDDD.",
  ],
};
const mirror = (d: Drawing): Drawing => ({ paint: d.paint, rows: d.rows.map((r) => [...r].reverse().join("")) });

// Caught: the beast holds the rider up over its head, the rider flailing, the beast roaring and then
// grinning, turn and turn about.
const CAUGHT_PAINT: Paint = { ...RIDER_PAINT, ...BEAST_PAINT };
const caught: Drawing[] = [
  {
    paint: CAUGHT_PAINT,
    rows: [
      "......O...HHH...O.......",
      ".......S.HHHHH.S........",
      "........JSGGGSJ.........",
      "........JJSSSJJ.........",
      ".....ooocJJJJJ.cooo.....",
      ".....obbcJJJJJ.cbbo.....",
      ".....obbcJJJJJ.cbbo.....",
      "....obbo.PPPPP..obbo....",
      "....obboPP...PP.obbo....",
      "....obbKPP...PPKobbo....",
      "....obbK.......Kobbo....",
      "...obbK.........Kobbo...",
      "..hnbbK.........Kobbnh..",
      "..hnnbo..........obnnh..",
      "...hnno.o.oo.oo.oonnh...",
      "..obhnnowwwwwwwwonnhbo..",
      "..obbhowwwwwwwwwwohbbo..",
      "..obbowffffffffffwobbo..",
      ".obboowfeeffffeefwoobbo.",
      ".obboowfecffffcefwoobbo.",
      ".obbowwffmmmmmmffwwobbo.",
      ".obowwwwfmtmmtmfwwwwobo.",
      "obboowwwwffffffwwwwoobbo",
      "obboowswwwwwwwwwwswoobbo",
      "....owwwswwwwwwswwwo....",
      "....owwwwwwwwwwwwwwo....",
      "....owwswwwwwwwwswwo....",
      ".....owowwowwowwowo.....",
      "......owwwo..owwwo......",
      "......occco..occco......",
    ],
  },
  {
    paint: CAUGHT_PAINT,
    rows: [
      "........................",
      "..........HHH...........",
      ".........HHHHH..........",
      ".........SGGGS..........",
      "......O...SSS...O.......",
      ".....oSJcJJJJJJcSoo.....",
      ".....obbcJJJJJ.cbbo.....",
      ".....obbcJJJJJ.cbbo.....",
      "....obbo.PPPPP..obbo....",
      "....obbo.PP.PP..obbo....",
      "....obbo.PP.PP..obbo....",
      "....obboKK...KK.obbo....",
      "..hnbbo.KK...KK..obbnh..",
      "..hnnbo.KK...KK..obnnh..",
      "...hnno.o.oo.oo.oonnh...",
      "..obhnnowwwwwwwwonnhbo..",
      "..obbhowwwwwwwwwwohbbo..",
      "..obbowffffffffffwobbo..",
      ".obboowfeeffffeefwoobbo.",
      ".obboowfecffffcefwoobbo.",
      ".obbowwffmmmmmmffwwobbo.",
      ".obowwwwftttttfwwwwobbo.",
      "obboowwwwffffffwwwwoobbo",
      "obboowswwwwwwwwwwswoobbo",
      "....owwwswwwwwwswwwo....",
      "....owwwwwwwwwwwwwwo....",
      "....owwswwwwwwwwswwo....",
      ".....owowwowwowwowo.....",
      "......owwwo..owwwo......",
      "......occco..occco......",
    ],
  },
];

export const CAMP: Look = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#ffffff", "#dfe8f3", "#b7c8dc"],
  tracks: "rgba(110, 132, 165, 0.35)",
  ink: "#1f2433",
  fall: null,
  ramp, hut,
  poses: { air, back, grab },
  chaser: { run: [bound, landed, mirror(bound), landed], pounce, warn },
  caught,
  words: { chaser: "the snow beast", hut: "the log cabin", caught: "The snow beast got you!" },
};

// Each decoration's file under looks/, and the looks of those that have one drawn.
export const DRESSED: Record<SeasonId, Look | null> = { spring: SPRING, autumn: AUTUMN, halloween: HALLOWEEN, winter: WINTER, newyear: NEWYEAR, arcade: ARCADE };
export const LOOKS: Partial<Record<SeasonId, Look>> = Object.fromEntries(Object.entries(DRESSED).filter(([, look]) => look));

// The look for the decoration that's on (utils/seasons.ts), or the camp's own when none is or it has none yet.
export const lookFor = (season: SeasonId | null | undefined): Look => (season && LOOKS[season]) || CAMP;

// The rider's picture for an angle (-3 to 3), and whether it's mirrored (facing left).
export function riderFor(look: Look, angle: number): { drawing: Drawing; mirrored: boolean } {
  const { down, slight, steep, across } = look.rider;
  return { drawing: [down, slight, steep, across][Math.min(3, Math.abs(angle))], mirrored: angle < 0 };
}

// A drawing's size on screen, px.
export const sizeOf = (d: Drawing) => ({ w: d.rows[0].length * PIXEL, h: d.rows.length * PIXEL });

// The chaser's picture now: the pounce when it's leaping, else its running frames in turn.
export const CHASER_FPS = 8; // running frames a second
export function chaserFrame(look: Look, seconds: number, pouncing: boolean): Drawing {
  if (pouncing) return look.chaser.pounce;
  const { run } = look.chaser;
  const i = Math.floor(seconds * CHASER_FPS) % run.length;
  return run[(i + run.length) % run.length];
}

// The rider through a spin, progress 0..1 round one turn: down, across, back, across the other way,
// to the nearest quarter. dir 1 turns to the right first (across, then across mirrored), -1 to the left.
export function spinFrame(look: Look, progress: number, dir: number): { drawing: Drawing; mirrored: boolean } {
  const quarter = ((Math.round(progress * 4) % 4) + 4) % 4;
  const { down, across } = look.rider;
  if (quarter === 0) return { drawing: down, mirrored: false };
  if (quarter === 2) return { drawing: look.poses.back, mirrored: false };
  return { drawing: across, mirrored: (quarter === 1) === (dir < 0) };
}
