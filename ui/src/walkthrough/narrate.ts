// Narration, worked out: what a voice says at a stop, and where in it each star is named. Pure: it
// reads a stop's script (the words a model wrote for the ear) and the map's stars, and touches
// nothing. voice.ts speaks what this gives, and the map lights the stars it points at.
//
// A name from the code is said as words: "badgesShown" as "badges shown", "BADGE_HOW" as "badge how".
// A star lights where its name is said, and stays lit to the end of that sentence.
//
// Which words are names. A script writes a name bare, as the code spells it, so some names are
// ordinary words too ("count", "shelf", "state", "Play"). The rule, strongest first:
//   1. A name that can only be code lights wherever it's said: one written with () or in backticks,
//      or spelled as no ordinary word is (an inner capital, an underscore, a digit, four or more
//      capitals). It lights this stop's star of that name, or another stop's when this one has none.
//   2. A name spelled like an ordinary word lights only a star of the stop being read, never
//      another stop's: "beside the shelf", said at a later stop, is about a shelf.
//   3. And when it's all lower case, only where the script points at it as code: after or before
//      the word for what it is ("the function shelf", "the shelf helper"), or starting a sentence,
//      where prose would have a capital ("lines is now exported"), or set apart in quotes.
//      "A card gets its count" lights nothing.
// A name the rule passes over is still said; its star just isn't lit by it. A file's star is lit
// by its whole name ("CLAUDE.md"), never by its ending, and is said as it's written.

import { hasName, type Piece } from "../../../src/shared/walkthrough.ts";
import type { Star } from "./layout.ts";

/** A name said in `text`, from `from` up to `to`, and the stars it lights. */
export type Named = { from: number; to: number; stars: string[] };
/** A sentence of `text`: where it starts and where its last character is said. */
export type Sentence = { from: number; to: number };
/** A stop as it's said. text: the words for the voice. named: the names in it, in order. sentences: its sentences, in order. */
export type Narration = { text: string; named: Named[]; sentences: Sentence[] };

