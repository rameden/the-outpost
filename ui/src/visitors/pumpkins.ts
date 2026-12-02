// Halloween's pumpkins: a row of small ones along the bottom of the window, carved one by one as
// expeditions finish between 10/24 and 10/31, so by the 31st the row shows the week's work. Only
// for looks (Pumpkins.tsx puts them on the page). How many are carved comes from the camp's own
// quest log (the state's finishedLately: when each expedition of the last fortnight that went well
// finished), so it's the same after a reload and in every tab.
//
// The drawings are in the spooks' pixel style (spooks.ts): rows of letters, a letter a colour, a dot nothing.

import { seasonById } from "../utils/seasons.ts";
import type { Paint } from "./visit.ts";

export const PUMPKINS = 12; // the row's length, and so the most that can be carved

// This year's Halloween, as times on this machine's clock: from the start of its first day to the
// end of its last (10/24 to 10/31, from seasons.ts).
export function halloweenWindow(now: Date): { from: number; to: number } {
  const s = seasonById("halloween")!;
  const [fm, fd] = s.from!.split("-").map(Number), [tm, td] = s.to!.split("-").map(Number);
  return { from: new Date(now.getFullYear(), fm - 1, fd).getTime(), to: new Date(now.getFullYear(), tm - 1, td + 1).getTime() };
}

// How many of the row are carved: one for each expedition that finished well within this year's
// Halloween and not after now, up to the row's length. Outside Halloween (the decoration chosen
// in another month), that's none: the row stands plain.
export function carvedCount(finished: readonly string[] | undefined, now: Date, most = PUMPKINS): number {
  const { from, to } = halloweenWindow(now);
  if (now.getTime() < from || now.getTime() >= to) return 0;
  const until = now.getTime() + 1;
  let n = 0;
  for (const t of finished ?? []) {
    const at = Date.parse(t);
    if (at >= from && at < until) n++;
  }
  return Math.min(n, most);
}

// The row, left to right: the first `carved` have faces (each its own), the rest are plain.
export function pumpkinRow(carved: number, most = PUMPKINS): { carved: boolean; face: number | null }[] {
  return Array.from({ length: most }, (_, i) => (i < carved ? { carved: true, face: i % FACES.length } : { carved: false, face: null }));
}

// ---------- The drawings ----------

// A plain pumpkin, nine wide and eight high: a stalk, and a darker rib down the middle.
const BODY = [
  "....G....",
  "..OOdOO..",
  ".OOOdOOO.",
  "OOOOdOOOO",
  "OOOOdOOOO",
  "OOOOdOOOO",
  ".OOOdOOO.",
  "..ooooo..",
];
export const PUMPKIN_PAINT: Paint = { G: "#4c8a3c", O: "#f08a1c", d: "#c96a12", o: "#a85810", Y: "#ffd84a" };

// The faces, cut into rows 2 to 6 (Y is where it's cut, and the candle shows through).
export const FACES: readonly (readonly string[])[] = [
  ["..Y...Y..", ".YYY.YYY.", "....Y....", ".Y.YYY.Y.", "..YYYYY.."], // the classic: triangle eyes, a grin
  [".........", "..YY.YY..", ".........", ".YYYYYYY.", "..Y.Y.Y.."], // all teeth
  [".Y.....Y.", "..YY.YY..", "....Y....", "..YYYYY..", "........."], // cross
  ["..Y...Y..", "..Y...Y..", ".........", "...YYY...", "...YYY..."], // surprised
  [".........", ".YYY..Y..", "......Y..", "..Y...Y..", "...YYY..."], // winking
  ["...YYY...", "...YYY...", ".........", ".YYYYYYY.", ".Y.Y.Y.Y."], // one eye
  [".YY...YY.", "Y..Y.Y..Y", ".........", "..Y...Y..", "...YYY..."], // happy
  ["..Y...Y..", ".YYY.YYY.", ".........", ".YYYYYYY.", "..Y...Y.."], // fangs
  [".........", ".YYY.YYY.", ".........", "...YYY...", "........."], // sleepy
  [".Y.Y.Y.Y.", "..Y...Y..", ".Y.Y.Y.Y.", ".........", "..YYYYY.."], // starry-eyed
  ["..Y...Y..", ".YY...YY.", ".........", "Y.Y.Y.Y.Y", ".Y.Y.Y.Y."], // a jagged grin
  ["..Y...Y..", ".YYY.YYY.", "..Y...Y..", ".........", "....Y...."], // whistling
];

// A pumpkin's rows: plain, or with face `face` cut in it.
export function pumpkinRows(face: number | null): string[] {
  if (face === null) return [...BODY];
  const cut = FACES[face % FACES.length];
  return BODY.map((row, y) => {
    const holes = cut[y - 2];
    if (!holes) return row;
    return [...row].map((c, x) => (holes[x] === "Y" && c !== "." ? "Y" : c)).join("");
  });
}
