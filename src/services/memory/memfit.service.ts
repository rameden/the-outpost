// Which lines of a memory go into a prompt when they don't all fit.
//
// A memory (a crew member's, or a project's notes) is a list of dated one-line notes, and a
// prompt has room for only so much of it. The rule used to be "the newest": simple, but a
// lesson falls out of the prompt for no better reason than being old, however much it bears on
// the work in hand. Now two things earn a line its place, in this order:
//
//   - it's among the newest: what was just learned is the likeliest to matter next, and a
//     follow-up ("make it shorter") says too little to judge relevance by;
//   - it bears on this task: it shares words with the request, rare words counting for more than
//     common ones, and more of them than the lines around it do (a long brief shares some with
//     every line), or it means much the same as the request though the words differ. Older lines
//     compete for the room that's left on that alone.
//
// Any room still left goes to the next-newest lines. Lines keep the order they have in the file,
// and a note at the top says how many were left out (recall still finds those). A memory that
// fits whole is loaded whole, exactly as before: none of this applies until it outgrows the room.
//
// On its own this is word matching: no model is asked and nothing is indexed, cheap enough to run
// for every prompt. Words alone miss a paraphrase that shares none, so a caller that has the
// lines' meaning to hand (meaning.service.ts: a small model on this machine) passes it in, and
// the two orders are blended (fuseRanks). Without it, everything here is as it was.
//
// A standing rule that applies whatever the task isn't a note: it's a rule (rules.store.ts), loaded
// in full ahead of the notes. Notes used to be pinned (📌 after the date) for that; a pinned line
// left in an old file now reads as an ordinary note, and is offered to you as a rule once
// (keeping.service.ts, migratePins).
//
// No imports from the rest of the camp, so anything can use it without import cycles.

import { redact } from "../../utils/redact.js";
import { stripInvisible } from "../../utils/injection.js";

export const PIN = "📌";
const ENTRY = /^-\s+(?:(\d{4}-\d{2}-\d{2})\s+)?(?:(📌)\s*)?(.*)$/u;

// One line of a memory, taken apart: null if it isn't a note (a heading, a blank, loose prose).
export function parseEntry(raw: string): { date?: string; pinned: boolean; text: string } | null {
  const m = raw.trim().match(ENTRY);
  return m ? { ...(m[1] ? { date: m[1] } : {}), pinned: !!m[2], text: m[3] } : null;
}
// The same line, pinned or not (anything that isn't a note comes back as it was).
export function withPin(raw: string, on: boolean): string {
  const e = parseEntry(raw);
  if (!e) return raw;
  return `- ${e.date ? `${e.date} ` : ""}${on ? `${PIN} ` : ""}${e.text}`;
}

// ---------- Words ----------
const STOP = new Set(("the and for with that this from have has had was were are not but you your our they them their what when where which who how why can could " +
  "should would will did does into about over than then there here also just any all one two get got use used using its it's user users always never when " +
  "make made need needs want wants please thing things some each every other more most very before after").split(" "));

// A word cut back to its root, roughly: plurals, -ing and -ed, so "deploys", "deployed" and
// "deploying" all meet at "deploy". It's applied to both sides of a comparison, so being the
// same on both matters more than being a real word.
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (/(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && w.at(-1) === w.at(-2) && !"lsz".includes(w.at(-1)!)) w = w.slice(0, -1); // runn(ing) → run
  if (w.length > 5 && w.endsWith("e")) w = w.slice(0, -1);                                      // configure(d) → configur
  return w;
}