const IDENT = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
// A backticked run, or a name (dotted or not) with the brackets it may be written with.
const TOKEN = /`([^`\n]+)`|([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(\(\))?/g;
// The words for what a piece of code is: beside one of these, a plain word is a name.
const KIND_BEFORE = /\b(?:functions?|methods?|constants?|const|components?|hooks?|class|classes|types?|helpers?|variables?|modules?|selectors?|reducers?|handlers?|callbacks?|called|named)\s+$/i;
// (After a name only the words that can't be anything else: "the lines called out above" names nothing.)
const KIND_AFTER = /^\s+(?:functions?|methods?|constants?|components?|hooks?|helpers?)\b/i;
const SENTENCE_START = /(?:^|[.!?]["'”’)\]]*\s+)$/;
// A full stop after one of these doesn't end a sentence.
const SHORT = /\b(?:e\.g|i\.e|vs|etc|cf|approx)\.["'”’)\]]*\s*$/i;
const OPENS = /["“‘']$/, CLOSES = /^["”’']/;
// A file's ending, which a dotted run isn't known by.
const ENDING = /\.(?:md|html?|css|tsx?|jsx?|mjs|cjs|json|ya?ml|py|go|rs|sh|txt|svg|png|webp|lock)$/i;

/** Whether a name is spelled as no ordinary word is. */
export const spelledAsCode = (name: string): boolean => /[a-z0-9][A-Z]|[_$.]|[A-Za-z]\d|^[A-Z]{4,}$/.test(name);

/** A name from the code as it's said: "badgesShown" as "badges shown", "BADGE_HOW" as "badge how",
 *  "parseURLParts" as "parse URL parts" (a run of capitals inside a name is said as it's written). */
export function wordsOf(name: string): string {
  const parts = name.split(/[._$\s]+/).filter(Boolean);
  if (parts.every((p) => p === p.toUpperCase())) return parts.join(" ").toLowerCase();
  return parts
    .flatMap((p) => p.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(" "))
    .map((w) => (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

/** The stars a name can light: this stop's, and other stops'. file: it's a file's own name. */
function starsByName(at: number, stars: readonly Star[], pieces: readonly Pick<Piece, "id" | "name" | "kind">[]) {
  const names = new Map<string, { own: string[]; other: string[]; file: boolean }>();
  const add = (name: string, star: Star, file = false) => {
    if (!IDENT.test(name)) return;
    // (A member is known by its whole name and by its own: Store.read, read. A file only by its whole name.)
    for (const n of new Set(file ? [name] : [name, name.slice(name.lastIndexOf(".") + 1)])) {
      const e = names.get(n) ?? { own: [], other: [], file };
      names.set(n, e);
      const into = star.stop === at ? e.own : e.other;
      if (!into.includes(star.id)) into.push(star.id);
    }
  };
  const byId = new Map(pieces.map((p) => [p.id, p]));
  for (const s of stars) {
    if (s.mark === "more") continue;
    // A fold is lit by the name of anything folded into it.
    if (s.fold) { for (const id of s.pieces) { const p = byId.get(id); if (p && hasName(p)) add(p.name, s); } continue; }
    add(s.name.replace(/\(\)$/, ""), s, s.name === s.file.slice(s.file.lastIndexOf("/") + 1));
  }
  return names;
}

function sentencesOf(text: string): Sentence[] {
  const out: Sentence[] = [];
  // A sentence ends at its mark and the space after it: "1.7 seconds" and "index.html" are not two.
  const end = /[.!?]+["'”’)\]]*(?=\s|$)/g;
  let from = 0;
  for (let m = end.exec(text); m; m = end.exec(text)) {
    if (SHORT.test(text.slice(from, m.index + m[0].length)) && m.index + m[0].length < text.length) continue; // ("e.g." goes on)
    out.push({ from, to: m.index + m[0].length });
    from = m.index + m[0].length;
    while (from < text.length && /\s/.test(text[from])) from++;
  }
  if (from < text.length) out.push({ from, to: text.length });
  return out;
}

/** A stop as it's said. script: its words for the ear. at: which stop it is, from 0. stars: the
 *  map's, every stop's. pieces: the change's, so a name folded into a stop's tests or types lights its fold. */
export function narration(script: string, at: number, stars: readonly Star[], pieces: readonly Pick<Piece, "id" | "name" | "kind">[] = []): Narration {
  const raw = String(script ?? "").replace(/\s+/g, " ").trim();
  const names = starsByName(at, stars, pieces);
  const named: Named[] = [];
  let text = "", last = 0;
  for (const m of raw.matchAll(TOKEN)) {
    const ticked = m[1] !== undefined;
    // (In backticks a call may be written with what it's handed: `narration(script, at)` is narration.)
    const inner = ticked ? m[1].replace(/\(.*\)$/, "") : m[2];
    const before = raw.slice(0, m.index);
    text += raw.slice(last, m.index);
    last = m.index + m[0].length;
    // What isn't a name is said as it is: backticks round something else, the end of "isn't" or
    // "page's", a run with no letter in it ("$5", "_").
    if (!IDENT.test(inner) || !/[A-Za-z]/.test(inner) || (!ticked && /[A-Za-z]['’]$/.test(before))) { text += ticked ? m[1] : m[0]; continue; }
    const marked = ticked || !!m[3];
    // (A dotted run is also known by its last part, Store.read by read: but "e.g" isn't g, and
    // "index.html" isn't a function called html.)
    const found = names.get(inner) ?? (inner.split(".").every((part) => part.length > 1) && !ENDING.test(inner) ? names.get(inner.slice(inner.lastIndexOf(".") + 1)) : undefined);
    const code = marked || spelledAsCode(inner);
    let lit: string[] = [];
    if (found) {
      const after = raw.slice(last), quoted = OPENS.test(before) && CLOSES.test(after);
      const lead = quoted ? before.slice(0, -1) : before, rest = quoted ? after.slice(1) : after;
      if (code) lit = found.own.length ? found.own : found.other;
      else if (/^[A-Z]/.test(inner) || quoted) lit = found.own;
      else if (KIND_BEFORE.test(lead) || KIND_AFTER.test(rest) || (SENTENCE_START.test(lead) && !SHORT.test(lead))) lit = found.own;
    }
    // Said as words when it's a name on its face; a plain word is said as it's written. What only
    // looks like one and names nothing here is left alone ("index.html", "e.g", "JSON", "GitHub"),
    // and so is a file's name.
    const respell = marked || (code && (found ? !found.file : !/[.]|^[A-Z]/.test(inner) || inner.includes("_")));
    const said = respell ? wordsOf(inner) : inner;
    if (lit.length) named.push({ from: text.length, to: text.length + said.length, stars: lit });
    text += said;
  }
  text += raw.slice(last);
  return { text, named, sentences: sentencesOf(text) };
}

/** The stars lit when the voice is at character `char` of the text. byWord: the voice says where
 *  each word is, so a star lights at its name; without it, a sentence's stars light as it starts.
 *  Either way they stay lit until the sentence has been said. */
export function litAt(n: Narration, char: number, byWord: boolean): string[] {
  let s: Sentence | undefined;
  for (const x of n.sentences) { if (x.from <= char) s = x; else break; }
  if (!s) return [];
  const out: string[] = [];
  for (const m of n.named) {
    if (m.from < s.from || m.from >= s.to || (byWord && m.from > char + 1)) continue; // (+1: a voice may report a word from the space before it)
    for (const id of m.stars) if (!out.includes(id)) out.push(id);
  }
  return out;
}
