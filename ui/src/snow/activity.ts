// What the elves get up to in Winter's drift when the camp's idle, one thing at a time: a snowball
// fight, sledding, snow angels, a snowman contest, skating, a cocoa break on the castle, carving a
// sculpture, and laying siege to the castle (activities.ts lists them). components/Snowdrift.tsx
// picks one now and then while the camp's quiet, shows its View over the drift, and stops it when
// its time's up, the crew get to work, or the drift's cleared or melted. None runs for anyone who's
// asked for less motion.
//
// An activity sees the drift as a Stage, and changes it only through what it's handed (Doing).
// Everything is in page px, from the window's left and up from its bottom, unless it says otherwise.

import type { ComponentType } from "react";

export const PX = 3; // page px to one of the drift's pixels (and an elf's)

// The castle, while it stands (utils/snowcastle.ts is its shape).
export interface CastleAt {
  left: number; right: number;   // its sides
  foot: number;                  // its bottom edge, up from the window's bottom
  top: number;                   // the top of its highest battlement
  built: number; rows: number;   // rows of it standing, out of how many when whole
  done: boolean;                 // whole, flag and all
  age: number;                   // things the elves have done since it was finished (a siege waits a while)
  side: -1 | 1;                  // its side away from the window's middle (-1 its left)
  windows: readonly { x: number; y: number; w: number; h: number }[]; // each window's bottom-left corner and size
  roof(x: number): number;       // how high its top is at x (its foot outside it): where an elf on it stands
  flag: { x: number; y: number } | null; // the foot of the flagpole, once it's done
}

// A snow fort: its sides, the way it faces (1: right), and the top of its wall.
export interface FortAt { left: number; right: number; faces: -1 | 1; top: number }

export interface Stage {
  width: number;                 // the window's
  columns: number;               // the drift's, PX wide each
  drift: readonly number[];      // how deep the snow is in each column, in drift pixels
  caps: readonly number[];       // how deep each column may get (the tops of the mounds; low under the Composer)
  clear: readonly boolean[];     // the columns with nothing over them all the way up (not near the Composer)
  surface(x: number): number;    // how high the top of the snow is at x: where an elf there stands
  castle: CastleAt | null;
  forts: readonly FortAt[];
  rand: () => number;
}

// What an activity may do to the drift while it runs. Each change shows at once.
export interface Doing {
  dig(x: number, reach: number, keep?: number): void;  // the snow within reach px of x, down to keep pixels deep
  pile(x: number, reach: number, rows: number): void;  // more snow within reach px of x, rows deep (up to each column's cap)
  castle(rows: number): void;                          // how many rows of the castle stand (a siege takes it down)
  done(): void;                                        // finished before its time's up
}

export interface ViewProps { stage: Stage; doing: Doing; rand: () => number }

export interface Activity {
  name: string;
  ms: number;                    // the longest it runs
  share?: number;                // how often it's picked, against the others' (1 unless said)
  can(stage: Stage): boolean;    // whether it can happen now (a mound to sled down, the castle standing...)
  View: ComponentType<ViewProps>;
}