// The words of a text worth matching on: three letters or more (two if non-ASCII), not the common
// ones, as roots. Letters of any script (\p{L}) and digits. A path or a dotted name counts whole
// and as its parts (src/services/run/agent.service.ts → that, and "agent"). English stemming still applies to Latin.
export function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  const enough = (w: string) => w.length >= 3 || (w.length >= 2 && /[^\x00-\x7f]/.test(w));
  const add = (w: string) => { if (enough(w) && !STOP.has(w) && !/^\d+$/.test(w)) out.add(stem(w)); };
  for (const token of String(text).toLowerCase().match(/[\p{L}\p{N}]+(?:[._\-/][\p{L}\p{N}]+)*/gu) ?? []) {
    if (/^[\d._\-/]+$/.test(token)) continue; // a date or a number says nothing about the subject
    if (/[._\-/]/.test(token)) { out.add(token); for (const part of token.split(/[._\-/]/)) add(part); }
    else add(token);
  }
  return out;
}

// How alike two notes are, by the words they share: 0 to 1 (1: one's words are all in the other).
// Zero unless they share at least two, so one word in common doesn't make a pair.
export function alike(a: string, b: string): number {
  return alikeWords(wordsOf(a), wordsOf(b));
}
// The same, for words already taken out with wordsOf (comparing every pair of many notes).
export function alikeWords(x: Set<string>, y: Set<string>): number {
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared >= 2 ? shared / Math.min(x.size, y.size) : 0;
}

// ---------- Fitting ----------
const RECENT_SHARE = 0.5;  // of the room: kept for the newest lines, whatever the task
const NOTE_ROOM = 170;     // the note at the top that says lines were left out

export type Fit = {
  text: string;          // what goes in the prompt
  whole: boolean;        // it all fitted: nothing was chosen or left out
  shown: Set<number>;    // the lines (by number, from 0, as the text splits on newlines) that were loaded
  always: Set<number>;   // of those, the ones loaded whatever the task: the newest
  left: number;          // how many notes were left out
  relevant: Map<number, number>; // of the lines loaded, the ones that bear on the task, each with its score (empty when no task was given)
};

// The lines that bear on a task, each with its score: the words it shares with the request, a word
// in few lines counting for more. A short request shares nothing with most lines, so any score
// worth acting on says something: one word that at most half the lines share, or two commoner
// ones. A long brief (the Quartermaster's to a crew member runs to hundreds of words) shares
// words with every line, and two things keep the score honest then:
//   - a line longer than the others has its score brought down by as much as it is longer: it
//     shares more words by its length alone (a short line isn't marked up for being short);
//   - what half the lines score anyway is taken as the floor, and a line bears on the request
//     only when it stands clear of that. It's the rule for a word, applied to the whole line:
//     what most lines share with the request doesn't tell them apart.
const FLOOR_FROM = 4; // lines there must be before the middle score is a floor (with fewer, the middle one is one of the few)
// One memory/note line on disk: matches logKept's slice so a single entry can't crowd a prompt.
export const ENTRY_MAX = 600;
const oneLine = (entry: string) => String(entry).replace(/\s+/g, " ").trim();
// A note as it's kept: on one line and no longer than ENTRY_MAX. A longer one is cut between
// characters (never through the middle of an emoji) and ends with … so it reads as cut.
export function clipEntry(entry: string): string {
  const text = oneLine(entry);
  if (text.length <= ENTRY_MAX) return text;
  let out = "";
  for (const ch of text) { if (out.length + ch.length > ENTRY_MAX - 1) break; out += ch; }
  return out.trimEnd() + "…";
}
// A note's own words as it's about to be kept: on one line, with any dash and date it was written
// with taken off (the writer dates it today, so a date already there would be doubled), a date cut
// short ("2026-11-") included, then clipped like clipEntry. "" when nothing is left: an empty entry
// is refused, never kept as a bare date. A credential in it is redacted (utils/redact.ts) before
// it's clipped, so a key cut in half can't slip past: a note goes into every prompt after. Characters
// that can't be seen go first (utils/injection.ts), so a zero-width space can't split a key past it.
export function cleanEntry(entry: string): string {
  const text = undated(redact(stripInvisible(oneLine(entry))).replace(/^-\s+/, ""));
  return text ? clipEntry(text) : "";
}
// A note's words with any dates in front taken off (a whole one or one cut short, as many as there
// are), or "" when there's nothing but dates and punctuation.
export function undated(text: string): string {
  const off = text.replace(/^(?:\d{4}-\d{2}(?:-\d{0,2})?(?!\d)\s*)+/, "");
  const words = (off === text ? text : off.replace(/^[:\s]+/, "")).trim();
  return /[\p{L}\p{N}]/u.test(words) ? words : "";
}
// What an agent is told when the note it wants kept is too long. It's asked to shorten it itself
// and nothing is saved, so a note is never cut behind its back and reported as remembered.
export function tooLong(entry: string): string | null {
  const n = oneLine(entry).length;
  return n > ENTRY_MAX ? `Nothing was saved: that's ${n} characters, and one note holds ${ENTRY_MAX}. Say it in fewer words, or save it as two or three separate notes.` : null;
}

