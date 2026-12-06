// Decorations: holiday dressing for the page, and nothing more. Snow, bats or confetti, a string
// of lights under the top bar, a tint on the orb, and for some a visitor now and then (Winter's elves, New Year's dwarves). They sit on top of whichever theme pack,
// colours and light or dark you have, and change no words, no names and nothing the crew reads.
// (The names and words are a theme pack's: each decoration has a pack of the same id in
// src/shared/packs.ts, and choosing that pack puts the decoration on with it. See choosePack in themes.store.ts.)
//
// This file is the list and the calendar. Which one is on is kept by themes.store.ts ("camp-season", in
// this browser); what it draws is components/Decor.tsx; how it's coloured is in
// styles/decorations.css.

import { a as an } from "./words.ts";

export type Effect = "snow" | "bats" | "confetti" | "petals" | "leaves" | "pixels";
export interface Season {
  id: string;
  name: string;
  about: string;
  from?: string; // "MM-DD", the first day it's in season
  to?: string;   // "MM-DD", the last day (it may be in the next year). With neither, it's never in season: only on when you choose it.
  effect: Effect | null;
  visitors?: "elves" | "spooks" | "dwarves" | "bunnies" | "critters" | "sprites"; // who drops by to do odd jobs along the bottom of the window (visitors/Visitors.tsx)
}

export const SEASONS = [
  { id: "spring", name: "Spring", about: "Petals on the breeze that settle in soft pink mounds along the bottom, a fresh green orb, and a bunny, a duckling or a bee who drops by now and then to tend the garden.", from: "03-20", to: "04-30", effect: "petals", visitors: "bunnies" },
  { id: "autumn", name: "Autumn", about: "Falling leaves that pile up along the bottom, a harvest-orange orb, and a squirrel, a hedgehog or the scarecrow who drops by now and then to do a chore.", from: "09-22", to: "10-23", effect: "leaves", visitors: "critters" },
  { id: "halloween", name: "Halloween", about: "A few bats, lights, a heap of trick-or-treat sweets that builds up along the bottom, a pumpkin-and-plum orb, and a pumpkin-head, a ghost or one of their friends who drops by now and then to do an odd job.", from: "10-24", to: "10-31", effect: "bats", visitors: "spooks" },
  { id: "winter", name: "Winter", about: "Snow, a string of lights, a frosty orb, and an elf who drops by now and then to do an odd job.", from: "12-01", to: "01-06", effect: "snow", visitors: "elves" },
  { id: "newyear", name: "New Year", get about() { return `Falling confetti, with a burst of it each time ${an("expedition")} finishes, gold lights and a gold orb, and a dwarf in a sparkly jacket who drops by now and then.`; }, from: "12-31", to: "01-01", effect: "confetti", visitors: "dwarves" },
  { id: "arcade", name: "Retro Arcade", about: "Scanlines, drifting pixels, falling blocks that stack up along the bottom and clear in flashing rows, a marquee of neon lights, a neon orb, and a little pixel sprite who drops by now and then. Not tied to a date.", effect: "pixels", visitors: "sprites" },
] as const satisfies readonly Season[];
export type SeasonId = (typeof SEASONS)[number]["id"];
// The list as plain Seasons (some have no dates).
export const ALL_SEASONS: readonly Season[] = SEASONS;

export const isSeason = (v: unknown): v is SeasonId => SEASONS.some((s) => s.id === v);
export const seasonById = (id: unknown): Season | null => SEASONS.find((s) => s.id === id) ?? null;

// A day of the year, counted in a leap year so February 29th has a place of its own.
const BEFORE = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const YEAR = 366;
const dayOf = (month: number, day: number) => BEFORE[month - 1] + day;
const dayOfText = (mmdd: string) => { const [m, d] = mmdd.split("-").map(Number); return dayOf(m, d); };
// How many days a window covers, both ends counted, round the year end if it crosses it.
const span = (s: Season & { from: string; to: string }) => ((dayOfText(s.to) - dayOfText(s.from) + YEAR) % YEAR) + 1;
const dated = (s: Season): s is Season & { from: string; to: string } => !!s.from && !!s.to;

// The decoration in season on a date (the date as this machine's clock has it), or null. Where
// two windows overlap, the shorter one wins: New Year's two days sit inside Winter's five weeks.
export function seasonFor(date: Date): (typeof SEASONS)[number] | null {
  const day = dayOf(date.getMonth() + 1, date.getDate());
  let best: (typeof SEASONS)[number] | null = null, bestSpan = YEAR + 1;
  for (const s of SEASONS) {
    if (!dated(s)) continue;
    const since = (day - dayOfText(s.from) + YEAR) % YEAR; // days since it began, round the year end
    if (since < span(s) && span(s) < bestSpan) { best = s; bestSpan = span(s); }
  }
  return best;
}
