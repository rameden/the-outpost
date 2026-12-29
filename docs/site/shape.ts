// The shape of what the Tour and the Promo page say. The words live in the files beside this one
// (tour.ts, promo.ts, one file per chapter in chapters/, crew.ts, install.ts); the frame round them
// is scripts/site-build/frame.ts and site.css. A writer changes words here and never touches the frame;
// scripts/site-build.ts checks every piece against these types, the budgets and the code as it builds.
//
// Text is plain, with a few things in braces that the build fills in from the code, so a page never
// types a fact out by hand:
//   {quest} {Quests} {a quest} {An expedition} {crew} {camp} {hq} {member}…
//       the theme pack's words, exactly as the app writes them (src/services/crew/wordfill.service.ts).
//       The built page says them the Guild's way; an outpost on another pack reads its own.
//       The Guild's own words (crew, quest, camp, expedition, mission control) are always written
//       this way: the build refuses them typed out.
//   {@scout} {the @scout} {The @scout} {a @scout} {A @scout}
//       a crew member's name under the pack, by their handle (src/shared/packs.ts).
//   {#crew} {#packs} {#palettes} {#steps}   ({#Crew}… to start a sentence)
//       how many there are, as a word: "seven", "twelve", "five"; {#steps} is the install steps.
//   {pack starship}
//       a theme pack's name.
//   `npm start`   code, and   [[⌘K]]   a key.
// A /command is written as it is typed (`/parallel`): the build checks it against src/shared/commands.ts.

import type { PackCrewId } from "../../src/shared/packs.ts";

// Where a link goes: a heading in the reference ("how-it-works.md#the-crew", a file in docs/, checked
// to be there), a place on the page ("#crew"), or a full address.
export type Link = { text: string; to: string };

// A picture: a screenshot kept in docs/shots as <shot>-light.webp and <shot>-dark.webp, shown
// light or dark with the page (only: the one side there is, shown on both), with what it shows in
// words for a reader who can't see it. Or one still to take, drawn as a dashed box that says what
// it should show. The page links the files and carries none of them: the build reads each one's
// size, holds it to the limit for one picture (scripts/site-build.ts) and fails on a name that
// isn't in docs/shots.
export type Picture =
  | { shot: string; alt: string; only?: "light" | "dark" }
  | { todo: string };

// A stop: one thing in an outpost. A picture, what it is in a sentence, why you'd use it in a
// sentence, at most three bullets, and one link into the reference.
export type Stop = {
  title: string;
  picture: Picture;
  what: string;
  why: string;
  bullets?: string[];
  more: Link;
};

// A piece the frame draws itself, from the code: the seven crew cards with the pack picker, or the
// install steps (install.ts).
export type Piece = "crew" | "install";

// A chapter of the Tour. One that isn't written yet has an outline in place of stops: what it will cover.
export type Chapter = {
  id: string;                  // its address on the page: #crew
  title: string;
  lede: string;
  piece?: Piece;
  stops: Stop[];
  outline?: { title: string; line: string }[];
  close?: { text: string; more?: Link };   // a line under the chapter
};

export type Tour = {
  eyebrow: string;
  title: string;
  lede: string;
  length: string;              // under the chapter rail: "About ten minutes."
  chapters: Chapter[];
  foot: string;
};

// A section of the Promo page. One that isn't written yet is only its heading and its lede.
export type Section = {
  id: string;
  eyebrow: string;
  title: string;
  lede: string;
  picture?: Picture;           // under the lede
  piece?: Piece;
  close?: string;
  stub?: boolean;
};

export type Promo = {
  sections: Section[];
  foot: string;
};

// What each of the seven does and won't, in the Tour's cards, and in three or four words for the
// Promo page's row. Their names and marks come from the code; a crew member added there fails the
// typecheck here until they have their lines.
export type CrewLines = Record<PackCrewId, { does: string; wont: string; brief: string }>;

// The install steps, written once for both pages.
export type Install = {
  steps: { run: string; note?: string }[];
  needs: string[];
  mac: string;
};
