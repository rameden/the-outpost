// What Barnstorm looks like under each theme pack (src/shared/packs.ts). The game is the same game
// whichever pack the camp is wearing: the same arithmetic, the same sizes, the same keys. A skin
// only changes the pictures: what you fly, what you fire, what comes at you in the Sortie, and
// who mends the page in the Wreck. The Guild (and a pack of your own) has no skin: that's the
// plane, as drawn in flight.ts, gremlins.ts and Sortie.tsx.
//
// Every picture is rows of letters, each letter a colour in its paint and a dot nothing, like
// the rest of the game's. Something that flies is drawn nose up and turned to its heading,
// unless it's `upright` (a person, say, who'd look silly upside down): that's drawn as it is.

import type { QuoteKind } from "./gremlins.ts";
import type { EnemyKind } from "./sortie.ts";
import { arcade } from "./skins/arcade.ts";
import { autumn } from "./skins/autumn.ts";
import { halloween } from "./skins/halloween.ts";
import { lab } from "./skins/lab.ts";
import { newsroom } from "./skins/newsroom.ts";
import { newyear } from "./skins/newyear.ts";
import { pirate } from "./skins/pirate.ts";
import { spring } from "./skins/spring.ts";
import { starship } from "./skins/starship.ts";
import { studio } from "./skins/studio.ts";
import { winter } from "./skins/winter.ts";

export type Paint = Record<string, string>;
export type Art = { rows: string[]; paint: Paint };
// One of the Sortie's enemies. No rows: the plane game's own shape, in this paint (anything whose
// shape already suits). A ship given rows of its own keeps the game's size, so it's hit where it's drawn. `bare` is what its
// armour ("S") goes when it's turned away from you (the gunship).
export type EnemyArt = { rows?: string[]; paint: Paint; upright?: boolean; bare?: string };

export type Skin = {
  craft: string; // what you fly, in a word, for "EXTRA …"
  boss: string; // what the flagship is, for "… INBOUND"
  // (flicker: a letter that comes and goes: an engine's flame. side: an upright craft side-on,
  // going right, for the free flight, where it turns to face the way it's going, in frames shown
  // in turn (a gallop); the Sortie, always flying up the page, keeps the rows. trail: the colours
  // of what it leaves behind with the throttle open, if not the plane's grey exhaust.)
  player: Art & { flicker?: string; upright?: boolean; side?: string[][]; trail?: string[] };
  shot: Art & { spin?: boolean }; // what you fire (spin: it tumbles as it goes)
  enemies: Record<EnemyKind, EnemyArt>;
  builders?: string; // what the Wreck's builders are called, if not dwarves: "deckhands"
  builder: Paint; // the Wreck's builders, in other clothes (the letters of GREMLIN_PAINT)
  // ...and, if they aren't dwarves under there, their own shape: two walking frames and a duck,
  // in the same letters (gremlins.ts has the dwarf's). The ladder arm is still T and the hand S.
  crew?: Crew;
  quotes?: Quotes; // ...and their own lines, for any kind of moment (gremlins.ts has the dwarves')
  guests?: Guest[]; // ...and now and then someone else turns up to help
};
export type Crew = { frames: string[][]; duck: string[] };
export type Quotes = Partial<Record<QuoteKind, readonly string[]>>;
// Someone else in the crew: a share of the builders (0 to 1) in clothes, a shape and a voice of their own.
export type Guest = Crew & { share: number; paint: Paint; quotes?: Quotes };
export type Look = { paint: Paint; crew?: Crew; quotes?: Quotes };

// Which of a skin's crew a builder is, by a roll (0 to 1) it made when it turned up: a guest if
// the roll falls in that guest's share, or else the skin's own.
export function lookOf(skin: Skin, roll: number): Look {
  let at = 0;
  for (const guest of skin.guests ?? []) if (roll < (at += guest.share)) return { paint: guest.paint, crew: guest, quotes: guest.quotes };
  return { paint: skin.builder, crew: skin.crew, quotes: skin.quotes };
}

export const SKINS: Record<string, Skin> = { starship, newsroom, studio, lab, pirate, winter, halloween, newyear, spring, autumn, arcade };

// The skin a pack wears, or nothing for the plane.
export const skinFor = (pack: string): Skin | null => (Object.hasOwn(SKINS, pack) ? SKINS[pack] : null);

// A gunship's paint with its armour turned away. (Made once for each paint, not every frame.)
const bared = new WeakMap<Paint, Paint>();
// A paint with one letter left out of it (so that letter isn't drawn): the half of a flicker
// when the flame's out.
const quieted = new WeakMap<Paint, Paint>();
export function quiet(paint: Paint, letter: string): Paint {
  let it = quieted.get(paint);
  if (!it) { it = { ...paint }; delete it[letter]; quieted.set(paint, it); }
  return it;
}

export function bareOf(paint: Paint, bare = "#5d6675"): Paint {
  let it = bared.get(paint);
  if (!it) bared.set(paint, it = { ...paint, S: bare });
  return it;
}
