// Shapes more than one skin uses, each in its own paint.

// A lorry from above, cab up: a windscreen ("C"), a long box behind with a sign on its roof
// ("W", lettered in "K") and a hatch ("H").
export const TRUCK = [
  "....DDDDDDDDD....",
  "...DRRRRRRRRRD...",
  "...DRCCCCCCCRD...",
  ".DDDDDDDDDDDDDDD.",
  ".DRRRRRRRRRRRRRD.",
  ".DRWWWWWWWWWWWRD.",
  ".DRWKKWKKKWKKWRD.",
  ".DRWWWWHHHWWWWRD.",
  ".DRRRRRHHHRRRRRD.",
  ".DRRRRRRRRRRRRRD.",
  ".DDDDDDDDDDDDDDD.",
];

// A small drone from above: four rotors on arms, and a lens in the middle.
export const DRONE = [
  "DD.....DD",
  "DOD...DOD",
  ".DODDDOD.",
  "..DOOOD..",
  "..DOCOD..",
  "..DOOOD..",
  ".DODDDOD.",
  "DOD...DOD",
  "DD.....DD",
];

// A picture that's the same either side, from its left half: each row up to and including the
// middle column. (The holiday looks are drawn head-on, so they all are.)
export const mirror = (half: string[]): string[] => half.map((row) => row + [...row].reverse().slice(1).join(""));
