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
// For now there's one look, the camp's own. Part 4 dresses it for each decoration
// (utils/seasons.ts): a file per decoration under looks/, each a Look, put in LOOKS by its id.

import type { Drawing, Paint } from "../visitors/visit.ts";
import type { SeasonId } from "../utils/seasons.ts";

export type { Drawing };
export const PIXEL = 2; // screen px to a letter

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

export const CAMP: Look = {
  rider: { down, slight, steep, across },
  tumble,
  tree, rock, stump, mogul, flagLeft, flagRight, skier,
  spray: ["#ffffff", "#dfe8f3", "#b7c8dc"],
  tracks: "rgba(110, 132, 165, 0.35)",
  ink: "#1f2433",
};

// A look for each decoration that has one (part 4 fills this in, a file each under looks/).
export const LOOKS: Partial<Record<SeasonId, Look>> = {};

// The look for the decoration that's on (utils/seasons.ts), or the camp's own when none is or it has none yet.
export const lookFor = (season: SeasonId | null | undefined): Look => (season && LOOKS[season]) || CAMP;

// The rider's picture for an angle (-3 to 3), and whether it's mirrored (facing left).
export function riderFor(look: Look, angle: number): { drawing: Drawing; mirrored: boolean } {
  const { down, slight, steep, across } = look.rider;
  return { drawing: [down, slight, steep, across][Math.min(3, Math.abs(angle))], mirrored: angle < 0 };
}

// A drawing's size on screen, px.
export const sizeOf = (d: Drawing) => ({ w: d.rows[0].length * PIXEL, h: d.rows.length * PIXEL });
