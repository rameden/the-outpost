// A decoration's scene along the bottom of the window (Ground.tsx draws it): what falls settles into
// a drift that builds up while the crew work, the season's visitors build something big in it when
// the camp's quiet, then get up to one thing after another (its activities), and they're the only
// ones who clear it, but for the top bar's second button (GroundControls.tsx). A Pack says what all
// of that is for one decoration (winter/pack.ts is Winter's: snow, an igloo camp, the elves); packs.ts
// says which decorations have one.
//
// An activity sees the drift as a Stage, and changes it only through what it's handed (Doing). None
// runs for anyone who's asked for less motion. Everything is in page px, from the window's left and
// up from its bottom, unless it says otherwise.

import type { ComponentType } from "react";
import type { Fort } from "./drift.ts";
import type { Cast, Look } from "../visitors/visit.ts";

export const PX = 3; // page px to one of the drift's pixels (and a visitor's)

// How what's kicked up off a bank flies (page px a ms): the fastest it leaves upward, how much of the
// pointer's own speed it goes along with, the fastest it comes down, and how far it sways side to
// side on the way (page px). What's light flutters down; what's hard (Halloween's sweets) says
// `bounce`: how much of its speed it comes back up with where it lands, till it's too slow to.
export interface Kick { up: number; along: number; sink: number; sway: number; bounce?: number }

// What the visitors have built, while it stands (a pack's Build is its shape).
export interface BuildAt {
  left: number; right: number;   // its sides
  foot: number;                  // its bottom edge, up from the window's bottom
  top: number;                   // the top of its highest point
  built: number; rows: number;   // rows of it standing, out of how many when whole
  done: boolean;                 // whole, flag and all
  age: number;                   // things the visitors have done since it was finished (an ending waits a while)
  side: -1 | 1;                  // its side away from the window's middle (-1 its left)
  windows: readonly { x: number; y: number; w: number; h: number }[]; // where a visitor can look out: each one's bottom-left corner and size
  roof(x: number): number;       // how high its top is at x (its foot outside it): where a visitor on it stands
  flag: { x: number; y: number } | null; // the foot of what crowns it (a flagpole), once it's done
}

// A fort: its sides, the way it faces (1: right), and the top of its wall.
export interface FortAt { left: number; right: number; faces: -1 | 1; top: number }

export interface Stage {
  width: number;                 // the window's
  columns: number;               // the drift's, PX wide each
  drift: readonly number[];      // how deep it is in each column, in drift pixels
  caps: readonly number[];       // how deep each column may get (the tops of the mounds; low under the Composer)
  clear: readonly boolean[];     // the columns with nothing over them all the way up (not near the Composer)
  surface(x: number): number;    // how high the top of the drift is at x: where a visitor there stands
  build: BuildAt | null;
  forts: readonly FortAt[];
  rand: () => number;
}

// What an activity may do to the drift while it runs. Each change shows at once.
export interface Doing {
  dig(x: number, reach: number, keep?: number): void;  // the drift within reach px of x, down to keep pixels deep
  pile(x: number, reach: number, rows: number): void;  // more within reach px of x, rows deep (up to each column's cap)
  build(rows: number): void;                           // how many rows of the build stand (an ending takes it down)
  done(): void;                                        // finished before its time's up
}

export interface ViewProps { stage: Stage; doing: Doing; rand: () => number }

// A clock's two times, the least and the most, in ms (5 to 10 minutes: [300_000, 600_000]).
export type Every = readonly [number, number];

export interface Activity {
  name: string;
  ms: number;                    // the longest it runs
  share?: number;                // how often it's picked, against the others' (1 unless said)
  every?: Every;                 // it comes round on a clock: once in this long, at random between the two (from the page
                                 // opening, then from when it last ended); not sooner, and before the others once it's due
  can(stage: Stage): boolean;    // whether it can happen now (a mound to sled down, the build standing...)
  ending?: boolean;              // it takes the build down: it comes once the build's stood a while, before anything else
  onBuild?: boolean;             // it happens on the finished build, in the while it stands before its ending (one, at most)
  View: ComponentType<ViewProps>;
}

