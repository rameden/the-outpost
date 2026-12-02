// Trick or treat (Halloween only): knock on the pumpkin after Today's date, and someone from the
// crew answers with a trick or a treat. This file is what they can answer and how it's picked;
// TrickOrTreat.tsx is the button, and styles/trickortreat.css is how each one looks.
//
// A trick is a joke on the page and nothing more: a mark on <html> (data-trick) that the
// stylesheet turns into a logo upside down or a name spelled backwards, taken off again after a
// moment. It changes no data, no settings and nothing the crew reads, and it's gone on a reload.
// A treat is a small burst of sweets or confetti from the pumpkin.

import { w } from "../utils/words.ts";

export type Who = "quartermaster" | "scout" | "scribe" | "artificer" | "warden" | "wizard";
export const WHO: readonly Who[] = ["quartermaster", "scout", "scribe", "artificer", "warden", "wizard"];

export interface Trick { id: string; did: string } // did: what they did, after "Trick! The Scout "
export interface Treat { id: string; gave: string } // gave: what they gave, after "Treat! The Scout "

export const TRICKS: readonly Trick[] = [
  { id: "flip-logo", did: "turned the logo upside down" },
  { id: "backwards-greeting", did: "wrote your greeting backwards" },
  { id: "backwards-crew", get did() { return `spelled the ${w("crew")}'s names backwards`; } },
  { id: "crooked", did: "hung the page crooked" },
  { id: "repaint", did: "repainted the top bar" },
  { id: "lights-out", did: "turned the lights down" },
];
export const TREATS: readonly Treat[] = [
  { id: "sweets", gave: "handed out wrapped sweets" },
  { id: "candy-corn", gave: "threw a handful of candy corn" },
  { id: "confetti", gave: "threw confetti" },
];

export const GAP_MS = 4000;   // the least time between one knock and the next
export const TRICK_MS = 2600; // how long a trick stays before it undoes itself

export type Answer =
  | { kind: "trick"; who: Who; trick: Trick }
  | { kind: "treat"; who: Who; treat: Treat };
export const answerId = (a: Answer) => (a.kind === "trick" ? a.trick.id : a.treat.id);

// Pick an answer: a trick or a treat, even odds, never the same one twice running, and whoever
// opens the door. rand is Math.random's shape, so the tests can pass their own.
export function choose(rand: () => number = Math.random, last?: string | null): Answer {
  const pick = <T extends { id: string }>(list: readonly T[]): T => {
    const left = list.filter((x) => x.id !== last);
    return left[Math.min(left.length - 1, Math.floor(rand() * left.length))];
  };
  const trick = rand() < 0.5;
  const who = WHO[Math.min(WHO.length - 1, Math.floor(rand() * WHO.length))];
  return trick ? { kind: "trick", who, trick: pick(TRICKS) } : { kind: "treat", who, treat: pick(TREATS) };
}

// Whether a knock now is answered, given when the last one was (0: never).
export const ready = (now: number, lastAt: number) => !lastAt || now - lastAt >= GAP_MS;

// What's said, as one short line. still: for anyone who has asked for less motion, who is told
// what would have happened instead of seeing it.
export function line(a: Answer, name: string, still = false): string {
  if (a.kind === "trick") return still ? `Trick! The ${name} would have ${a.trick.did.replace(/^(\w+)/, past)}, just for a moment.` : `Trick! The ${name} ${a.trick.did}. Just for a moment.`;
  return `Treat! The ${name} ${a.treat.gave}.`; // (a treat says the same either way: it's the burst that's left out)
}
// The word after "would have": "wrote" → "written"; the others are the same either way.
function past(verb: string) { return verb === "wrote" ? "written" : verb; }

// Play a trick on the page: put its mark on root and take it off again after ms. The returned
// function takes it off at once (the button calls it when it leaves the page, or before the next
// trick). Either way it only takes off its own mark, so a later trick isn't cut short.
export function playTrick(id: string, root: HTMLElement = document.documentElement, ms = TRICK_MS): () => void {
  root.dataset.trick = id;
  let done = false;
  const undo = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (root.dataset.trick === id) delete root.dataset.trick;
  };
  const timer = setTimeout(undo, ms);
  return undo;
}

// A treat's pieces: where each flies to from the pumpkin, how far it turns, and which colour it is.
export interface Piece { dx: number; dy: number; turn: number; colour: number }
export function pieces(n: number, rand: () => number = Math.random): Piece[] {
  return Array.from({ length: n }, (_, i) => {
    const angle = -Math.PI / 2 + (rand() - 0.5) * Math.PI * 1.3; // mostly up and out
    const far = 34 + rand() * 46;
    return { dx: Math.round(Math.cos(angle) * far), dy: Math.round(Math.sin(angle) * far), turn: Math.round((rand() - 0.5) * 540), colour: i % WHO.length };
  });
}
