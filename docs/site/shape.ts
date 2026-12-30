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
//       In a section of the Promo page, {#beats} and {#reasons} are how many that section has.
//   {pack starship}
//       a theme pack's name.
//   `npm start`   code, and   [[⌘K]]   a key.
// A /command is written as it is typed (`/parallel`): the build checks it against src/shared/commands.ts.

import type { PackCrewId } from "../../src/shared/packs.ts";

// Where a link goes: a heading in the reference ("how-it-works.md#the-crew", a file in docs/, checked
// to be there), a place on the page ("#crew"), the Tour ("tour", from the Promo page), or a full address.
export type Link = { text: string; to: string };

// A picture: a screenshot kept in docs/shots as <shot>-light.webp and <shot>-dark.webp, shown
// light or dark with the page (only: the one side there is, shown on both), with what it shows in
// words for a reader who can't see it. Or one still to take, drawn as a dashed box that says what
// it should show. The page links the files and carries none of them: the build reads each one's
// size, holds it to the limit for one picture (scripts/site-build.ts) and fails on a name that
// isn't in docs/shots.
// A screenshot may have a line under it, inside its frame (caption): where it was taken, say.
export type Picture =
  | { shot: string; alt: string; only?: "light" | "dark"; caption?: string }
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

// The Promo page's opening act: a film kept in docs/films, which the page frames with ?embed, pins
// to the screen and plays with the scroll (docs/site/film.ts), with the section's own heading, lede
// and buttons over its first frame. The page links the file and carries none of it; the build fails
// on a name that isn't in docs/films.
export type Film = {
  file: string;                // "ground-to-sky.html"
  title: string;               // the frame's name
  said: string;                // what the film shows, for a reader who can't see it. Like a picture's alt, it isn't counted as the page's words
  skip: Link;                  // the way past it
  own: string;                 // the link to the film by itself, in the page's foot
};

// One of the beats of a run, on the Promo page: a word or two and a line.
export type Beat = { title: string; line: string };

// A reason you'd want an outpost, on the Promo page: a heading, a few sentences, and either a
// picture beside them or a short list of lines under them. One with a picture is drawn across the
// page; the others sit side by side.
export type Reason = { title: string; text: string; picture?: Picture; lines?: string[] };

// A section of the Promo page: its heading, then whichever of these it has, in this order.
// {#beats} and {#reasons} in its words are how many it has.
export type Section = {
  id: string;
  eyebrow: string;
  title: string;
  lede?: string;
  film?: Film;                 // the opening act: the heading, lede, buttons and small line are set over it
  acts?: Link[];               // buttons: the first is the one to press
  small?: string;              // a small line under the buttons
  picture?: Picture;
  beats?: Beat[];
  reasons?: Reason[];
  piece?: Piece;
  close?: string;
};

// What the Promo page says of itself where it isn't read: its title, its description for a search
// result, and the title and line of the card a link to it unfolds into.
export type Head = { title: string; description: string; card: { title: string; description: string } };

export type Promo = {
  head: Head;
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
