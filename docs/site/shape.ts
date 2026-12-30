// The shape of what the Tour, the Promo page and the Films page say. The words live in the files beside this one
// (tour.ts, promo.ts, films.ts, one file per chapter in chapters/, crew.ts, install.ts); the frame round them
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
//   {#crew} {#packs} {#palettes} {#steps} {#faq} {#films}   ({#Crew}… to start a sentence)
//       how many there are, as a word: "seven", "twelve", "five"; {#steps} is the install steps,
//       {#faq} the Tour's questions and {#films} the films on the Films page.
//       In a section of the Promo page, {#beats} and {#reasons} are how many that section has.
//   {pack starship}
//       a theme pack's name.
//   `npm start`   code, and   [[⌘K]]   a key.
// A /command is written as it is typed (`/parallel`): the build checks it against src/shared/commands.ts.

import type { PackCrewId } from "../../src/shared/packs.ts";

// Where a link goes: a heading in the reference ("how-it-works.md#the-crew", a file in docs/, checked
// to be there), a place on the page ("#crew"), the Tour ("tour", from the Promo page or the Films
// page), the Films page ("films", or one film on it: "films#night-shift", checked to be there), or
// a full address.
export type Link = { text: string; to: string };

// A picture: a screenshot kept in docs/shots as <shot>-light.webp and <shot>-dark.webp, shown
// light or dark with the page (only: the one side there is, shown on both), with what it shows in
// words for a reader who can't see it. Or one still to take (todo: what it should show), which is
// a note for while a stop is drafted and stops the build: the pages are live, so nothing is written
// until the picture is taken (npm run site:shots) and named. The page links the files and carries none of them: the build reads each one's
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

// A step of the run that chapter 1 walks through: what you do or see there in a word or two, a line
// or two on what is happening, and the picture of it. The frame draws the steps as a list, every one
// with its words and its picture, which is how the page reads without its script; with it
// (stepper.ts) one picture shows at a time, picked by its heading, Back and Next or the arrow keys.
export type Step = { title: string; line: string; picture: Picture };

// A film the Tour plays where it stands: one of docs/films, shown as a still under a Play button
// until the reader presses it. Then the page frames the film's own file with ?embed=reel (reel.ts), from
// the folder beside it, which an outpost serves at /films/ by name
// (src/services/outposts/site-files.service.ts: a film has to be on its list). Without the script
// the button is a link to the film's own page. The page links the file and carries none of it.
// Nothing moves until Play is pressed, and that one press is enough: when the framed film says it
// is ready the page tells it to play, which a film standing still for a reader who asked for less
// motion takes as its own Play.
export type Reel = {
  file: string;                // "whole-sky.html"
  title: string;               // its name: over its line, and the frame's title
  length: string;              // how long it runs, beside Play: "1:26"
  still: { shot: string; only?: "light" | "dark" };   // the picture that stands for it: a screenshot of the film in docs/shots
  said: string;                // what the film shows, for a reader who can't see it: the still's alt text, not counted as the page's words
  line: string;                // a sentence under it, for everyone
};

// A promise the outpost keeps (chapter 8, "Your call"; the type is a Pledge only because Promise is
// the language's word). A rule doesn't photograph, so a promise has no picture: a title, a
// sentence or two on what is kept, up to three short lines, and one link into docs/safety.md,
// where every exception is. The build counts them as it counts stops (scripts/site-build.ts).
export type Pledge = { title: string; text: string; lines?: string[]; more: Link };

// A question a newcomer still has after the nine chapters, and its answer in two or three
// sentences, with a link into the reference where there is more to say. An answer doesn't repeat a stop.
export type Faq = { q: string; a: string; more?: Link };

// A piece the frame draws itself, from the code: the seven crew cards with the pack picker, or the
// install steps (install.ts).
export type Piece = "crew" | "install";

// A chapter of the Tour: its heading, then whichever of these it has, in this order. An outline
// (what a chapter will cover, in place of its stops) is for while one is drafted: it stops the
// build, as a picture still to take does, until the stops are written and it is taken out.
export type Chapter = {
  id: string;                  // its address on the page: #crew
  title: string;
  lede: string;
  steps?: Step[];              // the run, stepped through: the page's one interactive piece
  piece?: Piece;
  stops: Stop[];
  promises?: Pledge[];         // chapter 8: what the outpost keeps to, in place of stops
  outline?: { title: string; line: string }[];
  close?: { text: string; more?: Link };   // a line under the chapter
  film?: Reel;                 // a film that closes it
};

export type Tour = {
  eyebrow: string;
  title: string;
  lede: string;
  length: string;              // under the chapter rail: "About ten minutes."
  chapters: Chapter[];
  faq: { title: string; entries: Faq[] };   // after the last chapter; {#faq} in the title is how many there are
  foot: string;
};

// The Films page: every film in docs/films, each a Reel as the Tour's two are (a still, a line, its
// length and Play), in groups, so the two the Tour plays aren't lost among the rest. A film's
// place on the page is its file's name without ".html" (#night-shift), which is what a chapter of
// the Tour links to ("films#night-shift").
export type FilmGroup = { id: string; title: string; lede?: string; reels: Reel[] };
export type Films = {
  head: { title: string; description: string };
  eyebrow: string;
  title: string;
  lede: string;
  groups: FilmGroup[];
  foot: string;
};

// The Promo page's opening act (the Tour's films are a Reel, above): a film kept in docs/films, which the page frames with ?embed, pins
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