// How close a line is to the request by meaning, 0 to 1 (a cosine), when that's known for it.
export type Meaning = (line: string) => number | undefined;

// Two or more orders of the same things, blended into one (reciprocal rank fusion): each thing
// scores 1 / (RRF_K + its place) in every order it's in, and the scores add. Only places count,
// never the orders' own scores, which is the point: a word score and a cosine aren't on one scale.
// What both orders hold comes first; after that, what either puts near its top. Best first.
export const RRF_K = 60;
export function fuseRanks<T>(orders: T[][], k = RRF_K): Map<T, number> {
  const score = new Map<T, number>();
  for (const order of orders) order.forEach((x, place) => score.set(x, (score.get(x) ?? 0) + 1 / (k + place + 1)));
  const first = new Map<T, number>(); // of two that score the same, the one met first stays ahead
  for (const order of orders) for (const x of order) if (!first.has(x)) first.set(x, first.size);
  return new Map([...score].sort((a, b) => b[1] - a[1] || first.get(a[0])! - first.get(b[0])!));
}

// A line bears on the request by meaning when it's this close to it, and stands this clear of what
// half the lines are anyway (the floor again: a memory about one project is all a little like any
// request about that project). On a real camp's memory, the line that answered a paraphrase sharing
// none of its words came in at 0.34 to 0.45, with half the lines under 0.1; a follow-up like "make
// it shorter" reached 0.22 at most, so it brings nothing in.
export const MEANS_AT = 0.3, MEANS_CLEAR = 0.1;

// The lines that bear on a task, the best first, each with how strongly: by the words they share
// with it (as described above) and, when the lines' meaning is given, by that too. A line's number
// is its word score where it has one, and its closeness in meaning where that alone brought it in.
export function bearing(rows: string[], lines: number[], task: string, meaning?: Meaning): Map<number, number> {
  const words = bearingByWords(rows, lines, task);
  const byWords = [...words].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  if (!meaning || !lines.length || !task.trim()) return new Map(byWords);
  const near: [number, number][] = [];
  for (const i of lines) { const sim = meaning(parseEntry(rows[i])?.text ?? rows[i]); if (typeof sim === "number" && isFinite(sim)) near.push([i, sim]); }
  const floor = near.length >= FLOOR_FROM ? near.map(([, s]) => s).sort((x, y) => x - y)[Math.floor((near.length - 1) / 2)] : -1;
  const byMeaning = near.filter(([, s]) => s >= MEANS_AT && s - floor >= MEANS_CLEAR).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  if (!byMeaning.length) return new Map(byWords);
  const sims = new Map(byMeaning);
  return new Map([...fuseRanks([byWords.map(([i]) => i), byMeaning.map(([i]) => i)]).keys()].map((i) => [i, words.get(i) ?? sims.get(i)!]));
}