// The crew putting up the build, or cheering it once it's done (Ground.tsx draws one while it stands).
export interface CrewProps {
  left: number; bottom: number;  // the build's bottom-left corner
  built: number; rows: number;   // rows of it standing, out of how many
  building: boolean;             // they're at it now
  side: -1 | 1;                  // its side away from the window's middle
  ground: number;                // how high the drift is where the one handing up blocks stands
  still: boolean;                // less motion
  peek: boolean;                 // the ones in its windows may look out (not while an activity's on)
  surface(x: number): number;
}

// The big thing the visitors build: its shape a row of letters at a time, top first, each letter
// drawn in the class `cells` gives it (a dot is nothing).
export interface Build {
  shape: readonly string[];
  cells: Readonly<Record<string, string>>;
  className: string;             // on the group it's drawn in
  columns: number;               // how wide it is, in drift pixels
  rowMs: number;                 // how long each row takes them
  everyMs?: number | Every;      // the least time from starting it from the ground up to starting it again (none unless said; one half-built carries on):
                                 // a set time, or at random between two, in which case it doesn't wait for other activities first (REBUILD_AFTER)
  holds: number;                 // it falls if the drift under it gets shallower than this
  windows: readonly { column: number; row: number; wide: number }[]; // where they can look out, from its bottom-left (drift pixels)
  windowTall: number;
  flagColumn: number;            // where its flag stands, on its top
  spot(clear: readonly boolean[], keepOff: readonly { from: number; to: number }[]): number | null; // its left column, or null: no room
  base(drift: readonly number[], column: number): number;   // the drift it stands on, at its left column
  roofRow(built: number, column: number): number;           // how many rows high it is at a column of it, with `built` standing
  wants(built: number, base: number, busy: number, quietMs: number): boolean; // whether to start building it now
  Crew: ComponentType<CrewProps>;
}

// The two forts that stand in the drift once it's deep, one each side, facing each other.
export interface Forts {
  shape: readonly string[];      // facing right, top first
  cells: Readonly<Record<string, string>>;
  columns: number;
  spots(caps: readonly number[]): ({ column: number; faces: -1 | 1 } | null)[];
  standing(drift: readonly number[], spots: ReturnType<Forts["spots"]>): Fort[];
}

export interface Pack {
  id: string;                    // the decoration's (utils/seasons.ts); on what's drawn as data-scene, for its colours
  kept: string;                  // where the drift is kept between reloads
  cast: Cast;                    // who comes out to work in it (visitors/): its event asks them to
  look: Look;                    // how the activities draw them (one of the cast's looks)
  clearJob: string;              // the cast's job that clears the drift (Winter's elves': a shovel)
  depth(date: Date): number | null; // how far into the season it is, 0 to 1 (how deep the drift may get): null out of it
  cap: boolean;                  // a little of it on the top bar too
  flecks?: readonly string[];    // colours scattered through it (confetti), over its own
  fleckCount?: number;           // how many of them in each tile of it (GroundView.tsx's FLECKS unless said: Autumn's leaves are thicker)
  // What falls lies in a thin layer, `rows` pixels deep at most, and the visitors clearing it rake it
  // into piles, a heap each `load` pixels they gather (drift.ts), rather than taking it away (Autumn's
  // leaves). The top bar's first button gathers what's lying; the second takes piles and all.
  gathers?: { rows: number; load: number };
  // A bank of it on the top edge of the Composer's box as well (Bank.tsx), apart from the drift: where
  // it's kept, how deep it may get (in its pixels: on the first day of the season and on the last),
  // and what the pointer going along through it does. Snow is rolled into a ball (`ball`: its radius
  // at its biggest); the rest is kicked up, to come down a little way on (`kick`: how).
  bank?: { kept: string; rows: readonly [number, number] } & ({ ball: number } | { kick: Kick });
  goes?: "fade" | "blow";        // how the top bar's second button takes it away: fading where it lies (as unless said: Winter's melts), or blown off the window's right edge
  words: {                       // the top bar's buttons: their names, and what they say while at it and when there's nothing to do
    what: string;                // what's in the drift ("snow")
    clear: string; clearing: string; clearTitle: string; clearingTitle: string;           // the first: the visitors clear it ("Clear")
    clearNone?: string;          // its title with nothing there ("No snow to clear" unless said)
    away: string; goingAway: string; awayTitle: string; goingAwayTitle: string;           // the second: it goes of itself ("Melt")
    awayNone?: string;           // its title with nothing there ("No snow to melt" unless said: a pack whose second isn't Melt says)
  };
  build?: Build;
  forts?: Forts;
  activities: readonly Activity[];
}
