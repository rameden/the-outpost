// Winter's advent calendar: from 12/01 to 12/24 one small new thing turns up on the page each
// day, and stays for the rest of the season. Only for looks, like the rest of the decorations
// (seasons.ts): what's drawn and where is components/Advent.tsx, how it's coloured
// styles/advent.css.
//
// This file is the list and the calendar: which day brings what, where on the page it sits, and
// which of them are up on a given date. It goes by the date alone, so a reload changes nothing.
//
// Where a thing sits is named by a part of the page and a spot on it, measured as the page
// lays out (so it follows the panels as they move or close). A part that isn't on the page just
// now (the notes or terminal opened, say) leaves its things out until it's back.

export type Place =
  // Centred on a bar or rail, this far along its long side (0 is its start, 1 its end).
  | { at: string; along: number }
  // Its top-left corner on a spot of the part (0 to 1 across and down), moved by dx and dy px.
  | { at: string; corner: [number, number]; dx?: number; dy?: number };

export interface AdventItem {
  day: number;  // the day in December it turns up, 1 to 24
  id: string;   // which drawing (Advent.tsx has one for each)
  name: string; // what it is, for the tests and anyone reading the code (screen readers skip it)
  place: Place;
}

// The parts of the page things sit on. Each is always on the page while its panel is shown;
// the rails only while their panel is folded away.
const TOP = "header.top";
const COMPOSER = ".composer-box";
const QUESTS = ".crew-out";
const CREW = "section.crew";
const TERMINAL = '.zone.collapsed[data-part="terminal"]';
const NOTES = '.zone.collapsed[data-part="notes"]';
const WORKSPACE = ".side-drawer > .zone-rail";

export const ADVENT: readonly AdventItem[] = [
  { day: 1, id: "wreath", name: "A wreath on the message box", place: { at: COMPOSER, corner: [1, 0], dx: -34, dy: -12 } },
  { day: 2, id: "stocking", name: "A stocking hung from the lights", place: { at: TOP, corner: [0.64, 1], dx: -7, dy: -1 } },
  { day: 3, id: "holly", name: "A sprig of holly in the top bar", place: { at: TOP, along: 0.27 } },
  { day: 4, id: "candycane", name: "A candy cane on the terminal's bar", place: { at: TERMINAL, along: 0.2 } },
  { day: 5, id: "mittens", name: "A pair of mittens on a string in the top bar", place: { at: TOP, along: 0.36 } },
  { day: 6, id: "pinecone", name: "A pine cone by the message box", place: { at: COMPOSER, corner: [0, 1], dx: -9, dy: -13 } },
  { day: 7, id: "bell", name: "A bell in the top bar", place: { at: TOP, along: 0.55 } },
  { day: 8, id: "snowman", name: "A snowman at the end of the terminal's bar", place: { at: TERMINAL, along: 0.94 } },
  { day: 9, id: "gingerbread", name: "A gingerbread camper in the corner of the work panel", place: { at: QUESTS, corner: [1, 1], dx: -58, dy: -32 } },
  { day: 10, id: "cocoa", name: "A mug of cocoa on the terminal's bar", place: { at: TERMINAL, along: 0.34 } },
  { day: 11, id: "snowflake", name: "A snowflake hung from the lights", place: { at: TOP, corner: [0.78, 1], dx: -8, dy: -1 } },
  { day: 12, id: "scarf", name: "A scarf left over the team panel's corner", place: { at: CREW, corner: [1, 1], dx: -34, dy: -24 } },
  { day: 13, id: "candle", name: "A candle on the workspace's rail", place: { at: WORKSPACE, along: 0.6 } },
  { day: 14, id: "gift", name: "A present on top of the message box", place: { at: COMPOSER, corner: [0, 0], dx: 14, dy: -16 } },
  { day: 15, id: "tree", name: "A little tree in the corner of the work panel", place: { at: QUESTS, corner: [1, 1], dx: -92, dy: -40 } },
  { day: 16, id: "mistletoe", name: "Mistletoe hung from the lights", place: { at: TOP, corner: [0.54, 1], dx: -8, dy: -1 } },
  { day: 17, id: "bauble", name: "A bauble hung from the lights", place: { at: TOP, corner: [0.92, 1], dx: -6, dy: -1 } },
  { day: 18, id: "star", name: "A star in the top bar", place: { at: TOP, along: 0.45 } },
  { day: 19, id: "sled", name: "A sled on the terminal's bar", place: { at: TERMINAL, along: 0.5 } },
  { day: 20, id: "lantern", name: "A lantern on the notes' rail", place: { at: NOTES, along: 0.62 } },
  { day: 21, id: "icicles", name: "Icicles along the top of the message box", place: { at: COMPOSER, corner: [0.3, 0], dx: 0, dy: 0 } },
  { day: 22, id: "drift", name: "A drift of snow on the message box", place: { at: COMPOSER, corner: [0.62, 0], dx: 0, dy: -5 } },
  { day: 23, id: "bow", name: "A ribbon bow on the workspace's rail", place: { at: WORKSPACE, along: 0.82 } },
  { day: 24, id: "cabin", name: "A cabin with its windows lit on the terminal's bar", place: { at: TERMINAL, along: 0.72 } },
];

// What's up on a date (as this machine's clock has it): in December, every day's thing so far,
// up to the 24th; from Christmas to the end of Winter (01/06), all of them. Any other time,
// nothing (Winter chosen by hand in July has its snow, but no calendar).
export function adventFor(date: Date): AdventItem[] {
  const month = date.getMonth() + 1, day = date.getDate();
  if (month === 12) return ADVENT.filter((a) => a.day <= day);
  if (month === 1 && day <= 6) return [...ADVENT];
  return [];
}

// The thing that turned up today, or null (before 12/01 and after 12/24).
export function adventToday(date: Date): AdventItem | null {
  return date.getMonth() === 11 ? ADVENT.find((a) => a.day === date.getDate()) ?? null : null;
}

// The day as a key, for remembering which day's thing has had its sparkle ("2026-12-01").
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

// Where a thing goes, in the window's pixels, given where its part is just now. `centred` says the
// point is its middle rather than its top-left corner.
export interface Rect { x: number; y: number; width: number; height: number }
export function placeOn(r: Rect, place: Place): { left: number; top: number; centred: boolean } {
  if ("along" in place) {
    const wide = r.width >= r.height;
    return wide
      ? { left: r.x + r.width * place.along, top: r.y + r.height / 2, centred: true }
      : { left: r.x + r.width / 2, top: r.y + r.height * place.along, centred: true };
  }
  const [fx, fy] = place.corner;
  return { left: r.x + r.width * fx + (place.dx ?? 0), top: r.y + r.height * fy + (place.dy ?? 0), centred: false };
}