function bearingByWords(rows: string[], lines: number[], task: string): Map<number, number> {
  const out = new Map<number, number>();
  const want = wordsOf(task.slice(0, 6000));
  if (!want.size || !lines.length) return out;
  const words = new Map(lines.map((i) => [i, wordsOf(rows[i])]));
  const seenIn = new Map<string, number>();
  let total = 0;
  for (const set of words.values()) { total += set.size; for (const w of set) seenIn.set(w, (seenIn.get(w) ?? 0) + 1); }
  const usual = total / lines.length || 1; // how many words a line of this memory has
  const weight = (w: string) => Math.log(1 + lines.length / (seenIn.get(w) ?? 1)); // a word in few lines says more
  const scores = lines.map((i) => {
    const mine = words.get(i)!;
    let score = 0;
    for (const w of mine) if (want.has(w)) score += weight(w);
    return score / Math.max(1, mine.size / usual);
  });
  const floor = lines.length >= FLOOR_FROM ? [...scores].sort((x, y) => x - y)[Math.floor((lines.length - 1) / 2)] : 0;
  for (const [n, i] of lines.entries()) if (scores[n] - floor >= Math.log(3)) out.set(i, scores[n]);
  return out;
}

export function fitMemory(text: string, room: number, task = "", meaning?: Meaning): Fit {
  const rows = text.split("\n");
  const real = rows.map((r, i) => (r.trim() ? i : -1)).filter((i) => i >= 0);
  const isHead = (i: number) => /^#{1,6}\s/.test(rows[i].trim());
  if (text.length <= room) return { text, whole: true, shown: new Set(real), always: new Set(real), left: 0, relevant: bearing(rows, real.filter((i) => !isHead(i)), task, meaning) };

  // A heading comes along with the first line kept from under it (and costs its length then).
  const headOf = new Map<number, number>();
  let head = -1;
  const lines: number[] = [];
  for (const i of real) {
    if (isHead(i)) { head = i; continue; }
    lines.push(i);
    if (head >= 0) headOf.set(i, head);
  }
  const shown = new Set<number>();
  const always = new Set<number>();
  const budget = Math.max(0, room - NOTE_ROOM);
  let used = 0;
  const cost = (i: number) => rows[i].length + 1 + (headOf.has(i) && !shown.has(headOf.get(i)!) ? rows[headOf.get(i)!].length + 1 : 0);
  const take = (i: number, limit: number): boolean => {
    const c = cost(i);
    if (used + c > limit) return false;
    used += c;
    shown.add(i);
    if (headOf.has(i)) shown.add(headOf.get(i)!);
    return true;
  };

  // 1. The newest lines, up to their share.
  // A single line longer than the whole recent share is skipped (not a hard stop), so it can't
  // starve every newer-but-shorter line behind it. Once the share is partly filled and the next
  // line simply doesn't fit the remainder, stop: older lines aren't "recent" anymore.
  const recentRoom = (budget - used) * RECENT_SHARE;
  const recentLimit = used + recentRoom;
  for (let n = lines.length - 1; n >= 0; n--) {
    const i = lines[n];
    if (shown.has(i)) continue;
    if (!take(i, recentLimit)) {
      if (cost(i) > recentRoom) continue;
      break;
    }
    always.add(i);
  }
  // 2. Older lines that bear on the task, best first.
  const bears = bearing(rows, lines, task, meaning);
  for (const i of bears.keys()) if (!shown.has(i)) take(i, budget);
  // 3. Whatever room is left: the next-newest. Skip a line that's bigger than the leftover room
  // at the start of this pass; otherwise stop when the remainder is too small.
  const fillRoom = budget - used;
  for (let n = lines.length - 1; n >= 0; n--) {
    const i = lines[n];
    if (shown.has(i)) continue;
    if (!take(i, budget)) {
      if (cost(i) > fillRoom) continue;
      break;
    }
  }

  const left = lines.filter((i) => !shown.has(i)).length;
  const kept = rows.filter((_, i) => shown.has(i)).join("\n");
  const note = `(${lines.length - left} of ${lines.length} lines are shown: the newest, and older ones that bear on this request. recall finds the other ${left}.)`;
  return { text: left ? `${note}\n${kept}` : kept, whole: false, shown, always, left, relevant: new Map([...bears].filter(([i]) => shown.has(i))) };
}
